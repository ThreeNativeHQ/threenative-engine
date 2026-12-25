#include "engine/foundation/waste_counters.h"
#include <chrono>
#include "pipeline_cache.h"
#include "attachment_mask.h"
#include "compile_meter.h"

#include <algorithm>
#include <bit>
#include <cstdio>
#include <stdexcept>
#include <optional>

#include "mystral/webgpu_compat.h"
#include "mystral/platform/thread_name.h"

namespace tn::engine {

namespace {

WGPUVertexFormat vertexFormat(const shader::Type& t) {
    using S = shader::Type::Scalar;
    if (t.scalar == S::U32) return t.rows == 4 ? WGPUVertexFormat_Uint32x4 : WGPUVertexFormat_Uint32;
    switch (t.rows) {
        case 1: return WGPUVertexFormat_Float32;
        case 2: return WGPUVertexFormat_Float32x2;
        case 3: return WGPUVertexFormat_Float32x3;
        default: return WGPUVertexFormat_Float32x4;
    }
}

WGPUShaderModule module(WGPUDevice device, const std::string& code) {
    WGPUShaderModuleWGSLDescriptor_Compat wgsl = {};
    WGPUShaderModuleDescriptor desc = {};
    setupShaderModuleWGSL(&desc, &wgsl, code.c_str());
    const CompileMeter meter("module");
    return wgpuDeviceCreateShaderModule(device, &desc);
}

}  // namespace

PipelineCompilation::~PipelineCompilation() {
    if (pipeline_) wgpuRenderPipelineRelease(pipeline_);
}

WGPURenderPipeline PipelineCompilation::get() const {
    const int status = status_.load(std::memory_order_acquire);
    if (status == 0) throw std::runtime_error("TN_NATIVE_COMPILE_PENDING");
    if (status < 0) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: " + error_);
    return pipeline_;
}

void PipelineCompilation::complete(WGPURenderPipeline pipeline, const std::string& error, bool replace, bool cancelled) {
#ifndef __EMSCRIPTEN__
    std::lock_guard lock(completionMutex_);
#endif
    if (ready() && !replace) {
        if (pipeline) wgpuRenderPipelineRelease(pipeline);
        return;
    }
    if (pipeline_) wgpuRenderPipelineRelease(pipeline_);
    pipeline_ = pipeline;
    error_ = error;
    if (replace) retried_.store(true, std::memory_order_release);
    outcome_.store(cancelled ? Outcome::Cancelled : (pipeline && error.empty() ? Outcome::Created : Outcome::Refused),
                   std::memory_order_release);
    status_.store(pipeline && error.empty() ? 1 : -1, std::memory_order_release);
}

struct PipelineCache::Pending : PipelineCompilation {
    IdKey id;
    bool named;
    WGPUDevice device;
    Pending(IdKey key, bool named, WGPUDevice device, uint64_t requestId)
        : PipelineCompilation(requestId), id(key), named(named), device(device) {
        wgpuDeviceAddRef(device);
        if (id.target.layout) wgpuPipelineLayoutAddRef(id.target.layout);
    }
    ~Pending() {
        if (id.target.layout) wgpuPipelineLayoutRelease(id.target.layout);
        wgpuDeviceRelease(device);
    }
};

PipelineCache::~PipelineCache() {
#ifndef __EMSCRIPTEN__
    {
        std::lock_guard lock(workMutex_);
        stopping_ = true;
        pending_.clear();
    }
    workReady_.notify_all();
    for (auto& worker : workers_) if (worker.joinable()) worker.join();
    for (auto& [key, request] : compiling_)
        if (!request->ready()) request->cancel("compile cancelled during shutdown");
#endif
    for (auto& [key, pipeline] : pipelines_) {
        if (pipeline) wgpuRenderPipelineRelease(pipeline);
    }
    for (auto& [code, shaderModule] : modules_)
        if (shaderModule) wgpuShaderModuleRelease(shaderModule);
}

uint8_t materialBlend(uint8_t blending, bool transparent, uint64_t factors, uint32_t& state) {
    state = 0;
    if (blending == 0 || (blending == 1 && !transparent)) return 0;
    const bool premultiplied = (factors >> 54) & 1;
    if (!premultiplied && (blending == 1 || blending == 2)) return blending;  // the plain states keep their codes
    const auto constant = [&](int i) { return int((factors >> (45 - 9 * i)) & 0x1ff) - 1; };  // -1: null
    const auto factor = [](int value) {
        static constexpr WGPUBlendFactor kFactors[] = {
            WGPUBlendFactor_Zero, WGPUBlendFactor_One, WGPUBlendFactor_Src, WGPUBlendFactor_OneMinusSrc,
            WGPUBlendFactor_SrcAlpha, WGPUBlendFactor_OneMinusSrcAlpha, WGPUBlendFactor_DstAlpha,
            WGPUBlendFactor_OneMinusDstAlpha, WGPUBlendFactor_Dst, WGPUBlendFactor_OneMinusDst,
            WGPUBlendFactor_SrcAlphaSaturated,
            // WebGPU has one constant factor: three maps ConstantColor and ConstantAlpha (and their inverses) to it.
            WGPUBlendFactor_Constant, WGPUBlendFactor_OneMinusConstant, WGPUBlendFactor_Constant,
            WGPUBlendFactor_OneMinusConstant};
        return kFactors[value - 200];  // the bindings hold factors to 200..214
    };
    const auto operation = [](int value) {
        static constexpr WGPUBlendOperation kOperations[] = {WGPUBlendOperation_Add, WGPUBlendOperation_Subtract,
            WGPUBlendOperation_ReverseSubtract, WGPUBlendOperation_Min, WGPUBlendOperation_Max};
        return kOperations[value - 100];  // the bindings hold equations to 100..104
    };
    WGPUBlendFactor cs, cd, as, ad;
    WGPUBlendOperation co = WGPUBlendOperation_Add, ao = WGPUBlendOperation_Add;
    if (blending == 5) {
        const int src = constant(0), dst = constant(1), eq = constant(2);
        cs = factor(src); cd = factor(dst); co = operation(eq);
        as = factor(constant(3) < 0 ? src : constant(3));
        ad = factor(constant(4) < 0 ? dst : constant(4));
        ao = operation(constant(5) < 0 ? eq : constant(5));
    } else if (!premultiplied) {
        std::fprintf(stderr, "TN_MATERIAL_BLENDING: %s requires material.premultipliedAlpha = true; the draw does not blend\n",
                     blending == 3 ? "SubtractiveBlending" : "MultiplyBlending");
        return 0;
    } else if (blending == 1) {
        cs = WGPUBlendFactor_One; cd = WGPUBlendFactor_OneMinusSrcAlpha; as = WGPUBlendFactor_One; ad = WGPUBlendFactor_OneMinusSrcAlpha;
    } else if (blending == 2) {
        cs = cd = as = ad = WGPUBlendFactor_One;
    } else if (blending == 3) {
        cs = WGPUBlendFactor_Zero; cd = WGPUBlendFactor_OneMinusSrc; as = WGPUBlendFactor_Zero; ad = WGPUBlendFactor_One;
    } else {
        cs = WGPUBlendFactor_Dst; cd = WGPUBlendFactor_OneMinusSrcAlpha; as = WGPUBlendFactor_Zero; ad = WGPUBlendFactor_One;
    }
    state = uint32_t(cs) | uint32_t(cd) << 5 | uint32_t(co) << 10 | uint32_t(as) << 13 | uint32_t(ad) << 18 | uint32_t(ao) << 23;
    return 5;
}

bool PipelineCache::IdKey::operator==(const IdKey& o) const {
    return vertex == o.vertex && fragment == o.fragment && vertexSize == o.vertexSize &&
           fragmentSize == o.fragmentSize && target.color == o.target.color && target.moreColors == o.target.moreColors &&
           target.depth == o.target.depth && target.sampleCount == o.target.sampleCount &&
           target.alphaToCoverage == o.target.alphaToCoverage &&
           target.cull == o.target.cull && target.blend == o.target.blend && target.blendState == o.target.blendState &&
           target.depthWrite == o.target.depthWrite && target.colorWrite == o.target.colorWrite && target.layout == o.target.layout &&
           target.skinIndex == o.target.skinIndex && target.frontFace == o.target.frontFace &&
           target.depthCompare == o.target.depthCompare && target.depthBias == o.target.depthBias &&
           target.depthBiasSlopeScale == o.target.depthBiasSlopeScale && target.instanceStepMask == o.target.instanceStepMask &&
           target.moreWrites == o.target.moreWrites && target.materialColorWrite == o.target.materialColorWrite &&
           target.topology == o.target.topology && target.stripIndexFormat == o.target.stripIndexFormat;
}

namespace {
uint64_t bindGroupCount = 0;
}

WGPUBindGroup createBindGroup(WGPUDevice device, const WGPUBindGroupDescriptor* descriptor) {
    ++bindGroupCount;
    waste::debugAdd(waste::counters().bindGroups);
    return wgpuDeviceCreateBindGroup(device, descriptor);
}

uint64_t bindGroupsCreated() { return bindGroupCount; }

WGPUBindGroup RecentBindGroups::get(WGPUDevice device, WGPUBindGroupLayout layout,
                                    const std::vector<WGPUBindGroupEntry>& entries) {
    const auto same = [](const WGPUBindGroupEntry& a, const WGPUBindGroupEntry& b) {
        return a.binding == b.binding && a.buffer == b.buffer && a.offset == b.offset && a.size == b.size &&
               a.sampler == b.sampler && a.textureView == b.textureView;
    };
    for (const Slot& slot : slots_)
        if (slot.layout == layout && std::equal(entries.begin(), entries.end(), slot.entries.begin(), slot.entries.end(), same))
            return slot.group;
    WGPUBindGroupDescriptor desc = {};
    desc.layout = layout;
    desc.entryCount = entries.size();
    desc.entries = entries.data();
    WGPUBindGroup group = createBindGroup(device, &desc);
    if (!group) return nullptr;
    wgpuBindGroupLayoutAddRef(layout);
    for (const WGPUBindGroupEntry& e : entries) {
        if (e.buffer) wgpuBufferAddRef(e.buffer);
        if (e.textureView) wgpuTextureViewAddRef(e.textureView);
        if (e.sampler) wgpuSamplerAddRef(e.sampler);
    }
    if (slots_.size() == capacity_) {
        release(slots_.front());
        slots_.erase(slots_.begin());
    }
    slots_.push_back({layout, entries, group});
    return group;
}

void RecentBindGroups::release(const Slot& slot) {
    wgpuBindGroupRelease(slot.group);
    wgpuBindGroupLayoutRelease(slot.layout);
    for (const WGPUBindGroupEntry& e : slot.entries) {
        if (e.buffer) wgpuBufferRelease(e.buffer);
        if (e.textureView) wgpuTextureViewRelease(e.textureView);
        if (e.sampler) wgpuSamplerRelease(e.sampler);
    }
}

void RecentBindGroups::clear() {
    for (const Slot& slot : slots_) release(slot);
    slots_.clear();
}

size_t PipelineCache::IdKeyHash::operator()(const IdKey& key) const {
    // 64-bit on every target: size_t is 32 bits on wasm32, where `size << 32` was undefined and gave
    // equal keys different hashes, so every lookup missed and the alias map grew each frame.
    uint64_t h = 0;
    const auto mix = [&](uint64_t v) { h = (h ^ v) * 0x9e3779b97f4a7c15ull; h ^= h >> 29; };
    mix(key.vertex);
    mix(key.fragment);
    mix(uint64_t(key.vertexSize) ^ uint64_t(key.fragmentSize) << 32);
    mix(uint64_t(key.target.color) | uint64_t(key.target.depth) << 32 ^ uint64_t(key.target.sampleCount) << 48);
    mix(uint64_t(key.target.cull) | uint64_t(key.target.frontFace) << 8 | uint64_t(key.target.depthCompare) << 16 |
        uint64_t(key.target.skinIndex) << 32 | uint64_t(key.target.blend) << 56 | uint64_t(key.target.depthWrite) << 60 | uint64_t(key.target.colorWrite) << 61);
    mix(reinterpret_cast<uintptr_t>(key.target.layout));
    mix(uint64_t(uint32_t(key.target.depthBias)) | uint64_t(std::bit_cast<uint32_t>(key.target.depthBiasSlopeScale)) << 32);
    mix(key.target.instanceStepMask);
    mix(key.target.blendState);
    mix(uint64_t(key.target.topology) | uint64_t(key.target.stripIndexFormat) << 32);
    for (const WGPUTextureFormat format : key.target.moreColors) mix(uint64_t(format));
    mix(uint64_t(key.target.moreWrites) | uint64_t(key.target.materialColorWrite) << 8 |
        uint64_t(key.target.alphaToCoverage) << 9);
    return size_t(h ^ h >> 32);
}

PipelineCache::IdKey PipelineCache::idKey(const shader::StageModule& vertex, const shader::StageModule* fragment,
                                         const PipelineTarget& target) {
    return {vertex.wgsl.id, fragment ? fragment->wgsl.id : 0, vertex.wgsl.code.size(),
            fragment ? fragment->wgsl.code.size() : 0, target};
}

std::string PipelineCache::textKey(const shader::StageModule& vertex, const shader::StageModule* fragment,
                                   const PipelineTarget& target) {
    std::string key = vertex.wgsl.code;
    key += '\x1f';
    if (fragment) key += fragment->wgsl.code;
    key += '\x1f' + std::to_string(target.color) + ':' + std::to_string(target.depth) + ':' + std::to_string(target.sampleCount) + ':' +
           std::to_string(target.cull) + ':' + std::to_string(target.blend) + ':' + std::to_string(target.blendState) + ':' + std::to_string(target.depthWrite) + std::to_string(target.colorWrite) +
           ':' + std::to_string(reinterpret_cast<uintptr_t>(target.layout)) + ':' + std::to_string(target.skinIndex) +
           ':' + std::to_string(target.frontFace) + ':' + std::to_string(target.depthCompare) + ':' +
           std::to_string(target.depthBias) + ':' + std::to_string(std::bit_cast<uint32_t>(target.depthBiasSlopeScale)) +
           ':' + std::to_string(target.instanceStepMask) + ':' + std::to_string(target.topology) + ':' +
           std::to_string(target.stripIndexFormat);
    for (const WGPUTextureFormat format : target.moreColors) key += ':' + std::to_string(format);
    key += ':' + std::to_string(target.moreWrites) + (target.materialColorWrite ? "w" : "m") +
           (target.alphaToCoverage ? "c" : "");
    return key;
}

void PipelineCache::poll() {
    for (auto it = compiling_.begin(); it != compiling_.end();) {
        auto request = it->second;
        if (!request->ready()) { ++it; continue; }
        auto ready = it++;
        const std::string key = ready->first;
        compiling_.erase(ready);
        if (request->status_.load(std::memory_order_acquire) < 0) {  // only its ticket rejects
            refused_.insert(key);
            continue;
        }
        const auto pipeline = request->get();
        const auto [stored, inserted] = pipelines_.emplace(key, pipeline);
        if (inserted) wgpuRenderPipelineAddRef(pipeline);  // cache and completion each own a reference
        if (request->named) byId_.emplace(request->id, stored->second);
    }
}

WGPURenderPipeline PipelineCache::get(const shader::StageModule& vertex, const shader::StageModule* fragment,
                                      const PipelineTarget& target, std::source_location at) {
    poll();
    const bool named = vertex.wgsl.id != 0 && (!fragment || fragment->wgsl.id != 0);
    const IdKey id = idKey(vertex, fragment, target);
    if (named)
        if (const auto found = byId_.find(id); found != byId_.end()) return found->second;
    ++textLookups_;
    const std::string key = textKey(vertex, fragment, target);
    if (const auto found = pipelines_.find(key); found != pipelines_.end()) {
        if (named) byId_.emplace(id, found->second);
        return found->second;
    }
    WGPURenderPipeline pipeline = nullptr;
    {
        const CompileMeter meter("pipeline", at);
        pipeline = create(vertex, fragment, target);
    }
    // PRD-876 Phase 1: `get` is the blocking path a turn pays on the frame it first meets a draw.
    waste::debugAdd(waste::counters().pipelineSyncCreates);
    if (!compiling_.contains(key)) waste::debugAdd(waste::counters().pipelineCompiles);
    if (!compiling_.contains(key)) ++compiles_;  // an in-flight key and its draw fallback count once
    if (!pipeline) return nullptr;
    pipelines_.emplace(key, pipeline);
    if (named) byId_.emplace(id, pipeline);
    if (const auto found = compiling_.find(key); found != compiling_.end()) {
        wgpuRenderPipelineAddRef(pipeline);
        found->second->complete(pipeline, {}, true);  // the draw fulfills the speculative ticket too
    }
    return pipeline;
}

WGPURenderPipeline PipelineCache::getOrDefer(const shader::StageModule& vertex, const shader::StageModule* fragment,
                                             const PipelineTarget& target, bool& deferred) {
    deferred = false;
    poll();
    if (vertex.wgsl.id != 0 && (!fragment || fragment->wgsl.id != 0))
        if (const auto found = byId_.find(idKey(vertex, fragment, target)); found != byId_.end()) return found->second;
    const std::string key = textKey(vertex, fragment, target);
    if (pipelines_.contains(key) || refused_.contains(key)) return get(vertex, fragment, target);
    if (!compiling_.contains(key)) getAsync(vertex, fragment, target);  // the ticket stays in compiling_ until poll adopts it
    waste::debugAdd(waste::counters().pipelineDeferredDraws);
    deferred = true;
    return nullptr;
}

std::shared_ptr<PipelineCompilation> PipelineCache::getAsync(const shader::StageModule& vertex,
    const shader::StageModule* fragment, const PipelineTarget& target) {
    poll();
    const bool named = vertex.wgsl.id != 0 && (!fragment || fragment->wgsl.id != 0);
    const IdKey id = idKey(vertex, fragment, target);
    const auto ready = [id, named, this](WGPURenderPipeline pipeline) {
        auto result = std::make_shared<Pending>(id, named, device_, nextRequestId_++);
        wgpuRenderPipelineAddRef(pipeline);
        result->complete(pipeline);
        return result;
    };
    if (named)
        if (const auto found = byId_.find(id); found != byId_.end()) return ready(found->second);
    ++textLookups_;
    const std::string key = textKey(vertex, fragment, target);
    if (const auto found = pipelines_.find(key); found != pipelines_.end()) {
        if (named) byId_.emplace(id, found->second);
        return ready(found->second);
    }
    if (const auto found = compiling_.find(key); found != compiling_.end()) return found->second;
    auto pending = std::make_shared<Pending>(id, named, device_, nextRequestId_++);
    compiling_.emplace(key, pending);
    ++compiles_;
    waste::debugAdd(waste::counters().pipelineCompiles);
#ifdef __EMSCRIPTEN__
    create(vertex, fragment, target, pending);
#else
    std::lock_guard lock(workMutex_);
    for (auto& worker : workers_) {
        if (worker.joinable()) continue;
        worker = std::thread([this] {
            mystral::platform::nameThread("tn-bg-pipe");  // PRD-986: known background work
            CompileMeter::onWorker() = true;
            for (;;) {
                std::function<void()> job;
                {
                    std::unique_lock lock(workMutex_);
                    workReady_.wait(lock, [this] { return stopping_ || !pending_.empty(); });  // TN_WORKER_ONLY: only inside a compile worker
                    if (pending_.empty()) return;
                    job = std::move(pending_.front()); pending_.pop_front();
                }
                job();
            }
        });
    }
    pending_.push_back([this, pending, vertex, fragment = fragment ? std::optional(*fragment) : std::nullopt, target] {
        if (pending->ready()) return;  // a draw may have fulfilled this key while it was queued
        const CompileMeter meter("pipeline");
        try { pending->complete(create(vertex, fragment ? &*fragment : nullptr, target)); }
        catch (const std::exception& error) { pending->complete(nullptr, error.what()); }
        catch (...) { pending->complete(nullptr, "unknown pipeline compilation exception"); }
    });
    workReady_.notify_all();
#endif
    return pending;
}

WGPUShaderModule PipelineCache::module(const std::string& code) {
#ifndef __EMSCRIPTEN__
    std::unique_lock lock(modulesMutex_);
#endif
    if (const auto found = modules_.find(code); found != modules_.end()) return found->second;
#ifndef __EMSCRIPTEN__
    lock.unlock();
#endif
    ++shaderModules_;
    const WGPUShaderModule made = tn::engine::module(device_, code);
#ifndef __EMSCRIPTEN__
    lock.lock();
#endif
    const auto [stored, inserted] = modules_.emplace(code, made);
    if (!inserted && made) wgpuShaderModuleRelease(made);  // another worker made the same one meanwhile
    return stored->second;
}

WGPURenderPipeline PipelineCache::create(const shader::StageModule& vertex,
    const shader::StageModule* fragment, const PipelineTarget& target, const std::shared_ptr<Pending>& pending) {
    const WGPUDevice device = device_;
    struct Timing {
        bool enabled = waste::debugEnabled().load(std::memory_order_relaxed);
        std::chrono::steady_clock::time_point start = enabled ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        ~Timing() {
            if (enabled) waste::counters().pipelineCreateMicros.fetch_add(
                std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - start).count(), std::memory_order_relaxed);
        }
    } timing;
    // One vertex buffer per attribute, in location order: the renderer binds them the same way. The
    // instance attributes step per instance; the four instance-matrix columns are one mat4 per
    // instance, so they share one buffer slot (stride 64) at offsets 0, 16, 32 and 48.
    std::vector<WGPUVertexAttribute> attributes(vertex.attributes.size());
    std::vector<WGPUVertexBufferLayout> buffers;
    buffers.reserve(vertex.attributes.size());
    // The matrix's attributes are contiguous in `attributes` order only by chance, so each slot's
    // attributes are gathered first and pointed at once every slot is known.
    std::vector<std::vector<WGPUVertexAttribute>> slotAttributes;
    slotAttributes.reserve(vertex.attributes.size());
    size_t matrixSlot = SIZE_MAX;
    for (size_t i = 0; i < vertex.attributes.size(); ++i) {
        const shader::Type& t = vertex.attributes[i].type;
        const std::string& name = vertex.attributes[i].name;
        const bool matrixColumn = shader::isMatrixColumn(vertex.attributes[i]);
        attributes[i] = {};
        // three's skinning() reads skinIndex as integers (the skin path's own format); a TSL attribute("skinIndex",
        // "vec4") reads it as float, an ordinary attribute (procedural-animals' DQS skin).
        const bool skinIndex = name == "skinIndex" && t.scalar == shader::Type::Scalar::U32;
        attributes[i].format = skinIndex ? target.skinIndex : vertexFormat(t);
        attributes[i].shaderLocation = vertex.attributes[i].location;
        attributes[i].offset = shader::matrixColumnOffset(vertex.attributes[i]);
        if (shader::sharesMatrixSlot(vertex.attributes, i)) {
            slotAttributes[matrixSlot].push_back(attributes[i]);
            continue;
        }
        if (matrixColumn) matrixSlot = buffers.size();
        slotAttributes.push_back({attributes[i]});
        WGPUVertexBufferLayout& layout = buffers.emplace_back();
        layout = {};
        layout.arrayStride = matrixColumn ? 64
                                 : skinIndex  ? (target.skinIndex == WGPUVertexFormat_Uint8x4    ? 4
                                                 : target.skinIndex == WGPUVertexFormat_Uint16x4 ? 8
                                                                                                 : 16)
                                              : uint64_t{t.rows} * 4;
        const bool perInstance = matrixColumn || name == "instanceColor" || (i < 64 && (target.instanceStepMask >> i) & 1u);
        layout.stepMode = perInstance ? WGPUVertexStepMode_Instance : WGPUVertexStepMode_Vertex;
    }
    for (size_t slot = 0; slot < buffers.size(); ++slot) {
        buffers[slot].attributeCount = slotAttributes[slot].size();
        buffers[slot].attributes = slotAttributes[slot].data();
    }
#ifdef __EMSCRIPTEN__
    if (pending) wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);
