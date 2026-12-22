#pragma once

#include "engine/renderer/graph/history.h"
#include "engine/renderer/pipeline_cache.h"
#include "engine/renderer/graph/render_graph.h"
#include "engine/shader/output.h"
#include "engine/shader/standard.h"
#include <webgpu/webgpu.h>
#include <array>
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace tn::engine {

// TRAANode r187 (examples/jsm/tsl/display/TRAANode.js), including its 32-offset jitter, not a generic TAA preset.
using graph::traaJitter;
struct TraaOptions {
    float depthThreshold = 0.0005f;
    float edgeDepthDiff = 0.001f;
    float maxVelocityLength = 128;
    bool useSubpixelCorrection = true;
};

class TraaPass {
public:
    using Matrix = graph::HistoryTracker::Matrix;
    TraaPass(WGPUDevice device, WGPUQueue queue, TraaOptions options);
    ~TraaPass();
    void resize(uint32_t width, uint32_t height);
    void resize(uint32_t inputWidth, uint32_t inputHeight, uint32_t outputWidth, uint32_t outputHeight);
    void setOptions(const TraaOptions& options) { options_ = options; }
    void cameraCut() { history_.cameraCut(0); }
    // The history is RG11B10Ufloat, half the bytes, where the adapter renders to it and the frame is opaque; else
    // RGBA16Float. RG11B10 holds no alpha, so a transparent canvas keeps it (UE 5.8.3 TemporalAA.cpp:612-618).
    void setHistoryAlpha(bool keep);
    WGPUTextureFormat historyFormat() const {
        return narrowHistory_ ? WGPUTextureFormat_RG11B10Ufloat : WGPUTextureFormat_RGBA16Float;
    }
    Matrix begin(const Matrix& projection, const Matrix& world, const Matrix& view,
                 const Matrix* viewProjection = nullptr);
    Matrix previousModel(uint64_t object, const Matrix& world);
    // Two dot-product rows that replace the resolve shader's previous-frame matrix chain. Rows 0..3 multiply the
    // previous clip position for the depth numerator, rows 4..7 for the denominator.
    static std::array<float, 8> historyDepthRows(const Matrix& projection, const Matrix& view,
                                                 const Matrix& previousWorld,
                                                 const Matrix& previousInverseProjection);
    const Matrix& previousProjection() const { return previousProjection_; }
    const Matrix& previousView() const { return previousView_; }
    WGPUTextureView velocityView() const { return velocityView_; }
    WGPUTexture velocityTexture() const { return velocity_; }
    WGPUTextureView resultView() const { return resolveView_; }
    // The velocity every pixel takes from the camera's own motion, rebuilt from the depth buffer. The velocity pass then
    // loads this target and overwrites the pixels of the rigid draws it knows. The sky and the draws it leaves out
    // (skinned, instanced, alpha-tested, transparent, sprites) keep the camera's motion instead of zero.
    void fillVelocity(WGPUCommandEncoder encoder, WGPUTextureView depthView);
    // The resolve seeds its own history from the beauty it resolves (r187 TRAANode.updateBefore): the frame before the
    // first, and the one after a cut or resize, would otherwise blend against a frame that is no longer on screen.
    // `output` and `outputView` take the resolved colour when the caller owns the target (a pass of the post graph, over a
    // frame the graph drew); left null, it lands in `resultView()`.
    void resolve(WGPUCommandEncoder encoder, WGPUTexture beauty, WGPUTextureView beautyView,
                 WGPUTexture depth, WGPUTextureView depthView, WGPUTexture output = nullptr,
                 WGPUTextureView outputView = nullptr);
    bool needsSeed() const { return !history_.historyValid(0); }
    // Texture copies the last `resolve` recorded, by kind (PRD-755). The scene depth is the caller's texture and the
    // resolve only reads it, so its history is the one copy a steady frame keeps.
    struct Copies {
        uint32_t color = 0, depth = 0, mask = 0;
        uint32_t total() const { return color + depth + mask; }
    };
    Copies copiesLastFrame() const { return copiesLastFrame_; }
    // Fixture only: keep copying the resolved frame into the history instead of swapping the slots, the path before
    // PRD-755. One test renders both ways and reads back both, so the swap is proven bit-identical.
    void setHistoryCopyForTest(bool copy) { copyHistoryForTest_ = copy; }
    // What the host reads for `debug().temporal`: the frames begun, the sub-pixel offset the last one jittered by, and
    // whether the next resolve has history to read.
    struct Status {
        uint64_t frame = 0;
        double jitterX = 0, jitterY = 0;
        bool historyValid = false;
        uint32_t inputWidth = 0, inputHeight = 0, outputWidth = 0, outputHeight = 0;
        uint32_t depthHistoryWidth = 0, depthHistoryHeight = 0, historyWidth = 0, historyHeight = 0;
        uint32_t jitterLength = 32;
    };
    Status status() const {
        return {history_.frame(), jitter_[0], jitter_[1], history_.historyValid(0),
                velocity_ ? wgpuTextureGetWidth(velocity_) : 0, velocity_ ? wgpuTextureGetHeight(velocity_) : 0,
                resolve_ ? wgpuTextureGetWidth(resolve_) : 0, resolve_ ? wgpuTextureGetHeight(resolve_) : 0,
                historyDepth_ ? wgpuTextureGetWidth(historyDepth_) : 0, historyDepth_ ? wgpuTextureGetHeight(historyDepth_) : 0,
                historyColor_[0] ? wgpuTextureGetWidth(historyColor_[0]) : 0, historyColor_[0] ? wgpuTextureGetHeight(historyColor_[0]) : 0,
                jitterLength_};
    }
    // One resolve in `kMeasureEvery` counts the pixels whose history it discarded (stats[0]) and pulled into the colour
    // neighbourhood (stats[1]). The owner gives the buffer (8 bytes, storage, copy source and destination) and reads it back
    // after the frame is submitted; `takeMeasure` says whether the last resolve counted, once.
    static constexpr uint64_t kMeasureEvery = 16;
    void setStatsBuffer(WGPUBuffer buffer) { stats_ = buffer ? buffer : ownStats_; }
    struct Measure {
        uint64_t frame = 0;
        uint32_t pixels = 0;
    };
    std::optional<Measure> takeMeasure() {
        if (!measured_) return std::nullopt;
        measured_ = false;
        return Measure{measuredFrame_, outputWidth_ * outputHeight_};
    }
    const graph::RenderGraph& renderGraph() const { return graph_; }
    // Fixture diagnostics only. No allocation/readback unless explicitly enabled by the driver. `first` and `last` are
    // the frames it stages; the default is the window the fixture's capture reads, a test may widen it.
    void enableDebugDump(uint64_t first = 18, uint64_t last = 23);
    struct DebugDump {
        struct Texture {
            WGPUBuffer buffer;
            std::string name;
            uint32_t pitch;
            uint64_t size;
            uint32_t width, height;
            WGPUTextureFormat format;
        };
        std::vector<Texture> pending;
        std::string metadata;
        uint64_t frame = 0;
        uint64_t first = 18, last = 23;
        uint32_t width = 0, height = 0;
        ~DebugDump() { for (const auto& texture : pending) wgpuBufferRelease(texture.buffer); }
    };
    DebugDump* debugDump() const { return debugDump_.get(); }
private:
    std::unique_ptr<DebugDump> debugDump_;
    void stageDebugTexture(WGPUCommandEncoder encoder, WGPUTexture texture, const char* name);
    WGPUDevice device_;
    WGPUQueue queue_;
    TraaOptions options_;
    graph::HistoryTracker history_;
    graph::RenderGraph graph_;
    uint32_t width_ = 0, height_ = 0;
    uint32_t outputWidth_ = 0, outputHeight_ = 0, jitterLength_ = 31;
    Matrix projection_{}, previousProjection_{}, world_{}, previousWorld_{}, view_{}, previousView_{};
    Matrix inverseProjection_{}, previousInverseProjection_{};
    bool started_ = false;
    std::array<double, 2> jitter_{};
    std::array<double, 2> previousJitter_{};
    uint32_t depthGeneration_ = 0;
    WGPUTexture historyDepth_ = nullptr, resolve_ = nullptr, velocity_ = nullptr;
    WGPUTextureView historyDepthView_ = nullptr, resolveView_ = nullptr, velocityView_ = nullptr;
    // The colour and the motion mask the resolve reads and writes: it reads one slot and writes the other, then they
    // swap, so the frame it just resolved is the next frame's history with no copy (PRD-755).
    WGPUTexture historyColor_[2] = {}, dynamic_[2] = {};
    WGPUTextureView historyView_[2] = {}, dynamicView_[2] = {};
    uint32_t historySlot_ = 0;
    bool copyHistoryForTest_ = false;
    bool narrowHistory_ = false;
    bool narrowSupported() const;
    void buildResolvePipeline();
    WGPUBuffer uniforms_ = nullptr;
    Copies copiesLastFrame_{};
    WGPUBuffer ownStats_ = nullptr, stats_ = nullptr;
    bool measured_ = false;
    uint64_t measuredFrame_ = 0;
    WGPUSampler sampler_ = nullptr;
    WGPURenderPipeline pipeline_ = nullptr, fillPipeline_ = nullptr;
    WGPUBuffer fillUniforms_ = nullptr;
    WGPUBindGroupLayout layout_ = nullptr, fillLayout_ = nullptr;
    RecentBindGroups fillGroups_, resolveGroups_;
    void releaseTargets();
};

// VelocityNode: current/previous *unjittered* clip positions of the draw's local vertex, then NDC subtraction.
// The default variant is a rigid draw; a skinned, morphed or position-node variant deforms the vertex as the
// colour pass does and carries it through last frame's model, view and projection (last frame's bones are not kept).
shader::OutputPrograms traaVelocityPrograms(const shader::VertexVariant& variant = {});
const char* traaResolveWgsl();
const char* traaFillWgsl();

} // namespace tn::engine
