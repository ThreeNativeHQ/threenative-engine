#pragma once

#include <cstddef>
#include <cstdint>
#include <deque>
#include <limits>
#include <memory>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "engine/animation/interpolant.h"
#include "engine/animation/packed_clip.h"
#include "engine/animation/property_binding.h"
#include "engine/foundation/prefetch.h"

namespace tn::engine::animation {

// three's constants, by meaning: LoopOnce/LoopRepeat/LoopPingPong and the two blend modes.
enum class Loop { Once, Repeat, PingPong };
// r188 preserves the supplied number for action identity and serialization.
// Only Additive changes accumulation. Every other value uses the normal path.
struct BlendMode {
    enum Known { Normal = 2500, Additive = 2501 };
    constexpr BlendMode(Known mode = Normal) : value(mode) {}
    explicit constexpr BlendMode(double mode) : value(mode) {}
    bool operator==(const BlendMode&) const = default;
    double value;
};
/** A track's ValueTypeName. String tracks are not carried yet. */
enum class TrackType { Number, Vector, Quaternion, Color, Bool };

/**
 * three's Number, Vector, Quaternion, Color and BooleanKeyframeTrack. Times and values are stored as
 * three stores them: float32 (each entry is that float's exact double), except a boolean track's
 * values, a plain array of true and false, held here as 1 and 0.
 */
struct KeyframeTrack {
    KeyframeTrack(std::string name, TrackType type, const std::vector<double>& times, const std::vector<double>& values,
                  Interpolation interpolation = Interpolation::Linear);
    /** A track whose keys stay compressed in `clip`; `slot` says which of its nodes and channels. */
    KeyframeTrack(std::string name, std::shared_ptr<const PackedClip> clip, std::size_t slot);

    std::string name;
    TrackType type;
    std::vector<double> times, values;
    /** Set while the keys are compressed; `times` and `values` are then empty (`unpack` fills them). */
    std::shared_ptr<const PackedClip> packed;
    std::size_t slot = 0;
    /** What createInterpolant builds: a quaternion track's Linear is QuaternionLinear and its
     * Smooth falls back to Linear; a boolean track is always Discrete, as three's setInterpolation
     * falls back to each track's default. */
    Interpolation interpolation;

    [[nodiscard]] std::size_t valueSize() const { return packed ? PackedClip::valueSize(slot) : values.size() / times.size(); }
    [[nodiscard]] double lastTime() const { return packed ? packed->duration() : times.back(); }
    [[nodiscard]] std::vector<double> keyTimes() const { return packed ? packed->times() : times; }
    [[nodiscard]] std::vector<double> keyValues() const { return packed ? packed->values(slot) : values; }
    /** Turns a compressed track into an ordinary one. Anything about to edit its keys calls this first. */
    KeyframeTrack& unpack();
    [[nodiscard]] std::unique_ptr<Interpolant> createInterpolant() const;
};

/** three's AnimationClip: a negative duration is replaced by the last key time of any track. */
struct AnimationClip {
    AnimationClip(std::string name, double duration, std::vector<KeyframeTrack> tracks,
                  BlendMode blendMode = BlendMode::Normal);
    AnimationClip& resetDuration();

    std::string name;
    std::vector<KeyframeTrack> tracks;
    double duration;
    BlendMode blendMode;
};

/** three's PropertyMixer: the per-property accumulation buffer the mixer blends actions into. */
class PropertyMixer {
  public:
    PropertyMixer(PropertyBinding binding, TrackType type, std::size_t valueSize);

    void accumulate(int accuIndex, double weight);
    void accumulateAdditive(double weight);
    void apply(int accuIndex);
    /** The two prefetch stages of the mixer's loops (see `PropertyBinding::prefetchNode`). */
    void prefetchData() const {
        TN_PREFETCH(buffer.data(), 1, 3);
        binding.prefetchNode();
    }
    void prefetchColumns() const { binding.prefetchColumns(); }
    void saveOriginalState();
    void restoreOriginalState();

    // What every update reads sits first, with the binding's own hot members right behind it, so a
    // track costs two cache lines rather than the four a declaration-order layout spreads it over.
    const std::size_t valueSize;
    std::vector<double> buffer;
    double cumulativeWeight = 0, cumulativeWeightAdditive = 0;

