#pragma once

#include <algorithm>
#include <array>
#include <cstdint>
#include <atomic>
#include <memory>
#include <source_location>
#ifndef __EMSCRIPTEN__
#include <condition_variable>  // TN_WORKER_ONLY: the compile workers park between jobs
#include <deque>
#include <functional>
#include <mutex>
#include <thread>
#endif
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>

#include <webgpu/webgpu.h>

#include "engine/shader/package.h"
#include "engine/renderer/aux_targets.h"

namespace tn::engine {

/** A nonblocking compile result; only renderer-thread poll/get observes a worker's completion. */
class PipelineCompilation {
public:
    enum class Outcome : uint8_t { Pending, Created, Refused, Cancelled };
    explicit PipelineCompilation(uint64_t requestId = 0) : requestId_(requestId) {}
    ~PipelineCompilation();
    bool ready() const { return status_.load(std::memory_order_acquire) != 0; }
    /** Throws if still pending or refused; never waits on the game thread. */
    WGPURenderPipeline get() const;
    /** The request that initiated this compile; retained through cancellation and retry. */
    uint64_t requestId() const { return requestId_; }
    /** How the record settled; Pending until complete. */
    Outcome outcome() const { return outcome_.load(std::memory_order_acquire); }
    /** True when a synchronous draw fulfilled this speculative request. */
    bool retried() const { return retried_.load(std::memory_order_acquire); }
private:
    friend class PipelineCache;
    void complete(WGPURenderPipeline pipeline, const std::string& error = {}, bool replace = false, bool cancelled = false);
    void cancel(const std::string& error) { complete(nullptr, error, false, true); }
#ifndef __EMSCRIPTEN__
    std::mutex completionMutex_;  // publication only; GPU creation never holds this lock
#endif
    WGPURenderPipeline pipeline_ = nullptr;
    std::string error_;
    std::atomic<int> status_{0};
    uint64_t requestId_ = 0;
    std::atomic<Outcome> outcome_{Outcome::Pending};
    std::atomic<bool> retried_{false};
};

/** What a render pipeline depends on besides its shaders. */
struct PipelineTarget {
    WGPUTextureFormat color = WGPUTextureFormat_RGBA8Unorm;  // Undefined: depth-only (shadow) pass
    WGPUTextureFormat depth = WGPUTextureFormat_Depth32Float;
    WGPUCullMode cull = WGPUCullMode_Back;
    uint8_t blend = 0;       // 0 none, three's NormalBlending (1) or AdditiveBlending (2), premultipliedAlpha false; 3 premultiplied "over" (a UI overlay); 4 the TRAA responsive mark; 5 `blendState`; 6 TRAA incomplete-motion blue-channel zero mark
    bool depthWrite = true;  // material.depthWrite
    bool colorWrite = true;  // material.colorWrite: false masks every colour channel
    uint32_t sampleCount = 1;
    WGPUPipelineLayout layout = nullptr;  // explicit layout (dynamic-offset uniforms); null: auto
    // `skinIndex` as the geometry stores it: three's Uint8/16/32 attribute read as vec4<u32>.
    WGPUVertexFormat skinIndex = WGPUVertexFormat_Uint16x4;
    WGPUFrontFace frontFace = WGPUFrontFace_CCW;
    WGPUCompareFunction depthCompare = WGPUCompareFunction_LessEqual;
    // material.polygonOffset: WebGPUPipelineUtils' depthBias (polygonOffsetUnits) and
    // depthBiasSlopeScale (polygonOffsetFactor); zero without it.
    int32_t depthBias = 0;
    float depthBiasSlopeScale = 0;
    // Bit i: vertex attribute i (in the stage's attribute order) steps per instance
    // (an InstancedBufferAttribute), beside instanceMatrix* and instanceColor.
    uint64_t instanceStepMask = 0;
    WGPUPrimitiveTopology topology = WGPUPrimitiveTopology_TriangleList;
    WGPUIndexFormat stripIndexFormat = WGPUIndexFormat_Undefined;  // an indexed line strip's index format
    // The colour targets after `color` (MRT, the fragment's @location(1...)): the first Undefined ends the list. They
    // share colorWrite and take no blend. Seven slots fill WebGPU's guaranteed eight colour attachments with `color`.
    std::array<WGPUTextureFormat, 7> moreColors{WGPUTextureFormat_Undefined, WGPUTextureFormat_Undefined,
                                                WGPUTextureFormat_Undefined, WGPUTextureFormat_Undefined,
                                                WGPUTextureFormat_Undefined, WGPUTextureFormat_Undefined,
                                                WGPUTextureFormat_Undefined};
    /** Bit i: target i+1 (moreColors[i]) is written. A transparent MRT draw masks the named targets and writes its own
     *  slots only, so the opaque pass's surface targets keep their values under it. */
    uint8_t moreWrites = 0xff;
    /** material.colorWrite, masked on every attachment: `colorWrite` above also carries a custom-only draw's
     *  named-target mask, which must not silence that draw's own MRT slot. */
    bool materialColorWrite = true;
    uint32_t blendState = 0;  // blend 5: a material's resolved blend state (materialBlend)
    bool alphaToCoverage = false;
};

// The device's eight colour attachments are `color` and the seven that follow it, and the aux pass's budget is that
// same eight (aux_targets.h): one array's size is the other's limit.
static_assert(std::tuple_size_v<decltype(PipelineTarget::moreColors)> + 1 == kMaxColourTargets,
              "PipelineTarget must declare WebGPU's guaranteed eight colour targets");

/**
 * three r187's WebGPUPipelineUtils._getBlending for a material: the PipelineTarget `blend` code for its
 * `blending` (three's constant), `transparent` and Material::blendFactors(). 0 when it does not blend (NoBlending, an
 * opaque NormalBlending, or a Subtractive/Multiply without premultipliedAlpha, which three refuses with an error),
 * 1 and 2 for the plain Normal and Additive states, else 5 with `state` packing the factors and operations.
 */
uint8_t materialBlend(uint8_t blending, bool transparent, uint64_t factors, uint32_t& state);

/**
 * Every bind group the renderer creates goes through here, so a steady frame can be held to creating
 * none (render_database_test steady_state): a per-frame group is a regression, not a cost to tune.
 */
WGPUBindGroup createBindGroup(WGPUDevice device, const WGPUBindGroupDescriptor* descriptor);
/** How many bind groups createBindGroup has made in this process. */
uint64_t bindGroupsCreated();

/**
 * The bind groups of the last `capacity` binding sets of one pass, for a pass whose inputs alternate frame by
 * frame (a ping-pong history): each cached group holds a reference on its layout and resources, so a released
 * handle cannot come back as a new one and match. The owner calls clear() before it goes away.
 */
class RecentBindGroups {
public:
    RecentBindGroups() = default;
    explicit RecentBindGroups(size_t capacity) : capacity_(capacity) {}
    ~RecentBindGroups() { clear(); }
    // The slots own references: a copy would release them twice, a move leaves the source empty.
    RecentBindGroups(const RecentBindGroups&) = delete;
    RecentBindGroups& operator=(const RecentBindGroups&) = delete;
    RecentBindGroups(RecentBindGroups&& other) noexcept
        : capacity_(other.capacity_), slots_(std::exchange(other.slots_, {})) {}
    RecentBindGroups& operator=(RecentBindGroups&& other) noexcept {
        if (this != &other) { clear(); capacity_ = other.capacity_; slots_ = std::exchange(other.slots_, {}); }
        return *this;
    }
    /** A group the cache keeps: the caller binds it and never releases it. */
    WGPUBindGroup get(WGPUDevice device, WGPUBindGroupLayout layout, const std::vector<WGPUBindGroupEntry>& entries);
    void clear();

private:
    struct Slot {
        WGPUBindGroupLayout layout;
        std::vector<WGPUBindGroupEntry> entries;
        WGPUBindGroup group;
    };
    static void release(const Slot& slot);
    size_t capacity_ = 2;
    std::vector<Slot> slots_;
};

/**
 * Render pipelines by what they are made of (PRD-514): the stages' WGSL text — deterministic by
 * construction (PRD-511) — their vertex layout and the target formats. The first request compiles;
 * every later one, every frame, is a lookup.
 */
class PipelineCache {
public:
    explicit PipelineCache(WGPUDevice device) : device_(device) {}
    ~PipelineCache();
    PipelineCache(const PipelineCache&) = delete;
    PipelineCache& operator=(const PipelineCache&) = delete;

