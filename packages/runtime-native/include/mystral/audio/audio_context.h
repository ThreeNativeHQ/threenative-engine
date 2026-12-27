/**
 * Web Audio API Implementation
 *
 * Provides AudioContext, AudioBufferSourceNode, GainNode using SDL3 audio.
 * Implements a subset of the W3C Web Audio API specification.
 */

#pragma once

#include <array>
#include <atomic>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>
#include <mutex>

struct SDL_AudioStream;

namespace mystral {
namespace audio {

// Forward declarations
class AudioContext;
class AudioNode;
class AudioBuffer;
class AudioBufferSourceNode;
class GainNode;
class PannerNode;
class BiquadFilterNode;
class DynamicsCompressorNode;
class AudioDestinationNode;
class AnalyserNode;

struct AudioVector3 {
    float x;
    float y;
    float z;
};

/**
 * AudioBuffer - holds decoded audio data
 */
class AudioBuffer {
public:
    AudioBuffer(float sampleRate, int numberOfChannels, size_t length);
    ~AudioBuffer();

    float sampleRate() const { return sampleRate_; }
    int numberOfChannels() const { return numberOfChannels_; }
    size_t length() const { return length_; }
    double duration() const { return static_cast<double>(length_) / sampleRate_; }

    // Get channel data (returns pointer to float samples)
    float* getChannelData(int channel);
    const float* getChannelData(int channel) const;

    // Set data from interleaved samples
    void setFromInterleaved(const float* data, size_t numSamples, int numChannels);

private:
    float sampleRate_;
    int numberOfChannels_;
    size_t length_;  // Number of sample frames
    std::vector<std::vector<float>> channelData_;
};

/**
 * AudioParam - represents an audio parameter that can be automated
 */
class AudioParam {
public:
    AudioParam(float defaultValue = 1.0f);

    float value() const { return targetValue_.load(std::memory_order_relaxed); }
    void setValue(float value);
    void setValueAtTime(float value, double time);
    void linearRampToValueAtTime(float value, double endTime);
    void setTargetAtTime(float value, double startTime, double timeConstant);
    float valueAtTime(double time) const;

    /**
     * True when the value does not change over `[from, to]`, so a caller may read it once for the
     * block instead of per sample. Beyond `Immediate`, a game's automated gain is usually settled:
     * a step whose time has passed, a finished ramp, a target retargeted to the value it holds, or a
     * target converged below a millionth of its value. A ramp or target still moving is not.
     */
    bool isConstantOver(double from, double to) const;

    /** How many times `valueAtTime` was sampled. A readout for a block-hoist test, not a signal. */
    uint64_t valueAtTimeCalls() const {
        return valueAtTimeCalls_.load(std::memory_order_relaxed);
    }

private:
    enum class Automation { Immediate, Scheduled, Linear, Target };

    std::atomic<float> startValue_;
    std::atomic<float> targetValue_;
    std::atomic<double> startTime_{0.0};
    std::atomic<double> endOrConstant_{0.0};
    std::atomic<Automation> automation_{Automation::Immediate};
    mutable std::atomic<uint64_t> valueAtTimeCalls_{0};
};

/**
 * AudioNode - base class for all audio nodes
 */
class AudioNode {
public:
    AudioNode(AudioContext* context);
    virtual ~AudioNode() = default;

    AudioContext* context() const { return context_; }

    virtual void connect(AudioNode* destination);
    virtual void disconnect();
    virtual void disconnect(AudioNode* destination);

    /**
     * True for a node that must see the summed mix rather than one voice at a time.
     *
     * The mixer pulls: it processes each active source through its own chain and adds the
     * result, so anything in that chain sees one voice. A compressor is the one node for which
     * that is the wrong input — its whole job is holding down cues that are each fine and add up
     * to too much — so it declares itself post-mix and becomes a sum boundary: a voice whose chain
     * reaches it stops there and contributes to its accumulator, and the node runs once per block
     * on everything that arrived, with its own downstream chain after it.
     */
    virtual bool postMix() const { return false; }

    // For audio processing
    virtual void process(float* output, size_t numFrames, int numChannels);

    /**
     * Take one voice's block into this sum boundary instead of processing it.
     *
     * The block is zeroed on the way in: it has left the forward walk, so whatever the mixer was
     * going to add from that buffer is now carried by this node's accumulator.
     */
    void accumulate(const float* input, size_t count);