  private:
    TrackType type_;

  public:
    PropertyBinding binding;
    int useCount = 0, referenceCount = 0;
    std::optional<std::size_t> cacheIndex;
    const Object3D* rootKey = nullptr; // three keys bindings by root uuid; the root is the key here

  private:
    void select(std::size_t dst, std::size_t src, double t);
    void mix(std::size_t dst, std::size_t src, double t);
    void mixAdditive(std::size_t dst, std::size_t src, double t);
    void setIdentity();

    static constexpr std::size_t kOrigIndex = 3, kAddIndex = 4, kWorkIndex = 5;
};

class AnimationMixer;

/** A mixer event, three's shape: `finished` carries the direction, `loop` the loop delta. */
struct MixerEvent {
    std::string_view type;
    class AnimationAction* action = nullptr;
    int direction = 0;
    double loopDelta = 0;
};

/** The interpolant a fade or a warp runs on: two float32 keys, like three's control interpolants. */
struct ControlInterpolant {
    ControlInterpolant();
    void set(double time0, double value0, double time1, double value1);
    double times[2] = {0, 0};
    double values[2] = {0, 0};
    Interpolant interpolant;
    std::size_t cacheIndex = 0;
};

/** three's AnimationAction. Fields and methods keep three's names; the mixer owns every action. */
class AnimationAction {
  public:
    AnimationAction(AnimationMixer& mixer, std::shared_ptr<const AnimationClip> clip,
                    std::shared_ptr<Object3D> localRoot, BlendMode blendMode);

    AnimationAction& play();
    AnimationAction& stop();
    AnimationAction& reset();
    [[nodiscard]] bool isRunning() const;
    [[nodiscard]] bool isScheduled() const;
    AnimationAction& startAt(double time);
    AnimationAction& setLoop(Loop mode, double repetitions);
    AnimationAction& setEffectiveWeight(double weight);
    [[nodiscard]] double getEffectiveWeight() const { return effectiveWeight_; }
    AnimationAction& fadeIn(double duration);
    AnimationAction& fadeOut(double duration);
    AnimationAction& crossFadeFrom(AnimationAction& fadeOutAction, double duration, bool warp = false);
    AnimationAction& crossFadeTo(AnimationAction& fadeInAction, double duration, bool warp = false);
    AnimationAction& stopFading();
    AnimationAction& setEffectiveTimeScale(double timeScale);
    [[nodiscard]] double getEffectiveTimeScale() const { return effectiveTimeScale_; }
    AnimationAction& setDuration(double duration);
    AnimationAction& syncWith(const AnimationAction& action);
    AnimationAction& halt(double duration);
    AnimationAction& warp(double startTimeScale, double endTimeScale, double duration);
    AnimationAction& stopWarping();
    [[nodiscard]] const AnimationClip& getClip() const { return *clip_; }
    /** The clip as the action shares it, for a binding that answers the caller's own clip object. */
    [[nodiscard]] const std::shared_ptr<const AnimationClip>& clip() const { return clip_; }
    [[nodiscard]] Object3D& getRoot() const;

    BlendMode blendMode;
    Loop loop = Loop::Repeat;
    double time = 0;
    double timeScale = 1;
    double weight = 1;
    double repetitions = std::numeric_limits<double>::infinity();
    bool paused = false;
    bool enabled = true;
    bool clampWhenFinished = false;
    bool zeroSlopeAtStart = true;
    bool zeroSlopeAtEnd = true;

  private:
    friend class AnimationMixer;

    void update(double time, double deltaTime, double timeDirection, int accuIndex);
    double updateWeight(double time);
    double updateTimeScale(double time);
    double updateTime(double deltaTime);
    void setEndings(bool atStart, bool atEnd, bool pingPong);
    AnimationAction& scheduleFading(double duration, double weightNow, double weightThen);

