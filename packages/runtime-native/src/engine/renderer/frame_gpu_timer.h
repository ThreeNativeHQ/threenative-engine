#pragma once

#include <webgpu/webgpu.h>
#include "engine/foundation/flags.h"
#include "mystral/webgpu_compat.h"
#ifdef __EMSCRIPTEN__
#include <emscripten/console.h>
#endif
#include <atomic>
#include <memory>
#include <string>
#include <cstdint>
#include <cstdlib>
#include <vector>

namespace tn::engine {

// A timed pass sums into one segment of the frame: 0 the sun's shadow passes, 1 the scene pass, 2 other passes
// (offscreen, compute, post, TRAA), 3 the output pass, 4 the screen-space gather (post passes labelled
// `kStageScreenSpaceGi`), 5 the spot and point lights' shadow passes (PRD-650).
inline constexpr size_t kGpuSegments = 6;
inline constexpr uint8_t kGpuGiSegment = 4;
inline constexpr uint8_t kGpuLampShadowSegment = 5;

// One query stream shared by a renderer and its offscreen siblings, across all their encoders.
struct FrameGpuTimer {
    static constexpr uint32_t maxPasses = 2048;
    struct PassInfo {
        const char* name;
        uint32_t width, height;
        // The draws the pass encodes, where the caller knows them when the pass begins (the transparent draws' own
        // pass, whose plan is fixed by then). 0 means "not counted here", never "drew nothing". Spelled out because a
        // default member initializer is not available inside this class's own default arguments.
        uint32_t draws;
    };
    WGPUQuerySet queries = nullptr;
    bool enabled = false, failed = false, trace = false;
    std::atomic<bool> pending{false};
    std::vector<uint8_t> segments;
    std::vector<PassInfo> passes;
    WGPUDevice device = nullptr;  // set only when the device has timestamp-query
    // Replaced by a test that counts creations without a GPU.
    WGPUQuerySet (*createQuerySet)(WGPUDevice, const WGPUQuerySetDescriptor*) = wgpuDeviceCreateQuerySet;
    // PRD-968: a device may refuse the query set ("Cannot allocate sample buffer", Chrome on macOS). On the web the
    // refusal arrives later, from the error scope: until it reports success the timer stays inactive.
    enum Allocation : int { Allocating, Ready, Refused };
    std::shared_ptr<std::atomic<int>> allocation = std::make_shared<std::atomic<int>>(Ready);

    FrameGpuTimer() = default;  // No device, no queries: the stream's bookkeeping alone (its test).
    explicit FrameGpuTimer(WGPUDevice device) {
        const char* passes = flags::read<flags::GpuPasses>();
        trace = passes && passes[0] == '1' && passes[1] == '\0';
        if (wgpuDeviceHasFeature(device, WGPUFeatureName_TimestampQuery)) this->device = device;
    }
    ~FrameGpuTimer() { if (queries) wgpuQuerySetRelease(queries); }