#endif
    WGPUShaderModule vs = module(vertex.wgsl.code);
    WGPUShaderModule fs = fragment ? module(fragment->wgsl.code) : nullptr;
    WGPURenderPipelineDescriptor desc = {};
    desc.layout = target.layout;
    desc.vertex.module = vs;
    WGPU_SET_ENTRY_POINT(desc.vertex, "main");
    desc.vertex.bufferCount = buffers.size();
    desc.vertex.buffers = buffers.data();
    desc.primitive.topology = target.topology;
    desc.primitive.stripIndexFormat = target.stripIndexFormat;
    desc.primitive.cullMode = target.cull;
    desc.primitive.frontFace = target.frontFace;
    desc.multisample.count = target.sampleCount;
    desc.multisample.mask = 0xffffffffu;
    desc.multisample.alphaToCoverageEnabled = target.alphaToCoverage && target.sampleCount > 1;
    WGPUDepthStencilState depth = {};
    depth.format = target.depth;
    depth.depthWriteEnabled = target.depthWrite ? WGPU_OPTIONAL_BOOL_TRUE : WGPU_OPTIONAL_BOOL_FALSE;
    depth.depthCompare = target.depthCompare;
    // WebGPU takes a depth bias on triangles only: a line or point pipeline with one is refused, and
    // the 4x aux pass biased the shooter's tracer lines that way.
    const bool triangles = target.topology == WGPUPrimitiveTopology_TriangleList ||
                           target.topology == WGPUPrimitiveTopology_TriangleStrip;
    depth.depthBias = triangles ? target.depthBias : 0;
    depth.depthBiasSlopeScale = triangles ? target.depthBiasSlopeScale : 0;
    if (target.depth != WGPUTextureFormat_Undefined) desc.depthStencil = &depth;
    WGPUColorTargetState color = {};
    color.format = target.color;
    color.writeMask = !target.colorWrite ? WGPUColorWriteMask_None : target.blend == 4 ? WGPUColorWriteMask_Alpha : target.blend == 6 ? WGPUColorWriteMask_Blue : WGPUColorWriteMask_All;
    // WebGPUPipelineUtils._getBlending without premultiplied alpha: NormalBlending, or AdditiveBlending;
    // 3 is premultiplied "over", a UI overlay's frame whose colour already carries its alpha.
    const WGPUBlendFactor dst = target.blend == 2 ? WGPUBlendFactor_One : WGPUBlendFactor_OneMinusSrcAlpha;
    const WGPUBlendFactor src = target.blend == 3 ? WGPUBlendFactor_One : WGPUBlendFactor_SrcAlpha;
    WGPUBlendState blend = {};
    blend.color = {WGPUBlendOperation_Add, src, dst};
    blend.alpha = {WGPUBlendOperation_Add, WGPUBlendFactor_One, dst};
    // 4 scales the destination by 1 - alpha and adds nothing: a transparent draw's responsive mark in the motion flag.
    if (target.blend == 4) blend.color = blend.alpha = {WGPUBlendOperation_Add, WGPUBlendFactor_Zero, WGPUBlendFactor_OneMinusSrcAlpha};
    // 6 clears only the complete-motion channel (.z) to 0 while preserving fillVelocity's xy motion and responsive .w.
    if (target.blend == 6) blend.color = blend.alpha = {WGPUBlendOperation_Add, WGPUBlendFactor_Zero, WGPUBlendFactor_Zero};
    // 5: a material's own state (materialBlend), 5 bits a factor and 3 an operation.
    if (target.blend == 5) {
        const auto bits = [&](int at, int width) { return (target.blendState >> at) & ((1u << width) - 1); };
        blend.color = {WGPUBlendOperation(bits(10, 3)), WGPUBlendFactor(bits(0, 5)), WGPUBlendFactor(bits(5, 5))};
        blend.alpha = {WGPUBlendOperation(bits(23, 3)), WGPUBlendFactor(bits(13, 5)), WGPUBlendFactor(bits(18, 5))};
    }
    if (target.blend) color.blend = &blend;
    std::array<WGPUColorTargetState, 1 + std::tuple_size_v<decltype(target.moreColors)>> colors{color};
    size_t colorCount = target.color != WGPUTextureFormat_Undefined ? 1 : 0;
    for (const WGPUTextureFormat format : target.moreColors) {
        if (!colorCount || format == WGPUTextureFormat_Undefined) break;
        colors[colorCount] = {};
        colors[colorCount].format = format;
        colors[colorCount].writeMask = colourTargetWritten(colorCount, target.colorWrite, target.moreWrites,
                                                           target.materialColorWrite)
            ? WGPUColorWriteMask_All
            : WGPUColorWriteMask_None;
        ++colorCount;
    }
    WGPUFragmentState fragmentState = {};
    if (fs) {
        fragmentState.module = fs;
        WGPU_SET_ENTRY_POINT(fragmentState, "main");
        // A depth-only pass keeps a fragment stage only to discard (a masked shadow caster): no target.
        fragmentState.targetCount = colorCount;
        fragmentState.targets = colorCount ? colors.data() : nullptr;
        desc.fragment = &fragmentState;
    }
    WGPURenderPipeline pipeline = nullptr;