    AnimationMixer& mixer_;
    std::shared_ptr<const AnimationClip> clip_;
    std::shared_ptr<Object3D> localRoot_;
    std::shared_ptr<InterpolantSettings> interpolantSettings_ = std::make_shared<InterpolantSettings>();
    std::vector<std::unique_ptr<Interpolant>> interpolants_;  // null for a track a PackedPose samples
    /** A compressed clip and where each of its slots goes: one sample a frame fills every binding. */
    struct PackedPose {
        std::shared_ptr<const PackedClip> clip;
        std::vector<double*> targets;
        std::vector<std::pair<std::size_t, std::size_t>> tracks;  // slot, track index
    };
    std::vector<PackedPose> packed_;
    std::deque<KeyframeTrack> unpacked_;  // keys of the packed tracks that share a property (setTarget)
    void setTarget(std::size_t track, PropertyMixer& binding);
    void unpackTrack(std::size_t track);
    std::vector<PropertyMixer*> propertyBindings_;
    std::optional<std::size_t> cacheIndex_, byClipCacheIndex_;
    ControlInterpolant* timeScaleInterpolant_ = nullptr;
    std::optional<double> restoreTimeScale_;
    ControlInterpolant* weightInterpolant_ = nullptr;
    double loopCount_ = -1;
    std::optional<double> startTime_;
    double effectiveTimeScale_ = 1;
    double effectiveWeight_ = 1;
};

/**
 * three's AnimationMixer, cache for cache: the active actions and bindings are the front of their
 * lists and move by the same swaps, so actions accumulate in three's order and blend to three's
 * bits. Clips and roots are keyed by identity, where three keys them by uuid, in insertion order
 * like a JavaScript object's keys.
 *
 * ponytail: the mixer owns every action, binding and control interpolant it ever made until it is
 * destroyed (three lets the collector take uncached ones); a game that churns clips grows it.
 */
class AnimationMixer {
  public:
    // Native mixer work only, excluding event-listener callbacks; owning-thread diagnostic, default off.
    struct CpuTiming {
        double (*clock)() = nullptr;
        double ms = 0;
        uint64_t calls = 0;
        bool available = true;
    };
    static thread_local CpuTiming cpuTiming;
    struct PoseObservation {
        bool enabled = false;
        uint64_t intervals = 0, unusedIntervals = 0, tracks = 0, bindings = 0;
        uint64_t unusedTracks = 0, unusedBindings = 0, wholeUnusedTracks = 0;
        uint64_t queriedTracks = 0, drawnTracks = 0, conservativeTracks = 0;
    };
    static thread_local PoseObservation poseObservation;

    explicit AnimationMixer(std::shared_ptr<Object3D> root);
    ~AnimationMixer();
    AnimationMixer(const AnimationMixer&) = delete;
    AnimationMixer& operator=(const AnimationMixer&) = delete;

    /** three's clipAction by clip object; null for a clip whose track the engine refuses. */
    AnimationAction* clipAction(const std::shared_ptr<const AnimationClip>& clip,
                                const std::shared_ptr<Object3D>& optionalRoot = nullptr,
                                std::optional<BlendMode> blendMode = std::nullopt);
    AnimationAction* existingAction(const AnimationClip& clip, const Object3D* optionalRoot = nullptr) const;
    AnimationMixer& stopAllAction();
    /**
     * PRD-875 H2: the pose half of `update` and the event half, so a pooled pass can run the pose
     * work off the game thread and the events it queued can be dispatched back on it. `update` is the
     * two in order, which is what every existing caller gets.
     */
    AnimationMixer& evaluate(double deltaTime);
    void flushEvents();
    AnimationMixer& update(double deltaTime);
    AnimationMixer& setTime(double time);
    [[nodiscard]] Object3D& getRoot() const { return *root_; }
    /** True when every active action poses this mixer's own root, none a root passed to `clipAction`. */
    [[nodiscard]] bool posesOnlyRoot() const;
    /** Every `update` so far, explicit or scheduled (`setTime` is one): what the schedule reads. */
    [[nodiscard]] std::uint64_t updateCount() const { return updateCount_; }
    void uncacheClip(const AnimationClip& clip);
    void uncacheRoot(const Object3D& root);
    void uncacheAction(const AnimationClip& clip, const Object3D* optionalRoot = nullptr);