    // The query set is created by the first enable, never by a device that is not timed (PRD-968).
    void enable(bool on) {
        enabled = on;
        if (!on || queries || !device || *allocation == Refused) return;
        WGPUQuerySetDescriptor desc{};
        desc.type = WGPUQueryType_Timestamp;
        desc.count = maxPasses * 2;
#ifdef __EMSCRIPTEN__
        // An uncaptured device error ends the web host (web_host.cpp): optional instrumentation must not.
        *allocation = Allocating;
        for (auto filter : {WGPUErrorFilter_OutOfMemory, WGPUErrorFilter_Validation, WGPUErrorFilter_Internal})
            wgpuDevicePushErrorScope(device, filter);
        queries = createQuerySet(device, &desc);
        for (int scope = 0; scope < 3; ++scope) {
            WGPUPopErrorScopeCallbackInfo callback = {};
            callback.mode = WGPUCallbackMode_AllowProcessEvents;
            callback.userdata1 = new std::shared_ptr<std::atomic<int>>(allocation);
            callback.userdata2 = reinterpret_cast<void*>(intptr_t(scope == 2));
            callback.callback = [](WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message,
                                   void* data, void* last) {
                std::unique_ptr<std::shared_ptr<std::atomic<int>>> state(static_cast<std::shared_ptr<std::atomic<int>>*>(data));
                if (status != WGPUPopErrorScopeStatus_Success || type != WGPUErrorType_NoError) {
                    if ((*state)->exchange(Refused) != Refused) {
                        std::string text = message.data ? std::string(message.data, message.length == WGPU_STRLEN
                            ? std::char_traits<char>::length(message.data) : message.length) : "no message";
                        emscripten_console_warn(("TN_GPU_TIMER_REFUSED: the device refused the timestamp query set, "
                            "so GPU timing stays off: " + text).c_str());
                    }
                } else if (last) {
                    int allocating = Allocating;
                    (*state)->compare_exchange_strong(allocating, Ready);
                }
            };
            wgpuDevicePopErrorScope(device, callback);
        }
#else
        queries = createQuerySet(device, &desc);
#endif
    }
    // The device has timestamp-query and has not refused the set: what a caller may be told before the first enable.
    bool supported() const { return device && *allocation != Refused; }
    // A refused set is released on the next look, so `queries == nullptr` again means untimed.
    bool available() {
        if (queries && *allocation == Refused) {
            wgpuQuerySetRelease(queries);
            queries = nullptr;
        }
        return queries && *allocation == Ready;
    }
    bool active() { return available() && enabled && !pending; }

    bool measurePass() {
        if (!available() || !enabled) return false;
        if (pending) failed = true;  // A partially observed frame is not a complete sample.
        return !pending && !failed;
    }

    // False when the stream is full: the pass runs untimed and the sample is refused, never a thrown
    // frame. Passes outside a frame (texture mips, compute dispatches) fill segments until the next
    // owner frame clears them, so a burst larger than maxPasses must not poison every later render.
    template<class Writes> bool attach(Writes& writes, uint8_t segment, PassInfo info = {"other", 0, 0, 0}) {
        if (segments.size() >= maxPasses) {
            failed = true;  // Refuse the entire sample rather than silently dropping a pass.
            return false;
        }
        writes.querySet = queries;
        writes.beginningOfPassWriteIndex = uint32_t(segments.size()) * 2;
        writes.endOfPassWriteIndex = writes.beginningOfPassWriteIndex + 1;
        segments.push_back(segment);
        if (trace) passes.push_back(info);
        return true;
    }

    // Encoder scopes are thread-local: planning and encoding may run on different threads.
    inline static thread_local FrameGpuTimer* current = nullptr;
    struct Scope {
        FrameGpuTimer* previous;
        explicit Scope(FrameGpuTimer* timer) : previous(current) { current = timer; }
        ~Scope() { current = previous; }
    };
};

inline WGPURenderPassEncoder beginTimedRenderPass(WGPUCommandEncoder encoder,
    const WGPURenderPassDescriptor* descriptor, uint8_t segment = 2,
    FrameGpuTimer::PassInfo info = {"other", 0, 0, 0}) {
    auto desc = *descriptor;
    WGPURenderPassTimestampWrites_Compat writes{};
    if (auto* timer = FrameGpuTimer::current; timer && timer->measurePass()) {
        if (timer->attach(writes, segment, info)) desc.timestampWrites = &writes;
    }
    return wgpuCommandEncoderBeginRenderPass(encoder, &desc);
}

inline WGPUComputePassEncoder beginTimedComputePass(WGPUCommandEncoder encoder,
    const WGPUComputePassDescriptor* descriptor,
    FrameGpuTimer::PassInfo info = {"compute", 0, 0, 0}) {
    auto desc = *descriptor;
    WGPUComputePassTimestampWrites_Compat writes{};
    if (auto* timer = FrameGpuTimer::current; timer && timer->measurePass()) {
        if (timer->attach(writes, 2, info)) desc.timestampWrites = &writes;
    }
    return wgpuCommandEncoderBeginComputePass(encoder, &desc);
}

}  // namespace tn::engine