    /**
     * Run this boundary once on what accumulated, forward it down its own chain, and add the
     * result to `output`. Leaves the accumulator zeroed for the next block.
     */
    void flushSum(float* output, size_t numFrames, int numChannels);

protected:
    AudioContext* context_;
    std::vector<AudioNode*> outputs_;
    /** Block-sized accumulator for a sum boundary. Written on the audio thread only. */
    std::vector<float> sum_;
};

/**
 * AudioDestinationNode - represents the final audio output
 */
class AudioDestinationNode : public AudioNode {
public:
    AudioDestinationNode(AudioContext* context);

    int maxChannelCount() const { return 2; }  // Stereo output

    /** Register a node the mixer must run once on the summed output. See `AudioNode::postMix`. */
    void addPostMix(AudioNode* node);
    void removePostMix(AudioNode* node);
    void clearPostMix();
    /** How many post-mix nodes are registered. For a contract proof, not a signal. */
    size_t postMixCount() const;
    /** The registered chain, in connect order. Read under `AudioContext::mixMutex`. */
    const std::vector<AudioNode*>& postMixNodes() const { return postMix_; }

    /** Analysers the mixer closes a block on after every voice. Under `AudioContext::mixMutex`. */
    void addAnalyser(AnalyserNode* node);
    void removeAnalyser(AnalyserNode* node);
    const std::vector<AnalyserNode*>& analysers() const { return analysers_; }

private:
    std::vector<AudioNode*> postMix_;
    std::vector<AnalyserNode*> analysers_;
};

/**
 * GainNode - adjusts audio volume
 */
class GainNode : public AudioNode {
public:
    GainNode(AudioContext* context);

    AudioParam& gain() { return gain_; }
    const AudioParam& gain() const { return gain_; }

    void process(float* output, size_t numFrames, int numChannels) override;

private:
    AudioParam gain_;
};

/**
 * PannerNode - bounded positional audio for Three.js PositionalAudio.
 *
 * The native host implements listener-relative stereo pan plus Web Audio's
 * inverse, linear, and exponential distance models. HRTF convolution and
 * directional cones remain outside this bounded mixer.
 */
class PannerNode : public AudioNode {
public:
    explicit PannerNode(AudioContext* context);

    void setPosition(float x, float y, float z);
    void setRefDistance(float value);
    void setMaxDistance(float value);
    void setRolloffFactor(float value);
    bool setDistanceModel(const std::string& value);

    void process(float* output, size_t numFrames, int numChannels) override;

private:
    enum class DistanceModel { Inverse, Linear, Exponential };

    std::atomic<float> x_{0.0f};
    std::atomic<float> y_{0.0f};
    std::atomic<float> z_{0.0f};
    std::atomic<float> refDistance_{1.0f};
    std::atomic<float> maxDistance_{10000.0f};
    std::atomic<float> rolloffFactor_{1.0f};
    std::atomic<DistanceModel> distanceModel_{DistanceModel::Inverse};
};

/**
 * BiquadFilterNode - the low-pass @threenative/core's AudioBus builds for `lowpassHz`.
 *
 * Only `lowpass` is implemented, and `setType` refuses the other Web Audio types rather than
 * accepting a type it does not honour: a cue that asked for a high-pass and got an unfiltered
 * signal is quieter about being wrong than one that is told. The coefficients are RBJ, computed
 * once per block from `frequency` and `Q`.
 */
class BiquadFilterNode : public AudioNode {
public:
    explicit BiquadFilterNode(AudioContext* context);

    bool setType(const std::string& value);
    std::string type() const;

    AudioParam& frequency() { return frequency_; }
    const AudioParam& frequency() const { return frequency_; }
    AudioParam& q() { return q_; }
    const AudioParam& q() const { return q_; }
    /** The lift of a shelf, in dB. A low-pass does not read it. */
    AudioParam& gain() { return gain_; }
    const AudioParam& gain() const { return gain_; }