#ifdef __EMSCRIPTEN__
    if (pending) {
        WGPUCreateRenderPipelineAsyncCallbackInfo callback = {};
        callback.mode = WGPUCallbackMode_AllowProcessEvents;
        callback.userdata1 = new std::shared_ptr<Pending>(pending);
        callback.callback = [](WGPUCreatePipelineAsyncStatus status, WGPURenderPipeline result,
                               WGPUStringView message, void* data, void*) {
            std::unique_ptr<std::shared_ptr<Pending>> request(static_cast<std::shared_ptr<Pending>*>(data));
            const std::string error = status == WGPUCreatePipelineAsyncStatus_Success ? ""
                : message.data ? std::string(message.data, message.length == WGPU_STRLEN ? std::char_traits<char>::length(message.data) : message.length)
                               : "async creation failed";
            (*request)->complete(result, error);
        };
        wgpuDeviceCreateRenderPipelineAsync(device, &desc, callback);
    } else
#endif
        pipeline = wgpuDeviceCreateRenderPipeline(device, &desc);
#ifdef __EMSCRIPTEN__
    if (pending) {
        WGPUPopErrorScopeCallbackInfo callback = {};
        callback.mode = WGPUCallbackMode_AllowProcessEvents;
        callback.userdata1 = new std::shared_ptr<Pending>(pending);
        callback.callback = [](WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message,
                               void* data, void*) {
            std::unique_ptr<std::shared_ptr<Pending>> request(static_cast<std::shared_ptr<Pending>*>(data));
            if (status == WGPUPopErrorScopeStatus_Success && type == WGPUErrorType_NoError) return;
            (*request)->complete(nullptr, message.data
                ? std::string(message.data, message.length == WGPU_STRLEN ? std::char_traits<char>::length(message.data) : message.length)
                : "shader validation failed");
        };
        wgpuDevicePopErrorScope(device, callback);
    }
