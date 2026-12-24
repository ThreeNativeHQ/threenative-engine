// PRD-828 Phase 2: the per-frame animation loop, on the C++ side of the bridge.

#include "engine/animation/tick_batch.h"

#include <algorithm>
#include <cmath>
#include <limits>

#include "engine/foundation/job_pool.h"
#include "engine/scene/object3d.h"

namespace tn::engine::animation {

namespace {

double clampRate(double rate, const TickPolicy& policy) {
    return std::min(policy.rateMax, std::max(policy.rateMin, rate));
}

/** True when no rig of the batch reads or writes an object of another. */
bool independent(const std::vector<AnimationMixer*>& mixers) {
    static thread_local std::vector<const Object3D*> roots;
    roots.clear();
    for (const AnimationMixer* mixer : mixers) {
        if (!mixer->posesOnlyRoot()) return false;
        roots.push_back(&mixer->getRoot());
    }
    std::sort(roots.begin(), roots.end());
    if (std::adjacent_find(roots.begin(), roots.end()) != roots.end()) return false;
    for (const AnimationMixer* mixer : mixers)
        for (const Object3D* above = mixer->getRoot().parent; above != nullptr; above = above->parent)
            if (std::binary_search(roots.begin(), roots.end(), above)) return false;
    return true;
}

}  // namespace

bool poseMixers(const std::vector<AnimationMixer*>& mixers, double delta) {
    if (mixers.size() < kParallelRigs || JobPool::inJob() || AnimationMixer::poseObservation.enabled ||
        AnimationMixer::cpuTiming.clock != nullptr || !independent(mixers) || JobPool::shared().workers() == 0) {
        for (AnimationMixer* mixer : mixers) {
            mixer->update(delta);
            mixer->getRoot().updateMatrixWorld(true);
        }
        return false;
    }
    struct Batch { const std::vector<AnimationMixer*>& mixers; double delta; } batch{mixers, delta};
    Object3D::composeJobs(uint32_t(mixers.size()), [](void* context, uint32_t i) {
        const Batch& shared = *static_cast<const Batch*>(context);
        AnimationMixer& mixer = *shared.mixers[i];
        mixer.evaluate(shared.delta);
        mixer.getRoot().updateMatrixWorld(true);
    }, &batch);
    for (AnimationMixer* mixer : mixers) mixer->flushEvents();
    return true;
}

namespace {

/** One rig between the batch's three passes. */
struct Step {
    double advance = 0;  // the mixer time this tick steps by; only read when `steps`
    double before = 0, actionBefore = 0, scaleBeforeStep = 0;
    double rate = 1;
    bool steps = false, wasScheduled = false, measured = false, applies = false;
};

/** True when no stride root of the batch sits under a rig another step poses. */
bool stridesApart(const std::vector<TickRig>& rigs, const std::vector<AnimationMixer*>& mixers) {
    static thread_local std::vector<const Object3D*> roots;
    roots.clear();
    for (const AnimationMixer* mixer : mixers) roots.push_back(&mixer->getRoot());
    std::sort(roots.begin(), roots.end());
    for (const TickRig& rig : rigs) {
        if (rig.mixer == nullptr || rig.action == nullptr) continue;
        for (const Object3D* node = rig.strideRoot; node != nullptr; node = node->parent)
            if (node != &rig.mixer->getRoot() && std::binary_search(roots.begin(), roots.end(), node)) return false;
    }
    return true;
}

/** The rate the ground asks for and the time the mixer is due: everything a rig's step needs, before it. */
void beginStep(const TickRig& rig, TickStatus& out, Step& step, const TickPolicy& policy) {
    AnimationMixer* mixer = rig.mixer;
    if (rig.reset) {
        mixer->strideHasLast = false;
        mixer->stridePending = 0;
        mixer->strideElapsed = 0;
    }
    AnimationAction* action = rig.action;
    step.steps = rig.stepMixer;
    step.before = mixer->time;
    if (action == nullptr) {
        // Nothing playing: the mixer still steps, so a scheduled binding keeps three's time.
        step.advance = rig.elapsed;
        return;
    }
    // The rate in force *before* this tick's measurement owns this tick, exactly what the JS loop
    // banked per action (`#pendingActionTimes`). Banked here, the read is never a stale mirror.
    step.scaleBeforeStep = action->timeScale;
    mixer->stridePending += rig.elapsed * step.scaleBeforeStep;
    mixer->strideElapsed += rig.elapsed;

    // 1. The stride rule: how fast this clip must play to cover the ground the body covered. It
    //    chooses the rate for the *next* interval. The body belongs to the rig, not to the clip, so
    //    its last position survives a clip change and is only dropped by `reset`.
    double moved = 0;
    if (rig.strideRoot != nullptr) {
        Vector3 world;
        rig.strideRoot->getWorldPosition(world);
        if (mixer->strideHasLast)
            moved = std::hypot(world.x - mixer->strideLastX, world.z - mixer->strideLastZ);
        mixer->strideLastX = world.x;
        mixer->strideLastZ = world.z;
        mixer->strideHasLast = true;
    }
    const double groundSpeed = rig.dt > 0 ? moved / rig.dt : 0;
    out.groundSpeed = groundSpeed;
    step.measured = rig.dt > 0;
    const bool locomotion = rig.clipGroundSpeed >= policy.clipGroundFloor;
    if (step.measured && locomotion)
        step.rate = groundSpeed < policy.speedFloor ? policy.rateMin
                                                    : clampRate(groundSpeed / rig.clipGroundSpeed, policy);
    step.applies = step.measured && locomotion && rig.strideSync;
    if (!step.steps) return;

    // 2. The mixer step, by the time the increments banked. A grouped advance lands exactly on a
    //    loop seam: a rounding error past it would hold the last pose for the whole interval instead
    //    of looping, which is the seam adjustment the JS loop makes for the same reason.
    double advance = mixer->stridePending;
    const double duration = action->getClip().duration;
    if (action->loop == Loop::Repeat && duration > 0) {
        const double end = action->time + advance;
        const double seam = std::round(end / duration) * duration;
        if (std::abs(end - seam) <=
            std::numeric_limits<double>::epsilon() * 16 * std::max(duration, std::abs(end)))
            advance = seam - action->time;
    }
    const double scale = mixer->strideElapsed > 0 ? advance / mixer->strideElapsed : step.scaleBeforeStep;
    if (scale != step.scaleBeforeStep) action->setEffectiveTimeScale(scale);
    step.actionBefore = action->time;
    step.wasScheduled = action->isScheduled();
    step.advance = mixer->strideElapsed;
}

/** Reads what the step did, then hands the action to the next interval. */
void endStep(const TickRig& rig, TickStatus& out, const Step& step) {
    AnimationMixer* mixer = rig.mixer;
    AnimationAction* action = rig.action;
    if (action == nullptr) {
        out.changed = mixer->time != step.before;
        return;
    }
    if (step.steps) {
        // `#advancedFrames` counts a frame the mixer's own clock moved, exactly what the JS loop
        // reads after its `mixer.update`: an action can land back on its own playhead, the clock
        // cannot.
        out.changed = mixer->time != step.before || step.wasScheduled != action->isScheduled();
        // A once-clip that has reached its end on this tick is the frame `finished` fires: three
        // stops it at the last key and clamps the pose there.
        out.finished = action->loop == Loop::Once &&
                       (!action->isScheduled() ||
                        (action->time >= action->getClip().duration && action->time > step.actionBefore));
        mixer->stridePending = 0;
        mixer->strideElapsed = 0;
    }

    // 3. Hand the action to the next interval: the measured rate, or the rate this rule set before,
    //    taken back to none when the clip stops being locomotion. A scale the game chose is its own
    //    (`lastRate` is 0 then), and the grouped step's scale never outlives the step.
    double target = step.scaleBeforeStep;
    if (step.applies) target = step.rate;
    else if (step.measured && rig.lastRate != 0 && step.scaleBeforeStep == rig.lastRate) target = 1;
    if (action->timeScale != target) action->setEffectiveTimeScale(target);
    out.strideRate = step.rate;
}

}  // namespace

bool TickBatch::run(const std::vector<TickRig>& rigs, std::vector<TickStatus>& status,
                    const TickPolicy& policy) {
    status.assign(rigs.size(), TickStatus{});
    // Held rigs are in the list too: one that shares a stepping rig's mixer would read its time early.
    static thread_local std::vector<AnimationMixer*> mixers;
    mixers.clear();
    std::size_t stepping = 0;
    for (const TickRig& rig : rigs) {
        if (rig.mixer == nullptr) continue;
        mixers.push_back(rig.mixer);
        stepping += rig.stepMixer;
    }
    // As `poseMixers`: rigs that touch each other's objects, or an observer of their order, keep one call per rig.
    const bool parallel = stepping >= kParallelRigs && !JobPool::inJob() &&
                          !AnimationMixer::poseObservation.enabled && AnimationMixer::cpuTiming.clock == nullptr &&
                          independent(mixers) && stridesApart(rigs, mixers) && JobPool::shared().workers() > 0;
    if (!parallel) {
        for (std::size_t i = 0; i < rigs.size(); i++) {
            if (rigs[i].mixer == nullptr) continue;
            Step step;
            beginStep(rigs[i], status[i], step, policy);
            if (step.steps) rigs[i].mixer->update(step.advance);
            endStep(rigs[i], status[i], step);
        }
        return false;
    }
    std::vector<Step> steps(rigs.size());
    for (std::size_t i = 0; i < rigs.size(); i++)
        if (rigs[i].mixer != nullptr) beginStep(rigs[i], status[i], steps[i], policy);
    struct Batch { const std::vector<TickRig>& rigs; const std::vector<Step>& steps; } batch{rigs, steps};
    Object3D::composeJobs(uint32_t(rigs.size()), [](void* context, uint32_t i) {
        const Batch& shared = *static_cast<const Batch*>(context);
        if (shared.steps[i].steps) shared.rigs[i].mixer->evaluate(shared.steps[i].advance);
    }, &batch);
    // On the calling thread, in the order of `rigs`: a listener may run the game's script.
    for (std::size_t i = 0; i < rigs.size(); i++) {
        if (rigs[i].mixer == nullptr) continue;
        if (steps[i].steps) rigs[i].mixer->flushEvents();
        endStep(rigs[i], status[i], steps[i]);
    }
    return true;
}

}  // namespace tn::engine::animation
