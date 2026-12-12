#include "engine/renderer/render_target_pass.h"

#include "engine/renderer/render_database.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <functional>
#include <memory>
#include <string>
#include <utility>

namespace tn::engine {

namespace {

struct TargetGpu {
    std::unique_ptr<Renderer> renderer;
    std::unique_ptr<RenderDatabase> database;
    bool rendered = false;  // the target's colour holds a render (else it is drawn empty before a read)
    // An array target's layers, with the view a material samples (RenderTarget::layers > 1).
    WGPUTexture array = nullptr;
    WGPUTextureView arrayView = nullptr;
    uint32_t arrayWidth = 0, arrayHeight = 0, levels = 1;
    TargetGpu() = default;
    TargetGpu(const TargetGpu&) = delete;
    TargetGpu& operator=(const TargetGpu&) = delete;
    ~TargetGpu() { releaseArray(); }
    void releaseArray() {
        if (arrayView) wgpuTextureViewRelease(arrayView);
        if (array) { wgpuTextureDestroy(array); wgpuTextureRelease(array); }
        arrayView = nullptr; array = nullptr;
    }
};

/** What three clears an MRT attachment after the first to (WebGPUBackend `_clearValue`). */
constexpr std::array<double, 4> kSecondaryClear{0, 0, 0, 1};

/** three's mip filters: the target keeps a full chain for them, else one level. */
bool mipFiltered(const Texture& texture) {
    const auto filter = static_cast<TextureFilter>(texture.minFilter);
    return filter != TextureFilter::Nearest && filter != TextureFilter::Linear;
}

float halfToFloat(uint16_t bits) {
    const int exponent = (bits >> 10) & 31;
    const int mantissa = bits & 1023;
    const float magnitude = exponent == 0 ? std::ldexp(float(mantissa), -24)
                          : exponent == 31 ? (mantissa ? std::nanf("") : INFINITY)
                                           : std::ldexp(float(mantissa | 1024), exponent - 25);
    return bits & 0x8000 ? -magnitude : magnitude;
}

uint16_t unormByteToHalf(uint8_t byte) {
    if (byte == 0) return 0;
    // Every nonzero UNORM8 value is normal in binary16 and lies between its rounding ties.
    const uint32_t value = std::bit_cast<uint32_t>(byte / 255.0f);
    constexpr uint32_t exponentBiasDifference = (127u - 15u) << 23;
    return uint16_t((value - exponentBiasDifference + (1u << 12)) >> 13);
}

TargetGpu& gpuOf(Renderer& main, RenderTarget& target) {
    if (!target.gpu) {
        auto gpu = std::make_shared<TargetGpu>();
        gpu->renderer = main.sibling(true);
        gpu->renderer->skipOutputPass();
        gpu->renderer->gpu().batchSubmits();  // its draw reaches the queue with the frame's next submit
        // A FloatType target keeps float32: a half float rounds a value fed back each frame (auto exposure).
        // Without float32-blendable a blended draw into RGBA32Float fails validation, so it falls back to half.
        const bool float32 = target.texture->isFloat() && main.float32Blendable();
        if (target.texture->isFloat() && !float32) {
            target.halfPrecision = true;
            std::fprintf(stderr, "TN_NATIVE_FLOAT_TARGET_HALF: a FloatType render target is stored as half float "
                                 "because the device lacks float32-blendable\n");
        }
        // three's RGFormat stores two channels; a material reads it as (r, g, 0, 1).
        const bool rg = target.texture->format == kTextureRGFormat;
        const auto floatFormat = rg ? WGPUTextureFormat_RG32Float : WGPUTextureFormat_RGBA32Float;
        const auto halfFormat = rg ? WGPUTextureFormat_RG16Float : WGPUTextureFormat_RGBA16Float;
        const auto byteFormat = rg ? WGPUTextureFormat_RG8Unorm : WGPUTextureFormat_RGBA8Unorm;
        gpu->renderer->setSceneFormat(target.texture->type == kTextureUnsignedByteType ? byteFormat
                                     : float32 ? floatFormat : halfFormat);
        gpu->database = std::make_unique<RenderDatabase>(main.features());
        target.gpu = std::move(gpu);
    }
    auto& gpu = *static_cast<TargetGpu*>(target.gpu.get());
    gpu.renderer->setSize(target.width, target.height);  // a no-op at the same extent
    if (target.layers > 1 && (!gpu.array || gpu.arrayWidth != target.width || gpu.arrayHeight != target.height)) {
        gpu.releaseArray();
        gpu.levels = mipFiltered(*target.texture)
                         ? uint32_t(std::floor(std::log2(double(std::max(target.width, target.height))))) + 1 : 1;
        gpu.array = gpu.renderer->createLayerArray(target.width, target.height, target.layers, gpu.levels);
        WGPUTextureViewDescriptor view = {};
        view.dimension = WGPUTextureViewDimension_2DArray;
        view.format = gpu.renderer->sceneFormat();
        view.mipLevelCount = gpu.levels;
        view.arrayLayerCount = target.layers;
        gpu.arrayView = wgpuTextureCreateView(gpu.array, &view);
        gpu.arrayWidth = target.width; gpu.arrayHeight = target.height;
    }
    return gpu;
}

}  // namespace

const Renderer::FrameStats* renderTargetFrameStats(const RenderTarget& target) {
    const auto* gpu = static_cast<const TargetGpu*>(target.gpu.get());
    return gpu && gpu->rendered ? &gpu->renderer->lastFrame() : nullptr;
}

bool renderTargetEnvironmentPending(const RenderTarget& target) {
    return target.gpu && static_cast<const TargetGpu*>(target.gpu.get())->renderer->environmentPending();
}

std::vector<std::string> renderToTarget(Renderer& main, RenderTarget& target, Object3D& root, Camera& camera,
                                        std::array<double, 4> clear, bool shadowMap, bool deferred, bool primary,
                                        bool autoClear, uint32_t layer) {
    if (layer >= target.layers)
        return {"TN_NATIVE_RENDER_TARGET_LAYER: layer " + std::to_string(layer) + " is outside the target's " +
                std::to_string(target.layers) + " layer(s)"};
    if (target.layers > 1) deferred = false;  // the copy into the layer reads this draw's colour now
    if (deferred && target.depthTexture)
        return {"TN_NATIVE_DEFERRED_TARGET_DEPTH: a deferred render target cannot carry a depth texture"};
    main.flushDeferred(&target);  // an earlier plan for this target is recorded first, never dropped or drawn twice
    TargetGpu& gpu = gpuOf(main, target);
    // three's MRT: each attachment draws the scene with the material outputs named after its texture (resolveMrt).
    if (gpu.database->mrtName != target.texture->name || gpu.database->mrtPrimary != primary) {
        gpu.database = std::make_unique<RenderDatabase>(main.features());
        gpu.database->mrtName = target.texture->name;
        gpu.database->mrtPrimary = primary;
    }
    gpu.database->shadowMapEnabled = shadowMap;
    gpu.database->autoClear = autoClear;
    gpu.renderer->setSourceAttachments(main.sceneColorView(), main.sceneDepthView());
    gpu.renderer->setPostSource(&main);
    if (deferred) {
        std::vector<std::function<void()>> jobs;
        struct Reset {
            RenderDatabase& database;
            ~Reset() { database.encodeJobs = nullptr; }
        } reset{*gpu.database};
        gpu.database->encodeJobs = &jobs;
        gpu.database->render(*gpu.renderer, root, camera, clear);
        main.deferTarget(&target, target.gpu, std::move(jobs));
    } else {
        gpu.database->render(*gpu.renderer, root, camera, clear);
    }
    gpu.rendered = true;
    if (target.layers > 1)
        gpu.renderer->copySceneColorToLayer(gpu.array, layer, target.layers, gpu.levels, target.texture->generateMipmaps);
    if (target.depthTexture) gpu.renderer->copyDepthToTexture(*target.depthTexture);
    if (gpu.database->diagnostics().empty() && gpu.renderer->diagnostics().empty() && target.more.empty()) return {};
    std::vector<std::string> diagnostics = gpu.database->diagnostics();
    for (const std::string& message : gpu.renderer->diagnostics()) diagnostics.push_back(message);
    // three's WebGPUBackend clears every attachment after the first to (0, 0, 0, 1), not the renderer's clear colour.
    for (const auto& attachment : target.more)
        for (std::string& message : renderToTarget(main, *attachment, root, camera, kSecondaryClear, shadowMap, deferred, false, autoClear, layer))
            diagnostics.push_back(std::move(message));
    return diagnostics;
}

void clearRenderTarget(Renderer& main, RenderTarget& target, std::array<double, 4> clear, bool color, bool depth) {
    if (!color && !depth) return;
    main.flushDeferred(&target);  // a planned draw lands before the clear, as it was issued
    TargetGpu& gpu = gpuOf(main, target);
    gpu.renderer->keepContents(!color, !depth);
    gpu.renderer->render({}, CameraState{}, LightState{}, clear);  // an empty pass: only its load ops act
    gpu.rendered = true;
    for (const auto& attachment : target.more) clearRenderTarget(main, *attachment, kSecondaryClear, color, depth);
}

WGPUTextureView renderTargetView(Renderer& main, RenderTarget& target) {
    TargetGpu& gpu = gpuOf(main, target);
    if (target.layers > 1) return gpu.arrayView;  // its layers hold what each draw copied; an undrawn layer reads zero
    if (!gpu.rendered) {
        gpu.renderer->render({}, CameraState{}, LightState{}, {0, 0, 0, 0});
        gpu.rendered = true;
    }
    return gpu.renderer->sceneColorView();
}

WGPUTexture renderTargetTexture(Renderer& main, RenderTarget& target) {
    renderTargetView(main, target);
    return gpuOf(main, target).renderer->sceneColorTexture();
}

GpuStatus readRenderTarget(RenderTarget& target, uint32_t x, uint32_t y, uint32_t width, uint32_t height,
                           ReadbackCallback done, uint32_t layer, uint32_t level) {
    if (!done) return GpuStatus::OutOfRange;
    if (!target.gpu) return GpuStatus::InvalidHandle;
    auto& gpu = *static_cast<TargetGpu*>(target.gpu.get());
    const bool layered = target.layers > 1;
    if ((!layered && (layer != 0 || level != 0)) || (layered && (layer >= target.layers || level >= gpu.levels)))
        return GpuStatus::OutOfRange;
    const uint32_t full = std::max(1u, target.width >> level), rows = std::max(1u, target.height >> level);
    if (width == 0 || height == 0 || uint64_t(x) + width > full || uint64_t(y) + height > rows)
        return GpuStatus::OutOfRange;
    const bool floatType = target.texture->isFloat();
    const bool stored32 = floatType && !target.halfPrecision;  // what the GPU texture holds
    const bool storedByte = target.texture->type == kTextureUnsignedByteType;
    const uint32_t channels = target.texture->format == kTextureRGFormat ? 2 : 4;
    ReadbackCallback crop =
        [x, y, width, height, full, floatType, stored32, storedByte, channels, done = std::move(done)](
            GpuReadStatus status, std::vector<uint8_t> bytes) {
            if (status != GpuStatus::Ok) {
                done(std::move(status), {});
                return;
            }
            // The host ABI returns float32 rows for FloatType and half rows for both other texture types.
            const uint32_t stored = (storedByte ? 1 : stored32 ? 4 : 2) * channels;
            const uint32_t out = (floatType ? 4 : 2) * channels;
            std::vector<uint8_t> region(std::size_t(width) * height * out);
            for (uint32_t row = 0; row < height; ++row) {
                const uint8_t* source = bytes.data() + (std::size_t(y + row) * full + x) * stored;
                uint8_t* destination = region.data() + std::size_t(row) * width * out;
                if (stored == out) {
                    std::memcpy(destination, source, std::size_t(width) * out);
                    continue;
                }
                for (std::size_t i = 0; i < std::size_t(width) * channels; ++i) {
                    if (storedByte) {
                        const uint16_t half = unormByteToHalf(source[i]);
                        std::memcpy(destination + i * 2, &half, 2);
                        continue;
                    }
                    uint16_t bits;
                    std::memcpy(&bits, source + i * 2, 2);
                    const float value = halfToFloat(bits);
                    std::memcpy(destination + i * 4, &value, 4);
                }
            }
            done(GpuStatus::Ok, std::move(region));
        };
    return layered ? gpu.renderer->readLayerPixels(gpu.array, layer, level, std::move(crop))
                   : gpu.renderer->readProbePixels(std::move(crop));
}

}  // namespace tn::engine