#endif
    return pipeline;
}

PipelineLayoutCache::~PipelineLayoutCache() {
    for (auto& [key, layout] : pipelines_)
        if (layout) wgpuPipelineLayoutRelease(layout);
    for (auto& [key, layout] : bindGroups_)
        if (layout) wgpuBindGroupLayoutRelease(layout);
}

WGPUBindGroupLayout PipelineLayoutCache::bindGroup(const std::string& key,
                                                   const std::vector<WGPUBindGroupLayoutEntry>& entries) {
    if (const auto found = bindGroups_.find(key); found != bindGroups_.end()) {
        wgpuBindGroupLayoutAddRef(found->second);
        return found->second;
    }
    WGPUBindGroupLayoutDescriptor descriptor = {};
    descriptor.entryCount = entries.size();
    descriptor.entries = entries.data();
    WGPUBindGroupLayout layout = wgpuDeviceCreateBindGroupLayout(device_, &descriptor);
    if (!layout) return nullptr;
    bindGroups_.emplace(key, layout);  // the cache owns the creation reference
    wgpuBindGroupLayoutAddRef(layout);  // and the caller owns the one it asked for
    return layout;
}

WGPUPipelineLayout PipelineLayoutCache::pipeline(const std::string& key, WGPUBindGroupLayout first,
                                                 WGPUBindGroupLayout second, WGPUBindGroupLayout third) {
    if (const auto found = pipelines_.find(key); found != pipelines_.end()) {
        wgpuPipelineLayoutAddRef(found->second);
        return found->second;
    }
    WGPUBindGroupLayout layouts[3] = {first, second, third};
    WGPUPipelineLayoutDescriptor descriptor = {};
    descriptor.bindGroupLayoutCount = third ? 3 : 2;
    descriptor.bindGroupLayouts = layouts;
    WGPUPipelineLayout layout = wgpuDeviceCreatePipelineLayout(device_, &descriptor);
    if (!layout) return nullptr;
    pipelines_.emplace(key, layout);
    wgpuPipelineLayoutAddRef(layout);
    return layout;
}

}  // namespace tn::engine