    void process(float* output, size_t numFrames, int numChannels) override;

private:
    AudioParam frequency_{350.0f};
    AudioParam q_{1.0f};
    AudioParam gain_{0.0f};
    enum class Type { Lowpass, Lowshelf, Highshelf };
    /** Written by the game, read by the audio thread. */
    std::atomic<Type> type_{Type::Lowpass};
    /** Per-channel biquad delay line: x1, x2, y1, y2. Two channels is the whole output. */
    std::vector<std::array<float, 4>> state_;
};

/**
 * DynamicsCompressorNode - bus-level dynamics for `AudioBus`'s `compressor` option.
 *
 * A standard feed-forward compressor: an envelope follower over the peak of the block, a soft
 * knee around `threshold`, and the resulting gain reduction smoothed by `attack` and `release`.
 * It runs on the bus sum, which is what makes it a bus compressor rather than a per-voice one.
 */
class DynamicsCompressorNode : public AudioNode {
public:
    explicit DynamicsCompressorNode(AudioContext* context);

    AudioParam& threshold() { return threshold_; }
    const AudioParam& threshold() const { return threshold_; }
    AudioParam& knee() { return knee_; }
    const AudioParam& knee() const { return knee_; }
    AudioParam& ratio() { return ratio_; }
    const AudioParam& ratio() const { return ratio_; }
    AudioParam& attack() { return attack_; }
    const AudioParam& attack() const { return attack_; }
    AudioParam& release() { return release_; }
    const AudioParam& release() const { return release_; }

    bool postMix() const override { return true; }

    /** Current gain reduction in dB, negative or zero. Read back by a mix check. */
    float reduction() const { return reduction_.load(std::memory_order_relaxed); }

    void process(float* output, size_t numFrames, int numChannels) override;

private:
    AudioParam threshold_{-24.0f};
    AudioParam knee_{30.0f};
    AudioParam ratio_{12.0f};
    AudioParam attack_{0.003f};
    AudioParam release_{0.25f};
    /**
     * The smoothed reduction in dB, carried between blocks.
     *
     * It has to be: the mixer hands the node one block at a time, and an envelope restarted at
     * unity every block pumps audibly on a 3 ms attack — once every ~11 ms at 44.1 kHz.
     */
    std::atomic<float> reduction_{0.0f};
};

/**
 * AnalyserNode - observes what is connected into it, for `getFloatFrequencyData` and
 * `getFloatTimeDomainData`.
 *
 * The mixer walks one voice at a time, so `process` sums each voice's block into a per-block
 * accumulator, and the mixer closes the block once every voice (and post-mix sum) has run:
 * `commitBlock` appends the mono sum to a history ring. Silence therefore advances the history
 * too, which a paused or stopped stream needs: an analyser that only moved when a voice reached it
 * would keep reporting the last tone it heard. The ring and accumulator are allocated here, so the
 * audio thread allocates nothing. The transform runs on the caller's thread, under the mix lock
 * only for the copy: Blackman window, |X[k]| / N, Web Audio's smoothing, then dB.
 */
class AnalyserNode : public AudioNode {
public:
    static constexpr size_t kMaxFftSize = 32768;
    static constexpr size_t kMaxBlockFrames = 4096;

    explicit AnalyserNode(AudioContext* context);
    ~AnalyserNode() override;

    /** A power of two in [32, 32768], as Web Audio requires; false (unchanged) otherwise. */
    bool setFftSize(size_t size);
    size_t fftSize() const { return fftSize_.load(std::memory_order_relaxed); }
    void setSmoothingTimeConstant(double value);
    double smoothingTimeConstant() const { return smoothing_.load(std::memory_order_relaxed); }

    void process(float* output, size_t numFrames, int numChannels) override;
    /** Audio thread, under the mix lock: append this block's sum to the history. */
    void commitBlock(size_t numFrames);

    void getFloatTimeDomainData(float* out, size_t count);
    void getFloatFrequencyData(float* out, size_t count);

private:
    /** The newest `count` history samples, oldest first, copied under the mix lock. */
    void readHistory(float* out, size_t count);

    std::atomic<size_t> fftSize_{2048};
    std::atomic<double> smoothing_{0.8};
    std::vector<float> block_;
    std::vector<float> history_;
    size_t write_ = 0;
    std::vector<float> smoothed_;
};

/**
 * AudioBufferSourceNode - plays an AudioBuffer
 */
class AudioBufferSourceNode : public AudioNode {
public:
    AudioBufferSourceNode(AudioContext* context);
    ~AudioBufferSourceNode();