    /** `fragment` null builds a depth-only pipeline. Returns null when the device refuses it. */
    WGPURenderPipeline get(const shader::StageModule& vertex, const shader::StageModule* fragment, const PipelineTarget& target,
        std::source_location at = std::source_location::current());

    /** Missing keys compile on the native compile workers, or through WebGPU's browser async entry. */
    std::shared_ptr<PipelineCompilation> getAsync(const shader::StageModule& vertex,
        const shader::StageModule* fragment, const PipelineTarget& target);
    /**
     * Unreal's DelayUntilPSOPrecached (r.PSOPrecache.ProxyCreationStrategy 1, its default): a missing key starts its
     * async compile and answers null with `deferred` set, so the caller skips that draw until the pipeline lands instead
     * of holding the GPU queue behind a synchronous compile (a 138 KB lit fragment held Chrome's for 200 ms). A key whose
     * async compile was refused compiles here synchronously, so the caller still reports the refusal.
     */
    WGPURenderPipeline getOrDefer(const shader::StageModule& vertex, const shader::StageModule* fragment,
        const PipelineTarget& target, bool& deferred);
    /** Adopt completed pipelines on the renderer thread; workers never mutate the cache. */
    void poll();

    uint64_t compiles() const { return compiles_; }
    /** Lookups that had to build the text key: the ones an id did not answer. */
    uint64_t textLookups() const { return textLookups_; }
    size_t size() const { return pipelines_.size(); }
    /** Shader modules made: one per stage text, however many pipelines read it. */
    uint64_t shaderModules() const { return shaderModules_; }
    /** Async compiles not adopted yet. It polls first, so a compile that landed no longer counts. */
    size_t pending() { poll(); return compiling_.size(); }
    /** Pipelines the device refused off the queue. */
    size_t refused() const { return refused_.size(); }

private:
    /** The same pipeline by the ids of its stages' texts: a lookup that copies and hashes no WGSL. */
    struct IdKey {
        uint64_t vertex, fragment;
        size_t vertexSize, fragmentSize;  // an edit that changes the length also changes the key
        PipelineTarget target;
        bool operator==(const IdKey& o) const;
    };
    struct IdKeyHash {
        size_t operator()(const IdKey& key) const;
    };
    struct Pending;
    static IdKey idKey(const shader::StageModule& vertex, const shader::StageModule* fragment, const PipelineTarget& target);
    static std::string textKey(const shader::StageModule& vertex, const shader::StageModule* fragment, const PipelineTarget& target);
    WGPURenderPipeline create(const shader::StageModule& vertex, const shader::StageModule* fragment,
        const PipelineTarget& target, const std::shared_ptr<Pending>& pending = {});
    /** The module of a stage's text, shared by every pipeline that reads it: the driver parses a text once. The cache
     *  owns it. Safe on the compile workers. */
    WGPUShaderModule module(const std::string& code);
    std::unordered_map<std::string, std::shared_ptr<Pending>> compiling_;
    std::unordered_set<std::string> refused_;  // keys an async compile refused: getOrDefer compiles them in the draw
#ifndef __EMSCRIPTEN__
    // The driver compiles on the caller's thread, tens of ms a pipeline with a cold shader cache: a large scene's
    // warm-up of 240 took 8 s on two workers.
    std::vector<std::thread> workers_ = std::vector<std::thread>(std::clamp(std::thread::hardware_concurrency() / 2, 2u, 8u));
    std::mutex workMutex_;
    std::condition_variable workReady_;  // TN_WORKER_ONLY: the compile workers park between jobs
    std::deque<std::function<void()>> pending_;
    bool stopping_ = false;
#endif
    WGPUDevice device_;
    std::unordered_map<std::string, WGPURenderPipeline> pipelines_;
    std::unordered_map<IdKey, WGPURenderPipeline, IdKeyHash> byId_;  // aliases of pipelines_, never owners
    std::unordered_map<std::string, WGPUShaderModule> modules_;
#ifndef __EMSCRIPTEN__
    std::mutex modulesMutex_;  // the map only: a text is parsed outside it
#endif
    std::atomic<uint64_t> shaderModules_{0};
    std::atomic<uint64_t> compiles_{0};  // read by the game thread while the render thread encodes
    uint64_t textLookups_ = 0;
    uint64_t nextRequestId_ = 1;
};

/**
 * Bind-group and pipeline layouts interned per device. A render target draws on a sibling renderer,
 * and the same program there must land on the same WGPUPipelineLayout the first renderer made: two
 * structurally equal layouts are different pipeline-cache keys, so a private layout per renderer
 * would recompile every material pipeline for every target. The cache owns one reference to each
 * layout and hands the caller its own.
 */
class PipelineLayoutCache {
public:
    explicit PipelineLayoutCache(WGPUDevice device) : device_(device) {}
    ~PipelineLayoutCache();
    PipelineLayoutCache(const PipelineLayoutCache&) = delete;
    PipelineLayoutCache& operator=(const PipelineLayoutCache&) = delete;

    WGPUBindGroupLayout bindGroup(const std::string& key, const std::vector<WGPUBindGroupLayoutEntry>& entries);
    WGPUPipelineLayout pipeline(const std::string& key, WGPUBindGroupLayout first, WGPUBindGroupLayout second,
                                WGPUBindGroupLayout third = nullptr);
    /** Distinct pipeline layouts: a browser hands out a new handle per creation, where Dawn native dedupes equal ones. */
    size_t pipelineLayouts() const { return pipelines_.size(); }

private:
    WGPUDevice device_;
    std::unordered_map<std::string, WGPUBindGroupLayout> bindGroups_;
    std::unordered_map<std::string, WGPUPipelineLayout> pipelines_;
};

}  // namespace tn::engine