    using Listener = void (*)(const MixerEvent& event, void* context);
    void addEventListener(std::string_view type, Listener listener, void* context);
    void removeEventListener(std::string_view type, Listener listener, void* context);

    double time = 0;
    double timeScale = 1;
    /** Owned for a language binding that listens to this mixer's events; dies with the mixer. */
    std::shared_ptr<void> languageListeners;

    // PRD-828: the rig's own frame state for `tn_anim_tick` — the body's last measured ground position
    // and the advance banked on held ticks. One mixer is one rig, so a clip change measures the same body
    // continuously instead of starting from nothing; a tick with `reset` drops both, which is what a
    // teleport, a respawn or a path switch reports.
    bool strideHasLast = false;
    double strideLastX = 0;
    double strideLastZ = 0;
    double stridePending = 0;
    double strideElapsed = 0;

    // three's `stats`.
    [[nodiscard]] std::size_t actionsTotal() const { return actions_.size(); }
    [[nodiscard]] std::size_t actionsInUse() const { return nActiveActions_; }
    [[nodiscard]] std::size_t bindingsTotal() const { return bindings_.size(); }
    [[nodiscard]] std::size_t bindingsInUse() const { return nActiveBindings_; }
    [[nodiscard]] std::size_t controlInterpolantsTotal() const { return controlInterpolants_.size(); }
    [[nodiscard]] std::size_t controlInterpolantsInUse() const { return nActiveControlInterpolants_; }

  private:
    friend class AnimationAction;
    void observeBinding(const PropertyMixer& binding, bool evaluated);

    struct ActionsForClip {
        const AnimationClip* clip;
        std::vector<AnimationAction*> knownActions;
        std::vector<std::pair<const Object3D*, AnimationAction*>> actionByRoot;
    };
    struct BindingsForRoot {
        const Object3D* root;
        std::vector<std::pair<std::string, PropertyMixer*>> byName;
    };

    void bindAction(AnimationAction& action, AnimationAction* prototypeAction);
    void activateAction(AnimationAction& action);
    void deactivateAction(AnimationAction& action);
    [[nodiscard]] bool isActiveAction(const AnimationAction& action) const;
    void addInactiveAction(AnimationAction& action, const AnimationClip* clip, const Object3D* root);
    void removeInactiveAction(AnimationAction& action);
    void removeInactiveBindingsForAction(AnimationAction& action);
    void lendAction(AnimationAction& action);
    void takeBackAction(AnimationAction& action);
    void addInactiveBinding(PropertyMixer& binding, const Object3D* root, const std::string& trackName);
    void removeInactiveBinding(PropertyMixer& binding);
    void lendBinding(PropertyMixer& binding);
    void takeBackBinding(PropertyMixer& binding);
    ControlInterpolant* lendControlInterpolant();
    void takeBackControlInterpolant(ControlInterpolant* interpolant);
    void dispatchEvent(const MixerEvent& event);
    ActionsForClip* actionsFor(const AnimationClip* clip);
    BindingsForRoot* bindingsFor(const Object3D* root);

    std::shared_ptr<Object3D> root_;
    int accuIndex_ = 0;
    std::uint64_t updateCount_ = 0;
    bool updating_ = false;
    std::vector<MixerEvent> pendingEvents_;  // dispatched once update()'s loops finish
    std::vector<AnimationAction*> actions_;
    std::size_t nActiveActions_ = 0;
    std::vector<ActionsForClip> actionsByClip_;
    std::vector<PropertyMixer*> bindings_;
    std::size_t nActiveBindings_ = 0;
    std::vector<BindingsForRoot> bindingsByRootAndName_;
    std::vector<ControlInterpolant*> controlInterpolants_;
    std::size_t nActiveControlInterpolants_ = 0;
    std::vector<std::unique_ptr<AnimationAction>> ownedActions_;
    std::vector<std::unique_ptr<PropertyMixer>> ownedBindings_;
    std::vector<std::unique_ptr<ControlInterpolant>> ownedControls_;
    struct ListenerEntry {
        std::string type;
        Listener listener;
        void* context;
    };
    std::vector<ListenerEntry> listeners_;
};

} // namespace tn::engine::animation