    void setBuffer(std::shared_ptr<AudioBuffer> buffer);
    std::shared_ptr<AudioBuffer> buffer() const { return buffer_; }

    bool loop() const { return loop_; }
    void setLoop(bool loop) { loop_ = loop; }

    double loopStart() const { return loopStart_; }
    void setLoopStart(double time) { loopStart_ = time; }

    double loopEnd() const { return loopEnd_; }
    void setLoopEnd(double time) { loopEnd_ = time; }

    // Positive, source-frame steps per output frame. The default remains sample-exact.
    void setPlaybackRate(double rate) { playbackRate_.setValue(static_cast<float>(rate)); }
    AudioParam& playbackRate() { return playbackRate_; }

    // Playback control
    void start(double when = 0, double offset = 0, double duration = -1);
    void stop(double when = 0);

    bool isPlaying() const { return isPlaying_.load(std::memory_order_acquire); }
    bool takeEndedEvent() { return endedPending_.exchange(false, std::memory_order_acq_rel); }

    void process(float* output, size_t numFrames, int numChannels) override;

private:
    std::shared_ptr<AudioBuffer> buffer_;
    bool loop_ = false;
    double loopStart_ = 0;
    double loopEnd_ = 0;
    std::atomic<bool> isPlaying_{false};
    std::atomic<bool> endedPending_{false};
    /** Read head in buffer frames; fractional when the buffer rate differs from the context's. */
    double playbackPosition_ = 0;
    AudioParam playbackRate_{1.0f};
    double startTime_ = 0;
    std::atomic<double> stopTime_{-1};
    double offsetTime_ = 0;
    double durationTime_ = -1;
};

/**
 * AudioContext - main interface for Web Audio API
 */
class AudioContext {
public:
    AudioContext();
    ~AudioContext();

    // State
    enum class State { Suspended, Running, Closed };
    State state() const {
        std::lock_guard<std::mutex> lock(lifecycleMutex_);
        return state_;
    }

    // Properties
    float sampleRate() const { return sampleRate_; }
    double currentTime() const;
    AudioDestinationNode* destination() { return destination_.get(); }

    // Factory methods
    std::shared_ptr<AudioBuffer> createBuffer(int numberOfChannels, size_t length, float sampleRate);
    std::unique_ptr<AudioBufferSourceNode> createBufferSource();
    std::unique_ptr<GainNode> createGain();
    std::unique_ptr<PannerNode> createPanner();
    std::unique_ptr<BiquadFilterNode> createBiquadFilter();
    std::unique_ptr<DynamicsCompressorNode> createDynamicsCompressor();
    std::unique_ptr<AnalyserNode> createAnalyser();

    void setListenerPosition(float x, float y, float z);
    void setListenerOrientation(float forwardX, float forwardY, float forwardZ,
                                float upX, float upY, float upZ);
    AudioVector3 listenerPosition() const;
    AudioVector3 listenerRight() const;

    /** Whether the output is open. On Linux it opens a moment after the context exists. */
    bool hasOutput() const;

    // Lifecycle
    void resume();
    void suspend();
    void close();

    /**
     * Suspend/resume driven by the host's application lifecycle rather than by the game.
     * Tracked separately so that resuming from the background never un-suspends a context the
     * game itself had chosen to suspend.
     */
    void suspendForHost();
    void resumeForHost();
    bool hostSuspended() const {
        std::lock_guard<std::mutex> lock(lifecycleMutex_);
        return hostSuspended_;
    }

    // Internal: register/unregister active source nodes
    void registerSource(AudioBufferSourceNode* source);
    void unregisterSource(AudioBufferSourceNode* source);
    /** Takes every node of the graph from the mixer, so the nodes can be freed while the output still runs. */
    void detachSources();

    /**
     * Mix one block: every playing voice through its chain, the post-mix sums, then the clamp.
     *
     * The body of `audioCallback`, public because the mixer is the thing a routing claim is about
     * and a test has to be able to render a block through it to prove one.
     */
    void renderBlock(float* output, int numFrames);

