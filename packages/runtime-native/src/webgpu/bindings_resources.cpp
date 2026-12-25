/** WebGPU buffer, texture, view, and sampler resources. */

#include "bindings_frame_stream.h"
#include "bindings_handler_helpers.h"
#include "bindings_resources.h"
#include "bindings_state.h"
#include "surface_texture_transaction.h"
#include "mystral/stall_budget.h"
#include "mystral/webgpu/bindings.h"
#include "mystral/webgpu/checked_handle.h"
#include "mystral/webgpu/wrapper_factories.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstring>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>
#include <utility>
#include <thread>
#include <vector>

#if defined(MYSTRAL_WEBGPU_WGPU) || defined(MYSTRAL_WEBGPU_DAWN)
#include <webgpu/webgpu.h>

#if defined(MYSTRAL_WEBGPU_WGPU)
#if __has_include(<webgpu/wgpu.h>)
#include <webgpu/wgpu.h>
#else
#include <wgpu/wgpu.h>
#endif
#endif
#include "mystral/webgpu_compat.h"
#endif

namespace mystral {
namespace webgpu {
#if defined(MYSTRAL_WEBGPU_WGPU) || defined(MYSTRAL_WEBGPU_DAWN)

// GPU texture accounting. Nothing in this runtime has ever reported how much texture memory a
// game holds, so "the process is using 1.6 GB" has never had an answer inside the engine — it had
// to be inferred from `dumpsys meminfo` and guesswork. Every texture this binding creates is
// measured here and reported beside the present tick, keyed by dimensions and format so a
// full-screen render target is distinguishable from an author's 1024x1024 albedo map.
/**
 * Bytes per texel for the formats this runtime actually creates.
 *
 * Deliberately keyed on the WebGPU format *string* rather than the enum: `createTexture` already
 * holds the string, the set is small, and an unknown format reports 4 rather than inventing a
 * number that would make the total silently wrong. Compressed formats are block-based and report
 * their per-texel average.
 */
static double textureBytesPerTexel(const std::string& format) {
    if (format.rfind("bc", 0) == 0 || format.rfind("etc2", 0) == 0 || format.rfind("astc", 0) == 0 ||
        format.rfind("eac", 0) == 0) {
        // ETC2/BC1-class formats are 0.5 bytes/texel; BC3/BC7/ASTC-4x4-class are 1.0. The suffix
        // that distinguishes them is the block size, so read it rather than assume.
        if (format.find("rgba8unorm") != std::string::npos || format.find("bc3") != std::string::npos ||
            format.find("bc7") != std::string::npos || format.find("astc-4x4") != std::string::npos)
            return 1.0;
        return 0.5;
    }
    if (format.find("32float") != std::string::npos || format.find("32uint") != std::string::npos ||
        format.find("32sint") != std::string::npos) {
        if (format.rfind("rgba", 0) == 0) return 16.0;
        if (format.rfind("rg", 0) == 0) return 8.0;
        return 4.0;
    }
    if (format.find("16float") != std::string::npos || format.find("16uint") != std::string::npos ||
        format.find("16sint") != std::string::npos || format.find("16unorm") != std::string::npos) {
        if (format.rfind("rgba", 0) == 0) return 8.0;
        if (format.rfind("rg", 0) == 0) return 4.0;
        return 2.0;
    }
    if (format.rfind("depth32float", 0) == 0) return format.find("stencil") != std::string::npos ? 5.0 : 4.0;
    if (format.rfind("depth24", 0) == 0) return 4.0;
    if (format.rfind("depth16", 0) == 0) return 2.0;
    if (format.rfind("r8", 0) == 0) return 1.0;
    if (format.rfind("rg8", 0) == 0) return 2.0;
    if (format.rfind("rgb10a2", 0) != std::string::npos && format.rfind("rgb10a2", 0) == 0) return 4.0;
    if (format.rfind("rg11b10", 0) == 0) return 4.0;
    return 4.0;
}

/** Records one created texture. `mips` is the declared level count, never a guess. */
static void recordTextureCreated(BindingsState* state, uint32_t width, uint32_t height, uint32_t layers, uint32_t mips,
                                 uint32_t sampleCount, const std::string& format) {
    const double perTexel = textureBytesPerTexel(format);
    double texels = 0.0;
    for (uint32_t level = 0; level < (mips == 0 ? 1u : mips); level += 1) {
        const double w = std::max(1.0, std::floor(static_cast<double>(width) / std::pow(2.0, level)));
        const double h = std::max(1.0, std::floor(static_cast<double>(height) / std::pow(2.0, level)));
        texels += w * h;
    }
    const uint64_t bytes = static_cast<uint64_t>(
        texels * static_cast<double>(layers == 0 ? 1u : layers) *
        static_cast<double>(sampleCount == 0 ? 1u : sampleCount) * perTexel);
    state->profiling.textureBytesLive += bytes;
    state->profiling.textureBytesCreated += bytes;
    state->profiling.textureCountLive += 1;
    std::ostringstream key;
    key << width << "x" << height;
    if (layers > 1) key << "x" << layers;
    key << " " << format;
    if (mips > 1) key << " mips" << mips;
    if (sampleCount > 1) key << " msaa" << sampleCount;
    auto& bucket = state->profiling.textureBuckets[key.str()];
    bucket.first += 1;
    bucket.second += bytes;
}

// Buffer accounting, for the same reason as textures: a game's GPU footprint is textures plus
// buffers, and reporting only one half turns "the rest" into guesswork. Bucketed by usage bits so
// vertex/index geometry is distinguishable from per-object uniform churn.
/** Names the usage bits that matter for attribution; anything else reports its raw mask. */
static std::string bufferUsageLabel(uint32_t usage) {
    std::string label;
    if (usage & WGPUBufferUsage_Vertex) label += "vertex|";
    if (usage & WGPUBufferUsage_Index) label += "index|";
    if (usage & WGPUBufferUsage_Uniform) label += "uniform|";
    if (usage & WGPUBufferUsage_Storage) label += "storage|";
    if (usage & WGPUBufferUsage_Indirect) label += "indirect|";
    if (usage & WGPUBufferUsage_CopySrc) label += "copysrc|";
    if (usage & WGPUBufferUsage_CopyDst) label += "copydst|";
    if (usage & WGPUBufferUsage_MapRead) label += "mapread|";
    if (usage & WGPUBufferUsage_MapWrite) label += "mapwrite|";
    if (label.empty()) return "other";
    label.pop_back();
    return label;
}

static void recordBufferCreated(BindingsState* state, uint64_t size, uint32_t usage) {
    state->profiling.bufferBytesLive += size;
    state->profiling.bufferCountLive += 1;
    auto& bucket = state->profiling.bufferBuckets[bufferUsageLabel(usage)];
    bucket.first += 1;
    bucket.second += size;
}
static std::shared_ptr<BufferMapRequest> takeBufferMapRequest(void* userdata) {
    auto* holder = static_cast<std::shared_ptr<BufferMapRequest>*>(userdata);
    if (holder == nullptr) return {};
    auto request = std::move(*holder);
    delete holder;
    return request;
}

static void completeBufferMap(
    std::shared_ptr<BufferMapRequest> request,
    WGPUBufferMapAsyncStatus_Compat status,
    const char* message = nullptr,
    size_t messageLength = 0) {
    if (!request) return;
    {
        std::lock_guard<std::mutex> lock(request->waitMutex);
        request->status = status;
        if (message != nullptr && messageLength > 0) {
            request->errorMessage.assign(message, messageLength);
        }
        request->completed = true;
    }
}

#if WGPU_BUFFER_MAP_USES_CALLBACK_INFO
// Dawn buffer map callback (4 params). The callback never enters JavaScript; it only records the
// result in a request that `pollEvents()` settles on the game thread.
static void onBufferMapped(
    WGPUMapAsyncStatus status, WGPUStringView message, void* userdata1, void* /*userdata2*/) {
    const auto request = takeBufferMapRequest(userdata1);
    const size_t messageLength = message.length == WGPU_STRLEN
        ? (message.data == nullptr ? 0 : std::strlen(message.data))
        : message.length;
    completeBufferMap(request, status, message.data, messageLength);
}
#else
// wgpu-native buffer map callback (2 params).
static void onBufferMapped(WGPUBufferMapAsyncStatus status, void* userdata) {
    completeBufferMap(takeBufferMapRequest(userdata), status);
}
#endif

// A work-done signal is recorded the same way: it never enters JavaScript and never blocks the game thread.
static void completeQueueWait(void* userdata, WGPUQueueWorkDoneStatus status) {
    const bool done = status == WGPUQueueWorkDoneStatus_Success;
    const std::string error = done ? std::string()
        : "GPUQueue.onSubmittedWorkDone failed with native status " + std::to_string(static_cast<int>(status));
    completeBufferMap(takeBufferMapRequest(userdata),
        done ? WGPUBufferMapAsyncStatus_Success_Compat : WGPUBufferMapAsyncStatus_Unknown_Compat,
        error.data(), error.size());
}
#if defined(MYSTRAL_WEBGPU_DAWN)
static void onQueueWorkDone(WGPUQueueWorkDoneStatus status, WGPUStringView, void* userdata1, void*) {
    completeQueueWait(userdata1, status);
}
#elif defined(MYSTRAL_WEBGPU_WGPU_MODERN)
static void onQueueWorkDone(WGPUQueueWorkDoneStatus status, void* userdata1, void*) {
    completeQueueWait(userdata1, status);
}
#else
static void onQueueWorkDone(WGPUQueueWorkDoneStatus status, void* userdata) {
    completeQueueWait(userdata, status);
}
#endif

static js::JSValueHandle bufferMapSettler(BindingsState* state) {
    return state->engine->getGlobalProperty("__tnBufferMapSettle");
}

static void settleBufferMapPromise(
    BindingsState* state,
    js::JSValueHandle settle,
    const std::shared_ptr<BufferMapRequest>& request,
    bool success,
    const std::string& error) {
    js::JSValueGuard thisArg(*state->engine, state->engine->newUndefined());
    js::JSValueGuard id(
        *state->engine, state->engine->newNumber(static_cast<double>(request->requestId)));
    js::JSValueGuard result(*state->engine, state->engine->newBoolean(success));
    js::JSValueGuard message(
        *state->engine,
        success ? state->engine->newUndefined() : state->engine->newString(error.c_str()));
    js::JSValueGuard ignored(
        *state->engine,
        state->engine->call(settle, thisArg.get(), {id.get(), result.get(), message.get()}));
}

static js::JSValueHandle pendingBufferMapPromise(
    BindingsState* state, uint64_t requestId) {
    js::JSValueGuard pending(*state->engine, state->engine->getGlobalProperty("__tnBufferMapPending"));
    if (!pending || !state->engine->isFunction(pending.get())) {
        state->engine->throwException(
            "async buffer mapping is not installed (__tnBufferMapPending missing)");
        return state->engine->newUndefined();
    }
    js::JSValueGuard thisArg(*state->engine, state->engine->newUndefined());
    js::JSValueGuard id(
        *state->engine, state->engine->newNumber(static_cast<double>(requestId)));
    return state->engine->call(pending.get(), thisArg.get(), {id.get()});
}

static void pollBufferMapCallbacks(BindingsState* state) {
#if defined(MYSTRAL_WEBGPU_WGPU)
    if (state->device) wgpuDevicePoll(state->device, false, nullptr);
#else
    if (state->instance) wgpuInstanceProcessEvents(state->instance);
    if (state->device) wgpuDeviceTick(state->device);
#endif
}

static std::vector<std::shared_ptr<BufferMapRequest>> removeBufferMapRequests(
    BindingsState* state, uint64_t bufferId) {
    std::vector<std::shared_ptr<BufferMapRequest>> removed;
    std::lock_guard<std::mutex> lock(state->asyncBufferMaps.mutex);
    for (auto it = state->asyncBufferMaps.pending.begin();
         it != state->asyncBufferMaps.pending.end();) {
        if (it->second->bufferId != bufferId) {
            ++it;
            continue;
        }
        removed.push_back(it->second);
        it = state->asyncBufferMaps.pending.erase(it);
    }
    return removed;
}

static void rejectBufferMapRequests(
    BindingsState* state,
    const std::vector<std::shared_ptr<BufferMapRequest>>& requests,
    const char* error) {
    if (requests.empty() || state == nullptr || state->engine == nullptr) return;
    js::JSValueGuard settle(*state->engine, bufferMapSettler(state));
    if (!settle || !state->engine->isFunction(settle.get())) return;
    for (const auto& request : requests) {
        settleBufferMapPromise(state, settle.get(), request, false, error);
    }
}

static void startBufferMapRequest(const std::shared_ptr<BufferMapRequest>& request) {
    request->started = true;
#if WGPU_BUFFER_MAP_USES_CALLBACK_INFO
    WGPUBufferMapCallbackInfo info = {};
    info.mode = WGPUCallbackMode_AllowSpontaneous;
    info.callback = onBufferMapped;
    info.userdata1 = new std::shared_ptr<BufferMapRequest>(request);
    wgpuBufferMapAsync(request->buffer, request->mode, request->offset, request->size, info);
#else
    wgpuBufferMapAsync(request->buffer, request->mode, request->offset, request->size,
                      onBufferMapped, new std::shared_ptr<BufferMapRequest>(request));
#endif
}

void startDeferredBufferMaps(BindingsState* state) {
    std::vector<std::shared_ptr<BufferMapRequest>> requests;
    {
        std::lock_guard<std::mutex> lock(state->asyncBufferMaps.mutex);
        for (const auto& entry : state->asyncBufferMaps.pending)
            if (!entry.second->started) requests.push_back(entry.second);
    }
    for (const auto& request : requests) startBufferMapRequest(request);
}

bool hasUnstartedQueueWait(const BindingsState* state) {
    const auto& waits = state->asyncBufferMaps.queueWaits;
    return !waits.empty() && !waits.back()->started;
}

void startQueueWaits(BindingsState* state, uint64_t replayedOps) {
    for (const auto& request : state->asyncBufferMaps.queueWaits) {
        if (request->started) continue;
        if (request->afterOps > replayedOps) return;
        request->started = true;
        auto* holder = new std::shared_ptr<BufferMapRequest>(request);
#if WGPU_USES_CALLBACK_INFO_PATTERN
        WGPUQueueWorkDoneCallbackInfo info = {};
        info.mode = WGPUCallbackMode_AllowSpontaneous;
        info.callback = onQueueWorkDone;
        info.userdata1 = holder;
        (void)wgpuQueueOnSubmittedWorkDone(state->queue, info);
#else
        wgpuQueueOnSubmittedWorkDone(state->queue, onQueueWorkDone, holder);
#endif
    }
}

js::JSValueHandle queueWorkDonePromise(BindingsState* state) {
    auto& maps = state->asyncBufferMaps;
    if (maps.stopping)
        return state->engine->evalScriptWithResult(
            "Promise.reject(new Error('GPUQueue.onSubmittedWorkDone cancelled'))", "onSubmittedWorkDone-stopping");
    auto request = std::make_shared<BufferMapRequest>();
    request->requestId = maps.nextRequestId++;
    auto promise = pendingBufferMapPromise(state, request->requestId);
    if (!promise.ptr || state->engine->hasException()) return promise;
    uint64_t replayedOps = 0;
    if (const auto recorder = state->profiling.frameOpStreamDrain; recorder.ptr) {
        const auto read = [&](const char* name) {
            js::JSValueGuard value(*state->engine, state->engine->getProperty(recorder, name));
            return static_cast<uint64_t>(state->engine->toNumber(value.get()));
        };
        request->afterOps = read("queuedOps");
        replayedOps = read("drainedOps");
    }
    maps.queueWaits.push_back(std::move(request));
    startQueueWaits(state, replayedOps);
    return promise;
}

static void drainQueueWaits(BindingsState* state) {
    auto& waits = state->asyncBufferMaps.queueWaits;
    if (waits.empty()) return;
    // Asked for outside a frame: no end of frame replays the submitted work, so it goes now.
    if (hasUnstartedQueueWait(state) && !flushRecordedFrameOps(state)) return;
    js::JSValueGuard settle(*state->engine, bufferMapSettler(state));
    if (!settle || !state->engine->isFunction(settle.get())) return;
    pollBufferMapCallbacks(state);
    // In request order: a wait that is done stays behind an earlier one that is not.
    std::vector<std::shared_ptr<BufferMapRequest>> completed;
    while (!waits.empty()) {
        std::lock_guard<std::mutex> lock(waits.front()->waitMutex);
        if (!waits.front()->completed) break;
        completed.push_back(waits.front());
        waits.pop_front();
    }
    for (const auto& request : completed)
        settleBufferMapPromise(state, settle.get(), request,
            request->status == WGPUBufferMapAsyncStatus_Success_Compat, request->errorMessage);
}

void drainAsyncBufferMaps(BindingsState* state) {
    if (state == nullptr || state->engine == nullptr) return;
    drainQueueWaits(state);
    {
        std::lock_guard<std::mutex> lock(state->asyncBufferMaps.mutex);
        if (state->asyncBufferMaps.pending.empty()) return;
    }

    js::JSValueGuard settle(*state->engine, bufferMapSettler(state));
    if (!settle || !state->engine->isFunction(settle.get())) return;
    pollBufferMapCallbacks(state);

    std::vector<std::shared_ptr<BufferMapRequest>> completed;
    {
        std::lock_guard<std::mutex> lock(state->asyncBufferMaps.mutex);
        for (auto it = state->asyncBufferMaps.pending.begin();
             it != state->asyncBufferMaps.pending.end();) {
            std::lock_guard<std::mutex> requestLock(it->second->waitMutex);
            if (!it->second->completed) {
                ++it;
                continue;
            }
            completed.push_back(it->second);
            it = state->asyncBufferMaps.pending.erase(it);
        }
    }

    for (const auto& request : completed) {
        WGPUBufferMapAsyncStatus_Compat status;
        std::string error;
        {
            std::lock_guard<std::mutex> lock(request->waitMutex);
            status = request->status;
            error = request->errorMessage;
        }
        auto buffer = state->registries.bufferRegistry.find(request->bufferId);
        const bool success = status == WGPUBufferMapAsyncStatus_Success_Compat &&
                             buffer != state->registries.bufferRegistry.end();
        if (buffer != state->registries.bufferRegistry.end()) {
            buffer->second.mapPending = false;
            if (success) {
                buffer->second.isMapped = true;
                buffer->second.mapMode = request->mode;
            }
        }
        if (!success && error.empty()) error = "Buffer map failed";
        settleBufferMapPromise(state, settle.get(), request, success, error);
    }
}

void shutdownAsyncBufferMaps(BindingsState* state) {
    if (state == nullptr) return;
    std::vector<std::shared_ptr<BufferMapRequest>> pending;
    {
        std::lock_guard<std::mutex> lock(state->asyncBufferMaps.mutex);
        state->asyncBufferMaps.stopping = true;
        for (const auto& entry : state->asyncBufferMaps.pending) pending.push_back(entry.second);
        state->asyncBufferMaps.pending.clear();
    }
    rejectBufferMapRequests(state, pending, "Buffer map cancelled during shutdown");
    const std::vector<std::shared_ptr<BufferMapRequest>> waits(
        state->asyncBufferMaps.queueWaits.begin(), state->asyncBufferMaps.queueWaits.end());
    state->asyncBufferMaps.queueWaits.clear();
    rejectBufferMapRequests(state, waits, "GPUQueue.onSubmittedWorkDone cancelled during shutdown");
    for (const auto& request : pending) {
        auto buffer = state->registries.bufferRegistry.find(request->bufferId);
        if (buffer != state->registries.bufferRegistry.end()) {
            wgpuBufferUnmap(buffer->second.buffer);
            buffer->second.mapPending = false;
        }
    }
    // Deliver cancellation callbacks without waiting for GPU work. A late callback owns only
    // its shared request, never the bindings state or the JavaScript engine.
    pollBufferMapCallbacks(state);
}

// Every GPUTextureFormat name the pinned three.js can request (tests/texture-format-names.test.mjs
// diffs this table against three's WebGPUConstants.js). Both conversions read it, so a name maps
// both ways or not at all. Before, a name missing from either hand list became bgra8unorm: a wrong
// texture one way, and a compressed texture counted at 4 bytes per texel the other.
static const std::pair<const char*, WGPUTextureFormat> kTextureFormats[] = {
    {"r8unorm", WGPUTextureFormat_R8Unorm},
    {"r8snorm", WGPUTextureFormat_R8Snorm},
    {"r8uint", WGPUTextureFormat_R8Uint},
    {"r8sint", WGPUTextureFormat_R8Sint},
    {"r16uint", WGPUTextureFormat_R16Uint},
    {"r16sint", WGPUTextureFormat_R16Sint},
    {"r16float", WGPUTextureFormat_R16Float},
    {"rg8unorm", WGPUTextureFormat_RG8Unorm},
    {"rg8snorm", WGPUTextureFormat_RG8Snorm},
    {"rg8uint", WGPUTextureFormat_RG8Uint},
    {"rg8sint", WGPUTextureFormat_RG8Sint},
    {"r32uint", WGPUTextureFormat_R32Uint},
    {"r32sint", WGPUTextureFormat_R32Sint},
    {"r32float", WGPUTextureFormat_R32Float},
    {"rg16uint", WGPUTextureFormat_RG16Uint},
    {"rg16sint", WGPUTextureFormat_RG16Sint},
    {"rg16float", WGPUTextureFormat_RG16Float},
    {"rgba8unorm", WGPUTextureFormat_RGBA8Unorm},
    {"rgba8unorm-srgb", WGPUTextureFormat_RGBA8UnormSrgb},
    {"rgba8snorm", WGPUTextureFormat_RGBA8Snorm},
    {"rgba8uint", WGPUTextureFormat_RGBA8Uint},
    {"rgba8sint", WGPUTextureFormat_RGBA8Sint},
    {"bgra8unorm", WGPUTextureFormat_BGRA8Unorm},
    {"bgra8unorm-srgb", WGPUTextureFormat_BGRA8UnormSrgb},
    {"rgb9e5ufloat", WGPUTextureFormat_RGB9E5Ufloat},
    {"rgb10a2uint", WGPUTextureFormat_RGB10A2Uint},  // WebGPU core; not in three r187's list
    {"rgb10a2unorm", WGPUTextureFormat_RGB10A2Unorm},
    {"rg11b10ufloat", WGPUTextureFormat_RG11B10Ufloat},
    {"rg32uint", WGPUTextureFormat_RG32Uint},
    {"rg32sint", WGPUTextureFormat_RG32Sint},
    {"rg32float", WGPUTextureFormat_RG32Float},
    {"rgba16uint", WGPUTextureFormat_RGBA16Uint},
    {"rgba16sint", WGPUTextureFormat_RGBA16Sint},
    {"rgba16float", WGPUTextureFormat_RGBA16Float},
    {"rgba32uint", WGPUTextureFormat_RGBA32Uint},
    {"rgba32sint", WGPUTextureFormat_RGBA32Sint},
    {"rgba32float", WGPUTextureFormat_RGBA32Float},
    {"stencil8", WGPUTextureFormat_Stencil8},
    {"depth16unorm", WGPUTextureFormat_Depth16Unorm},
    {"depth24plus", WGPUTextureFormat_Depth24Plus},
    {"depth24plus-stencil8", WGPUTextureFormat_Depth24PlusStencil8},
    {"depth32float", WGPUTextureFormat_Depth32Float},
    {"depth32float-stencil8", WGPUTextureFormat_Depth32FloatStencil8},
    {"bc1-rgba-unorm", WGPUTextureFormat_BC1RGBAUnorm},
    {"bc1-rgba-unorm-srgb", WGPUTextureFormat_BC1RGBAUnormSrgb},
    {"bc2-rgba-unorm", WGPUTextureFormat_BC2RGBAUnorm},
    {"bc2-rgba-unorm-srgb", WGPUTextureFormat_BC2RGBAUnormSrgb},
    {"bc3-rgba-unorm", WGPUTextureFormat_BC3RGBAUnorm},
    {"bc3-rgba-unorm-srgb", WGPUTextureFormat_BC3RGBAUnormSrgb},
    {"bc4-r-unorm", WGPUTextureFormat_BC4RUnorm},
    {"bc4-r-snorm", WGPUTextureFormat_BC4RSnorm},
    {"bc5-rg-unorm", WGPUTextureFormat_BC5RGUnorm},
    {"bc5-rg-snorm", WGPUTextureFormat_BC5RGSnorm},
    {"bc6h-rgb-ufloat", WGPUTextureFormat_BC6HRGBUfloat},
    {"bc6h-rgb-float", WGPUTextureFormat_BC6HRGBFloat},
    {"bc7-rgba-unorm", WGPUTextureFormat_BC7RGBAUnorm},
    {"bc7-rgba-unorm-srgb", WGPUTextureFormat_BC7RGBAUnormSrgb},
    {"etc2-rgb8unorm", WGPUTextureFormat_ETC2RGB8Unorm},
    {"etc2-rgb8unorm-srgb", WGPUTextureFormat_ETC2RGB8UnormSrgb},
    {"etc2-rgb8a1unorm", WGPUTextureFormat_ETC2RGB8A1Unorm},
    {"etc2-rgb8a1unorm-srgb", WGPUTextureFormat_ETC2RGB8A1UnormSrgb},
    {"etc2-rgba8unorm", WGPUTextureFormat_ETC2RGBA8Unorm},
    {"etc2-rgba8unorm-srgb", WGPUTextureFormat_ETC2RGBA8UnormSrgb},
    {"eac-r11unorm", WGPUTextureFormat_EACR11Unorm},
    {"eac-r11snorm", WGPUTextureFormat_EACR11Snorm},
    {"eac-rg11unorm", WGPUTextureFormat_EACRG11Unorm},
    {"eac-rg11snorm", WGPUTextureFormat_EACRG11Snorm},
    {"astc-4x4-unorm", WGPUTextureFormat_ASTC4x4Unorm},
    {"astc-4x4-unorm-srgb", WGPUTextureFormat_ASTC4x4UnormSrgb},
    {"astc-5x4-unorm", WGPUTextureFormat_ASTC5x4Unorm},
    {"astc-5x4-unorm-srgb", WGPUTextureFormat_ASTC5x4UnormSrgb},
    {"astc-5x5-unorm", WGPUTextureFormat_ASTC5x5Unorm},
    {"astc-5x5-unorm-srgb", WGPUTextureFormat_ASTC5x5UnormSrgb},
    {"astc-6x5-unorm", WGPUTextureFormat_ASTC6x5Unorm},
    {"astc-6x5-unorm-srgb", WGPUTextureFormat_ASTC6x5UnormSrgb},
    {"astc-6x6-unorm", WGPUTextureFormat_ASTC6x6Unorm},
    {"astc-6x6-unorm-srgb", WGPUTextureFormat_ASTC6x6UnormSrgb},
    {"astc-8x5-unorm", WGPUTextureFormat_ASTC8x5Unorm},
    {"astc-8x5-unorm-srgb", WGPUTextureFormat_ASTC8x5UnormSrgb},
    {"astc-8x6-unorm", WGPUTextureFormat_ASTC8x6Unorm},
    {"astc-8x6-unorm-srgb", WGPUTextureFormat_ASTC8x6UnormSrgb},
    {"astc-8x8-unorm", WGPUTextureFormat_ASTC8x8Unorm},
    {"astc-8x8-unorm-srgb", WGPUTextureFormat_ASTC8x8UnormSrgb},
    {"astc-10x5-unorm", WGPUTextureFormat_ASTC10x5Unorm},
    {"astc-10x5-unorm-srgb", WGPUTextureFormat_ASTC10x5UnormSrgb},
    {"astc-10x6-unorm", WGPUTextureFormat_ASTC10x6Unorm},
    {"astc-10x6-unorm-srgb", WGPUTextureFormat_ASTC10x6UnormSrgb},
    {"astc-10x8-unorm", WGPUTextureFormat_ASTC10x8Unorm},
    {"astc-10x8-unorm-srgb", WGPUTextureFormat_ASTC10x8UnormSrgb},
    {"astc-10x10-unorm", WGPUTextureFormat_ASTC10x10Unorm},
    {"astc-10x10-unorm-srgb", WGPUTextureFormat_ASTC10x10UnormSrgb},
    {"astc-12x10-unorm", WGPUTextureFormat_ASTC12x10Unorm},
    {"astc-12x10-unorm-srgb", WGPUTextureFormat_ASTC12x10UnormSrgb},
    {"astc-12x12-unorm", WGPUTextureFormat_ASTC12x12Unorm},
    {"astc-12x12-unorm-srgb", WGPUTextureFormat_ASTC12x12UnormSrgb},
#if defined(MYSTRAL_WEBGPU_DAWN)
    // 16-bit normalized formats: Dawn only; wgpu-native's header has no enum for them.
    {"r16unorm", WGPUTextureFormat_R16Unorm},
    {"r16snorm", WGPUTextureFormat_R16Snorm},
    {"rg16unorm", WGPUTextureFormat_RG16Unorm},
    {"rg16snorm", WGPUTextureFormat_RG16Snorm},
    {"rgba16unorm", WGPUTextureFormat_RGBA16Unorm},
    {"rgba16snorm", WGPUTextureFormat_RGBA16Snorm},
#endif
};

/** Texture format enum to its WebGPU name; unknown formats read as "bgra8unorm". */
const char* formatToString(WGPUTextureFormat format) {
    for (const auto& entry : kTextureFormats) {
        if (entry.second == format) return entry.first;
    }
    return "bgra8unorm";
}

static uint64_t textureMetricBytes(const TextureInfo& info) {
    const double perTexel = textureBytesPerTexel(formatToString(info.format));
    double texels = 0.0;
    for (uint32_t level = 0; level < (info.mipLevelCount == 0 ? 1u : info.mipLevelCount);
         level += 1) {
        const double width = std::max(
            1.0, std::floor(static_cast<double>(info.width) / std::pow(2.0, level)));
        const double height = std::max(
            1.0, std::floor(static_cast<double>(info.height) / std::pow(2.0, level)));
        texels += width * height;
    }
    return static_cast<uint64_t>(
        texels * static_cast<double>(info.depthOrArrayLayers == 0 ? 1u : info.depthOrArrayLayers) *
        static_cast<double>(info.sampleCount == 0 ? 1u : info.sampleCount) * perTexel);
}

static std::string textureMetricBucket(const TextureInfo& info) {
    std::ostringstream key;
    key << info.width << "x" << info.height;
    if (info.depthOrArrayLayers > 1) key << "x" << info.depthOrArrayLayers;
    key << " " << formatToString(info.format);
    if (info.mipLevelCount > 1) key << " mips" << info.mipLevelCount;
    if (info.sampleCount > 1) key << " msaa" << info.sampleCount;
    return key.str();
}

static void recordTextureDestroyed(BindingsState* state, const TextureInfo& info) {
    if (!info.accounted) return;
    const uint64_t bytes = textureMetricBytes(info);
    state->profiling.textureBytesLive =
        state->profiling.textureBytesLive >= bytes ? state->profiling.textureBytesLive - bytes : 0;
    if (state->profiling.textureCountLive > 0)
        state->profiling.textureCountLive -= 1;
    const std::string bucketKey = textureMetricBucket(info);
    auto bucket = state->profiling.textureBuckets.find(bucketKey);
    if (bucket != state->profiling.textureBuckets.end()) {
        if (bucket->second.first > 0) bucket->second.first -= 1;
        bucket->second.second = bucket->second.second >= bytes
            ? bucket->second.second - bytes
            : 0;
        if (bucket->second.first == 0)
            state->profiling.textureBuckets.erase(bucket);
    }
}

static void recordBufferDestroyed(BindingsState* state, const BufferInfo& info) {
#if TN_ANDROID_JS_PROFILE
    state->registries.androidJsProfileBufferRegistry.erase(info.buffer);
#endif
    if (!info.accounted) return;
    state->profiling.bufferBytesLive =
        state->profiling.bufferBytesLive >= info.size ? state->profiling.bufferBytesLive - info.size : 0;
    if (state->profiling.bufferCountLive > 0)
        state->profiling.bufferCountLive -= 1;
    const std::string bucketKey = bufferUsageLabel(static_cast<uint32_t>(info.usage));
    auto bucket = state->profiling.bufferBuckets.find(bucketKey);
    if (bucket != state->profiling.bufferBuckets.end()) {
        if (bucket->second.first > 0) bucket->second.first -= 1;
        bucket->second.second = bucket->second.second >= info.size
            ? bucket->second.second - info.size
            : 0;
        if (bucket->second.first == 0)
            state->profiling.bufferBuckets.erase(bucket);
    }
}

void releaseTextureRegistryEntry(BindingsState* state, uint64_t textureId) {
    if (!state) return;
    const auto it = state->registries.textureRegistry.find(textureId);
    if (it == state->registries.textureRegistry.end())
        return;
    const TextureInfo info = it->second;
    state->registries.textureRegistry.erase(it);
    recordTextureDestroyed(state, info);
    if (state->presentation.currentSurfaceTextureId == textureId)
        state->presentation.currentSurfaceTextureId = 0;
    if (info.ownsTexture && info.texture) {
        wgpuTextureDestroy(info.texture);
        wgpuTextureRelease(info.texture);
    }
    if (state->registries.nextTextureId == textureId + 1)
        state->registries.nextTextureId = textureId;
}

static const TextureInfo* findTextureInfoByHandle(
    const BindingsState* state, WGPUTexture texture) {
    for (const auto& [textureId, info] : state->registries.textureRegistry) {
        (void)textureId;
        if (info.texture == texture) return &info;
    }
    return nullptr;
}

js::JSValueHandle acquireSurfaceTexture(
    BindingsState* state,
    const SurfaceTextureAcquire& acquire,
    const SurfaceTextureWrapper& wrap,
    const SurfaceTextureRelease& release) {
    const WGPUTexture previousCurrentTexture = state->presentation.currentTexture;
    const uint64_t previousSurfaceTextureId = state->presentation.currentSurfaceTextureId;
    const uint64_t previousNextTextureId = state->registries.nextTextureId;
    const int previousFrameCount = state->profiling.frameCount;
    WGPUTexture texture = state->presentation.currentTexture;
    uint64_t textureId = state->presentation.currentSurfaceTextureId;
    bool createdSurfaceTexture = false;
    if (!texture || textureId == 0) {
        texture = acquire(state);
        if (!texture) {
            state->engine->throwException("Failed to get current texture");
            return state->engine->newUndefined();
        }
        state->presentation.currentTexture = texture;
        if (state->profiling.frameCount++ < 3 && state->verboseLogging) {
            std::cout << "[Canvas] Got texture: " << texture << std::endl;
        }
        textureId = state->registries.nextTextureId++;
        TextureInfo textureInfo;
        textureInfo.texture = texture;
        textureInfo.format = state->presentation.surfaceFormat;
        textureInfo.width = state->presentation.canvasWidth;
        textureInfo.height = state->presentation.canvasHeight;
        textureInfo.ownsTexture = false;
        state->registries.textureRegistry[textureId] = textureInfo;
        state->presentation.currentSurfaceTextureId = textureId;
        createdSurfaceTexture = true;
    }

    const auto jsTexture =
        wrap(state, texture, textureId, state->presentation.canvasWidth, state->presentation.canvasHeight,
             formatToString(state->presentation.surfaceFormat), createdSurfaceTexture);
    if (createdSurfaceTexture && state->engine->isUndefined(jsTexture) &&
        state->engine->hasException()) {
        if (state->registries.textureRegistry.find(textureId) != state->registries.textureRegistry.end()) {
            releaseTextureRegistryEntry(state, textureId);
        }
        state->presentation.currentTexture = previousCurrentTexture;
        state->presentation.currentSurfaceTextureId = previousSurfaceTextureId;
        state->registries.nextTextureId = previousNextTextureId;
        state->profiling.frameCount = previousFrameCount;
        release(state, texture, previousCurrentTexture);
    }
    return jsTexture;
}

void releaseBufferRegistryEntry(BindingsState* state, uint64_t bufferId) {
    if (!state) return;
    const auto it = state->registries.bufferRegistry.find(bufferId);
    if (it == state->registries.bufferRegistry.end())
        return;
    const auto pendingMaps = removeBufferMapRequests(state, bufferId);
    if (it->second.mapPending) it->second.mapPending = false;
    rejectBufferMapRequests(state, pendingMaps, "Buffer was destroyed while mapping");
    const BufferInfo info = it->second;
    state->registries.bufferRegistry.erase(it);
    recordBufferDestroyed(state, info);
    if (info.buffer) {
        if (info.isMapped) wgpuBufferUnmap(info.buffer);
        wgpuBufferDestroy(info.buffer);
        wgpuBufferRelease(info.buffer);
    }
    if (state->registries.nextBufferId == bufferId + 1)
        state->registries.nextBufferId = bufferId;
}

/** WebGPU texture format name to its enum; unknown names warn and read as BGRA8Unorm. */
WGPUTextureFormat stringToFormat(const std::string& format) {
    for (const auto& entry : kTextureFormats) {
        if (format == entry.first) return entry.second;
    }
    if (!format.empty()) {
        std::cerr << "[WebGPU] Warning: Unrecognized format '" << format << "', defaulting to BGRA8Unorm" << std::endl;
    }
    return WGPUTextureFormat_BGRA8Unorm;
}

/**
 * Parse texture dimension string to enum
 */
static WGPUTextureDimension stringToTextureDimension(const std::string& dim) {
    if (dim == "1d") return WGPUTextureDimension_1D;
    if (dim == "2d") return WGPUTextureDimension_2D;
    if (dim == "3d") return WGPUTextureDimension_3D;
    return WGPUTextureDimension_2D;  // Default
}

/**
 * Parse texture view dimension string to enum
 */
WGPUTextureViewDimension stringToTextureViewDimension(const std::string& dim) {
    if (dim == "1d") return WGPUTextureViewDimension_1D;
    if (dim == "2d") return WGPUTextureViewDimension_2D;
    if (dim == "2d-array") return WGPUTextureViewDimension_2DArray;
    if (dim == "cube") return WGPUTextureViewDimension_Cube;
    if (dim == "cube-array") return WGPUTextureViewDimension_CubeArray;
    if (dim == "3d") return WGPUTextureViewDimension_3D;
    return WGPUTextureViewDimension_2D;  // Default
}

/**
 * Parse address mode string to enum
 */
static WGPUAddressMode stringToAddressMode(const std::string& mode) {
    if (mode == "clamp-to-edge") return WGPUAddressMode_ClampToEdge;
    if (mode == "repeat") return WGPUAddressMode_Repeat;
    if (mode == "mirror-repeat") return WGPUAddressMode_MirrorRepeat;
    return WGPUAddressMode_ClampToEdge;  // Default
}

/**
 * Parse filter mode string to enum
 */
static WGPUFilterMode stringToFilterMode(const std::string& mode) {
    if (mode == "nearest") return WGPUFilterMode_Nearest;
    if (mode == "linear") return WGPUFilterMode_Linear;
    return WGPUFilterMode_Nearest;  // Default
}

/**
 * Parse mipmap filter mode string to enum
 */
static WGPUMipmapFilterMode stringToMipmapFilterMode(const std::string& mode) {
    if (mode == "nearest") return WGPUMipmapFilterMode_Nearest;
    if (mode == "linear") return WGPUMipmapFilterMode_Linear;
    return WGPUMipmapFilterMode_Nearest;  // Default
}

/**
 * Parse compare function string to enum
 */
WGPUCompareFunction stringToCompareFunction(const std::string& func) {
    if (func == "never") return WGPUCompareFunction_Never;
    if (func == "less") return WGPUCompareFunction_Less;
    if (func == "equal") return WGPUCompareFunction_Equal;
    if (func == "less-equal") return WGPUCompareFunction_LessEqual;
    if (func == "greater") return WGPUCompareFunction_Greater;
    if (func == "not-equal") return WGPUCompareFunction_NotEqual;
    if (func == "greater-equal") return WGPUCompareFunction_GreaterEqual;
    if (func == "always") return WGPUCompareFunction_Always;
    return WGPUCompareFunction_Undefined;  // Default (no comparison)
}


js::JSValueHandle handleGpuDeviceCreateTextureView(BindingsState* state, BindingDestination bindingDestination, const std::vector<js::JSValueHandle>& args) {
                            if (args.empty()) {
                                state->engine->throwException("createTextureView requires a texture");
                                return state->engine->newUndefined();
                            }
                            auto textureHandle = args[0];
                            WGPUTexture texture = (WGPUTexture)state->engine->getPrivateData(textureHandle);
                            if (!texture) {
                                state->engine->throwException("createTextureView: invalid texture");
                                return state->engine->newUndefined();
                            }
                            const TextureInfo* textureInfo =
                                findTextureInfoByHandle(state, texture);
                            WGPUTextureFormat format =
                                textureInfo ? textureInfo->format : state->presentation.surfaceFormat;
                            WGPUTextureViewDescriptor viewDesc = {};
                            viewDesc.format = format;
                            viewDesc.dimension = WGPUTextureViewDimension_2D;
                            viewDesc.baseMipLevel = 0;
                            viewDesc.mipLevelCount = 1;
                            viewDesc.baseArrayLayer = 0;
                            viewDesc.arrayLayerCount = 1;
                            viewDesc.aspect = WGPUTextureAspect_All;
                            // Parse descriptor if provided
                            if (args.size() > 1 && !state->engine->isUndefined(args[1])) {
                                auto descriptor = args[1];
                                auto formatProp = state->engine->getProperty(descriptor, "format");
                                if (!state->engine->isUndefined(formatProp)) {
                                    viewDesc.format = stringToFormat(state->engine->toString(formatProp));
                                }
                                auto dimensionProp = state->engine->getProperty(descriptor, "dimension");
                                if (!state->engine->isUndefined(dimensionProp)) {
                                    viewDesc.dimension = stringToTextureViewDimension(state->engine->toString(dimensionProp));
                                }
                                auto baseMipLevel = state->engine->getProperty(descriptor, "baseMipLevel");
                                if (!state->engine->isUndefined(baseMipLevel)) {
                                    viewDesc.baseMipLevel = (uint32_t)state->engine->toNumber(baseMipLevel);
                                }
                                auto mipLevelCount = state->engine->getProperty(descriptor, "mipLevelCount");
                                if (!state->engine->isUndefined(mipLevelCount)) {
                                    viewDesc.mipLevelCount = (uint32_t)state->engine->toNumber(mipLevelCount);
                                }
                                auto baseArrayLayer = state->engine->getProperty(descriptor, "baseArrayLayer");
                                if (!state->engine->isUndefined(baseArrayLayer)) {
                                    viewDesc.baseArrayLayer = (uint32_t)state->engine->toNumber(baseArrayLayer);
                                }
                                auto arrayLayerCount = state->engine->getProperty(descriptor, "arrayLayerCount");
                                if (!state->engine->isUndefined(arrayLayerCount)) {
                                    uint32_t requested = (uint32_t)state->engine->toNumber(arrayLayerCount);
                                    // Clamp to 1 for surface textures (which only have 1 layer)
                                    // or use the native registry record for regular textures.
                                    uint32_t maxLayers = textureInfo &&
                                            textureInfo->depthOrArrayLayers > 0
                                        ? textureInfo->depthOrArrayLayers
                                        : 1;
                                    viewDesc.arrayLayerCount = std::min(requested, maxLayers - viewDesc.baseArrayLayer);
                                }
                                auto aspect = state->engine->getProperty(descriptor, "aspect");
                                if (!state->engine->isUndefined(aspect)) {
                                    std::string aspectStr = state->engine->toString(aspect);
                                    if (aspectStr == "all") viewDesc.aspect = WGPUTextureAspect_All;
                                    else if (aspectStr == "stencil-only") viewDesc.aspect = WGPUTextureAspect_StencilOnly;
                                    else if (aspectStr == "depth-only") viewDesc.aspect = WGPUTextureAspect_DepthOnly;
                                }
                            }
                            // Final validation: Fix arrayLayerCount based on view dimension
                            if (viewDesc.dimension == WGPUTextureViewDimension_3D ||
                                viewDesc.dimension == WGPUTextureViewDimension_1D) {
                                viewDesc.arrayLayerCount = 1;
                            } else if (viewDesc.dimension == WGPUTextureViewDimension_Cube) {
                                viewDesc.arrayLayerCount = 6;
                            }
                            WGPUTextureView view = wgpuTextureCreateView(texture, &viewDesc);
                            if (!requireHandle(state->engine, view, "device.createTextureView"))
                                return state->engine->newUndefined();
                            auto jsView = createNativeWrapper(state, "GPUTextureView", view);
                            const uint64_t viewId = state->registries.nextTextureViewId++;
                            state->registries.textureViewRegistry[viewId] = view;
                            state->engine->setProperty(jsView, "_textureViewId", state->engine->newNumber(viewId));
                            state->engine->setProperty(jsView, "_type", state->engine->newString("textureView"));
                            state->engine->registerRelease(jsView, [state, view, viewId]() {
                                state->registries.textureViewRegistry.erase(viewId);
                                wgpuTextureViewRelease(view);
                            });
                            if (state->verboseLogging) std::cout << "[WebGPU] Created texture view" << std::endl;
                            return jsView;
}

js::JSValueHandle handleGpuDeviceCreateSampler(BindingsState* state, BindingDestination bindingDestination, const std::vector<js::JSValueHandle>& args) {
                            WGPUSamplerDescriptor samplerDesc = {};
                            // Default values
                            samplerDesc.addressModeU = WGPUAddressMode_ClampToEdge;
                            samplerDesc.addressModeV = WGPUAddressMode_ClampToEdge;
                            samplerDesc.addressModeW = WGPUAddressMode_ClampToEdge;
                            samplerDesc.magFilter = WGPUFilterMode_Nearest;
                            samplerDesc.minFilter = WGPUFilterMode_Nearest;
                            samplerDesc.mipmapFilter = WGPUMipmapFilterMode_Nearest;
                            samplerDesc.lodMinClamp = 0.0f;
                            samplerDesc.lodMaxClamp = 32.0f;
                            samplerDesc.maxAnisotropy = 1;
                            if (!args.empty()) {
                                auto descriptor = args[0];
                                auto addressModeU = state->engine->getProperty(descriptor, "addressModeU");
                                if (!state->engine->isUndefined(addressModeU)) {
                                    samplerDesc.addressModeU = stringToAddressMode(state->engine->toString(addressModeU));
                                }
                                auto addressModeV = state->engine->getProperty(descriptor, "addressModeV");
                                if (!state->engine->isUndefined(addressModeV)) {
                                    samplerDesc.addressModeV = stringToAddressMode(state->engine->toString(addressModeV));
                                }
                                auto addressModeW = state->engine->getProperty(descriptor, "addressModeW");
                                if (!state->engine->isUndefined(addressModeW)) {
                                    samplerDesc.addressModeW = stringToAddressMode(state->engine->toString(addressModeW));
                                }
                                auto magFilter = state->engine->getProperty(descriptor, "magFilter");
                                if (!state->engine->isUndefined(magFilter)) {
                                    samplerDesc.magFilter = stringToFilterMode(state->engine->toString(magFilter));
                                }
                                auto minFilter = state->engine->getProperty(descriptor, "minFilter");
                                if (!state->engine->isUndefined(minFilter)) {
                                    samplerDesc.minFilter = stringToFilterMode(state->engine->toString(minFilter));
                                }
                                auto mipmapFilter = state->engine->getProperty(descriptor, "mipmapFilter");
                                if (!state->engine->isUndefined(mipmapFilter)) {
                                    samplerDesc.mipmapFilter = stringToMipmapFilterMode(state->engine->toString(mipmapFilter));
                                }
                                auto lodMinClamp = state->engine->getProperty(descriptor, "lodMinClamp");
                                if (!state->engine->isUndefined(lodMinClamp)) {
                                    samplerDesc.lodMinClamp = (float)state->engine->toNumber(lodMinClamp);
                                }
                                auto lodMaxClamp = state->engine->getProperty(descriptor, "lodMaxClamp");
                                if (!state->engine->isUndefined(lodMaxClamp)) {
                                    samplerDesc.lodMaxClamp = (float)state->engine->toNumber(lodMaxClamp);
                                }
                                auto compare = state->engine->getProperty(descriptor, "compare");
                                if (!state->engine->isUndefined(compare)) {
                                    samplerDesc.compare = stringToCompareFunction(state->engine->toString(compare));
                                }
                                auto maxAnisotropy = state->engine->getProperty(descriptor, "maxAnisotropy");
                                if (!state->engine->isUndefined(maxAnisotropy)) {
                                    samplerDesc.maxAnisotropy = (uint16_t)state->engine->toNumber(maxAnisotropy);
                                }
                            }
#if defined(MYSTRAL_WEBGPU_WGPU)
                            // wgpu-native's Vulkan backend returns zero when Three.js samples
                            // a one-level render target with its generic lodMaxClamp of 32.
                            // Samplers are created before they are paired with a texture view,
                            // so keep filtering intact and cap the backend's effective LOD range.
                            if (samplerDesc.lodMaxClamp > 1.0f) {
                                samplerDesc.lodMaxClamp = 1.0f;
                            }
#endif
                            if (samplerDesc.lodMinClamp > samplerDesc.lodMaxClamp) {
                                state->engine->throwException("Failed to create sampler");
                                return state->engine->newUndefined();
                            }
                            WGPUSampler sampler = wgpuDeviceCreateSampler(state->device, &samplerDesc);
                            if (!sampler) {
                                state->engine->throwException("Failed to create sampler");
                                return state->engine->newUndefined();
                            }
                            auto jsSampler = createNativeWrapper(state, "GPUSampler", sampler);
                            state->engine->setProperty(jsSampler, "_type", state->engine->newString("sampler"));
                            auto ownedResources = state->registries.ownedResources;
                            const uint64_t samplerId = ownedResources->trackSampler(sampler);
                            state->engine->registerRelease(jsSampler, [ownedResources, samplerId]() {
                                ownedResources->releaseSampler(samplerId);
                            });
                            if (state->verboseLogging) std::cout << "[WebGPU] Created sampler" << std::endl;
                            return jsSampler;
}

static js::JSValueHandle handleGpuTextureDestroy(
    BindingsState* state,
    uint64_t textureId,
    const std::vector<js::JSValueHandle>&) {
                                    releaseTextureRegistryEntry(state, textureId);
                                    return state->engine->newUndefined();
}

static js::JSValueHandle handleGpuTextureCreateView(BindingsState* state, uint64_t textureId, const std::vector<js::JSValueHandle>& args) {
                                    // Look up texture from registry using captured textureId
                                    auto it = state->registries.textureRegistry.find(textureId);
                                    if (it == state->registries.textureRegistry.end()) {
                                        std::cerr << "[WebGPU] createView: Texture " << textureId << " not found in registry" << std::endl;
                                        return state->engine->newUndefined();
                                    }
                                    WGPUTexture texture = it->second.texture;
                                    if (!texture) {
                                        std::cerr << "[WebGPU] createView: Texture " << textureId << " is null" << std::endl;
                                        return state->engine->newUndefined();
                                    }
                                    WGPUTextureViewDescriptor viewDesc = {};
                                    // Default values - use all mips and layers from the texture
                                    viewDesc.format = it->second.format;
                                    viewDesc.mipLevelCount = it->second.mipLevelCount > 0 ? it->second.mipLevelCount : 1;
                                    viewDesc.baseMipLevel = 0;
                                    viewDesc.baseArrayLayer = 0;
                                    viewDesc.aspect = WGPUTextureAspect_All;
                                    // Default dimension and arrayLayerCount based on texture dimension
                                    if (it->second.dimension == WGPUTextureDimension_3D) {
                                        // 3D textures: view as 3D, arrayLayerCount must be 1
                                        viewDesc.dimension = WGPUTextureViewDimension_3D;
                                        viewDesc.arrayLayerCount = 1;
                                    } else if (it->second.dimension == WGPUTextureDimension_1D) {
                                        // 1D textures
                                        viewDesc.dimension = WGPUTextureViewDimension_1D;
                                        viewDesc.arrayLayerCount = 1;
                                    } else {
                                        // 2D textures: use layers for 2D-array, 1 for regular 2D
                                        viewDesc.arrayLayerCount = it->second.depthOrArrayLayers > 0 ? it->second.depthOrArrayLayers : 1;
                                        viewDesc.dimension = it->second.depthOrArrayLayers > 1 ? WGPUTextureViewDimension_2DArray : WGPUTextureViewDimension_2D;
                                    }
                                    // Parse view descriptor if provided
                                    if (!args.empty() && !state->engine->isUndefined(args[0])) {
                                        auto descriptor = args[0];
                                        // format (optional, defaults to texture format)
                                        auto formatProp = state->engine->getProperty(descriptor, "format");
                                        if (!state->engine->isUndefined(formatProp)) {
                                            viewDesc.format = stringToFormat(state->engine->toString(formatProp));
                                        } else {
                                            viewDesc.format = it->second.format;
                                        }
                                        // dimension (optional)
                                        auto dimensionProp = state->engine->getProperty(descriptor, "dimension");
                                        if (!state->engine->isUndefined(dimensionProp)) {
                                            std::string dimStr = state->engine->toString(dimensionProp);
                                            if (dimStr == "1d") viewDesc.dimension = WGPUTextureViewDimension_1D;
                                            else if (dimStr == "2d") viewDesc.dimension = WGPUTextureViewDimension_2D;
                                            else if (dimStr == "2d-array") viewDesc.dimension = WGPUTextureViewDimension_2DArray;
                                            else if (dimStr == "cube") viewDesc.dimension = WGPUTextureViewDimension_Cube;
                                            else if (dimStr == "cube-array") viewDesc.dimension = WGPUTextureViewDimension_CubeArray;
                                            else if (dimStr == "3d") viewDesc.dimension = WGPUTextureViewDimension_3D;
                                        }
                                        // aspect (optional)
                                        auto aspectProp = state->engine->getProperty(descriptor, "aspect");
                                        if (!state->engine->isUndefined(aspectProp)) {
                                            std::string aspectStr = state->engine->toString(aspectProp);
                                            if (aspectStr == "all") viewDesc.aspect = WGPUTextureAspect_All;
                                            else if (aspectStr == "stencil-only") viewDesc.aspect = WGPUTextureAspect_StencilOnly;
                                            else if (aspectStr == "depth-only") viewDesc.aspect = WGPUTextureAspect_DepthOnly;
                                        }
                                        // baseMipLevel (optional)
                                        auto baseMipProp = state->engine->getProperty(descriptor, "baseMipLevel");
                                        if (!state->engine->isUndefined(baseMipProp)) {
                                            viewDesc.baseMipLevel = (uint32_t)state->engine->toNumber(baseMipProp);
                                        }
                                        // mipLevelCount (optional)
                                        auto mipCountProp = state->engine->getProperty(descriptor, "mipLevelCount");
                                        if (!state->engine->isUndefined(mipCountProp)) {
                                            viewDesc.mipLevelCount = (uint32_t)state->engine->toNumber(mipCountProp);
                                        }
                                        // baseArrayLayer (optional)
                                        auto baseLayerProp = state->engine->getProperty(descriptor, "baseArrayLayer");
                                        if (!state->engine->isUndefined(baseLayerProp)) {
                                            viewDesc.baseArrayLayer = (uint32_t)state->engine->toNumber(baseLayerProp);
                                        }
                                        // arrayLayerCount (optional)
                                        auto layerCountProp = state->engine->getProperty(descriptor, "arrayLayerCount");
                                        if (!state->engine->isUndefined(layerCountProp)) {
                                            uint32_t requested = (uint32_t)state->engine->toNumber(layerCountProp);
                                            uint32_t maxLayers = it->second.depthOrArrayLayers > 0 ? it->second.depthOrArrayLayers : 1;
                                            // Clamp to actual texture layer count
                                            viewDesc.arrayLayerCount = std::min(requested, maxLayers - viewDesc.baseArrayLayer);
                                        }
                                    }
                                    // else: defaults are already set above
                                    // Final validation: Fix arrayLayerCount based on view dimension
                                    if (viewDesc.dimension == WGPUTextureViewDimension_3D ||
                                        viewDesc.dimension == WGPUTextureViewDimension_1D) {
                                        // 3D/1D textures have no array layers
                                        viewDesc.arrayLayerCount = 1;
                                    } else if (viewDesc.dimension == WGPUTextureViewDimension_Cube) {
                                        // Cube requires exactly 6 layers (the 6 faces)
                                        viewDesc.arrayLayerCount = 6;
                                    } else if (viewDesc.dimension == WGPUTextureViewDimension_CubeArray) {
                                        // CubeArray must have multiple of 6 layers
                                        uint32_t maxLayers = it->second.depthOrArrayLayers > 0 ? it->second.depthOrArrayLayers : 6;
                                        viewDesc.arrayLayerCount = std::min(viewDesc.arrayLayerCount, maxLayers);
                                        // Round down to nearest multiple of 6
                                        viewDesc.arrayLayerCount = (viewDesc.arrayLayerCount / 6) * 6;
                                        if (viewDesc.arrayLayerCount < 6) viewDesc.arrayLayerCount = 6;
                                    }
                                    WGPUTextureView view = wgpuTextureCreateView(texture, &viewDesc);
                                    // PRD-207 routes the offscreen-canvas texture through the same wrapper, so
                                    // this one site is what main's `offscreenTexture.createView` guarded as well.
                                    if (!requireHandle(state->engine, view, "texture.createView",
                                                       "textureId=" + std::to_string(textureId)))
                                        return state->engine->newUndefined();
                                    auto jsView = createNativeWrapper(
                                        state, "GPUTextureView", view);
                                    const uint64_t viewId = state->registries.nextTextureViewId++;
                                    state->registries.textureViewRegistry[viewId] = view;
                                    state->engine->setProperty(jsView, "_textureViewId", state->engine->newNumber(viewId));
                                    state->engine->setProperty(jsView, "_type", state->engine->newString("textureView"));
                                    state->engine->registerRelease(jsView, [state, view, viewId]() {
                                        state->registries.textureViewRegistry.erase(viewId);
                                        wgpuTextureViewRelease(view);
                                    });
                                    return jsView;
}

js::JSValueHandle handleGpuDeviceCreateTexture(BindingsState* state, BindingDestination bindingDestination, const std::vector<js::JSValueHandle>& args) {
                            mystral::StallScope stall(mystral::StallSegment::TextureUpload);
                            if (args.empty()) {
                                state->engine->throwException("createTexture requires a descriptor");
                                return state->engine->newUndefined();
                            }
                            auto descriptor = args[0];
                            // Parse size - can be [width, height, depth] array or {width, height, depthOrArrayLayers} object
                            auto sizeVal = state->engine->getProperty(descriptor, "size");
                            uint32_t width = 1, height = 1, depthOrArrayLayers = 1;
                            // Check if size is an array
                            auto lengthProp = state->engine->getProperty(sizeVal, "length");
                            if (!state->engine->isUndefined(lengthProp)) {
                                // Array format: [width, height?, depth?]
                                int len = (int)state->engine->toNumber(lengthProp);
                                if (len >= 1) width = (uint32_t)state->engine->toNumber(state->engine->getPropertyIndex(sizeVal, 0));
                                if (len >= 2) height = (uint32_t)state->engine->toNumber(state->engine->getPropertyIndex(sizeVal, 1));
                                if (len >= 3) depthOrArrayLayers = (uint32_t)state->engine->toNumber(state->engine->getPropertyIndex(sizeVal, 2));
                            } else {
                                // Object format: {width, height, depthOrArrayLayers}
                                auto w = state->engine->getProperty(sizeVal, "width");
                                auto h = state->engine->getProperty(sizeVal, "height");
                                auto d = state->engine->getProperty(sizeVal, "depthOrArrayLayers");
                                if (!state->engine->isUndefined(w)) width = (uint32_t)state->engine->toNumber(w);
                                if (!state->engine->isUndefined(h)) height = (uint32_t)state->engine->toNumber(h);
                                if (!state->engine->isUndefined(d)) depthOrArrayLayers = (uint32_t)state->engine->toNumber(d);
                            }
                            // Parse format
                            std::string formatStr = state->engine->toString(state->engine->getProperty(descriptor, "format"));
                            WGPUTextureFormat format = stringToFormat(formatStr);
                            // Parse usage
                            double usageVal = state->engine->toNumber(state->engine->getProperty(descriptor, "usage"));
                            WGPUTextureUsage usage = (WGPUTextureUsage)(uint32_t)usageVal;
                            // Fix format/usage incompatibility:
                            // BGRA8UnormSrgb doesn't support StorageBinding, convert to BGRA8Unorm or RGBA8Unorm
                            if (format == WGPUTextureFormat_BGRA8UnormSrgb && (usage & WGPUTextureUsage_StorageBinding)) {
                                std::cout << "[WebGPU] Warning: BGRA8UnormSrgb doesn't support StorageBinding, using RGBA8Unorm instead" << std::endl;
                                format = WGPUTextureFormat_RGBA8Unorm;
                                formatStr = "rgba8unorm";
                            }
                            // Also handle BGRA8Unorm which may not support storage on all platforms
                            if (format == WGPUTextureFormat_BGRA8Unorm && (usage & WGPUTextureUsage_StorageBinding)) {
                                std::cout << "[WebGPU] Warning: BGRA8Unorm may not support StorageBinding, using RGBA8Unorm instead" << std::endl;
                                format = WGPUTextureFormat_RGBA8Unorm;
                                formatStr = "rgba8unorm";
                            }
                            // Parse optional properties
                            std::string dimensionStr = state->engine->toString(state->engine->getProperty(descriptor, "dimension"));
                            WGPUTextureDimension dimension = dimensionStr.empty() ? WGPUTextureDimension_2D : stringToTextureDimension(dimensionStr);
                            auto mipLevelCountVal = state->engine->getProperty(descriptor, "mipLevelCount");
                            uint32_t mipLevelCount = state->engine->isUndefined(mipLevelCountVal) ? 1 : (uint32_t)state->engine->toNumber(mipLevelCountVal);
                            auto sampleCountVal = state->engine->getProperty(descriptor, "sampleCount");
                            uint32_t sampleCount = state->engine->isUndefined(sampleCountVal) ? 1 : (uint32_t)state->engine->toNumber(sampleCountVal);
                            // Only a renderer proof may opt in; usage alone never establishes lifetime.
                            const auto lifetime = state->engine->getProperty(descriptor, "_tnPassLocalMSAA");
                            if (!state->engine->isUndefined(lifetime) && !state->engine->isBoolean(lifetime)) {
                                state->engine->throwException("_tnPassLocalMSAA must be boolean");
                                return state->engine->newUndefined();
                            }
                            bool transientAttachment = false;
#if defined(MYSTRAL_WEBGPU_DAWN)
                            transientAttachment = state->engine->toBoolean(lifetime) && sampleCount > 1 &&
                                usage == WGPUTextureUsage_RenderAttachment &&
                                dimension == WGPUTextureDimension_2D && depthOrArrayLayers == 1 &&
                                mipLevelCount == 1 &&
                                wgpuDeviceHasFeature(state->device, WGPUFeatureName_TransientAttachments);
                            if (transientAttachment) usage |= WGPUTextureUsage_TransientAttachment;
#endif
                            // Create texture descriptor
                            WGPUTextureDescriptor texDesc = {};
                            texDesc.size.width = width;
                            texDesc.size.height = height;
                            texDesc.size.depthOrArrayLayers = depthOrArrayLayers;
                            texDesc.format = format;
                            texDesc.usage = usage;
                            texDesc.dimension = dimension;
                            texDesc.mipLevelCount = mipLevelCount;
                            texDesc.sampleCount = sampleCount;
                            WGPUTexture texture = wgpuDeviceCreateTexture(state->device, &texDesc);
                            if (!texture) {
                                state->engine->throwException("Failed to create texture");
                                return state->engine->newUndefined();
                            }
                            // Create JS wrapper
                            auto jsTexture = createNativeWrapper(state, "GPUTexture", texture);
                            // Store texture properties
                            state->engine->setProperty(jsTexture, "width", state->engine->newNumber(width));
                            state->engine->setProperty(jsTexture, "height", state->engine->newNumber(height));
                            state->engine->setProperty(jsTexture, "depthOrArrayLayers", state->engine->newNumber(depthOrArrayLayers));
                            state->engine->setProperty(jsTexture, "format", state->engine->newString(formatStr.c_str()));
                            state->engine->setProperty(jsTexture, "mipLevelCount", state->engine->newNumber(mipLevelCount));
                            state->engine->setProperty(jsTexture, "sampleCount", state->engine->newNumber(sampleCount));
                            // Register texture for lookup by createView
                            uint64_t textureId = state->registries.nextTextureId++;
                            TextureInfo textureInfo;
                            textureInfo.texture = texture;
                            textureInfo.format = format;
                            textureInfo.width = width;
                            textureInfo.height = height;
                            textureInfo.depthOrArrayLayers = depthOrArrayLayers;
                            textureInfo.mipLevelCount = mipLevelCount;
                            textureInfo.dimension = dimension;
                            textureInfo.sampleCount = sampleCount;
                            textureInfo.transientAttachment = transientAttachment;
                            textureInfo.transientNominalBytes = transientAttachment ? textureMetricBytes(textureInfo) : 0;
                            textureInfo.ownsTexture = true;
                            textureInfo.accounted = false;
                            state->registries.textureRegistry[textureId] = textureInfo;
                            // Store texture ID for lookup
                            state->engine->setProperty(jsTexture, "_textureId", state->engine->newNumber(textureId));
                            if (!installBindingTable(state->engine, state, bindingTable({
                                {"GPUTexture", "createView", 0, nullptr,
                                makeCapturedHandler(textureId, &handleGpuTextureCreateView)
                            , jsTexture},
                            // texture.destroy()
                                                            {"GPUTexture", "destroy", 0, nullptr,
                                makeCapturedHandler(textureId, &handleGpuTextureDestroy)
                            , jsTexture}}))) {
                                releaseTextureRegistryEntry(state, textureId);
                                return state->engine->newUndefined();
                            }
                            recordTextureCreated(state, width, height, depthOrArrayLayers, mipLevelCount,
                                                 sampleCount, formatStr);
                            state->registries.textureRegistry[textureId].accounted = true;
                            if (state->verboseLogging) std::cout << "[WebGPU] Created texture " << width << "x" << height << " format=" << formatStr << " (id=" << textureId << ")" << std::endl;
                            return jsTexture;
}

static js::JSValueHandle handleGpuBufferDestroy(BindingsState* state, uint64_t bufferId, const std::vector<js::JSValueHandle>& args) {
                                    releaseBufferRegistryEntry(state, bufferId);
                                    return state->engine->newUndefined();
}

static js::JSValueHandle handleGpuBufferUnmap(
    BindingsState* state, uint64_t bufferId, const std::vector<js::JSValueHandle>& args) {
                                    // Look up this specific buffer by its ID
                                    auto it = state->registries.bufferRegistry.find(bufferId);
                                    if (it == state->registries.bufferRegistry.end()) {
                                        std::cerr << "[WebGPU] unmap: Buffer " << bufferId << " not found in registry" << std::endl;
                                        return state->engine->newUndefined();
                                    }
                                    auto& bufferInfo = it->second;
                                    const auto pending = removeBufferMapRequests(state, bufferId);
                                    if (bufferInfo.isMapped || bufferInfo.mapPending) {
                                        wgpuBufferUnmap(bufferInfo.buffer);
                                        bufferInfo.isMapped = false;
                                        bufferInfo.mapPending = false;
                                        bufferInfo.mappedData = nullptr;
                                        bufferInfo.mappedSize = 0;
                                    }
                                    rejectBufferMapRequests(state, pending, "Buffer was unmapped while mapping");
                                    return state->engine->newUndefined();
}

static js::JSValueHandle handleGpuBufferGetMappedRange(BindingsState* state, uint64_t bufferId, const std::vector<js::JSValueHandle>& args) {
                                    // Look up this specific buffer by its ID
                                    auto it = state->registries.bufferRegistry.find(bufferId);
                                    if (it == state->registries.bufferRegistry.end()) {
                                        std::cerr << "[WebGPU] getMappedRange: Buffer " << bufferId << " not found in registry" << std::endl;
                                        return state->engine->newUndefined();
                                    }
                                    auto& bufferInfo = it->second;
                                    if (!bufferInfo.isMapped && !bufferInfo.mappedData) {
                                        if (state->verboseLogging) std::cerr << "[WebGPU] getMappedRange: Buffer " << bufferId << " is not mapped" << std::endl;
                                        return state->engine->newUndefined();
                                    }
                                    // An explicit undefined means the argument was omitted (WebGPU optional), not NaN.
                                    uint64_t offset = args.empty() || state->engine->isUndefined(args[0]) ? 0 : (uint64_t)state->engine->toNumber(args[0]);
                                    uint64_t rangeSize = args.size() > 1 && !state->engine->isUndefined(args[1]) ? (uint64_t)state->engine->toNumber(args[1]) : bufferInfo.size - offset;
                                    // Use wgpuBufferGetConstMappedRange for MAP_READ, wgpuBufferGetMappedRange for MAP_WRITE
                                    // Dawn requires the const version for read-only mapped buffers
                                    const void* mappedData = nullptr;
                                    if (bufferInfo.mapMode == WGPUMapMode_Read) {
                                        mappedData = wgpuBufferGetConstMappedRange(bufferInfo.buffer, offset, rangeSize);
                                    } else {
                                        mappedData = wgpuBufferGetMappedRange(bufferInfo.buffer, offset, rangeSize);
                                    }
                                    if (mappedData) {
                                        // Use newArrayBufferExternal to avoid copying
                                        // Cast away const for read-only buffers - the JS side shouldn't modify but we need void*
                                        return state->engine->newArrayBufferExternal(const_cast<void*>(mappedData), rangeSize);
                                    }
                                    if (state->verboseLogging) std::cerr << "[WebGPU] getMappedRange: GetMappedRange returned null for buffer " << bufferId << std::endl;
                                    return state->engine->newUndefined();
}

static js::JSValueHandle handleGpuBufferMapAsync(
    BindingsState* state, uint64_t bufferId, const std::vector<js::JSValueHandle>& args) {
    // A map is a synchronization point with the queue: WebGPU completes it only after the work
    // already submitted. `queue.submit` is recorded rather than executed, so the copy a readback
    // just submitted is still sitting in the frame recorder — the map would report success over
    // bytes the GPU never wrote, and the deferred submit would then land on a mapped buffer
    // ("used in submit while mapped"). Flush before looking the buffer up: the replay can retire
    // a deferred `buffer.destroy()` and invalidate the registry iterator.
    if (!flushRecordedFrameOps(state))
        return state->engine->evalScriptWithResult(
            "Promise.reject(new Error('Buffer map failed'))", "mapAsync-flush-failed");
    auto it = state->registries.bufferRegistry.find(bufferId);
    if (it == state->registries.bufferRegistry.end()) {
        std::cerr << "[WebGPU] mapAsync: Buffer " << bufferId << " not found" << std::endl;
        return state->engine->evalScriptWithResult("Promise.reject(new Error('Buffer not found'))", "mapAsync-error");
    }
                                    auto& bufferInfo = it->second;
                                    // Already mapped (mappedAtCreation)?
                                    if (bufferInfo.isMapped) {
                                        return state->engine->evalScriptWithResult(
                                            "Promise.reject(new Error('Buffer already mapped'))", "mapAsync-already-mapped");
                                    }
                                    if (bufferInfo.mapPending) {
                                        return state->engine->evalScriptWithResult(
                                            "Promise.reject(new Error('Buffer map already pending'))",
                                            "mapAsync-already-pending");
                                    }
                                    // Get mode (default to READ)
                                    WGPUMapMode mode = WGPUMapMode_Read;
                                    if (!args.empty()) {
                                        uint32_t jsMode =
                                            (uint32_t)state->engine->toNumber(args[0]);
                                        // GPUMapMode.READ = 1, GPUMapMode.WRITE = 2
                                        if (jsMode == 2) mode = WGPUMapMode_Write;
                                    }
                                    uint64_t offset = args.size() > 1 && !state->engine->isUndefined(args[1])
                                        ? (uint64_t)state->engine->toNumber(args[1])
                                        : 0;
                                    uint64_t mapSize = args.size() > 2 && !state->engine->isUndefined(args[2])
                                        ? (uint64_t)state->engine->toNumber(args[2])
                                        : bufferInfo.size - offset;

                                    // `queue.submit` is recorded rather than executed, so a map has
                                    // to replay the clean prefix first. This is the only synchronous
                                    // boundary left here; waiting for the GPU belongs to the callback
                                    // and the next `pollEvents()` call.
                                    flushUploadStaging(state);
                                    const uint64_t requestId = state->asyncBufferMaps.nextRequestId++;
                                    auto request = std::make_shared<BufferMapRequest>();
                                    request->requestId = requestId;
                                    request->bufferId = bufferId;
                                    request->buffer = bufferInfo.buffer;
                                    request->mode = mode;
                                    request->offset = offset;
                                    request->size = mapSize;
                                    {
                                        std::lock_guard<std::mutex> lock(state->asyncBufferMaps.mutex);
                                        if (state->asyncBufferMaps.stopping) {
                                            return state->engine->evalScriptWithResult(
                                                "Promise.reject(new Error('Buffer map cancelled'))",
                                                "mapAsync-stopping");
                                        }
                                        state->asyncBufferMaps.pending.emplace(requestId, request);
                                    }
                                    bufferInfo.mapPending = true;
                                    auto promise = pendingBufferMapPromise(state, requestId);
                                    if (!promise.ptr || state->engine->hasException()) {
                                        removeBufferMapRequests(state, bufferId);
                                        bufferInfo.mapPending = false;
                                        return promise;
                                    }
                                    // An outer render pass can precede this submitted readback in
                                    // the recorder. Its unfinished tail cannot replay until end-frame.
                                    if (!state->profiling.frameOpStreamPendingOps)
                                        startBufferMapRequest(request);
                                    return promise;
}

js::JSValueHandle handleGpuDeviceCreateBuffer(BindingsState* state, BindingDestination bindingDestination, const std::vector<js::JSValueHandle>& args) {
                            mystral::StallScope stall(mystral::StallSegment::BufferUpload);
                            if (args.empty()) {
                                state->engine->throwException("createBuffer requires a descriptor");
                                return state->engine->newUndefined();
                            }
                            auto descriptor = args[0];
                            double size = state->engine->toNumber(state->engine->getProperty(descriptor, "size"));
                            double usage = state->engine->toNumber(state->engine->getProperty(descriptor, "usage"));
                            // Check for mappedAtCreation
                            auto mappedAtCreationProp = state->engine->getProperty(descriptor, "mappedAtCreation");
                            bool mappedAtCreation = !state->engine->isUndefined(mappedAtCreationProp) && state->engine->toBoolean(mappedAtCreationProp);
                            WGPUBufferDescriptor bufferDesc = {};
                            bufferDesc.size = (uint64_t)size;
                            bufferDesc.usage = (WGPUBufferUsage)(uint32_t)usage;
                            bufferDesc.mappedAtCreation = mappedAtCreation;
                            WGPUBuffer buffer = wgpuDeviceCreateBuffer(state->device, &bufferDesc);
                            if (!buffer) {
                                state->engine->throwException("Failed to create buffer");
                                return state->engine->newUndefined();
                            }
                            // Register buffer for mapping operations
                            uint64_t bufferId = state->registries.nextBufferId++;
                            // mappedAtCreation buffers are mapped for write
                            WGPUMapMode initialMapMode = mappedAtCreation ? WGPUMapMode_Write : WGPUMapMode_None;
                            BufferInfo bufferInfo;
                            bufferInfo.buffer = buffer;
                            bufferInfo.size = bufferDesc.size;
                            bufferInfo.usage = bufferDesc.usage;
                            bufferInfo.isMapped = mappedAtCreation;
                            bufferInfo.mappedData = nullptr;
                            bufferInfo.mappedSize = 0;
                            bufferInfo.mapMode = initialMapMode;
                            bufferInfo.accounted = false;
                            state->registries.bufferRegistry[bufferId] = bufferInfo;
#if TN_ANDROID_JS_PROFILE
                            state->registries.androidJsProfileBufferRegistry[buffer] = bufferInfo;
#endif
                            auto jsBuffer = createNativeWrapper(state, "GPUBuffer", buffer);
                            state->engine->setProperty(jsBuffer, "size", state->engine->newNumber(size));
                            state->engine->setProperty(jsBuffer, "_bufferId", state->engine->newNumber((double)bufferId));
                            state->engine->setProperty(jsBuffer, "usage", state->engine->newNumber(usage));
                            // Set initial mapState
                            state->engine->setProperty(jsBuffer, "mapState", state->engine->newString(mappedAtCreation ? "mapped" : "unmapped"));
                            // buffer.mapAsync(mode, offset?, size?) -> Promise
                            // Returns a Promise that resolves when the buffer is mapped
                            if (!installBindingTable(state->engine, state, bindingTable({
                                {"GPUBuffer", "mapAsync", 0, nullptr,
                                makeCapturedHandler(bufferId, &handleGpuBufferMapAsync)
                            , jsBuffer},
                            // buffer.getMappedRange(offset?, size?) -> ArrayBuffer
                            // Capture bufferId in closure to identify the correct buffer
                                {"GPUBuffer", "getMappedRange", 0, nullptr,
                                makeCapturedHandler(bufferId, &handleGpuBufferGetMappedRange)
                            , jsBuffer},
                            // buffer.unmap()
                            // Capture bufferId in closure to identify the correct buffer
                                {"GPUBuffer", "unmap", 0, nullptr,
                                makeCapturedHandler(bufferId, &handleGpuBufferUnmap)
                            , jsBuffer},
                            // buffer.destroy()
                            // Capture bufferId in closure to identify the correct buffer
                                {"GPUBuffer", "destroy", 0, nullptr,
                                makeCapturedHandler(bufferId, &handleGpuBufferDestroy)
                            , jsBuffer}}))) {
                                releaseBufferRegistryEntry(state, bufferId);
                                return state->engine->newUndefined();
                            }
                            recordBufferCreated(state, bufferDesc.size, (uint32_t)usage);
                            state->registries.bufferRegistry[bufferId].accounted = true;
                            return jsBuffer;
}


#endif
}  // namespace webgpu
}  // namespace mystral
