// PRD-828 Phase 2: one call a frame advances every rig — the weight ramp, the stride rule and the
// mixer step, with no crossing per rig. These cases pin the three rules the JS loop used to hold.
#include "check.h"

#include <cmath>
#include <memory>
#include <vector>

#include "engine/animation/tick_batch.h"
#include "engine/foundation/job_pool.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/object3d.h"
#include "threenative/abi/tn_abi.h"
#include "threenative/abi/tn_anim.h"

using namespace tn::engine;
using namespace tn::engine::animation;

namespace {

/** A rig with one looping clip that moves a child 10 m in one second: ground speed 10 m/s. */
struct Rig {
    std::shared_ptr<Object3D> root = std::make_shared<Object3D>();
    std::shared_ptr<Object3D> body = std::make_shared<Object3D>();
    std::shared_ptr<AnimationMixer> mixer;
    AnimationAction* action = nullptr;

    explicit Rig(double clipGroundSpeed = 10) {
        body->name = "body";
        root->add(*body);
        auto clip = std::make_shared<AnimationClip>(
            "walk", 1,
            std::vector<KeyframeTrack>{KeyframeTrack(".position", TrackType::Vector, {0, 1}, {0, 0, 0, 10, 0, 0})});
        mixer = std::make_shared<AnimationMixer>(body);
        action = mixer->clipAction(clip);
        action->play();
        groundSpeed = clipGroundSpeed;
    }
    [[nodiscard]] TickRig tick(double dt) const {
        TickRig rig;
        rig.mixer = mixer.get();
        rig.action = action;
        rig.strideRoot = root.get();
        rig.dt = dt;
        // The player asks for one tick's advance; the batch banks it at the rate in force.
        rig.elapsed = dt;
        rig.stepMixer = true;
        // The player resets the bank after any tick the batch did not take; nothing else does.
        rig.reset = pendingReset;
        pendingReset = false;
        // The player owns whether a rate is this rule's: 0 says the action's scale is the game's.
        rig.lastRate = rateOwned ? action->timeScale : 0;
        rig.clipGroundSpeed = groundSpeed;
        return rig;
    }
    /** Whether this rule owns the action's current time scale, as the player tracks it. */
    bool rateOwned = false;
    double groundSpeed = 10;
    /** True until the first tick: what the player sends after running ticks of its own. */
    mutable bool pendingReset = true;
};

/** A body that moved `metres` this frame, in x, with no rotation: the stride rule's only input. */
void place(const Rig& rig, double metres) { rig.root->position.x = metres; }

// The mixer steps once per rig, the stride rule reads the moved body, and no per-rig call happens.
void tick_batch() {
    Rig rig(10);
    TickBatch batch;
    std::vector<TickStatus> status;
    // The first tick has no previous position to measure from, so the body reads as standing still and
    // the rate floors — the same first frame the JS rule pays (`#hasLastRootPosition`).
    place(rig, 0);
    batch.run({rig.tick(0.1)}, status);
    CHECK(std::abs(status[0].groundSpeed) < 1e-9);
    CHECK(std::abs(status[0].strideRate - TickPolicy{}.rateMin) < 1e-9);
    const double primed = rig.action->time;
    // Two frames of 0.1 s with the body 1 m further each frame: 10 m/s against a 10 m/s clip is rate 1.
    for (int frame = 1; frame <= 2; frame++) {
        place(rig, 1.0 * frame);
        batch.run({rig.tick(0.1)}, status);
    }
    CHECK(status.size() == 1);
    CHECK(std::abs(status[0].groundSpeed - 10) < 1e-9);
    CHECK(std::abs(status[0].strideRate - 1) < 1e-9);
    CHECK(std::abs(rig.action->getEffectiveTimeScale() - 1) < 1e-9);
    CHECK(status[0].changed);
    // The placeholder frame's rate owns the frame it was measured on, the way the JS loop's bank does:
    // the floor on the still frame, then rate 1 once the body is moving at the clip's own speed.
    CHECK(std::abs(rig.action->time - primed - (0.1 * TickPolicy{}.rateMin + 0.1 * 1.0)) < 1e-9);
}

// Half the ground covered bends the clip down; twice the ground bends it up, inside the clamps.
void stride_rate() {
    Rig slow(10), fast(10);
    TickBatch batch;
    std::vector<TickStatus> status;
    for (int frame = 0; frame < 3; frame++) {
        place(slow, 0.5 * (frame + 1));
        place(fast, 2.0 * (frame + 1));
        batch.run({slow.tick(0.1), fast.tick(0.1)}, status);
    }
    CHECK(std::abs(status[0].strideRate - 0.5) < 1e-9);
    CHECK(std::abs(status[1].strideRate - 2) < 1e-9);
    CHECK(std::abs(slow.action->getEffectiveTimeScale() - 0.5) < 1e-9);
    CHECK(std::abs(fast.action->getEffectiveTimeScale() - 2) < 1e-9);
    // A still body is not a zero rate: the floor keeps the pose alive.
    Rig still(10);
    batch.run({still.tick(0.1)}, status);
    CHECK(std::abs(status[0].strideRate - TickPolicy{}.rateMin) < 1e-9);
    // A clip that is not locomotion (an idle, a death) plays at its authored rate whatever the body does.
    Rig authored(0);
    for (int frame = 0; frame < 2; frame++) {
        place(authored, 4.0 * (frame + 1));
        batch.run({authored.tick(0.1)}, status);
    }
    CHECK(std::abs(status[0].strideRate - 1) < 1e-9);
    CHECK(std::abs(authored.action->getEffectiveTimeScale() - 1) < 1e-9);
}

// The body belongs to the rig, not to the clip: a rig that changes clip measures the same body without a
// floor frame, and a `reset` (a teleport, a respawn, a path switch) is what starts the measurement over.
void clip_change_keeps_body() {
    Rig walk(10);
    TickBatch batch;
    std::vector<TickStatus> status;
    for (int frame = 0; frame < 3; frame++) {
        place(walk, 1.0 * (frame + 1));
        batch.run({walk.tick(0.1)}, status);
    }
    CHECK(std::abs(status[0].strideRate - 1) < 1e-9);
    // A second clip on the same mixer: the body has not moved on to a new life, so the rate stays true.
    auto run = std::make_shared<AnimationClip>(
        "run", 1, std::vector<KeyframeTrack>{KeyframeTrack(".position", TrackType::Vector, {0, 1}, {0, 0, 0, 10, 0, 0})});
    walk.action = walk.mixer->clipAction(run);
    walk.action->play();
    place(walk, 4.0);
    batch.run({walk.tick(0.1)}, status);
    CHECK(std::abs(status[0].groundSpeed - 10) < 1e-9);
    CHECK(std::abs(status[0].strideRate - 1) < 1e-9);
    // A reset is the rig saying its body jumped: the next tick measures from nothing, so the rate floors
    // rather than reading the teleport as a sprint.
    place(walk, 500.0);
    TickRig teleport = walk.tick(0.1);
    teleport.reset = true;
    batch.run({teleport}, status);
    CHECK(status[0].groundSpeed == 0);
    CHECK(std::abs(status[0].strideRate - TickPolicy{}.rateMin) < 1e-9);
}

// A held tick measures the ground the body covered and poses nothing: the player banks the interval
// and asks for one step every N ticks, and the three ticks it skips still have to keep the rate true.
void held_tick_measures_only() {
    Rig rig(10);
    TickBatch batch;
    std::vector<TickStatus> status;
    place(rig, 0);
    batch.run({rig.tick(0.1)}, status);
    const double primed = rig.action->time;
    // One second of movement in three held ticks of 0.1 s: 10 m/s, the clip's own ground speed.
    for (int frame = 1; frame <= 3; frame++) {
        place(rig, 1.0 * frame);
        TickRig held = rig.tick(0.1);
        held.stepMixer = false;
        batch.run({held}, status);
        CHECK(std::abs(rig.action->time - primed) < 1e-12);
    }
    CHECK(std::abs(status[0].groundSpeed - 10) < 1e-9);
    CHECK(std::abs(status[0].strideRate - 1) < 1e-9);
    CHECK(!status[0].changed);
    // The held ticks left the action on the rate they measured, ready for the tick that poses it.
    CHECK(std::abs(rig.action->getEffectiveTimeScale() - 1) < 1e-9);
}

// The step advances by the action's own banked time, not by the interval times whatever rate it ended
// on: a rate that changed inside a held interval is integrated, which is what the JS loop's per-action
// `#pendingActionTimes` did with a temporary `setEffectiveTimeScale`.
void grouped_step_integrates() {
    Rig rig(10);
    TickBatch batch;
    std::vector<TickStatus> status;
    place(rig, 0);
    batch.run({rig.tick(0.1)}, status);
    const double primed = rig.action->time;
    // Three held ticks at 2x (2 m per tick against a 10 m/s clip), then one tick that poses all four.
    for (int frame = 1; frame <= 3; frame++) {
        place(rig, 2.0 * frame);
        TickRig held = rig.tick(0.1);
        held.stepMixer = false;
        batch.run({held}, status);
    }
    place(rig, 8.0);
    const TickRig step = rig.tick(0.1);
    batch.run({step}, status);
    // Each of the four frames banked the rate in force at its own start: the still frame's floor, then
    // 2x for the three that measured a moving body.
    CHECK(std::abs(rig.action->time - primed - 0.1 * (TickPolicy{}.rateMin + 2 + 2 + 2)) < 1e-9);
    // And the next interval runs at the measured rate, not at the grouped scale.
    CHECK(std::abs(rig.action->getEffectiveTimeScale() - 2) < 1e-9);
}

// A time scale the game chose is the game's: the rule takes back only the rate it set itself.
void game_rate_kept() {
    Rig rig(0);  // not locomotion: the rule never applies a rate here
    TickBatch batch;
    std::vector<TickStatus> status;
    rig.action->setEffectiveTimeScale(0.5);
    for (int frame = 0; frame < 2; frame++) {
        place(rig, 1.0 * (frame + 1));
        batch.run({rig.tick(0.1)}, status);
    }
    CHECK(std::abs(rig.action->getEffectiveTimeScale() - 0.5) < 1e-9);
    CHECK(std::abs(status[0].strideRate - 1) < 1e-9);
    // A clip the rule did bend is put back to its authored rate the moment the player stops reporting it
    // as locomotion: the rule undoes its own rate, and nothing else's.
    Rig walk(10);
    // The player owns the answer "is that scale ours", so the fixture reads it back after each tick the
    // way `#queueRig` does: the rate this rule reported is the rate it owns.
    const auto own = [&]() {
        walk.rateOwned = std::abs(walk.action->getEffectiveTimeScale() - status[0].strideRate) < 1e-12;
    };
    for (int frame = 0; frame < 3; frame++) {
        place(walk, 0.5 * (frame + 1));
        batch.run({walk.tick(0.1)}, status);
        own();
    }
    CHECK(std::abs(walk.action->getEffectiveTimeScale() - 0.5) < 1e-9);
    walk.groundSpeed = 0;  // an event now, not locomotion
    place(walk, 2.0);
    batch.run({walk.tick(0.1)}, status);
    CHECK(std::abs(walk.action->getEffectiveTimeScale() - 1) < 1e-9);
}

// A crowd whose clip times the game owns: one call must leave what one update and one walk per rig leave.
void pose_mixers() {
    JobPool::resetShared(3);
    // A web build without `-pthread` has no workers: the same poses, one after the other, and no pool to report.
    const bool pooled = JobPool::shared().workers() > 0;
    struct Man {
        std::shared_ptr<Object3D> root = std::make_shared<Object3D>(), hip = std::make_shared<Object3D>(),
                                  foot = std::make_shared<Object3D>();
        std::shared_ptr<AnimationMixer> mixer;
        AnimationAction* action = nullptr;
        explicit Man(double x) {
            hip->name = "hip";
            foot->position.set(0, -1, 0);
            root->position.set(x, 0, 0);
            root->add(*hip);
            hip->add(*foot);
            mixer = std::make_shared<AnimationMixer>(root);
            action = mixer->clipAction(std::make_shared<AnimationClip>("walk", 1,
                std::vector<KeyframeTrack>{KeyframeTrack("hip.position", TrackType::Vector, {0, 1}, {0, 0, 0, 10, 2, 0})}));
            action->play();
        }
        [[nodiscard]] const auto& feet() const { return foot->matrixWorld.elements; }
    };
    const auto crowd = [] { std::vector<std::unique_ptr<Man>> men; for (int i = 0; i < 64; i++) men.push_back(std::make_unique<Man>(i)); return men; };
    const auto single = crowd(), batched = crowd();
    std::vector<AnimationMixer*> mixers;
    for (const auto& man : batched) mixers.push_back(man->mixer.get());
    for (int frame = 0; frame < 20; frame++) {
        for (std::size_t i = 0; i < single.size(); i++)
            single[i]->action->time = batched[i]->action->time = std::fmod(0.013 * double(i) + 0.037 * frame, 1.0);
        for (const auto& man : single) { man->mixer->update(0); man->root->updateMatrixWorld(true); }
        const uint64_t before = Object3D::matrixEvaluations();
        CHECK(poseMixers(mixers, 0) == pooled);
        CHECK(Object3D::matrixEvaluations() - before == 64 * 3);
        for (std::size_t i = 0; i < single.size(); i++) CHECK(single[i]->feet() == batched[i]->feet());
    }
    CHECK(batched[9]->feet()[12] != 9);

    // Events run on the calling thread, in the order of the batch.
    std::vector<const AnimationAction*> finished;
    for (const auto& man : batched) {
        man->action->loop = Loop::Once;
        man->mixer->addEventListener("finished", [](const MixerEvent& event, void* context) {
            CHECK(!JobPool::inJob());
            static_cast<std::vector<const AnimationAction*>*>(context)->push_back(event.action);
        }, &finished);
    }
    CHECK(poseMixers(mixers, 5) == pooled);
    CHECK(finished.size() == batched.size());
    for (std::size_t i = 0; i < finished.size(); i++) CHECK(finished[i] == batched[i]->action);

    // Rigs that share objects run in order on the caller: a mixer given twice, and a rider under his horse.
    const auto shared = crowd();
    std::vector<AnimationMixer*> twice;
    for (const auto& man : shared) twice.push_back(man->mixer.get());
    twice.push_back(twice.front());
    CHECK(!poseMixers(twice, 0.1));
    CHECK(std::abs(shared[0]->mixer->time - 0.2) < 1e-12 && std::abs(shared[1]->mixer->time - 0.1) < 1e-12);
    twice.pop_back();
    CHECK(poseMixers(twice, 0) == pooled);
    shared[0]->foot->add(*shared[1]->root);
    CHECK(!poseMixers(twice, 0));
    CHECK(std::abs(shared[1]->root->matrixWorld.elements[12] - (shared[0]->feet()[12] + 1)) < 1e-9);
    // Too few to wake the pool for.
    CHECK(!poseMixers({twice[2]}, 0));
    JobPool::resetShared(JobPool::defaultWorkers());
}

// The batch steps its mixers on the job pool, with the result of one batch per rig: same poses, rates, statuses and
// banks to the last bit, over rigs that hold, loop, finish and change rate.
void tick_batch_parallel() {
    JobPool::resetShared(3);
    const bool pooled = JobPool::shared().workers() > 0;  // none in a web build without `-pthread`
    constexpr int kRigs = 40;
    const auto crowd = [] {
        std::vector<std::unique_ptr<Rig>> rigs;
        for (int i = 0; i < kRigs; i++) {
            rigs.push_back(std::make_unique<Rig>(4 + 0.3 * i));
            if (i % 7 == 0) rigs.back()->action->loop = Loop::Once;
        }
        return rigs;
    };
    const auto single = crowd(), batched = crowd();
    std::vector<const AnimationAction*> finished;
    for (const auto& rig : batched)
        rig->mixer->addEventListener("finished", [](const MixerEvent& event, void* context) {
            CHECK(!JobPool::inJob());
            static_cast<std::vector<const AnimationAction*>*>(context)->push_back(event.action);
        }, &finished);
    TickBatch batch;
    std::vector<TickStatus> one, all;
    for (int frame = 0; frame < 200; frame++) {
        std::vector<TickRig> ticks;
        std::vector<TickStatus> expected;
        for (int i = 0; i < kRigs; i++) {
            place(*single[i], 0.11 * frame + 0.01 * i);
            place(*batched[i], 0.11 * frame + 0.01 * i);
            TickRig alone = single[i]->tick(1.0 / 60), tick = batched[i]->tick(1.0 / 60);
            alone.stepMixer = tick.stepMixer = i % 4 != 1 || frame % 4 == i % 3;  // some rigs hold
            CHECK(!batch.run({alone}, one));
            expected.push_back(one[0]);
            ticks.push_back(tick);
        }
        CHECK(batch.run(ticks, all) == pooled);
        for (int i = 0; i < kRigs; i++) {
            const AnimationMixer &a = *single[i]->mixer, &b = *batched[i]->mixer;
            CHECK(all[i].finished == expected[i].finished && all[i].changed == expected[i].changed &&
                  all[i].strideRate == expected[i].strideRate && all[i].groundSpeed == expected[i].groundSpeed);
            CHECK(single[i]->body->position.x == batched[i]->body->position.x && a.time == b.time &&
                  a.stridePending == b.stridePending && a.strideElapsed == b.strideElapsed &&
                  single[i]->action->time == batched[i]->action->time &&
                  single[i]->action->timeScale == batched[i]->action->timeScale);
            single[i]->rateOwned = batched[i]->rateOwned = true;
        }
    }
    // Every once-clip ended, each heard on the calling thread.
    CHECK(finished.size() == std::size_t((kRigs + 6) / 7));

    // A mixer given twice, and a body measured under a rig that another step poses, keep one rig after the other.
    std::vector<TickRig> ticks;
    for (const auto& rig : batched) ticks.push_back(rig->tick(1.0 / 60));
    ticks.push_back(ticks.front());
    CHECK(!batch.run(ticks, all));
    ticks.pop_back();
    CHECK(batch.run(ticks, all) == pooled);
    batched[0]->body->add(*batched[1]->root);
    CHECK(!batch.run(ticks, all));
    JobPool::resetShared(JobPool::defaultWorkers());
}

// PRD-875 Phase 1: `animationTickMicros` is published, and only under debug. This drives the real
// `tn_anim_tick`, so the measured region is the one `abi/abi.cpp` wraps around `animBatch.run`.
void animationTickMicrosCounted() {
    const tn_version_info_t module = tn_engine_version();
    tn_context_t* context = nullptr;
    tn_diagnostic_t diagnostic{};
    CHECK(tn_context_create(&context, &module, &diagnostic) == TN_OK);
    if (context == nullptr) {
        std::printf("animationTickMicros: no context, %s\n", diagnostic.message ? diagnostic.message : "no detail");
        return;
    }
    tn_handle_t root{}, mixer{};
    CHECK(tn_construct(context, "Object3D", nullptr, 0, &root, &diagnostic) == TN_OK);
    tn_value_t rootArgument{};
    rootArgument.kind = TN_VALUE_HANDLE;
    rootArgument.handle = root;
    CHECK(tn_construct(context, "AnimationMixer", &rootArgument, 1, &mixer, &diagnostic) == TN_OK);

    // A rig with no action: the action slot repeats the mixer's handle and the tick still steps the
    // mixer. Enough slots that one call costs more than the microsecond the counter truncates to.
    constexpr uint32_t kRigs = 256;
    std::vector<tn_handle_t> handles(kRigs * 3);
    for (uint32_t i = 0; i < kRigs; ++i) {
        handles[i * 3 + TN_ANIM_MIXER] = mixer;
        handles[i * 3 + TN_ANIM_ACTION] = mixer;
        handles[i * 3 + TN_ANIM_STRIDE_ROOT] = mixer;
    }
    std::vector<double> rigs(kRigs * TN_ANIM_RIG_VALUES);
    for (uint32_t i = 0; i < kRigs; ++i) {
        double* values = rigs.data() + i * TN_ANIM_RIG_VALUES;
        values[0] = 0.016;                            // the stride interval this tick's movement divides by
        values[1] = 0.016;                            // this tick's own time
        values[2] = 10;                               // the clip's ground speed
        values[3] = 0;                                // no rate owned by this rule
        values[4] = double(TN_ANIM_RIG_STEP);         // this tick poses the rig
    }
    std::vector<double> status(kRigs * 3);
    const auto tick = [&] { return tn_anim_tick(context, handles.data(), rigs.data(), kRigs, status.data(), &diagnostic); };

    waste::setDebugEnabled(true);
    const uint64_t countedBefore = waste::counters().animationTickMicros.load();
    CHECK(tick() == TN_OK);
    const uint64_t counted = waste::counters().animationTickMicros.load();
    CHECK(counted > countedBefore);

    waste::setDebugEnabled(false);
    CHECK(tick() == TN_OK);
    CHECK(waste::counters().animationTickMicros.load() == counted);
    std::printf("animationTickMicros: %llu us over %u rigs, 0 when debug is off\n",
                static_cast<unsigned long long>(counted - countedBefore), kRigs);
}

}  // namespace

TN_TEST_MAIN({"tick_batch", tick_batch}, {"tick_batch_parallel", tick_batch_parallel}, {"pose_mixers", pose_mixers},
             {"stride_rate", stride_rate}, {"clip_change_keeps_body", clip_change_keeps_body},
             {"held_tick_measures_only", held_tick_measures_only},
             {"grouped_step_integrates", grouped_step_integrates}, {"game_rate_kept", game_rate_kept},
             {"animation_tick_micros_counted", animationTickMicrosCounted})