    /**
     * Guards the post-mix chain against the audio thread.
     *
     * The destination registers a post-mix node from `connect`, which is a JavaScript thread, and
     * runs the chain from `audioCallback`, which is SDL's. The vector they share is not atomic,
     * so both take this.
     */
    std::mutex& mixMutex() { return mixMutex_; }

private:
    void audioCallback(float* output, int numFrames);
    static void sdlAudioCallback(void* userdata, SDL_AudioStream* stream, int additionalAmount, int totalAmount);
    void resumeLocked();
    void suspendLocked();
    void closeLocked();

    mutable std::mutex lifecycleMutex_;
    State state_ = State::Suspended;
    bool hostSuspended_ = false;
    float sampleRate_ = 44100.0f;
    uint64_t startTime_ = 0;
    std::atomic<uint64_t> sampleCount_{0};

    std::unique_ptr<AudioDestinationNode> destination_;
    std::vector<AudioBufferSourceNode*> activeSources_;
    std::mutex sourcesMutex_;
    std::mutex mixMutex_;
    std::array<float, 8192> sourceBuffer_{};
    std::array<float, 8192> callbackBuffer_{};

    std::atomic<float> listenerX_{0.0f};
    std::atomic<float> listenerY_{0.0f};
    std::atomic<float> listenerZ_{0.0f};
    std::atomic<float> listenerForwardX_{0.0f};
    std::atomic<float> listenerForwardY_{0.0f};
    std::atomic<float> listenerForwardZ_{-1.0f};
    std::atomic<float> listenerUpX_{0.0f};
    std::atomic<float> listenerUpY_{1.0f};
    std::atomic<float> listenerUpZ_{0.0f};

    // SDL audio
    class Output;
    std::shared_ptr<Output> output_;
    std::atomic<bool> shuttingDown_{false};
};

/**
 * Every live AudioContext, so the host can suspend them when the app is backgrounded.
 *
 * `suspend()` and `resume()` existed but were reachable only from JavaScript, and a backgrounded
 * app's JavaScript is exactly what stops running — so nothing ever called them and audio kept
 * playing with the screen off. Each context registers itself on construction.
 */
void suspendAllContexts();
void resumeAllContexts();

/** How many contexts are registered. For proofs, and for the resume marker. */
size_t liveContextCount();

/**
 * Incremental Ogg Vorbis decoding, one packet at a time, for the WebCodecs `AudioDecoder` shim.
 *
 * stb_vorbis's pushdata API reads Ogg pages, not packets, so each packet is wrapped in a page of
 * its own (with an unknown granule, so stb trims nothing: the caller owns end trimming, as
 * WebCodecs callers do). The decoder holds one Vorbis setup; nothing here is shared or global.
 */
class VorbisStreamDecoder {
public:
    VorbisStreamDecoder() = default;
    ~VorbisStreamDecoder();
    VorbisStreamDecoder(const VorbisStreamDecoder&) = delete;
    VorbisStreamDecoder& operator=(const VorbisStreamDecoder&) = delete;

    /**
     * Configure from a WebCodecs Vorbis description: Xiph-laced identification, comment and setup
     * headers. False with `error` set on a malformed description.
     */
    bool open(const uint8_t* description, size_t length, std::string& error);
    /**
     * Decode one packet into planar float (`channels` planes of `frames` samples each). A packet
     * that completes no audio (the first, which only primes the overlap) yields zero frames.
     */
    bool decode(const uint8_t* packet, size_t length, std::vector<float>& planar, int& frames,
                std::string& error);
    int channels() const { return channels_; }
    int sampleRate() const { return sampleRate_; }

private:
    void* vorbis_ = nullptr;
    int channels_ = 0;
    int sampleRate_ = 0;
    uint32_t sequence_ = 0;
    std::vector<uint8_t> page_;
};

/**
 * Wrap one packet in an Ogg page (single packet, CRC filled), the form stb_vorbis's pushdata API
 * reads. `flags` are the page header flags; the granule is left unknown. Exposed for the test.
 */
void wrapOggPacket(const uint8_t* packet, size_t length, uint32_t sequence, uint8_t flags,
                   std::vector<uint8_t>& page);

/**
 * Decode audio file data (WAV, MP3, OGG, etc.)
 * Returns nullptr on failure.
 */
std::shared_ptr<AudioBuffer> decodeAudioFile(const uint8_t* data, size_t length, float targetSampleRate);

}  // namespace audio
}  // namespace mystral
