#include "check.h"
#include "fixture/traa_dump.h"
#include "engine/foundation/math/Matrix.h"
#include "engine/foundation/waste_counters.h"
#include "engine/renderer/render_database.h"
#include "engine/scene/geometries.h"
#include "engine/scene/lights.h"
#include "engine/shader/wgsl_strip.h"
#include "engine/scene/nodes.h"
#include "engine/scene/texture.h"
#include "engine/renderer/renderer.h"
#include "engine/renderer/post/traa.h"
#include "engine/renderer/post/effects.h"
#include "engine/shader/graph/post_effects.h"
#include "mystral/webgpu/context.h"
#include "mystral/webgpu_compat.h"

#include <algorithm>
#include <array>
#include <bit>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <optional>
#include <string>
#include <thread>

using namespace tn::engine;

namespace {

// The resolve pass composes the previous-frame depth transform on the CPU into two rows. Check the rows against the
// shader's original operation-for-operation math: inverse projection, perspective divide, world, view, projection, z / w.
void historyDepthRows() {
    using Matrix = TraaPass::Matrix;
    const auto transform = [](const Matrix& matrix, std::array<double, 4> v) {
        return std::array<double, 4>{
            matrix[0] * v[0] + matrix[4] * v[1] + matrix[8] * v[2] + matrix[12] * v[3],
            matrix[1] * v[0] + matrix[5] * v[1] + matrix[9] * v[2] + matrix[13] * v[3],
            matrix[2] * v[0] + matrix[6] * v[1] + matrix[10] * v[2] + matrix[14] * v[3],
            matrix[3] * v[0] + matrix[7] * v[1] + matrix[11] * v[2] + matrix[15] * v[3]};
    };
    const auto inverse = [](const Matrix& matrix) {
        Matrix4 result;
        result.elements = matrix;
        result.invert();
        return result.elements;
    };
    const auto reference = [&](const Matrix& projection, const Matrix& view, const Matrix& world,
                               const Matrix& inverseProjection, std::array<double, 4> clip) {
        const auto previous = transform(inverseProjection, clip);
        const auto positionWorld = transform(world, {previous[0] / previous[3], previous[1] / previous[3],
                                                     previous[2] / previous[3], 1});
        const auto positionView = transform(view, positionWorld);
        const auto projected = transform(projection, {0, 0, positionView[2], 1});
        return projected[2] / projected[3];
    };
    const Matrix perspective{.75, 0, 0, 0, 0, 1, 0, 0, 0, 0, -10.0 / 9, -1, 0, 0, -10.0 / 9, 0};
    const Matrix orthographic{0.2, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, -0.001, 0, 0.1, -0.2, 0.5, 1};
    const double yaw = 0.5, c = std::cos(yaw), s = std::sin(yaw);
    const double twist = 0.3, cw = std::cos(twist), sw = std::sin(twist);
    const Matrix movedWorld{cw, -sw, 0, 0, sw, cw, 0, 0, 0, 0, 1, 0, 0.5, -1.25, 2, 1};
    struct Case { const char* name; Matrix projection, view, world; };
    // The second view's bottom row is non-affine: using M.w instead of previousInverseProjection.w would fail it.
    const Case cases[] = {
        {"perspective", perspective, {c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 1.5, -0.5, -6, 1}, movedWorld},
        {"orthographic", orthographic, {c, 0, -s, 0.2, 0, 1, 0, -0.1, s, 0, c, 0.05, 2, -1, -8, 1}, movedWorld}};
    const std::array<double, 4> clips[] = {{0.5, -0.25, 0.8, 1}, {-0.75, 0.5, 0.35, 1}, {0.1, 0.2, 0.95, 1}};
    for (const auto& item : cases) {
        const auto inverseProjection = inverse(item.projection);
        const auto rows = TraaPass::historyDepthRows(item.projection, item.view, item.world, inverseProjection);
        for (const auto& clip : clips) {
            double numerator = 0, denominator = 0;
            for (size_t i = 0; i < 4; ++i) {
                numerator += rows[i] * clip[i];
                denominator += rows[4 + i] * clip[i];
            }
            const auto got = numerator / denominator;
            const auto want = reference(item.projection, item.view, item.world, inverseProjection, clip);
            if (std::abs(got - want) > 1e-5)
                std::printf("  %s got %.9g, want %.9g\n", item.name, got, want);
            CHECK(std::abs(got - want) <= 1e-5);
        }
    }
}

void rawTargetOmitsUnusedOutput() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer main(context.getInstance(), context.getDevice(), context.getQueue(), events);
    const auto raw = main.sibling(true);
    raw->setSize(8, 8);
    raw->render({}, CameraState{}, LightState{}, {0.25, 0.5, 0.75, 1});
    CHECK(raw->lastFrame().draws == 0);
    const auto output = main.sibling();
    output->setSize(8, 8);
    output->render({}, CameraState{}, LightState{}, {0.25, 0.5, 0.75, 1});
    CHECK(output->lastFrame().draws == 1);
}

#if defined(MYSTRAL_WEBGPU_DAWN)
bool rendersPixels(mystral::webgpu::Context& context);
// Execute the production footprint expressions against the original clamped loads,
// including isolated markers, half-valued markers, odd sizes and 1x1 borders.
void traaVelocityFootprint() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto device = context.getDevice();
    const auto queue = context.getQueue();
    EventQueue events;
    GpuResources gpu(context.getInstance(), device, queue, events, 1);
    const std::string production = traaResolveWgsl();
    // The shipped shader is stripped of indentation and of blanks beside `=` (wgsl_strip.h), so the slice names the compact statements.
    const auto start = production.find("let dynamic=motionSample.z !=1;");
    const auto end = production.find("let highClamp=", start);
    CHECK(start != std::string::npos && end != std::string::npos);
    if (start == std::string::npos || end == std::string::npos) return;
    const std::string source = R"WGSL(
@group(0) @binding(0) var velocity: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;
@group(0) @binding(2) var<storage, read_write> mismatches: array<atomic<u32>, 3>;
struct Dimensions { size: vec2<f32> }
@compute @workgroup_size(1) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    let size = textureDimensions(velocity);
    let u = Dimensions(vec2<f32>(size));
    let texel = vec2<i32>(id.xy);
    let currentUV = (vec2<f32>(texel) + 0.5) / u.size;
    let closestPosition = vec2<f32>(texel + vec2<i32>(i32(id.z % 5u) - 2, i32(id.z / 5u) - 2));
    let motionSample = textureLoad(velocity, vec2<i32>(closestPosition), 0);
    let upsampling = true;
)WGSL" + production.substr(start, end - start) + R"WGSL(
    var referenceComplete = motionSample.z > 0.5;
    var referenceDynamic = motionSample.z != 1;
    for (var y = -1; y <= 1; y++) {
        for (var x = -1; x <= 1; x++) {
            let step = vec2<i32>(x,y);
            let pixel = clamp(texel + step, vec2<i32>(0), vec2<i32>(size) - 1);
            referenceComplete = referenceComplete && textureLoad(velocity, pixel, 0).z > 0.5;
            if (x == 0 || y == 0) {
                let nearest = clamp(vec2<i32>(closestPosition) + step, vec2<i32>(0), vec2<i32>(size) - 1);
                referenceDynamic = referenceDynamic || textureLoad(velocity, nearest, 0).z != 1;
            }
        }
    }
    if (referenceComplete != completeMotion) { atomicAdd(&mismatches[0], 1u); }
    if (referenceDynamic != dynamicNeighborhood) { atomicAdd(&mismatches[1], 1u); }
    atomicAdd(&mismatches[2], 1u);
}
)WGSL";
    WGPUShaderModuleWGSLDescriptor_Compat wgsl{};
    WGPUShaderModuleDescriptor shader{};
    setupShaderModuleWGSL(&shader, &wgsl, source.c_str());
    const auto module = wgpuDeviceCreateShaderModule(device, &shader);
    WGPUComputePipelineDescriptor pipelineDesc{};
    pipelineDesc.compute.module = module;
    WGPU_SET_ENTRY_POINT(pipelineDesc.compute, "main");
    const auto pipeline = wgpuDeviceCreateComputePipeline(device, &pipelineDesc);
    CHECK(pipeline != nullptr);
    if (!pipeline) { wgpuShaderModuleRelease(module); return; }
    const auto layout = wgpuComputePipelineGetBindGroupLayout(pipeline, 0);
    WGPUSamplerDescriptor samplerDesc{};
    samplerDesc.maxAnisotropy = 1;
    samplerDesc.magFilter = samplerDesc.minFilter = WGPUFilterMode_Linear;
    samplerDesc.addressModeU = samplerDesc.addressModeV = samplerDesc.addressModeW = WGPUAddressMode_ClampToEdge;
    const auto sampler = wgpuDeviceCreateSampler(device, &samplerDesc);
    const auto counts = gpu.createBuffer(12, WGPUBufferUsage_Storage | WGPUBufferUsage_CopySrc);
    uint32_t comparisons = 0;
    for (const auto size : {std::array<uint32_t, 2>{1, 1}, std::array<uint32_t, 2>{5, 3}}) {
        const auto texture = gpu.createTexture(size[0], size[1], WGPUTextureFormat_RGBA16Float,
                                               WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst);
        const auto view = wgpuTextureCreateView(gpu.texture(texture), nullptr);
        WGPUBindGroupEntry entries[3]{};
        entries[0].binding = 0; entries[0].textureView = view;
        entries[1].binding = 1; entries[1].sampler = sampler;
        entries[2].binding = 2; entries[2].buffer = gpu.buffer(counts); entries[2].size = 12;
        WGPUBindGroupDescriptor groupDesc{};
        groupDesc.layout = layout; groupDesc.entries = entries; groupDesc.entryCount = 3;
        const auto group = wgpuDeviceCreateBindGroup(device, &groupDesc);
        const uint32_t pixels = size[0] * size[1];
        for (uint32_t marker = 0; marker <= pixels; ++marker) {
            for (const uint16_t flag : {uint16_t(0), uint16_t(0x3800), uint16_t(0x4000)}) {
                std::vector<uint16_t> data(pixels * 4, 0x3c00);
                if (marker < pixels) data[marker * 4 + 2] = flag;
                CHECK(gpu.writeTexture(texture, data.data(), data.size() * 2) == GpuStatus::Ok);
                const auto encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
                const auto pass = wgpuCommandEncoderBeginComputePass(encoder, nullptr);
                wgpuComputePassEncoderSetPipeline(pass, pipeline);
                wgpuComputePassEncoderSetBindGroup(pass, 0, group, 0, nullptr);
                wgpuComputePassEncoderDispatchWorkgroups(pass, size[0], size[1], 25);
                wgpuComputePassEncoderEnd(pass); wgpuComputePassEncoderRelease(pass);
                gpu.submit(wgpuCommandEncoderFinish(encoder, nullptr));
                wgpuCommandEncoderRelease(encoder);
                comparisons += pixels * 25;
            }
        }
        wgpuBindGroupRelease(group); wgpuTextureViewRelease(view); gpu.destroy(texture);
    }
    bool done = false;
    CHECK(gpu.readBuffer(counts, 0, 12, [&](GpuStatus status, std::vector<uint8_t> bytes) {
        CHECK(status == GpuStatus::Ok && bytes.size() == 12);
        if (bytes.size() == 12) {
            uint32_t values[3]; std::memcpy(values, bytes.data(), 12);
            std::fprintf(stderr, "TN_TRAA_FOOTPRINT comparisons=%u executed=%u complete=%u cross=%u\n", comparisons, values[2], values[0], values[1]);
            CHECK(values[2] == comparisons);
            CHECK(values[0] == 0 && values[1] == 0);
        }
        done = true;
    }) == GpuStatus::Ok);
    for (int i = 0; i < 4000 && !done; ++i) {
        gpu.poll(); events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(done && comparisons > 18000);
    gpu.destroy(counts); wgpuSamplerRelease(sampler); wgpuBindGroupLayoutRelease(layout);
    wgpuComputePipelineRelease(pipeline); wgpuShaderModuleRelease(module);
}

// Dawn's Null backend validates the complete command stream without a GPU.
void traaValidation() {
    tn::engine::LightState lights;
    tn::engine::DirectLight firstLight, secondLight;
    firstLight.id = uint64_t(41); secondLight.id = uint64_t(41) + 1;
    firstLight.shadow.emplace(); secondLight.shadow.emplace();
    firstLight.shadow->matrix[12] = 3; secondLight.shadow->matrix[12] = 9;
    lights.direct = {secondLight, firstLight};
    CHECK(lights.shadowMatrix(uint64_t(41))[12] == 3);
    std::swap(lights.direct[0], lights.direct[1]);
    CHECK(lights.shadowMatrix(uint64_t(41))[12] == 3);
    bool missingLight = false;
    try { lights.shadowMatrix(uint64_t(41) + 2); } catch (const std::runtime_error&) { missingLight = true; }
    CHECK(missingLight);


    WGPUInstance instance = wgpuCreateInstance(nullptr);
    WGPUAdapter adapter = nullptr;
    WGPURequestAdapterOptions options{};
    options.backendType = WGPUBackendType_Null;
    WGPURequestAdapterCallbackInfo adapterInfo{};
    adapterInfo.mode = WGPUCallbackMode_AllowProcessEvents;
    adapterInfo.userdata1 = &adapter;
    adapterInfo.callback = [](WGPURequestAdapterStatus, WGPUAdapter a, WGPUStringView, void* user, void*) {
        *static_cast<WGPUAdapter*>(user) = a;
    };
    wgpuInstanceRequestAdapter(instance, &options, adapterInfo);
    wgpuInstanceProcessEvents(instance);
    CHECK(adapter != nullptr);
    if (!adapter) { wgpuInstanceRelease(instance); return; }
    WGPUDevice device = nullptr;
    WGPURequestDeviceCallbackInfo deviceInfo{};
    deviceInfo.mode = WGPUCallbackMode_AllowProcessEvents;
    deviceInfo.userdata1 = &device;
    deviceInfo.callback = [](WGPURequestDeviceStatus, WGPUDevice d, WGPUStringView, void* user, void*) {
        *static_cast<WGPUDevice*>(user) = d;
    };
    wgpuAdapterRequestDevice(adapter, nullptr, deviceInfo);
    wgpuInstanceProcessEvents(instance);
    CHECK(device != nullptr);
    if (!device) { wgpuAdapterRelease(adapter); wgpuInstanceRelease(instance); return; }
    WGPUQueue queue = wgpuDeviceGetQueue(device);
    wgpuDevicePushErrorScope(device, WGPUErrorFilter_Validation);
    {
        TraaPass pass(device, queue, TraaOptions{});
        pass.resize(32, 24);
        const auto& graph = pass.renderGraph();
        const auto compiled = graph.compile();
        CHECK(compiled.ok() && compiled.order.size() == 3);
        if (compiled.order.size() == 3) {
            CHECK(graph.passName(compiled.order[0]) == "traa-velocity");
            CHECK(graph.passName(compiled.order[1]) == "traa-resolve");
            CHECK(graph.passName(compiled.order[2]) == "traa-store-history");
        }
        CHECK(pass.resultView() != nullptr && pass.resultView() != pass.velocityView());
        CHECK(pass.needsSeed());
        // Use real begin/resolve calls so frame advancement and matrix column/sign mistakes
        // are checked against upstream cameras by traa_reference_test.mjs, without a GPU.
        WGPUTextureDescriptor texture{};
        texture.dimension = WGPUTextureDimension_2D; texture.size = {320, 240, 1};
        texture.mipLevelCount = texture.sampleCount = 1;
        texture.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc;
        texture.format = WGPUTextureFormat_RGBA16Float;
        const auto beauty = wgpuDeviceCreateTexture(device, &texture);
        const auto beautyView = wgpuTextureCreateView(beauty, nullptr);
        texture.format = WGPUTextureFormat_Depth32Float;
        const auto depth = wgpuDeviceCreateTexture(device, &texture);
        const auto depthView = wgpuTextureCreateView(depth, nullptr);
        const TraaPass::Matrix identity{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
        const TraaPass::Matrix projections[] = {
            {.75,0,0,0,0,1,0,0,0,0,-10.0/9,-1,0,0,-10.0/9,0},
            {1,0,0,0,0,1,0,0,0,0,-1,0,0,0,0,1}};
        {
            TraaPass manual(device, queue, TraaOptions{});
            manual.resize(320, 240);
            auto authored = projections[0];
            authored[8] += 0.125;
            CHECK(manual.begin(projections[0], identity, identity, &authored) == authored);
        }
        std::cout << std::setprecision(17) << "TRAA_PROJECTIONS [";
        for (int kind = 0; kind < 2; ++kind) {
            TraaPass jitter(device, queue, TraaOptions{});
            jitter.resize(320, 240);
            std::cout << (kind ? ",[" : "[");
            for (int frame = 0; frame < 96; ++frame) {
                const auto matrix = jitter.begin(projections[kind], identity, identity);
                std::cout << (frame ? ",[" : "[");
                for (int j = 0; j < 16; ++j) std::cout << (j ? "," : "") << matrix[j];
                std::cout << "]";
                const auto encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
                jitter.resolve(encoder, beauty, beautyView, depth, depthView);
                const auto commands = wgpuCommandEncoderFinish(encoder, nullptr);
                wgpuQueueSubmit(queue, 1, &commands);
                wgpuCommandBufferRelease(commands); wgpuCommandEncoderRelease(encoder);
            }
            CHECK(!jitter.needsSeed());
            jitter.cameraCut();
            CHECK(jitter.needsSeed());
            std::cout << "]";
        }
        std::cout << "]\n";
        wgpuTextureViewRelease(beautyView); wgpuTextureViewRelease(depthView);
        wgpuTextureRelease(beauty); wgpuTextureRelease(depth);
        EventQueue events;
        Renderer renderer(instance, device, queue, events);
        renderer.setSize(32, 24);
        renderer.setOutput(OutputState{});
        renderer.setRenderScale(0.5f);
        CHECK(!renderer.temporalUpscale());
        CHECK(renderer.viewMipBias() == 0);  // no temporal pass: Unreal biases only an upscaled view
        CHECK(renderer.inputWidth() == 32 && renderer.inputHeight() == 24);
        for (const float scale : {0.24f, 1.01f, std::nanf("")}) {
            bool invalidScale = false;
            try { renderer.setRenderScale(scale); } catch (const std::runtime_error&) { invalidScale = true; }
            CHECK(invalidScale);
        }
        renderer.setTraa(TraaOptions{});
        CHECK(renderer.temporalUpscale());
        CHECK(renderer.width() == 32 && renderer.height() == 24);
        CHECK(renderer.inputWidth() == 16 && renderer.inputHeight() == 12);
        CameraState camera;
        camera.projectionMatrix = camera.matrixWorld = camera.matrixWorldInverse =
            {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        const float triangle[] = {-1, -1, 0.5, 1, -1, 0.5, 0, 1, 0.5};
        BufferStore positions(Scalar::F32, 9);
        positions.write(0, triangle, sizeof triangle);
        shader::StandardMaterial material;
        DrawItem item;
        item.key = item.id = 1; item.kind = MaterialKind::Basic;
        item.positions = &positions; item.material = &material; item.matrixWorld = camera.matrixWorld;
        const std::span<const DrawItem> items(&item, 1);
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        item.matrixWorld[12] += 0.01;
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        renderer.cutHistory();
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        // PRD-539 lever 7, Unreal's view mip bias: -log2(1 / fraction) - 0.3, at least -2, ceiled to 1/128.
        CHECK(renderer.viewMipBias() == std::ceil((-1.0 - 0.3) * 128) / 128);  // 0.5
        renderer.setRenderScale(1.0f);
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        CHECK(renderer.viewMipBias() == std::ceil(-0.3 * 128) / 128);  // TSR at 100% still biases
        renderer.setRenderScale(0.25f);
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        CHECK(renderer.viewMipBias() == -2.0);  // -2.3 held at r.ViewTextureMipBias.Min
        renderer.setRenderScale(0.5f);
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        renderer.setSize(16, 12);
        CHECK(renderer.inputWidth() == 8 && renderer.inputHeight() == 6);
        renderer.render(items, camera, LightState{}, {0.1, 0.2, 0.3, 0.5});
        bool readDone = false;
        renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> pixels) {
            CHECK(status == GpuStatus::Ok && pixels.size() == 16 * 12 * 4);
            readDone = true;
        });
        for (int i = 0; i < 1000 && !readDone; ++i) { renderer.poll(); events.drain(); }
        CHECK(readDone);
        namespace g = shader::graph;
        auto temporal = std::make_shared<g::PostEffect>();
        temporal->kind = "TRAANode";
        temporal->output = "scene";
        temporal->inputs = {g::texture("scene", g::uv()), g::texture("depth", g::uv()), g::texture("velocity", g::uv())};
        renderer.setPostGraph(g::effectNode(temporal));
        CHECK(renderer.inputWidth() == 8 && renderer.inputHeight() == 6);
        renderer.setSize(19, 13);
        renderer.setRenderScale(0.25f);
        CHECK(renderer.inputWidth() == 5 && renderer.inputHeight() == 4);
        renderer.setSize(16, 12);
        renderer.setPostGraph(nullptr);
        CHECK(!renderer.temporalUpscale());
        CHECK(renderer.inputWidth() == 16 && renderer.inputHeight() == 12);
    }
    // PRD-741: an upsampling resolve keeps velocity and depth at the input size and the colour
    // history and resolve at the output size. Dawn exposes no view-to-texture getter, so real
    // input/output targets make a wrong internal size a copy-extent or attachment validation error.
    {
        const auto texture = [&](uint32_t width, uint32_t height, WGPUTextureFormat format,
                                 WGPUTextureUsage usage) {
            WGPUTextureDescriptor desc{};
            desc.dimension = WGPUTextureDimension_2D; desc.size = {width, height, 1};
            desc.mipLevelCount = desc.sampleCount = 1; desc.format = format; desc.usage = usage;
            return wgpuDeviceCreateTexture(device, &desc);
        };
        const auto identity = TraaPass::Matrix{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
        const auto resolveAt = [&](uint32_t inputWidth, uint32_t inputHeight,
                                   uint32_t outputWidth, uint32_t outputHeight) {
            TraaPass upscale(device, queue, TraaOptions{});
            upscale.resize(inputWidth, inputHeight, outputWidth, outputHeight);
            const auto status = upscale.status();
            CHECK(status.inputWidth == inputWidth && status.inputHeight == inputHeight);
            CHECK(status.depthHistoryWidth == inputWidth && status.depthHistoryHeight == inputHeight);
            CHECK(status.outputWidth == outputWidth && status.outputHeight == outputHeight);
            CHECK(status.historyWidth == outputWidth && status.historyHeight == outputHeight);
            const auto ratio = std::max(double(outputWidth) / inputWidth, double(outputHeight) / inputHeight);
            CHECK(status.jitterLength >= 8.0 * ratio * ratio);
            CHECK(traaJitter(0, status.jitterLength) == traaJitter(status.jitterLength, status.jitterLength));
            const auto colour = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc |
                                WGPUTextureUsage_CopyDst | WGPUTextureUsage_RenderAttachment;
            const auto beauty = texture(inputWidth, inputHeight, WGPUTextureFormat_RGBA16Float, colour);
            const auto depth = texture(inputWidth, inputHeight, WGPUTextureFormat_Depth32Float,
                                       WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc |
                                           WGPUTextureUsage_CopyDst);
            const auto output = texture(outputWidth, outputHeight, WGPUTextureFormat_RGBA16Float, colour);
            const auto beautyView = wgpuTextureCreateView(beauty, nullptr);
            const auto depthView = wgpuTextureCreateView(depth, nullptr);
            const auto outputView = wgpuTextureCreateView(output, nullptr);
            const bool dump = inputWidth == 13;
            if (dump) upscale.enableDebugDump();
            for (int frame = 0; frame < (dump ? 20 : 3); ++frame) {
                const auto encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
                upscale.begin(identity, identity, identity);
                upscale.fillVelocity(encoder, depthView);
                upscale.resolve(encoder, beauty, beautyView, depth, depthView, output, outputView);
                const auto commands = wgpuCommandEncoderFinish(encoder, nullptr);
                wgpuQueueSubmit(queue, 1, &commands);
                wgpuCommandBufferRelease(commands); wgpuCommandEncoderRelease(encoder);
            }
            if (dump) {
                CHECK(!upscale.debugDump()->pending.empty());
                for (const auto& staged : upscale.debugDump()->pending) {
                    const bool input = staged.name == "beauty" || staged.name == "velocity";
                    CHECK(staged.width == (input ? inputWidth : outputWidth));
                    CHECK(staged.height == (input ? inputHeight : outputHeight));
                    CHECK(staged.size == uint64_t(staged.pitch) * staged.height);
                }
            }
            CHECK(!upscale.needsSeed());
            upscale.resize(inputWidth, inputHeight, outputWidth, outputHeight + 1);
            CHECK(upscale.needsSeed() && upscale.status().historyHeight == outputHeight + 1);
            wgpuTextureViewRelease(outputView); wgpuTextureRelease(output);
            wgpuTextureViewRelease(depthView); wgpuTextureRelease(depth);
            wgpuTextureViewRelease(beautyView); wgpuTextureRelease(beauty);
        };
        resolveAt(1280, 720, 1920, 1080);
        resolveAt(13, 9, 19, 13);
        resolveAt(27, 27, 100, 100);
        resolveAt(27, 32, 100, 100);
        const auto rejects = [&](uint32_t inputWidth, uint32_t inputHeight,
                                 uint32_t outputWidth, uint32_t outputHeight) {
            TraaPass invalid(device, queue, TraaOptions{});
            try { invalid.resize(inputWidth, inputHeight, outputWidth, outputHeight); }
            catch (const std::exception&) { return true; }
            return false;
        };
        CHECK(rejects(0, 9, 19, 13));
        CHECK(rejects(13, 9, 0, 13));
        CHECK(rejects(13, 9, 1920, 1080)); // input/output far below the documented 0.25 floor
    }
    {
        shader::graph::PostPass before, resolve, after, fixed;
        before.host = after.host = fixed.host = "fixture";
        before.output = "before"; before.reads = {{"beauty", "scene"}};
        resolve.host = "traa"; resolve.output = "resolve";
        resolve.reads = {{"beauty", "before"}, {"depth", "depth"}};
        after.output = "after"; after.reads = {{"beauty", "resolve"}};
        fixed.output = "fixed"; fixed.reads = {{"beauty", "after"}}; fixed.width = 7; fixed.height = 5;
        PostEffects effects(device, queue, {before, resolve, after, fixed});
        effects.resize(1280, 720, 1920, 1080);
        CHECK((effects.targetSize("before") == std::array<uint32_t, 2>{1280, 720}));
        CHECK((effects.targetSize("resolve") == std::array<uint32_t, 2>{1920, 1080}));
        CHECK((effects.targetSize("after") == std::array<uint32_t, 2>{1920, 1080}));
        CHECK((effects.targetSize("fixed") == std::array<uint32_t, 2>{7, 5}));
        bool missing = false;
        try { effects.targetSize("missing"); } catch (const std::out_of_range&) { missing = true; }
        CHECK(missing);
        PostEffects early(device, queue, {before});
        early.resize(1280, 720, 1920, 1080, true);
        CHECK((early.targetSize("before") == std::array<uint32_t, 2>{1920, 1080}));
        PostEffects shuffled(device, queue, {after, resolve, before});
        shuffled.resize(1280, 720, 1920, 1080);
        CHECK((shuffled.targetSize("after") == std::array<uint32_t, 2>{1920, 1080}));
    }
    {
        EventQueue events;
        Renderer renderer(instance, device, queue, events);
        renderer.setSize(32, 24);
        Scene scene;
        PerspectiveCamera camera(55, 4.0 / 3, 0.1, 100);
        camera.position.set(0.7, 0, 6); camera.lookAt(0, 0, 0);
        auto sky = std::make_shared<DataTexture>();
        sky->width() = 128; sky->height() = 64; sky->mapping = 303;
        sky->colorSpace = TextureColorSpace::SRGB;
        sky->minFilter = static_cast<uint16_t>(TextureFilter::LinearMipmapLinear);
        sky->magFilter = static_cast<uint16_t>(TextureFilter::Linear);
        sky->data().resize(128 * 64 * 4, 255); sky->needsUpdate();
        scene.backgroundTexture = scene.environment = sky;
        scene.backgroundIntensity = scene.environmentIntensity = 2.5;
        scene.backgroundRotation.set(0.1, 0.4, 0); scene.environmentRotation.set(0.1, 0.4, 0);
        auto material = std::make_shared<Material>(MaterialType::Standard);
        Mesh sphere(makeSphereGeometry(), material); scene.add(sphere);
        RenderDatabase database;
        // Frame-pumped PMREM (PRD-573): the first render starts the full-quality bake and publishes
        // nothing; the frame is skipped, so no draw reaches it and no partial target is exposed.
        CHECK(database.render(renderer, scene, camera, {0, 0, 0, 0}) == 0);
        CHECK(renderer.lastFrame().draws == 0);
        // Without a poll/drain the previous submission's completion is not observed, so a second
        // frame advances nothing either: the completion serial, not queue order, is the gate.
        CHECK(database.render(renderer, scene, camera, {0, 0, 0, 0}) == 0);
        CHECK(renderer.lastFrame().draws == 0);
        // Drain completions and pump one packet per frame until the bake publishes.
        const auto pumpUntilDrawn = [&]() {
            for (int i = 0; i < 800; ++i) {
                renderer.poll();
                events.drain();
                if (database.render(renderer, scene, camera, {0, 0, 0, 0}) != 0) return true;
            }
            return false;
        };
        CHECK(pumpUntilDrawn());
        CHECK(database.diagnostics().empty());
        CHECK(renderer.lastFrame().draws == 3 && renderer.lastFrame().triangles > 0); // sky, sphere, output
        // A source version change invalidates the published cache: the stale target is withheld and
        // the scene draws again only after a fresh full-quality bake completes.
        sky->needsUpdate();
        CHECK(database.render(renderer, scene, camera, {0, 0, 0, 0}) == 0);
        CHECK(pumpUntilDrawn());
        CHECK(renderer.lastFrame().draws == 3);
        // Removing only the background must remove the sky draw even with environment retained.
        scene.backgroundTexture.reset();
        CHECK(database.render(renderer, scene, camera, {0, 0, 0, 0}) != 0);
        CHECK(renderer.lastFrame().draws == 2); // sphere and output
        // A sky narrower than 64 texels bakes and draws, as in three (PMREMGenerator floors the cube size).
        // The engine used to refuse it with TN_NATIVE_ENVIRONMENT_INVALID, which stopped the whole renderer.
        auto small = std::make_shared<DataTexture>();
        small->width() = 32; small->height() = 16; small->mapping = 303;
        small->data().resize(32 * 16 * 4, 200); small->needsUpdate();
        scene.backgroundTexture = scene.environment = small;
        CHECK(pumpUntilDrawn());
        CHECK(database.diagnostics().empty());
        CHECK(renderer.lastFrame().draws == 3); // sky, sphere, output
        scene.backgroundTexture.reset(); scene.environment = sky;
        CHECK(pumpUntilDrawn());
        // A post graph's fullscreen effect passes are draws too: three's Info counts each as one draw of
        // one triangle, so a bloom chain is not invisible to the draw and triangle counters.
        const auto plain = renderer.lastFrame();
        namespace g = shader::graph;
        const auto colour = g::texture("scene", g::uv());
        renderer.setPostGraph(g::add(colour, g::bloom(colour, 0.7, 0.5, 0.2)));
        database.render(renderer, scene, camera, {0, 0, 0, 0});
        const auto post = renderer.lastFrame();
        CHECK(post.draws > plain.draws + 1);
        CHECK(post.draws - plain.draws == post.triangles - plain.triangles);
    }
    bool done = false;
    WGPUPopErrorScopeCallbackInfo errorInfo{};
    errorInfo.mode = WGPUCallbackMode_AllowProcessEvents;
    errorInfo.userdata1 = &done;
    errorInfo.callback = [](WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message, void* user, void*) {
        if (type != WGPUErrorType_NoError) std::fprintf(stderr, "TRAA validation: %.*s\n", int(message.length), message.data);
        CHECK(status == WGPUPopErrorScopeStatus_Success);
        CHECK(type == WGPUErrorType_NoError);
        *static_cast<bool*>(user) = true;
    };
    wgpuDevicePopErrorScope(device, errorInfo);
    wgpuInstanceProcessEvents(instance);
    CHECK(done);
    wgpuQueueRelease(queue); wgpuDeviceRelease(device); wgpuAdapterRelease(adapter); wgpuInstanceRelease(instance);
}
#endif

constexpr double kPi = 3.141592653589793;

// three's SphereGeometry(1, 32, 16) layout: non-indexed is enough for a coverage check.
struct Sphere {
    BufferStore positions{Scalar::F32, 0};
    BufferStore normals{Scalar::F32, 0};
    BufferStore indices{Scalar::U16, 0};
};

std::unique_ptr<Sphere> sphere(int segments, int rings) {
    auto s = std::make_unique<Sphere>();
    std::vector<float> p;
    std::vector<uint16_t> idx;
    for (int y = 0; y <= rings; ++y)
        for (int x = 0; x <= segments; ++x) {
            const double u = double(x) / segments, v = double(y) / rings;
            p.push_back(float(-std::cos(u * 2 * kPi) * std::sin(v * kPi)));
            p.push_back(float(std::cos(v * kPi)));
            p.push_back(float(std::sin(u * 2 * kPi) * std::sin(v * kPi)));
        }
    for (int y = 0; y < rings; ++y)
        for (int x = 0; x < segments; ++x) {
            const uint16_t a = y * (segments + 1) + x + 1, b = y * (segments + 1) + x, c = (y + 1) * (segments + 1) + x,
                           d = (y + 1) * (segments + 1) + x + 1;
            if (y != 0) idx.insert(idx.end(), {a, b, d});
            if (y != rings - 1) idx.insert(idx.end(), {b, c, d});
        }
    s->positions.resize(p.size());
    s->positions.write(0, p.data(), p.size() * 4);
    s->normals.resize(p.size());
    s->normals.write(0, p.data(), p.size() * 4);  // unit sphere: normal == position
    s->indices.resize(idx.size());
    s->indices.write(0, idx.data(), idx.size() * 2);
    return s;
}

// A camera at z = 4 looking down -z, three's PerspectiveCamera(50, aspect, 0.1, 100), WebGPU clip z.
CameraState camera(double aspect) {
    CameraState c;
    c.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 4, 1};
    c.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -4, 1};
    const double top = 0.1 * std::tan(25 * kPi / 180), height = 2 * top, width = aspect * height;
    // three's makePerspective in WebGPUCoordinateSystem, which WebGPURenderer.render switches cameras to.
    const double x = 2 * 0.1 / width, y = 2 * 0.1 / height, cz = -100 / (100 - 0.1), d = -100 * 0.1 / (100 - 0.1);
    c.projectionMatrix = {x, 0, 0, 0, 0, y, 0, 0, 0, 0, cz, -1, 0, 0, d, 0};
    return c;
}

// `camera(aspect)` slid 0.02 along x per frame: the world matrix is the inverse of the view matrix.
CameraState slidingCamera(double aspect, int frame) {
    CameraState c = camera(aspect);
    const double x = 0.02 * frame;
    c.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 4, 1};
    c.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, 0, -4, 1};
    return c;
}

std::vector<uint8_t> read(Renderer& r, EventQueue& events) {
    std::vector<uint8_t> out;
    bool done = false;
    r.readPixels([&](GpuStatus s, std::vector<uint8_t> px) {
        if (s == GpuStatus::Ok) out = std::move(px);
        done = true;
    });
    for (int i = 0; i < 4000 && !done; ++i) {
        r.poll();
        events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return out;
}

void drawRangeUpdatesPixels() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    for (bool retained : {false, true}) {
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(64, 64);
        renderer.setStablePasses(retained);
        renderer.setStableRows(retained);
        for (int shape : {0, 1, 2}) {
            Scene scene;
            PerspectiveCamera camera(50, 1, 0.1, 100);
            camera.position.set(0, 0, 4);
            auto geometry = std::make_shared<BufferGeometry>();
            geometry->setAttribute("position", BufferAttribute::fromFloats({
                -1.6f, -.6f, 0, -.4f, -.6f, 0, -1, .6f, 0,
                 .4f, -.6f, 0, 1.6f, -.6f, 0,  1, .6f, 0,
            }, 3));
            if (shape != 0) geometry->setIndex(BufferAttribute::fromIndices({0, 1, 2, 3, 4, 5}));
            auto material = std::make_shared<Material>(MaterialType::Basic);
            material->color.setHex(0xffffff);
            Mesh mesh(geometry, material);
            if (shape == 2) {
                geometry->addGroup(0, 3, 0);
                geometry->addGroup(3, 3, 1);
                mesh.materials = {material, material};
            }
            scene.add(mesh);
            RenderDatabase database;
            const auto check = [&](double first, double count, bool left, bool right) {
                geometry->setDrawRange(first, count);
                const uint64_t frame = database.render(renderer, scene, camera, {0, 0, 0, 1});
                CHECK(frame != 0);
                CHECK(renderer.stagedDrawFrame(-1, -1, -1) == frame);
                CHECK(renderer.stagedDrawFrame(scene.id(), camera.id(), mesh.id()) == (count == 0 && shape != 2 ? frame : 0));
                CHECK(renderer.stagedDrawFrame(scene.id(), mesh.id(), mesh.id()) == 0);
                CHECK(renderer.stagedDrawFrame(camera.id(), camera.id(), mesh.id()) == 0);
                const auto pixels = read(renderer, events);
                CHECK(pixels.size() == 64 * 64 * 4);
                if (pixels.size() != 64 * 64 * 4) return;
                CHECK((pixels[(32 * 64 + 15) * 4] > 127) == left);
                CHECK((pixels[(32 * 64 + 49) * 4] > 127) == right);
            };
            check(0, 3, true, false);
            check(3, 3, false, true);
            check(0, 0, false, false);
            check(0, std::numeric_limits<double>::infinity(), true, true);
            if (shape == 0) {
                auto decoyGeometry = std::make_shared<BufferGeometry>();
                decoyGeometry->setAttribute("position", geometry->getAttribute("position"));
                Mesh decoy(decoyGeometry, material);
                scene.add(decoy);
                geometry->setDrawRange(0, 0);
                mesh.position.set(100, 0, 0);
                CHECK(database.render(renderer, scene, camera, {0, 0, 0, 1}) != 0);
                CHECK(renderer.lastFrame().draws > 0);
                CHECK(renderer.stagedDrawFrame(scene.id(), camera.id(), mesh.id()) == 0);
                CHECK(renderer.stagedDrawFrame(scene.id(), camera.id(), decoy.id()) == 0);
            }
        }
    }
}

// A constant premultiplied frame must survive TRAA and the shared RenderOutputNode transform.
void traaAlpha() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    WGPUAdapterInfo info{};
    wgpuAdapterGetInfo(context.getAdapter(), &info);
    const bool rendersPixels = info.backendType != WGPUBackendType_Null;
    wgpuAdapterInfoFreeMembers(info);
    if (!rendersPixels) std::fprintf(stderr, "TN_TRAA_ALPHA_REQUIRES_RENDERING_BACKEND: Null cannot verify pixels\n");
    CHECK(rendersPixels);
    if (!rendersPixels) return;
    EventQueue events;
    CameraState camera;
    camera.projectionMatrix = camera.matrixWorld = camera.matrixWorldInverse =
        {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    for (bool srgb : {false, true}) for (double alpha : {0.0, 0.5, 1.0}) {
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, srgb});
        const std::array<double, 4> clear{0.2 * alpha, 0.4 * alpha, 0.6 * alpha, alpha};
        renderer.render({}, camera, LightState{}, clear);
        const auto plain = read(renderer, events);
        renderer.setTraa(TraaOptions{});
        for (int frame = 0; frame < 3; ++frame) {
            renderer.render({}, camera, LightState{}, clear);
            const auto temporal = read(renderer, events);
            CHECK(plain.size() == 16 * 16 * 4 && temporal.size() == plain.size());
            if (plain.size() != 16 * 16 * 4 || temporal.size() != plain.size()) continue;
            const size_t center = (8 * 16 + 8) * 4;
            for (int c = 0; c < 4; ++c) CHECK(std::abs(int(temporal[center + c]) - int(plain[center + c])) <= 1);
            CHECK(temporal[center + 3] == plain[center + 3]);
        }
    }
}

bool rendersPixels(mystral::webgpu::Context& context) {
    WGPUAdapterInfo info{};
    wgpuAdapterGetInfo(context.getAdapter(), &info);
    const bool pixels = info.backendType != WGPUBackendType_Null;
    wgpuAdapterInfoFreeMembers(info);
    return pixels;
}

// A post graph's last node reads `screenSize` in the output pass (the vignette's aspect ratio does). The pass wrote no
// value there: the size read zero, the quotient was NaN and the whole frame came out black.
void outputScreenSize() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 32);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    CameraState camera;
    camera.projectionMatrix = camera.matrixWorld = camera.matrixWorldInverse =
        {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const auto screen = g::uniform("screenSize", shader::Type::vec(2));
    const auto aspect = g::div(g::swizzle(screen, "y"), g::swizzle(screen, "x"));  // 32 / 64
    renderer.setPostGraph(g::vec4({g::mul(g::swizzle(g::texture("scene", g::uv()), "xyz"), g::splat(aspect, 3)), g::float_(1)}));
    renderer.render({}, camera, LightState{}, {1, 1, 1, 1});
    const auto pixels = read(renderer, events);
    CHECK(pixels.size() == 64 * 32 * 4);
    if (pixels.size() == 64 * 32 * 4)
        for (const size_t texel : {size_t{0}, size_t{16 * 64 + 32}, size_t{64 * 32 - 1}})
            for (int c = 0; c < 3; ++c) CHECK(std::abs(int(pixels[texel * 4 + c]) - 128) <= 1);
}

// PRD-771: the post effects' and output pass's CPU is a stage of its own, nested in the encode half, and the meters'
// switch stops every stage so the cost of the meters can be measured with them off.
void postStageIsMetered() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 32);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    CameraState camera;
    camera.projectionMatrix = camera.matrixWorld = camera.matrixWorldInverse =
        {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    renderer.setPostGraph(g::vec4({g::swizzle(g::texture("scene", g::uv()), "xyz"), g::float_(1)}));
    const auto stages = [&] {
        std::array<double, Renderer::kCpuStageCount> now{};
        for (size_t i = 0; i < now.size(); ++i) now[i] = renderer.cpuStageMs(Renderer::CpuStage(i));
        return now;
    };
    CHECK(Renderer::cpuMeters());
    for (int frame = 0; frame < 3; ++frame) renderer.render({}, camera, LightState{}, {1, 1, 1, 1});
    const auto metered = stages();
    CHECK(metered[Renderer::CpuPost] > 0);
    CHECK(metered[Renderer::CpuPost] <= metered[Renderer::CpuEncode]);
    Renderer::setCpuMeters(false);
    for (int frame = 0; frame < 3; ++frame) renderer.render({}, camera, LightState{}, {1, 1, 1, 1});
    Renderer::setCpuMeters(true);
    CHECK(stages() == metered);
}

// A static instance uses the same camera/object velocity as an ordinary rigid draw of the same surface.
// Every pixel of the velocity target remains written (alpha 1), including the camera-filled background.
void traaCameraVelocity() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    BufferStore matrices(Scalar::F32, 16);
    const float identity[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    matrices.write(0, identity, sizeof identity);
    const auto directory = std::filesystem::current_path() /
        ("traa-camera-velocity-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    constexpr uint32_t width = 32, height = 24;
    const auto velocity = [&](bool instanced, bool& noted) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{});
        renderer.setTraa(TraaOptions{});
        auto* pass = renderer.traaDebugPass();
        pass->enableDebugDump();
        DrawItem item;
        item.key = item.id = 1; item.kind = MaterialKind::Basic;
        item.positions = &ball->positions; item.indices = &ball->indices; item.material = &material;
        item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        if (instanced) { item.instanceMatrices = &matrices; item.instanceCount = 1; }
        const auto folder = directory / (instanced ? "instanced" : "rigid");
        noted = false;
        for (int frame = 0; frame <= 20; ++frame) {
            renderer.render({&item, 1}, slidingCamera(double(width) / height, frame), LightState{}, {0, 0, 0, 1});
            for (const auto& note : renderer.diagnostics()) noted = noted || note.rfind("TN_TRAA_VELOCITY_SKIPPED: instanced", 0) == 0;
            tn::fixture::finishTraaDump(*pass, context.getInstance(), folder);
        }
        std::ifstream file(folder / "frame-20-velocity.bin", std::ios::binary);
        CHECK(file.good());
        std::vector<float> texels(size_t{width} * height * 4);
        file.read(reinterpret_cast<char*>(texels.data()), std::streamsize(texels.size() * sizeof(float)));
        return texels;
    };
    bool rigidNoted = false, instancedNoted = false;
    const auto rigid = velocity(false, rigidNoted);
    const auto filled = velocity(true, instancedNoted);
    CHECK(!rigidNoted && !instancedNoted);
    size_t moving = 0;
    for (size_t texel = 0; texel < size_t{width} * height; ++texel) {
        CHECK(rigid[texel * 4 + 3] == 1 && filled[texel * 4 + 3] == 1);
        // The object is static and the depth-one background is known static, even while the camera moves.
        CHECK(rigid[texel * 4 + 2] == 1 && filled[texel * 4 + 2] == 1);
        for (int c = 0; c < 2; ++c) CHECK(std::abs(rigid[texel * 4 + c] - filled[texel * 4 + c]) < 1e-4f);
        if (std::abs(filled[texel * 4]) > 0.004f) ++moving;
    }
    CHECK(moving > 50);  // the sphere's pixels move with the camera, not zero
}

// A skinned ball held 3 m in front of a camera that yaws 5 degrees a frame (a first-person weapon while the player turns).
// The velocity pass drew no skinned draw and the camera-motion fill gave the ball the camera's motion, so motion blur
// smeared the weapon (PRD-746). Drawn through its own skinned vertex, the ball reads still and the sky keeps the fill's
// camera motion: background texels equal a frame with no ball.
void traaCameraHeldSkinnedVelocity() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    const size_t vertices = ball->positions.byteLength() / 12;
    BufferStore skinIndices(Scalar::U16, 0), skinWeights(Scalar::F32, 0);
    skinIndices.resize(vertices * 4);
    skinWeights.resize(vertices * 4);
    const std::vector<uint16_t> zero(vertices * 4, 0);
    std::vector<float> weights(vertices * 4, 0);
    for (size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    skinIndices.write(0, zero.data(), zero.size() * 2);
    skinWeights.write(0, weights.data(), weights.size() * 4);
    const std::vector<float> bones = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    shader::StandardMaterial material;
    const auto directory = std::filesystem::current_path() /
        ("traa-skinned-velocity-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    constexpr uint32_t width = 32, height = 24;
    constexpr int last = 20;  // the debug dump keeps frames 18-23
    const auto velocity = [&](bool withBall, bool& skipped) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{});
        renderer.setTraa(TraaOptions{});
        auto* pass = renderer.traaDebugPass();
        pass->enableDebugDump();
        DrawItem item;
        item.key = item.id = 1; item.kind = MaterialKind::Standard;
        item.positions = &ball->positions; item.normals = &ball->normals; item.indices = &ball->indices; item.material = &material;
        item.skinIndices = &skinIndices; item.skinWeights = &skinWeights; item.boneMatrices = &bones;
        item.bindMatrix = item.bindMatrixInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        const auto folder = directory / (withBall ? "ball" : "sky");
        skipped = false;
        for (int frame = 0; frame <= last; ++frame) {
            const double a = 5 * kPi / 180 * frame, c = std::cos(a), s = std::sin(a);
            CameraState view = camera(double(width) / height);
            view.matrixWorld = {c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 4, 1};
            view.matrixWorldInverse = {c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, 4 * s, 0, -4 * c, 1};
            item.matrixWorld = {c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, -3 * s, 0, 4 - 3 * c, 1};  // the camera's child at z = -3
            renderer.render({&item, withBall ? 1u : 0u}, view, LightState{}, {0, 0, 0, 1});
            for (const auto& note : renderer.diagnostics()) skipped = skipped || note.rfind("TN_TRAA_VELOCITY_SKIPPED: skinned", 0) == 0;
            tn::fixture::finishTraaDump(*pass, context.getInstance(), folder);
        }
        std::ifstream file(folder / ("frame-" + std::to_string(last) + "-velocity.bin"), std::ios::binary);
        CHECK(file.good());
        std::vector<float> texels(size_t{width} * height * 4);
        file.read(reinterpret_cast<char*>(texels.data()), std::streamsize(texels.size() * sizeof(float)));
        return texels;
    };
    bool skipped = false, unused = false;
    const auto held = velocity(true, skipped);
    const auto sky = velocity(false, unused);
    CHECK(!skipped);
    size_t still = 0, background = 0;
    for (uint32_t y = 0; y < height; ++y)
        for (uint32_t x = 0; x < width; ++x) {
            const size_t texel = size_t{y} * width + x;
            const double nx = (x + 0.5) / width * 2 - 1, ny = (y + 0.5) / height * 2 - 1;
            // The ball spans about 0.57 NDC across and 0.76 NDC up: its inner half, and the four corners outside it.
            if (std::hypot(nx * width / height, ny) < 0.4) {
                ++still;
                CHECK(std::hypot(held[texel * 4], held[texel * 4 + 1]) < 1e-3);
            } else if (std::abs(nx) > 0.8 && std::abs(ny) > 0.8) {
                ++background;
                CHECK(std::abs(held[texel * 4] - sky[texel * 4]) < 1e-4f && std::abs(held[texel * 4 + 1] - sky[texel * 4 + 1]) < 1e-4f);
                CHECK(std::abs(sky[texel * 4]) > 0.05f);  // the sky moves with the turning camera
            }
        }
    CHECK(still > 20 && background > 8);
}

// The frame delta (three's deltaTime, read by the output pass and by material nodes) spans presented frames. A
// pipeline compile between two frames restarted it, so the next frame read only the time since the compile.
void frameDeltaSkipsCompiles() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(8, 8);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    const CameraState view = camera(1);
    renderer.setPostGraph(g::vec4({g::splat(g::uniform("deltaTime", shader::Type::f32()), 3), g::float_(1)}));
    renderer.render({}, view, LightState{}, {0, 0, 0, 1});
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    renderer.compileAsync({}, view, LightState{}, WGPUTextureFormat_RGBA8Unorm);
    std::this_thread::sleep_for(std::chrono::milliseconds(200));
    renderer.render({}, view, LightState{}, {0, 0, 0, 1});
    const auto pixels = read(renderer, events);
    CHECK(pixels.size() == 8 * 8 * 4);
    if (pixels.size() == 8 * 8 * 4) CHECK(pixels[0] >= 0.36 * 255);  // at least the 0.4 s since the first frame, not the 0.2 s since the compile
}
// A skinned or instanced draw writes its own motion: the velocity stage places its previous position with the previous
// frame's palette or instance matrices (Unreal's previous bone and instance transforms). Without it the pixels read as
// incomplete dynamic motion, upsampling rejects their history and the 0.72 input grid shows on every animated edge (the kits
// build their characters from instanced parts). One bone, or the one instance, slides the sphere 0.02 along x per frame
// under a still camera. An alpha-tested material (the kits' wind grass and leaves) draws velocity too: the velocity pass's
// equal depth test keeps only the fragments the main pass kept (UE 5.8.3 writes velocity for masked materials).
void traaSlidingVelocity(bool instanced, bool alphaTested = false, bool discarded = false) {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    if (alphaTested) material.alphaTest = 0.4f;
    if (discarded) material.opacity = 0.2f;  // every fragment fails the alpha test: the background keeps its velocity
    const std::size_t vertices = ball->positions.count() / 3;
    BufferStore skinIndices(Scalar::U16, vertices * 4), skinWeights(Scalar::F32, vertices * 4);
    const std::vector<uint16_t> indices(vertices * 4, 0);
    std::vector<float> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    skinIndices.write(0, indices.data(), indices.size() * sizeof(uint16_t));
    skinWeights.write(0, weights.data(), weights.size() * sizeof(float));
    const auto directory = std::filesystem::current_path() /
        ("traa-sliding-velocity-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    constexpr uint32_t width = 32, height = 24;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(width, height);
    renderer.setOutput(OutputState{});
    renderer.setTraa(TraaOptions{});
    auto* pass = renderer.traaDebugPass();
    pass->enableDebugDump();
    std::vector<float> bones{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    DrawItem item;
    item.key = item.id = 1; item.kind = MaterialKind::Basic;
    item.positions = &ball->positions; item.indices = &ball->indices; item.material = &material;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    BufferStore matrices(Scalar::F32, 16);
    if (instanced) { item.instanceMatrices = &matrices; item.instanceCount = 1; }
    else { item.skinIndices = &skinIndices; item.skinWeights = &skinWeights; item.boneMatrices = &bones; }
    item.bindMatrix = item.bindMatrixInverse = item.matrixWorld;
    bool noted = false;
    for (int frame = 0; frame <= 20; ++frame) {
        bones[12] = 0.02f * float(frame);
        matrices.write(0, bones.data(), bones.size() * sizeof(float));
        renderer.render({&item, 1}, slidingCamera(double(width) / height, 0), LightState{}, {0, 0, 0, 1});
        for (const auto& note : renderer.diagnostics()) noted = noted || note.rfind("TN_TRAA_VELOCITY_SKIPPED", 0) == 0;
        tn::fixture::finishTraaDump(*pass, context.getInstance(), directory);
    }
    std::ifstream file(directory / "frame-20-velocity.bin", std::ios::binary);
    CHECK(file.good());
    std::vector<float> texels(size_t{width} * height * 4);
    file.read(reinterpret_cast<char*>(texels.data()), std::streamsize(texels.size() * sizeof(float)));
    size_t moving = 0, wrong = 0;
    for (size_t texel = 0; texel < size_t{width} * height; ++texel) {
        if (texels[texel * 4 + 2] != 3) continue;  // the background stays known static
        // NDC x moves by 0.02 * projection x 1.61 / view depth 3 to 4 (the unit sphere): 0.008 to 0.0107.
        if (texels[texel * 4] > 0.0075f && texels[texel * 4] < 0.0115f && std::abs(texels[texel * 4 + 1]) < 1e-3f) ++moving;
        else ++wrong;
    }
    std::fprintf(stderr, "TN_TRAA_SLIDING_VELOCITY instanced=%d alphaTested=%d moving=%zu wrong=%zu noted=%d\n", int(instanced),
                 int(alphaTested), moving, wrong, int(noted));
    CHECK(!noted);
    CHECK(discarded ? moving == 0 && wrong == 0 : moving > 50 && wrong == 0);
    std::filesystem::remove_all(directory);
}
void traaSkinnedVelocity() { traaSlidingVelocity(false); }
void traaInstancedVelocity() { traaSlidingVelocity(true); }
void traaAlphaTestedVelocity() { traaSlidingVelocity(true, true); traaSlidingVelocity(true, true, true); }

// The shape a template gives the engine: the temporal effect is the colour convertToTexture hands the stages, and a stage
// samples the velocity target the temporal pass draws. The effect has to be found inside the render texture (a TRAA the
// engine never saw leaves the camera unjittered and the velocity undrawn) and a stage's `velocity` input has to be bound.
// convertToTexture(traa(scene, depth, velocity, camera)): the colour a template's chain starts from.
shader::graph::Node temporalColour() {
    namespace g = shader::graph;
    auto effect = std::make_shared<g::PostEffect>();
    effect->kind = "TRAANode";
    effect->output = "scene";
    effect->inputs = {g::texture("scene", g::uv()), g::texture("depth", g::uv()), g::texture("velocity", g::uv())};
    effect->parameters = {{"depthThreshold", {0.0005f}}, {"edgeDepthDiff", {0.001f}}, {"maxVelocityLength", {128}},
                          {"useSubpixelCorrection", {1}}};
    auto colour = std::make_shared<g::NodeData>();
    colour->kind = g::Kind::RenderTexture;
    colour->type = shader::Type::vec(4);
    colour->name = "native_rtt_1";
    colour->args = {g::effectNode(effect), g::uv()};
    return colour;
}

void traaFeedsTheChain() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 32, height = 24;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(width, height);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    const auto colour = temporalColour();
    // Red is the resolved colour. Green is the velocity's x, scaled so the camera's slide reads as a visible level.
    const auto motion = g::mul(g::swizzle(g::texture("velocity", g::uv()), "x"), g::float_(-50));
    auto stage = std::make_shared<g::NodeData>();  // convertToTexture(...): a stage that reads the velocity inside its own pass
    stage->kind = g::Kind::RenderTexture;
    stage->type = shader::Type::vec(4);
    stage->name = "native_rtt_2";
    stage->args = {g::vec4({g::swizzle(colour, "x"), motion, g::float_(0), g::float_(1)}), g::uv()};
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    material.color = {0.5f, 0.5f, 0.5f};
    DrawItem item;
    item.key = item.id = 1; item.kind = MaterialKind::Basic;
    item.positions = &ball->positions; item.indices = &ball->indices; item.material = &material;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    // The velocity is read where a chain reads it: in the final output graph, and inside a stage's own render texture.
    const g::Node outputRead = g::vec4({g::swizzle(colour, "x"), motion, g::float_(0), g::float_(1)});
    for (const g::Node& graph : {outputRead, static_cast<g::Node>(stage)}) {
        renderer.setPostGraph(graph);
        CHECK(renderer.traaDebugPass() != nullptr);
        for (int frame = 0; frame < 8; ++frame)
            renderer.render({&item, 1}, slidingCamera(double(width) / height, frame), LightState{}, {0, 0, 0, 1});
        const auto pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{width} * height * 4);
        if (pixels.size() != size_t{width} * height * 4) return;
        const size_t centre = (size_t{height / 2} * width + width / 2) * 4;
        // The sphere's front is 3 units away: the 0.02 slide moves it P00 * 0.02 / 3 = 0.0107 in NDC, x 50 = 0.536.
        CHECK(std::abs(int(pixels[centre]) - 128) <= 3);
        CHECK(std::abs(int(pixels[centre + 1]) - 137) <= 12);
    }
}

// Authored GPU deformation must contribute object velocity even when object/camera matrices stay fixed.
// Read the actual shared velocity texture through the same temporal output graph used by games.
void traaDeformationVelocity() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    constexpr uint32_t width = 32, height = 24;
    for (const int mode : {0, 1, 2}) {
        const bool instanced = mode == 1, timed = mode == 2;
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        const auto temporal = temporalColour();
        const auto motion = g::add(g::float_(0.5f),
            g::mul(g::swizzle(g::texture("velocity", g::uv()), "x"), g::float_(10)));
        renderer.setPostGraph(g::vec4({motion, g::swizzle(temporal, "x"), g::float_(0), g::float_(1)}));
        const auto offset = g::uniform("deformationOffset", shader::Type::f32(), {0});
        DrawItem item;
        shader::MaterialNodes nodes;  // the draw points at a graph it does not own
        item.nodes = &nodes;
        shader::StandardMaterial material;
        item.key = item.id = 1; item.kind = MaterialKind::Basic;
        item.positions = &ball->positions; item.indices = &ball->indices; item.material = &material;
        item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        const auto deformation = timed ? g::mul(g::uniform("time", shader::Type::f32()), g::float_(0.5f)) : offset;
        item.nodes->positionNode = g::add(g::positionLocal(), g::vec3({deformation, g::float_(0), g::float_(0)}));
        BufferStore matrices(Scalar::F32, 16);
        std::array<float, 16> matrix{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        matrices.write(0, matrix.data(), sizeof matrix);
        if (instanced) { item.instanceMatrices = &matrices; item.instanceCount = 1; }
        const auto view = slidingCamera(double(width) / height, 0);
        const auto centre = [&] {
            const auto pixels = read(renderer, events);
            CHECK(pixels.size() == size_t{width} * height * 4);
            return pixels.size() == size_t{width} * height * 4 ? int(pixels[(height / 2 * width + width / 2) * 4]) : -1;
        };
        const auto frame = [&](double value) {
            g::setUniformValues(offset, {value});
            renderer.render({&item, 1}, view, LightState{}, {0, 0, 0, 1});
            return centre();
        };
        CHECK(std::abs(frame(0) - 128) <= 2);  // first submitted appearance seeds previous=current
        if (timed) {
            // Use elapsed real time, without assuming a render cadence or advancing the camera.
            std::this_thread::sleep_for(std::chrono::milliseconds(40));
            CHECK(frame(0) > 140);
            renderer.cutHistory();
            CHECK(std::abs(frame(0) - 128) <= 2);
            continue;
        }
        const int moving = frame(0.02);
        CHECK(moving > 140 && moving < 180);  // camera-only fill is exactly the neutral 128
        CHECK(std::abs(frame(0.04) - moving) <= 4);
        g::setUniformValues(offset, {0.9});
        renderer.compileAsync({&item, 1}, view, LightState{});  // preparation is not a submitted frame
        CHECK(std::abs(frame(0.06) - moving) <= 4);
        g::setUniformValues(offset, {0.08});
        renderer.renderDeferred({&item, 1}, view, LightState{}, {0, 0, 0, 1});
        g::setUniformValues(offset, {0.7});  // encode and history must use the already prepared bytes
        renderer.encodePending();
        CHECK(std::abs(centre() - moving) <= 4);
        CHECK(std::abs(frame(0.10) - moving) <= 4);
        renderer.cutHistory();
        CHECK(std::abs(frame(0.12) - 128) <= 2);
        CHECK(std::abs(frame(0.14) - moving) <= 4);
        if (instanced) {
            matrix[12] = 0.04f;
            matrices.write(0, matrix.data(), sizeof matrix);
            // The previous frame's instances place the moved instance: its 0.04 jump adds to the deformation's 0.02 step.
            CHECK(std::abs(frame(0.16) - (128 + 3 * (moving - 128))) <= 8);
            CHECK(std::abs(frame(0.18) - moving) <= 4);  // unchanged instance data recovers next frame
        }
    }
}

// A 64x48 frame of an unlit grey sphere on black, which edge pixels it draws partly covered.
struct EdgeScene {
    mystral::webgpu::Context context;
    EventQueue events;
    std::unique_ptr<Renderer> renderer;
    std::unique_ptr<Sphere> ball;
    shader::StandardMaterial material;
    DrawItem item;
    static constexpr uint32_t width = 64, height = 48;
    EdgeScene() {
        CHECK(context.initializeHeadless());
        if (!rendersPixels(context)) return;
        renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer->setSize(width, height);
        renderer->setOutput(OutputState{std::nullopt, 1, false});
        ball = sphere(32, 16);
        material.color = {0.5f, 0.5f, 0.5f};
        item.key = item.id = 1; item.kind = MaterialKind::Basic;
        item.positions = &ball->positions; item.indices = &ball->indices; item.material = &material;
        item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    }
    // Draws `frames` frames of the static scene, then counts the pixels whose red channel is neither black (16) nor the
    // sphere's own level (`high` and above).
    int partial(int frames, int high = 112) {
        for (int frame = 0; frame < frames; ++frame)
            renderer->render({&item, 1}, camera(double(width) / height), LightState{}, {0, 0, 0, 1});
        const auto pixels = read(*renderer, events);
        CHECK(pixels.size() == size_t{width} * height * 4);
        int count = 0, covered = 0;
        for (size_t i = 0; i + 3 < pixels.size(); i += 4) {
            count += pixels[i] > 16 && pixels[i] < high;
            covered += pixels[i] >= high;
        }
        CHECK(covered > 200);  // the sphere is on screen
        return count;
    }
};

// A hard level of the red channel: 1 above `0.2`, else 0. The edge sits where the sphere's colour crosses the level.
shader::graph::Node thresholdOf(shader::graph::Node colour) {
    namespace g = shader::graph;
    const auto lit = g::select(g::greaterThan(g::swizzle(colour, "x"), g::float_(0.2)), g::float_(1), g::float_(0));
    return g::vec4({lit, lit, lit, g::float_(1)});
}

// A static scene converges to anti-aliased edges. The engine jitters the camera by a sub-pixel offset each frame and blends
// the frames, so a silhouette pixel settles at the fraction of it the surface covers. An unlit sphere on black has only
// all-or-nothing edge pixels without the effect.
// A controlled GPU history: white is inside the centre-inclusive min/max box but outside the sparse input's
// variance box. Upsampling must retain that history; the full-resolution Three variance path stays unchanged.
// Dynamic history over a now-static pixel resets only when the depth shows its surface left (UE 5.8.3
// TemporalAA.usf:2175-2190 resets it at any depth): a surface that stops where it stood keeps its history, so a character
// that stops does not show the input grid while its history refills.
// A game that jitters its own camera (three's TRAANode setViewOffset, the kits' temporal AA) renders with its own sample
// offsets; the upsampled resolve places its kernel with the pass's jitter, so that jitter has to be the game's, read from
// the projection it drew with. With this pass's own Halton index instead, every sub-pixel sample lands at a wrong place
// and a still 0.72 edge never converges (the kart kerbs and track lines stayed stair-stepped).
void traaManualJitter() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    TraaPass temporal(context.getDevice(), context.getQueue(), TraaOptions{});
    temporal.resize(16, 12, 24, 18);
    const TraaPass::Matrix identity{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
    const TraaPass::Matrix perspective{1.2,0,0,0, 0,1.6,0,0, 0,0,-1.002,-1, 0,0,-0.2002,0};
    const TraaPass::Matrix orthographic{0.1,0,0,0, 0,0.1,0,0, 0,0,-0.02,0, 0,0,-1,1};
    const std::array<std::array<double, 2>, 3> offsets{{{0.3, -0.2}, {-0.1, 0.4}, {0.45, 0.05}}};
    double error = 0;
    for (const auto& projection : {perspective, orthographic}) {
        for (const auto& [x, y] : offsets) {
            auto manual = projection;  // Camera.setViewOffset in pixels of the 16 x 12 input
            if (projection[11] == -1) { manual[8] += 2 * x / 16; manual[9] -= 2 * y / 12; }
            else { manual[12] -= 2 * x / 16; manual[13] += 2 * y / 12; }
            const auto drawn = temporal.begin(projection, identity, identity, &manual);
            const auto status = temporal.status();
            error = std::max({error, std::abs(status.jitterX - x), std::abs(status.jitterY - y)});
            for (size_t i = 0; i < drawn.size(); ++i) error = std::max(error, std::abs(drawn[i] - manual[i]));
        }
    }
    std::fprintf(stderr, "TN_TRAA_MANUAL_JITTER error=%.9f\n", error);
    CHECK(error < 1e-9);
}

void traaHistoryClipping() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto device = context.getDevice();
    const auto queue = context.getQueue();
    const auto directory = std::filesystem::temp_directory_path() /
        ("traa-history-clipping-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    struct Observation { float maximum; std::vector<float> pixels; };
    const auto retained = [&](uint32_t inputSize, float previousMarker, bool cut = false, float previousDepth = 0.5f,
                              bool moving = false, bool redHalf = false, bool purple = false, bool centreMoves = false) {
        constexpr uint32_t outputSize = 24;
        TraaPass temporal(device, queue, TraaOptions{});
        temporal.resize(inputSize, inputSize, outputSize, outputSize);
        temporal.enableDebugDump();
        WGPUTextureDescriptor descriptor{};
        descriptor.dimension = WGPUTextureDimension_2D;
        descriptor.size = {inputSize, inputSize, 1};
        descriptor.mipLevelCount = descriptor.sampleCount = 1;
        descriptor.format = WGPUTextureFormat_RGBA16Float;
        descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc;
        const auto beauty = wgpuDeviceCreateTexture(device, &descriptor);
        const auto beautyView = wgpuTextureCreateView(beauty, nullptr);
        descriptor.format = WGPUTextureFormat_Depth32Float;
        descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc | WGPUTextureUsage_RenderAttachment;
        const auto depth = wgpuDeviceCreateTexture(device, &descriptor);
        const auto depthView = wgpuTextureCreateView(depth, nullptr);
        std::vector<uint16_t> pixels(size_t(inputSize) * inputSize * 4, 0x3c00); // binary16 white
        for (size_t texel = 0; texel < size_t(inputSize) * inputSize; ++texel) {
            pixels[texel * 4 + 3] = 0x3400; // alpha .25
            if (purple) pixels[texel * 4 + 1] = 0;  // magenta history over the black-and-white frame 18
        }
        WGPUImageCopyTexture_Compat destination{};
        destination.texture = beauty;
        destination.aspect = WGPUTextureAspect_All;
        WGPUTextureDataLayout_Compat layout{};
        layout.bytesPerRow = inputSize * 8; layout.rowsPerImage = inputSize;
        const WGPUExtent3D extent{inputSize, inputSize, 1};
        wgpuQueueWriteTexture(queue, &destination, pixels.data(), pixels.size() * 2, &layout, &extent);
        // Frame 18 velocity when only the centre texel moves: its still neighbours take its dilated motion.
        descriptor.format = WGPUTextureFormat_RGBA16Float;
        descriptor.usage = WGPUTextureUsage_CopySrc | WGPUTextureUsage_CopyDst;
        const auto mover = wgpuDeviceCreateTexture(device, &descriptor);
        std::vector<uint16_t> markers(size_t(inputSize) * inputSize * 4, 0);
        for (size_t texel = 0; texel < size_t(inputSize) * inputSize; ++texel) markers[texel * 4 + 2] = markers[texel * 4 + 3] = 0x3c00;
        markers[(size_t(inputSize / 2) * inputSize + inputSize / 2) * 4 + 2] = 0x4200;  // binary16 3
        destination.texture = mover;
        wgpuQueueWriteTexture(queue, &destination, markers.data(), markers.size() * 2, &layout, &extent);
        destination.texture = beauty;
        const TraaPass::Matrix identity{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
        for (int frame = 0; frame <= 18; ++frame) {
            if (frame == 18) {
                std::fill(pixels.begin(), pixels.end(), 0);
                for (size_t texel = 0; texel < size_t(inputSize) * inputSize; ++texel) pixels[texel * 4 + 3] = 0x3400;
                const auto centre = (size_t(inputSize / 2) * inputSize + inputSize / 2) * 4;
                for (int channel = 0; channel < 3; ++channel) pixels[centre + channel] = 0x3c00;
                // A red left half beside black: white history over that edge must keep the neighbourhood's hue.
                if (redHalf) for (size_t texel = 0; texel < size_t(inputSize) * inputSize; ++texel)
                    pixels[texel * 4] = pixels[texel * 4 + 1] = pixels[texel * 4 + 2] = 0,
                    pixels[texel * 4] = texel % inputSize < inputSize / 2 ? 0x3c00 : 0;
                wgpuQueueWriteTexture(queue, &destination, pixels.data(), pixels.size() * 2, &layout, &extent);
            }
            const auto encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
            WGPURenderPassDepthStencilAttachment attachment{};
            attachment.view = depthView; attachment.depthLoadOp = WGPULoadOp_Clear;
            attachment.depthStoreOp = WGPUStoreOp_Store; attachment.depthClearValue = frame == 18 ? 0.5f : previousDepth;
            WGPURenderPassDescriptor clear{}; clear.depthStencilAttachment = &attachment;
            const auto clearing = wgpuCommandEncoderBeginRenderPass(encoder, &clear);
            wgpuRenderPassEncoderEnd(clearing); wgpuRenderPassEncoderRelease(clearing);
            if (cut && frame == 18) temporal.cameraCut();
            temporal.begin(identity, identity, identity);
            temporal.fillVelocity(encoder, depthView);
            {
                // Blue: 1 is known static, 3 is known dynamic, 0 is unknown geometry; identity motion remains zero in RG.
                const auto marker = frame == 18 && previousMarker != 0 && !moving ? 1.f : previousMarker;
                WGPURenderPassColorAttachment velocity{};
                velocity.view = temporal.velocityView();
                velocity.loadOp = WGPULoadOp_Clear; velocity.storeOp = WGPUStoreOp_Store;
                velocity.clearValue = {0, 0, marker, 1};
#if defined(MYSTRAL_WEBGPU_DAWN)
                velocity.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
#endif
                WGPURenderPassDescriptor mark{};
                mark.colorAttachmentCount = 1; mark.colorAttachments = &velocity;
                const auto marking = wgpuCommandEncoderBeginRenderPass(encoder, &mark);
                wgpuRenderPassEncoderEnd(marking); wgpuRenderPassEncoderRelease(marking);
                if (centreMoves && frame == 18) {
                    WGPUImageCopyTexture_Compat from{}, to{};
                    from.texture = mover; from.aspect = to.aspect = WGPUTextureAspect_All;
                    to.texture = temporal.velocityTexture();
                    wgpuCommandEncoderCopyTextureToTexture(encoder, &from, &to, &extent);
                }
            }
            temporal.resolve(encoder, beauty, beautyView, depth, depthView);
            const auto commands = wgpuCommandEncoderFinish(encoder, nullptr);
            wgpuQueueSubmit(queue, 1, &commands);
            wgpuCommandBufferRelease(commands); wgpuCommandEncoderRelease(encoder);
        }
        const auto folder = directory / (std::to_string(inputSize) + "-" + std::to_string(previousMarker) + (cut ? "-cut" : "") +
                                         (moving ? "-moving" : "") + (redHalf ? "-red" : "") + (purple ? "-purple" : "") + (centreMoves ? "-centre" : "") + "-" + std::to_string(previousDepth));
        const auto frame = temporal.debugDump()->frame;
        tn::fixture::finishTraaDump(temporal, context.getInstance(), folder);
        std::ifstream file(folder / ("frame-" + std::to_string(frame) + "-resolved.bin"), std::ios::binary);
        std::vector<float> resolved(size_t(outputSize) * outputSize * 4);
        CHECK(file.good());
        file.read(reinterpret_cast<char*>(resolved.data()), std::streamsize(resolved.size() * sizeof(float)));
        CHECK(file.gcount() == std::streamsize(resolved.size() * sizeof(float)));
        float maximum = 0;
        for (uint32_t y = 6; y < 18; ++y) for (uint32_t x = 6; x < 18; ++x)
            maximum = std::max(maximum, resolved[(size_t(y) * outputSize + x) * 4]);
        wgpuTextureViewRelease(depthView); wgpuTextureRelease(depth);
        wgpuTextureViewRelease(beautyView); wgpuTextureRelease(beauty); wgpuTextureRelease(mover);
        return Observation{maximum, std::move(resolved)};
    };
    const auto upsampled = retained(16, 1), full = retained(24, 1);
    const auto departed = retained(16, 3, false, 0.49f), reset = retained(16, 1, true), stopped = retained(16, 3);
    const auto moving = retained(16, 3, false, 0.5f, true), red = retained(16, 3, false, 0.5f, true, true);
    const auto uncovered = retained(16, 3, false, 0.5f, true, false, false, true);
    const auto redStatic = retained(16, 1, false, 0.5f, false, true);
    const auto purple = retained(16, 1, false, 0.5f, false, false, true);
    float separation = 0, resetDifference = 0, alphaError = 0, stoppedDifference = 0;
    // The halo a mover leaves: retained white around the one white texel, static against moving neighbourhood.
    float staticHalo = 0, movingHalo = 0, uncoveredHalo = 0, greyness = 0, staticGreyness = 0, purpleChroma = 0;
    for (uint32_t y = 6; y < 18; ++y) for (uint32_t x = 6; x < 18; ++x) {
        const auto pixel = (size_t(y) * 24 + x) * 4;
        separation = std::max(separation, upsampled.pixels[pixel] - departed.pixels[pixel]);
        resetDifference = std::max(resetDifference, std::abs(departed.pixels[pixel] - reset.pixels[pixel]));
        stoppedDifference = std::max(stoppedDifference, std::abs(stopped.pixels[pixel] - upsampled.pixels[pixel]));
        staticHalo += upsampled.pixels[pixel] / 144; movingHalo += moving.pixels[pixel] / 144;
        uncoveredHalo += uncovered.pixels[pixel] / 144;
        if (red.pixels[pixel] > 0.05f) greyness = std::max(greyness, red.pixels[pixel + 1] / red.pixels[pixel]);
        if (redStatic.pixels[pixel] > 0.05f)
            staticGreyness = std::max(staticGreyness, redStatic.pixels[pixel + 1] / redStatic.pixels[pixel]);
        purpleChroma = std::max(purpleChroma, purple.pixels[pixel] - purple.pixels[pixel + 1]);
        for (const auto* observation : {&upsampled, &full, &departed, &reset, &stopped})
            alphaError = std::max(alphaError, std::abs(observation->pixels[pixel + 3] - 0.25f));
    }
    std::fprintf(stderr, "TN_TRAA_HISTORY_CLIPPING upscale=%.6f full=%.6f departedSeparation=%.6f resetDifference=%.6f stoppedDifference=%.6f alphaError=%.6f staticHalo=%.6f movingHalo=%.6f uncoveredHalo=%.6f greyness=%.6f staticGreyness=%.6f purpleChroma=%.6f\n",
                 upsampled.maximum, full.maximum, separation, resetDifference, stoppedDifference, alphaError, staticHalo, movingHalo, uncoveredHalo, greyness, staticGreyness, purpleChroma);
    CHECK(upsampled.maximum > 0.9f);
    CHECK(full.maximum < 0.7f);
    CHECK(separation > 0.75f && resetDifference < 0.005f);
    CHECK(stoppedDifference < 0.005f);
    // A still texel that takes a mover's dilated motion: UE's variance box (red: equal halos) and a clip that keeps hue
    // (red: the clamp turns white grey). A moving surface itself keeps its history like a still one (red: the variance
    // box there smeared the 0.72 wind grass, 0.070 against 0.091). Static history keeps a per-channel clamp (upscale
    // above stays > 0.9), in RGB so it keeps hue too (red: the YCoCg clamp turns white history over red and black grey,
    // 0.995; the kart start lamps read orange).
    CHECK(uncoveredHalo < staticHalo * 0.85f);
    CHECK(movingHalo > staticHalo * 0.95f);
    CHECK(greyness < 0.5f);
    CHECK(staticGreyness < 0.5f);
    // ... and the YCoCg clamp after it still strips colour the grey neighbourhood lacks (red: RGB alone keeps magenta).
    CHECK(purpleChroma < 0.3f);
    CHECK(alphaError < 0.005f);
    std::filesystem::remove_all(directory);
}

void traaConvergesEdges() {
    traaHistoryClipping();
    namespace g = shader::graph;
    EdgeScene scene;
    if (!scene.renderer) return;
    const int plain = scene.partial(8);
    const auto red = g::swizzle(temporalColour(), "x");
    scene.renderer->setPostGraph(g::vec4({red, red, red, g::float_(1)}));
    const int temporal = scene.partial(60);
    std::fprintf(stderr, "TN_DEBUG partial edge pixels: plain %d, temporal %d\n", plain, temporal);
    CHECK(plain < 8);
    CHECK(temporal > 40);
}

// The resolve runs over the frame a graph drew, so an effect that comes before it is anti-aliased with the rest. The graph
// thresholds the scene colour, a hard edge that moves with the camera's jitter. Thresholded after the resolve, which is
// where the scene's own colour is resolved, the edge stays hard. Resolved after the threshold, the frames blend and the
// edge pixels take the fraction each frame covered.
void traaLateResolve() {
    namespace g = shader::graph;
    EdgeScene scene;
    if (!scene.renderer) return;
    scene.renderer->setPostGraph(thresholdOf(temporalColour()));
    const int early = scene.partial(60, 240);
    auto composite = std::make_shared<g::NodeData>();  // convertToTexture(threshold(scene colour))
    composite->kind = g::Kind::RenderTexture;
    composite->type = shader::Type::vec(4);
    composite->name = "native_rtt_30";
    composite->args = {thresholdOf(g::texture("scene", g::uv())), g::uv()};
    auto effect = std::make_shared<g::PostEffect>();
    effect->kind = "TRAANode";
    effect->output = "native_traa_30";
    effect->inputs = {composite, g::texture("depth", g::uv()), g::texture("velocity", g::uv())};
    effect->parameters = {{"depthThreshold", {0.0005f}}, {"edgeDepthDiff", {0.001f}}, {"maxVelocityLength", {128}},
                          {"useSubpixelCorrection", {1}}};
    CHECK(g::traaResolvesLate(*effect));
    const auto red = g::swizzle(g::effectNode(effect), "x");
    scene.renderer->setPostGraph(g::vec4({red, red, red, g::float_(1)}));
    const int late = scene.partial(60, 240);
    std::fprintf(stderr, "TN_DEBUG partial edge pixels: resolved before the threshold %d, after %d\n", early, late);
    CHECK(early < 8);
    CHECK(late > 40);
}

// The resolve keeps the frame it just resolved as the history the next one reads: the colour and the motion mask swap
// between two targets instead of being copied (PRD-755). The scene depth is the caller's texture, so its one copy stays.
void traaHistorySwap() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto device = context.getDevice();
    const auto queue = context.getQueue();
    constexpr uint32_t inputWidth = 16, inputHeight = 12, outputWidth = 24, outputHeight = 18;
    WGPUTextureDescriptor descriptor{};
    descriptor.dimension = WGPUTextureDimension_2D;
    descriptor.size = {inputWidth, inputHeight, 1};
    descriptor.mipLevelCount = descriptor.sampleCount = 1;
    descriptor.format = WGPUTextureFormat_RGBA16Float;
    descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc;
    const auto beauty = wgpuDeviceCreateTexture(device, &descriptor);
    const auto beautyView = wgpuTextureCreateView(beauty, nullptr);
    descriptor.format = WGPUTextureFormat_Depth32Float;
    descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc | WGPUTextureUsage_RenderAttachment;
    const auto depth = wgpuDeviceCreateTexture(device, &descriptor);
    const auto depthView = wgpuTextureCreateView(depth, nullptr);
    descriptor.size = {outputWidth, outputHeight, 1};
    descriptor.format = WGPUTextureFormat_RGBA16Float;
    descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc | WGPUTextureUsage_RenderAttachment;
    const auto target = wgpuDeviceCreateTexture(device, &descriptor);
    const auto targetView = wgpuTextureCreateView(target, nullptr);
    TraaPass temporal(device, queue, TraaOptions{});
    temporal.resize(inputWidth, inputHeight, outputWidth, outputHeight);
    const TraaPass::Matrix identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const TraaPass::Matrix projection{1.2, 0, 0, 0, 0, 1.6, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0};
    // One frame with the pass's own result target, or the one a post graph hands it.
    const auto resolve = [&](WGPUTexture output, WGPUTextureView outputView) {
        temporal.begin(projection, identity, identity);
        WGPUCommandEncoderDescriptor encoderDesc{};
        auto encoder = wgpuDeviceCreateCommandEncoder(device, &encoderDesc);
        temporal.resolve(encoder, beauty, beautyView, depth, depthView, output, outputView);
        const auto commands = wgpuCommandEncoderFinish(encoder, nullptr);
        wgpuQueueSubmit(queue, 1, &commands);
        wgpuCommandBufferRelease(commands); wgpuCommandEncoderRelease(encoder);
        return temporal.copiesLastFrame();
    };
    std::array<TraaPass::Copies, 4> own{}, caller{};
    for (auto& copies : own) copies = resolve(nullptr, nullptr);
    for (auto& copies : caller) copies = resolve(target, targetView);
    std::fprintf(stderr, "TN_TRAA_HISTORY_COPIES steady=%u (colour %u, depth %u, mask %u), into a caller's target=%u "
                 "(colour %u, depth %u, mask %u)\n", own[3].total(), own[3].color, own[3].depth, own[3].mask,
                 caller[3].total(), caller[3].color, caller[3].depth, caller[3].mask);
    // The first frame also seeds the depth history from the scene depth no earlier frame sampled.
    CHECK(own[0].depth == 2);
    // A steady frame copies the scene depth alone: the resolve writes the colour and the mask the next frame reads.
    for (const auto& copies : {own[3], caller[3]}) {
        CHECK(copies.color == 0);
        CHECK(copies.mask == 0);
        CHECK(copies.depth == 1);
    }
    wgpuTextureViewRelease(targetView); wgpuTextureRelease(target);
    wgpuTextureViewRelease(depthView); wgpuTextureRelease(depth);
    wgpuTextureViewRelease(beautyView); wgpuTextureRelease(beauty);
}

// The swap must not change a pixel of what the resolve produces: 60 frames of a moving scene, once through the copy the
// pass made before PRD-755 and once through the swapped history, read back byte for byte.
void traaHistorySwapIsBitIdentical() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto device = context.getDevice();
    const auto queue = context.getQueue();
    constexpr uint32_t inputWidth = 16, inputHeight = 12, outputWidth = 24, outputHeight = 18;
    constexpr int frames = 60;
    WGPUTextureDescriptor descriptor{};
    descriptor.dimension = WGPUTextureDimension_2D;
    descriptor.size = {inputWidth, inputHeight, 1};
    descriptor.mipLevelCount = descriptor.sampleCount = 1;
    descriptor.format = WGPUTextureFormat_RGBA16Float;
    descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc;
    const auto beauty = wgpuDeviceCreateTexture(device, &descriptor);
    const auto beautyView = wgpuTextureCreateView(beauty, nullptr);
    descriptor.format = WGPUTextureFormat_Depth32Float;
    descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc | WGPUTextureUsage_RenderAttachment;
    const auto depth = wgpuDeviceCreateTexture(device, &descriptor);
    const auto depthView = wgpuTextureCreateView(depth, nullptr);
    const TraaPass::Matrix identity{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const TraaPass::Matrix projection{1.2, 0, 0, 0, 0, 1.6, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0};
    const auto directory = std::filesystem::temp_directory_path() /
        ("traa-history-swap-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    // A camera sliding over a ramp that scrolls with it. The pass's velocity target stays zero, so every pixel takes the
    // dynamic clamp and the mask the resolve writes feeds the next frame: a wrong slot shows in the pixels.
    const auto arm = [&](bool copyHistory) {
        const auto folder = directory / (copyHistory ? "copy" : "swap");
        TraaPass temporal(device, queue, TraaOptions{});
        temporal.resize(inputWidth, inputHeight, outputWidth, outputHeight);
        temporal.setHistoryCopyForTest(copyHistory);
        temporal.enableDebugDump(0, frames - 1);
        for (int frame = 0; frame < frames; ++frame) {
            std::vector<uint16_t> pixels(size_t{inputWidth} * inputHeight * 4);
            for (uint32_t y = 0; y < inputHeight; ++y) for (uint32_t x = 0; x < inputWidth; ++x) {
                const auto step = (x + y + uint32_t(frame)) % 4;
                const auto texel = (size_t(y) * inputWidth + x) * 4;
                pixels[texel] = uint16_t(0x3400 * step);
                pixels[texel + 1] = uint16_t(0x3c00 - 0x1000 * step);
                pixels[texel + 2] = uint16_t(0x2000 + 0x0800 * step);
                pixels[texel + 3] = 0x3c00;  // opaque half white
            }
            WGPUImageCopyTexture_Compat destination{};
            destination.texture = beauty;
            destination.aspect = WGPUTextureAspect_All;
            WGPUTextureDataLayout_Compat layout{};
            layout.bytesPerRow = inputWidth * 8; layout.rowsPerImage = inputHeight;
            const WGPUExtent3D extent{inputWidth, inputHeight, 1};
            wgpuQueueWriteTexture(queue, &destination, pixels.data(), pixels.size() * 2, &layout, &extent);
            auto view = identity;
            view[12] = 0.03 * frame;
            temporal.begin(projection, identity, view);
            WGPUCommandEncoderDescriptor encoderDesc{};
            auto encoder = wgpuDeviceCreateCommandEncoder(device, &encoderDesc);
            temporal.resolve(encoder, beauty, beautyView, depth, depthView);
            const auto commands = wgpuCommandEncoderFinish(encoder, nullptr);
            wgpuQueueSubmit(queue, 1, &commands);
            wgpuCommandBufferRelease(commands); wgpuCommandEncoderRelease(encoder);
            tn::fixture::finishTraaDump(temporal, context.getInstance(), folder);
        }
        return folder;
    };
    const auto swapped = arm(false), copied = arm(true);
    const auto bytes = [](const std::filesystem::path& file) {
        std::ifstream in(file, std::ios::binary);
        return std::vector<char>(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
    };
    size_t compared = 0, differing = 0;
    for (int frame = 0; frame < frames; ++frame) for (const char* name : {"resolved", "history"}) {
        const auto file = std::string("frame-") + std::to_string(frame) + "-" + name + ".bin";
        const auto read = bytes(swapped / file), copiedBytes = bytes(copied / file);
        CHECK(!read.empty() && read.size() == copiedBytes.size());
        if (read.empty() || read.size() != copiedBytes.size()) continue;
        if (read != copiedBytes) ++differing;
        ++compared;
    }
    std::fprintf(stderr, "TN_TRAA_HISTORY_SWAP %zu frames compared, %zu differing\n", compared, differing);
    CHECK(compared == size_t(frames) * 2);
    CHECK(differing == 0);
    std::filesystem::remove_all(directory);
    wgpuTextureViewRelease(depthView); wgpuTextureRelease(depth);
    wgpuTextureViewRelease(beautyView); wgpuTextureRelease(beauty);
}

// Temporal AA replaces multisampling, as one method does in Unreal. The velocity pass tests depth Equal against the colour
// pass, and 4x multisampling hands it one resolved sample of depth: Equal fails on every sloped surface. The engine draws
// single-sampled while a traa() effect is in the graph, says so once, and returns to the requested count when it leaves.
void traaReplacesMultisampling() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(32, 24);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    renderer.setSampleCount(4);
    CHECK(renderer.sampleCount() == 4);
    renderer.setPostGraph(temporalColour());
    CHECK(renderer.sampleCount() == 1);
    const auto& notes = renderer.diagnostics();
    CHECK(std::count_if(notes.begin(), notes.end(), [](const std::string& note) { return note.rfind("TN_TRAA_MSAA_OFF", 0) == 0; }) == 1);
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    material.color = {0.5f, 0.5f, 0.5f};
    DrawItem item;
    item.key = item.id = 1; item.kind = MaterialKind::Basic;
    item.positions = &ball->positions; item.indices = &ball->indices; item.material = &material;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    for (int frame = 0; frame < 4; ++frame)
        renderer.render({&item, 1}, slidingCamera(32.0 / 24, frame), LightState{}, {0, 0, 0, 1});
    const auto pixels = read(renderer, events);
    CHECK(pixels.size() == size_t{32} * 24 * 4);
    if (pixels.size() == size_t{32} * 24 * 4) CHECK(std::abs(int(pixels[(12 * 32 + 16) * 4]) - 128) <= 3);
    renderer.setPostGraph(nullptr);
    CHECK(renderer.sampleCount() == 4);
    renderer.setSampleCount(1);
    CHECK(renderer.sampleCount() == 1);
}

// A stage that reads the velocity with no temporal effect in the graph gets a named refusal, not the scene colour.
void velocityNeedsTraa() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{});
    renderer.setPostGraph(g::vec4({g::swizzle(g::texture("velocity", g::uv()), "x"), g::float_(0), g::float_(0), g::float_(1)}));
    CameraState view;
    view.projectionMatrix = view.matrixWorld = view.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    bool refused = false;
    try { renderer.render({}, view, LightState{}, {0, 0, 0, 1}); }
    catch (const std::runtime_error& error) { refused = std::string(error.what()).find("TN_POST_INPUT_MISSING: velocity") == 0; }
    CHECK(refused);
}

// Pin the reset input itself: clipping a flat image could conceal the wrong seed in the output.
void traaResetSeed() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    WGPUAdapterInfo info{};
    wgpuAdapterGetInfo(context.getAdapter(), &info);
    const bool rendersPixels = info.backendType != WGPUBackendType_Null;
    wgpuAdapterInfoFreeMembers(info);
    CHECK(rendersPixels);
    if (!rendersPixels) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setTraa(TraaOptions{});
    const auto directory = std::filesystem::current_path() /
        ("traa-reset-seed-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    auto* pass = renderer.traaDebugPass();
    pass->enableDebugDump();
    CameraState camera;
    camera.projectionMatrix = camera.matrixWorld = camera.matrixWorldInverse =
        {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    for (int frame = 0; frame <= 20; ++frame) {
        if (frame == 20) renderer.cutHistory();
        renderer.render({}, camera, LightState{}, frame == 20 ?
            std::array<double, 4>{0.75, 0.25, 0.5, 1} : std::array<double, 4>{0.25, 0.5, 0.75, 1});
        tn::fixture::finishTraaDump(*pass, context.getInstance(), directory);
    }
    const auto bytes = [&](const char* name) {
        std::ifstream file(directory / name, std::ios::binary);
        CHECK(file.good());
        return std::string(std::istreambuf_iterator<char>(file), {});
    };
    const auto history = bytes("frame-20-history.bin");
    CHECK(history.size() == 16 * 16 * 4 * sizeof(float));
    // r187 TRAANode.js:390-400 resets the history from the beauty buffer of the frame it resolves: the cut frame seeds
    // its own image, not the frame before it.
    CHECK(history == bytes("frame-20-beauty.bin"));
    CHECK(history != bytes("frame-19-beauty.bin"));
}

// The resolve blends the current frame with its history clipped to the 3x3 neighbourhood, weighted by a luminance
// compression. This pins that arithmetic on greyscale neighbourhoods against the numbers worked out for r187's resolve:
// a still pixel keeps its value, a stale history is clipped to the neighbourhood, and a noisy neighbourhood lets the
// history dominate. (A script used to evaluate the shader's source text for these; this reads the pixels it draws.)
void traaResolveBlend() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto device = context.getDevice();
    const auto queue = context.getQueue();
    constexpr uint32_t size = 8, centre = 4;
    const auto directory = std::filesystem::temp_directory_path() /
        ("traa-resolve-blend-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    int run = 0;
    const auto resolveCentre = [&](float old, float current, const std::array<float, 8>& ring) {
        const auto half = [](float value) {  // binary16 for the few exact values used here
            if (value == 0) return uint16_t(0);
            const uint32_t bits = std::bit_cast<uint32_t>(value);
            return uint16_t(((bits >> 23) - 112) << 10 | ((bits >> 13) & 0x3ff));
        };
        TraaOptions options;
        options.useSubpixelCorrection = false;  // the sub-pixel weight belongs to the jitter, not to the blend
        TraaPass temporal(device, queue, options);
        temporal.resize(size, size);
        temporal.enableDebugDump(1, 1);
        WGPUTextureDescriptor descriptor{};
        descriptor.dimension = WGPUTextureDimension_2D;
        descriptor.size = {size, size, 1};
        descriptor.mipLevelCount = descriptor.sampleCount = 1;
        descriptor.format = WGPUTextureFormat_RGBA16Float;
        descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopyDst | WGPUTextureUsage_CopySrc;
        const auto beauty = wgpuDeviceCreateTexture(device, &descriptor);
        const auto beautyView = wgpuTextureCreateView(beauty, nullptr);
        descriptor.format = WGPUTextureFormat_Depth32Float;
        descriptor.usage = WGPUTextureUsage_TextureBinding | WGPUTextureUsage_CopySrc | WGPUTextureUsage_RenderAttachment;
        const auto depth = wgpuDeviceCreateTexture(device, &descriptor);
        const auto depthView = wgpuTextureCreateView(depth, nullptr);
        WGPUImageCopyTexture_Compat destination{};
        destination.texture = beauty;
        destination.aspect = WGPUTextureAspect_All;
        WGPUTextureDataLayout_Compat layout{};
        layout.bytesPerRow = size * 8; layout.rowsPerImage = size;
        const WGPUExtent3D extent{size, size, 1};
        const TraaPass::Matrix identity{1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
        for (int frame = 0; frame <= 1; ++frame) {
            // Frame 0 is the history: the old value everywhere. Frame 1 is the current frame under test.
            std::vector<uint16_t> pixels(size_t(size) * size * 4, 0);
            for (uint32_t y = 0; y < size; ++y) for (uint32_t x = 0; x < size; ++x) {
                float value = frame == 0 ? old : current;
                const int dx = int(x) - int(centre), dy = int(y) - int(centre);
                if (frame == 1 && (dx != 0 || dy != 0) && std::abs(dx) <= 1 && std::abs(dy) <= 1) {
                    const int slot = (dy + 1) * 3 + (dx + 1);
                    value = ring[size_t(slot > 4 ? slot - 1 : slot)];
                }
                for (int channel = 0; channel < 3; ++channel) pixels[(size_t(y) * size + x) * 4 + channel] = half(value);
                pixels[(size_t(y) * size + x) * 4 + 3] = 0x3c00;
            }
            wgpuQueueWriteTexture(queue, &destination, pixels.data(), pixels.size() * 2, &layout, &extent);
            const auto encoder = wgpuDeviceCreateCommandEncoder(device, nullptr);
            WGPURenderPassDepthStencilAttachment attachment{};
            attachment.view = depthView; attachment.depthLoadOp = WGPULoadOp_Clear;
            attachment.depthStoreOp = WGPUStoreOp_Store; attachment.depthClearValue = 0.5f;
            WGPURenderPassDescriptor clear{}; clear.depthStencilAttachment = &attachment;
            const auto clearing = wgpuCommandEncoderBeginRenderPass(encoder, &clear);
            wgpuRenderPassEncoderEnd(clearing); wgpuRenderPassEncoderRelease(clearing);
            temporal.begin(identity, identity, identity);
            // A still camera: every pixel is known static (blue 1) with no motion.
            WGPURenderPassColorAttachment velocity{};
            velocity.view = temporal.velocityView();
            velocity.loadOp = WGPULoadOp_Clear; velocity.storeOp = WGPUStoreOp_Store;
            velocity.clearValue = {0, 0, 1, 1};
#if defined(MYSTRAL_WEBGPU_DAWN)
            velocity.depthSlice = WGPU_DEPTH_SLICE_UNDEFINED;
#endif
            WGPURenderPassDescriptor mark{};
            mark.colorAttachmentCount = 1; mark.colorAttachments = &velocity;
            const auto marking = wgpuCommandEncoderBeginRenderPass(encoder, &mark);
            wgpuRenderPassEncoderEnd(marking); wgpuRenderPassEncoderRelease(marking);
            temporal.resolve(encoder, beauty, beautyView, depth, depthView);
            const auto commands = wgpuCommandEncoderFinish(encoder, nullptr);
            wgpuQueueSubmit(queue, 1, &commands);
            wgpuCommandBufferRelease(commands); wgpuCommandEncoderRelease(encoder);
        }
        const auto folder = directory / std::to_string(run++);
        tn::fixture::finishTraaDump(temporal, context.getInstance(), folder);
        std::ifstream file(folder / "frame-1-resolved.bin", std::ios::binary);
        std::vector<float> resolved(size_t(size) * size * 4);
        CHECK(file.good());
        file.read(reinterpret_cast<char*>(resolved.data()), std::streamsize(resolved.size() * sizeof(float)));
        const float result = resolved[(size_t(centre) * size + centre) * 4];
        wgpuTextureViewRelease(depthView); wgpuTextureRelease(depth);
        wgpuTextureViewRelease(beautyView); wgpuTextureRelease(beauty);
        return result;
    };
    const std::array<float, 8> flat{0.5f, 0.5f, 0.5f, 0.5f, 0.5f, 0.5f, 0.5f, 0.5f};
    const std::array<float, 8> checker{0, 1, 0, 1, 0, 1, 0, 1};
    const float still = resolveCentre(0.5f, 0.5f, flat);
    const float noisy = resolveCentre(0.2f, 0.8f, checker);
    const float stale = resolveCentre(4.f, 0.5f, flat);
    std::fprintf(stderr, "TN_TRAA_BLEND still=%.6f noisy=%.6f stale=%.6f\n", still, noisy, stale);
    CHECK(std::abs(still - 0.5f) < 1e-3f);
    // Worked by hand from the resolve's variance clamp and luminance-compressed weights: 578 / 2575.
    CHECK(std::abs(noisy - 578.f / 2575.f) < 1e-3f);
    // A history far outside the neighbourhood is clipped to it, so the stale 4.0 does not survive.
    CHECK(std::abs(stale - 0.5f) < 1e-3f);
}

// Pixels that differ from the clear colour (black), and whether the centre pixel is lit.
size_t covered(const std::vector<uint8_t>& px) {
    size_t n = 0;
    for (size_t i = 0; i + 3 < px.size(); i += 4) n += (px[i] | px[i + 1] | px[i + 2]) != 0;
    return n;
}

void resizeReadback() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    material.color = {0.8f, 0.3f, 0.2f};
    material.roughness = 0.5f;
    LightState lights;
    lights.direct.push_back(DirectLight::directional({0.5, 0.8, 0.6}, {3, 3, 3}));
    lights.ambient = {0.1, 0.1, 0.1};
    DrawItem item;
    item.key = 1;
    item.positions = &ball->positions;
    item.normals = &ball->normals;
    item.indices = &ball->indices;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    item.material = &material;

    uint64_t lastId = 0;
    for (auto [w, h] : {std::pair{64u, 48u}, std::pair{160u, 90u}, std::pair{90u, 150u}}) {
        renderer.setSize(w, h);
        CHECK(renderer.width() == w && renderer.height() == h);
        const uint64_t id = renderer.render({&item, 1}, camera(double(w) / h), lights);
        CHECK(id == lastId + 1);
        lastId = id;
        const std::vector<uint8_t> px = read(renderer, events);
        CHECK(px.size() == size_t{w} * h * 4);
        const size_t lit = covered(px);
        // A unit sphere 4 units away projects to a disc of NDC radius r = tan(asin(1/4)) / tan(25 deg)
        // vertically; its share of a frame of aspect a is pi r^2 / (4a). Rasterization edges stay within 10%.
        const double r = std::tan(std::asin(0.25)) / std::tan(25 * kPi / 180);
        const double expected = kPi * r * r / (4.0 * w / h);
        const double share = double(lit) / (double(w) * h);
        std::printf("%ux%u: %zu bytes, %.2f%% covered, %.2f%% expected\n", w, h, px.size(), share * 100, expected * 100);
        CHECK(std::abs(share / expected - 1) < 0.1);
        const size_t centre = (size_t{h / 2} * w + w / 2) * 4;
        CHECK(px.size() > centre && px[centre] > px[centre + 2]);  // the red-dominant material, not the clear colour
    }
    // Steady state: rendering the same item again compiles nothing and uploads nothing.
    const uint64_t uploads = renderer.geometry().stats().fullUploads;
    for (int i = 0; i < 30; ++i) renderer.render({&item, 1}, camera(90.0 / 150), lights);
    CHECK(renderer.pipelines().compiles() == 2);  // the standard program and the output pass
    CHECK(renderer.geometry().stats().fullUploads == uploads);
}

// three@0.187.0 in Chromium (WebGPU, NVIDIA Turing), tonemap-ramp-* goldens: the 8-bit sRGB output
// of linear grey 0..8 under each tone mapping, exposure 1. Read from the golden PNGs
// (packages/three-native/tests/compatibility/goldens/0.187.0/tonemap-ramp-<mapping>.png, strip centres).
extern "C" unsigned char* stbi_load(const char* filename, int* x, int* y, int* comp, int req_comp);
extern "C" void stbi_image_free(void* data);
extern "C" int stbi_write_png(const char* filename, int w, int h, int comp, const void* data, int stride);

struct Ramp {
    const char* name;
    std::optional<shader::ToneMapping> mapping;
    uint8_t out[9];
};
constexpr Ramp kRamps[] = {
    {"linear", shader::ToneMapping::Linear, {0, 255, 255, 255, 255, 255, 255, 255, 255}},
    {"reinhard", shader::ToneMapping::Reinhard, {0, 188, 213, 225, 231, 235, 238, 240, 242}},
    {"cineon", shader::ToneMapping::Cineon, {0, 216, 233, 240, 244, 246, 247, 248, 249}},
    {"aces", shader::ToneMapping::ACESFilmic, {0, 226, 242, 247, 250, 251, 252, 253, 253}},
    {"agx", shader::ToneMapping::AgX, {0, 202, 224, 233, 239, 242, 245, 246, 248}},
    {"neutral", shader::ToneMapping::Neutral, {0, 240, 250, 252, 253, 254, 254, 254, 254}},
};

// The tonemap-ramp fixtures, natively: nine MeshBasicMaterial strips (PlaneGeometry(2/9, 2)) of
// linear grey 0..8 side by side under OrthographicCamera(-1, 1, 1, -1, 0.1, 10) at z = 1, 288x64.
// Every strip's pixels must equal the browser reference's.
void outputRamp() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(288, 64);
    const double w = 2.0 / 9;
    const float quad[12] = {float(-w / 2), -1, 0, float(w / 2), -1, 0, float(-w / 2), 1, 0, float(w / 2), 1, 0};
    const uint16_t corners[6] = {0, 1, 2, 2, 1, 3};  // PlaneGeometry's winding, facing +z
    BufferStore positions(Scalar::F32, 12), indices(Scalar::U16, 6);
    positions.write(0, quad, sizeof quad);
    indices.write(0, corners, sizeof corners);
    shader::StandardMaterial greys[9];
    std::vector<DrawItem> strips(9);
    for (int k = 0; k < 9; ++k) {
        greys[k].color = {float(k), float(k), float(k)};
        strips[k].key = k + 1;
        strips[k].kind = MaterialKind::Basic;
        strips[k].positions = &positions;
        strips[k].indices = &indices;
        strips[k].material = &greys[k];
        strips[k].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1 + (k + 0.5) * w, 0, 0, 1};
    }
    CameraState camera;
    camera.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 1};
    camera.projectionMatrix = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1 / 9.9, 0, 0, 0, -0.1 / 9.9, 1};  // WebGPU clip z
    int worst = 0;
    for (const Ramp& ramp : kRamps) {
        renderer.setOutput(OutputState{ramp.mapping, 1, true});
        renderer.render(strips, camera, LightState{});
        const std::vector<uint8_t> px = read(renderer, events);
        CHECK(px.size() == 288 * 64 * 4);
        if (px.size() != 288 * 64 * 4) return;
        // Whole frame against the golden PNG, when the checkout has it.
        const std::string png = std::string(TN_GOLDENS_DIR) + "/tonemap-ramp-" + ramp.name + ".png";
        int gw = 0, gh = 0, gc = 0;
        if (unsigned char* golden = stbi_load(png.c_str(), &gw, &gh, &gc, 4)) {
            CHECK(gw == 288 && gh == 64);
            size_t mismatched = 0;
            for (size_t i = 0; gw == 288 && gh == 64 && i < px.size(); ++i) mismatched += std::abs(int(px[i]) - int(golden[i])) > 1;
            std::printf("%s: %zu of %zu channels differ from %s\n", ramp.name, mismatched, px.size(), png.c_str());
            CHECK(mismatched == 0);
            stbi_image_free(golden);
        } else {
            CHECK(!"golden PNG missing");
        }
        for (int k = 0; k < 9; ++k)
            for (int x : {k * 32 + 2, k * 32 + 16, k * 32 + 29})
                for (int y : {2, 32, 61}) {
                    const uint8_t* p = &px[(size_t(y) * 288 + x) * 4];
                    const int diff = std::abs(int(p[0]) - int(ramp.out[k]));
                    worst = std::max(worst, diff);
                    if (diff > 1) std::printf("%s strip %d (%d,%d): native %d, reference %d\n", ramp.name, k, x, y, p[0], ramp.out[k]);
                    CHECK(diff <= 1);
                    CHECK(p[0] == p[1] && p[1] == p[2] && p[3] == 255);
                }
    }
    std::printf("output ramp: 6 mappings x 9 strips x 9 samples, worst difference %d/255\n", worst);
    CHECK(renderer.pipelines().compiles() == 1 + 6);  // the basic program once, one output program per mapping
}

double srgbToLinear(double c) { return c < 0.04045 ? c * 0.0773993808 : std::pow(c * 0.9478672986 + 0.0521327014, 2.4); }

// The lit-render fixture, natively: SphereGeometry(1, 32, 16) with MeshStandardMaterial (0.8, 0.35,
// 0.2; roughness 0.35, metalness 0.1) under DirectionalLight(0xffffff, 3) at (2, 3, 1) and
// HemisphereLight(0xaabb91, 0x222222, 0.6), PerspectiveCamera(60, 4/3) at (0, 1.4, 3.2) looking at the
// origin, background (0.05, 0.06, 0.08), ACES, 320x240. Compared with the browser's golden frame.
void litReference() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    material.color = {0.8f, 0.35f, 0.2f};
    material.roughness = 0.35f;
    material.metalness = 0.1f;
    DrawItem item;
    item.key = 1;
    item.positions = &ball->positions;
    item.normals = &ball->normals;
    item.indices = &ball->indices;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    item.material = &material;

    // Object3D.lookAt for a camera: -z towards the target, up (0, 1, 0); the view is its inverse.
    const double eye[3] = {0, 1.4, 3.2};
    const double zl = std::sqrt(eye[1] * eye[1] + eye[2] * eye[2]);
    const double z[3] = {0, eye[1] / zl, eye[2] / zl};
    const double x[3] = {1, 0, 0};  // up x z, normalised: z has no x component
    const double y[3] = {z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]};
    auto dot = [](const double* a, const double* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
    CameraState camera;
    camera.matrixWorldInverse = {x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
                                 -dot(x, eye), -dot(y, eye), -dot(z, eye), 1};
    // The specular lobe reads the hemisphere light along a world-space reflection (three r188).
    camera.matrixWorld = {x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, eye[0], eye[1], eye[2], 1};
    const double t = std::tan(30 * kPi / 180), aspect = 4.0 / 3;
    camera.projectionMatrix = {1 / (aspect * t), 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, -100 / 99.9, -1, 0, 0, -10 / 99.9, 0};

    LightState lights;
    const double dl = std::sqrt(4.0 + 9 + 1);
    lights.direct.push_back(DirectLight::directional({2 / dl, 3 / dl, 1 / dl}, {3, 3, 3}));
    lights.hemisphereSky = {srgbToLinear(0xaa / 255.0) * 0.6, srgbToLinear(0xbb / 255.0) * 0.6, srgbToLinear(0x91 / 255.0) * 0.6};
    const double ground = srgbToLinear(0x22 / 255.0) * 0.6;
    lights.hemisphereGround = {ground, ground, ground};
    lights.hemisphereUp = {0, 1, 0};
    renderer.render({&item, 1}, camera, lights, {0.05, 0.06, 0.08, 1});
    const std::vector<uint8_t> px = read(renderer, events);
    CHECK(px.size() == 320 * 240 * 4);
    if (const char* out = std::getenv("TN_RENDER_OUT"); out && px.size() == 320 * 240 * 4)
        stbi_write_png(out, 320, 240, 4, px.data(), 320 * 4);  // for the PR's progress record

    const std::string png = std::string(TN_GOLDENS_DIR) + "/lit-render.png";
    int gw = 0, gh = 0, gc = 0;
    unsigned char* golden = stbi_load(png.c_str(), &gw, &gh, &gc, 4);
    CHECK(golden != nullptr && gw == 320 && gh == 240);
    if (!golden || px.size() != 320 * 240 * 4) return;
    size_t off1 = 0, off4 = 0;
    int worst = 0;
    double sum = 0;
    for (size_t i = 0; i < px.size(); i += 4)
        for (int c = 0; c < 3; ++c) {
            const int d = std::abs(int(px[i + c]) - int(golden[i + c]));
            worst = std::max(worst, d);
            sum += d;
            off1 += d > 1;
            off4 += d > 4;
        }
    stbi_image_free(golden);
    const double channels = 320.0 * 240 * 3;
    std::printf("lit-render vs browser: mean |d| %.3f, worst %d, >1: %.3f%%, >4: %.3f%% of channels\n", sum / channels, worst,
                off1 * 100 / channels, off4 * 100 / channels);
    // Measured on NVIDIA Turing (Dawn and wgpu-native): mean 0.001, worst 4, 0.006% over 1 level.
    // A wrong light term moves thousands of channels (the view-space hemisphere bug: 7% over 1).
    CHECK(worst <= 8 && off1 / channels < 0.001);
}

// Compares a frame with a golden PNG; returns the share of channels more than `levels` apart.
double goldenMismatch(const std::vector<uint8_t>& px, const char* name, int w, int h, int levels, int& worst) {
    const std::string png = std::string(TN_GOLDENS_DIR) + "/" + name + ".png";
    int gw = 0, gh = 0, gc = 0;
    unsigned char* golden = stbi_load(png.c_str(), &gw, &gh, &gc, 4);
    CHECK(golden != nullptr && gw == w && gh == h && px.size() == size_t(w) * h * 4);
    if (!golden || gw != w || gh != h || px.size() != size_t(w) * h * 4) return 1;
    size_t off = 0;
    worst = 0;
    for (size_t i = 0; i < px.size(); i += 4)
        for (int c = 0; c < 3; ++c) {
            const int d = std::abs(int(px[i + c]) - int(golden[i + c]));
            worst = std::max(worst, d);
            off += d > levels;
        }
    stbi_image_free(golden);
    return double(off) / (double(w) * h * 3);
}

// The materials-lambert / materials-phong fixtures, natively: the litReference scene (sphere,
// DirectionalLight(3) at (2,3,1), HemisphereLight(0xaabb91, 0x222222, 0.6), camera, ACES,
// 320x240) with MeshLambertMaterial (specular off) or MeshPhongMaterial (Blinn-Phong), vs the
// browser golden. The gate is litReference's: a wrong light term moves thousands of channels.
void materialReference(const char* golden, MaterialKind kind, const shader::StandardMaterial& material) {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(320, 240);
    renderer.setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
    const auto ball = sphere(32, 16);
    DrawItem item;
    item.key = 1;
    item.kind = kind;
    item.positions = &ball->positions;
    item.normals = &ball->normals;
    item.indices = &ball->indices;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    item.material = &material;

    const double eye[3] = {0, 1.4, 3.2};
    const double zl = std::sqrt(eye[1] * eye[1] + eye[2] * eye[2]);
    const double z[3] = {0, eye[1] / zl, eye[2] / zl};
    const double x[3] = {1, 0, 0};
    const double y[3] = {z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]};
    auto dot = [](const double* a, const double* b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; };
    CameraState camera;
    camera.matrixWorldInverse = {x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
                                 -dot(x, eye), -dot(y, eye), -dot(z, eye), 1};
    // The specular lobe reads the hemisphere light along a world-space reflection (three r188).
    camera.matrixWorld = {x[0], x[1], x[2], 0, y[0], y[1], y[2], 0, z[0], z[1], z[2], 0, eye[0], eye[1], eye[2], 1};
    const double t = std::tan(30 * kPi / 180), aspect = 4.0 / 3;
    camera.projectionMatrix = {1 / (aspect * t), 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, -100 / 99.9, -1, 0, 0, -10 / 99.9, 0};

    LightState lights;
    const double dl = std::sqrt(4.0 + 9 + 1);
    lights.direct.push_back(DirectLight::directional({2 / dl, 3 / dl, 1 / dl}, {3, 3, 3}));
    lights.hemisphereSky = {srgbToLinear(0xaa / 255.0) * 0.6, srgbToLinear(0xbb / 255.0) * 0.6, srgbToLinear(0x91 / 255.0) * 0.6};
    const double ground = srgbToLinear(0x22 / 255.0) * 0.6;
    lights.hemisphereGround = {ground, ground, ground};
    lights.hemisphereUp = {0, 1, 0};
    renderer.render({&item, 1}, camera, lights, {0.05, 0.06, 0.08, 1});
    const std::vector<uint8_t> px = read(renderer, events);
    int worst = 0;
    const double off = goldenMismatch(px, golden, 320, 240, 1, worst);
    std::printf("%s vs browser: worst %d, %.3f%% of channels over 1\n", golden, worst, off * 100);
    CHECK(worst <= 8 && off < 0.001);
}

void lambertReference() {
    shader::StandardMaterial material;
    material.color = {0.8f, 0.35f, 0.2f};
    materialReference("materials-lambert", MaterialKind::Lambert, material);
}

void phongReference() {
    shader::StandardMaterial material;
    material.color = {0.8f, 0.35f, 0.2f};
    material.shininess = 60;
    material.specular = {0.5f, 0.5f, 0.5f};
    materialReference("materials-phong", MaterialKind::Phong, material);
}

void physicalReference() {
    shader::StandardMaterial material;
    material.color = {0.8f, 0.35f, 0.2f};
    material.roughness = 0.35f;
    material.metalness = 0.1f;
    material.ior = 1.8f;
    material.specularIntensity = 0.7f;
    material.specularColor = {1.0f, 0.8f, 0.6f};
    materialReference("materials-physical", MaterialKind::Physical, material);
}

// PlaneGeometry(w, h): three's vertex order and index.
std::unique_ptr<Sphere> plane(double w, double h) {
    auto s = std::make_unique<Sphere>();
    const float v[12] = {float(-w / 2), float(h / 2), 0, float(w / 2), float(h / 2), 0,
                         float(-w / 2), float(-h / 2), 0, float(w / 2), float(-h / 2), 0};
    const uint16_t i[6] = {0, 2, 1, 2, 3, 1};
    s->positions.resize(12);
    s->positions.write(0, v, sizeof v);
    s->indices.resize(6);
    s->indices.write(0, i, sizeof i);
    return s;
}

// A render target's renderer reads the main renderer's scene colour by name (a game's exposure meter does). Temporal AA
// replaces 4x multisampling by allocating the scene target again, and a bind group built over the old view reads a
// texture that keeps the last frame drawn into it. The target's next draw must read the live scene.
void siblingReadsTheLiveScene() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    EventQueue events;
    Renderer main(context.getInstance(), context.getDevice(), context.getQueue(), events);
    main.setSize(16, 16);
    main.setSampleCount(4);
    main.setOutput(OutputState{std::nullopt, 1, false});
    const auto board = plane(2, 2);  // fills the clip space under the identity camera
    shader::StandardMaterial paint, copy;
    shader::MaterialNodes wallNodes, mirrorNodes;  // the draws point at graphs they do not own
    DrawItem wall;
    wall.key = wall.id = 1; wall.kind = MaterialKind::Basic;
    wall.nodes = &wallNodes;
    wall.positions = &board->positions; wall.indices = &board->indices; wall.material = &paint;
    wall.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0.5, 1};
    DrawItem mirror = wall;
    mirror.key = mirror.id = 2; mirror.material = &copy;
    mirror.nodes = &mirrorNodes;
    mirror.nodes->fragmentNode = g::texture("scene", g::screenUV());
    CameraState flat;
    flat.projectionMatrix = flat.matrixWorld = flat.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const auto target = main.sibling();
    target->setSize(8, 8);
    target->setOutput(OutputState{std::nullopt, 1, false});
    target->setPostSource(&main);
    // The red channel of what the target's draw read, as renderToTarget draws it each frame.
    const auto sceneRead = [&](float scene) {
        paint.color = {scene, scene, scene};
        main.render({&wall, 1}, flat, LightState{}, {0, 0, 0, 1});
        target->setSourceAttachments(main);
        target->render({&mirror, 1}, flat, LightState{}, {0, 0, 0, 1});
        const auto pixels = read(*target, events);
        CHECK(pixels.size() == 8 * 8 * 4);
        return pixels.size() == 8 * 8 * 4 ? int(pixels[(4 * 8 + 4) * 4]) : -1;
    };
    const int before = sceneRead(0.2f);
    main.setSampleCount(1);
    const int after = sceneRead(0.6f);
    std::fprintf(stderr, "TN_DEBUG scene read by the target: %d (0.2), %d (0.6)\n", before, after);
    CHECK(std::abs(before - 51) <= 2);
    CHECK(std::abs(after - 153) <= 2);
}

// PRD-1031: the renderer that draws the game's canvas skips what a frame does not use. An output step that changes nothing
// costs no 16-bit target and no pass, an unread depth is not resolved, and every picture equals the plain renderer's.
void canvasFrame() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    EventQueue events;
    const auto board = plane(1.2f, 1.2f);
    shader::StandardMaterial paint, copy;
    paint.color = {0.2f, 0.5f, 0.9f};
    shader::MaterialNodes wallNodes, mirrorNodes;
    DrawItem wall;
    wall.key = wall.id = 1; wall.kind = MaterialKind::Basic; wall.nodes = &wallNodes;
    wall.positions = &board->positions; wall.indices = &board->indices; wall.material = &paint;
    const double c = std::cos(0.3), s = std::sin(0.3);  // turned, so its edges need the resolve
    wall.matrixWorld = {c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0.25, 1};
    CameraState flat;
    flat.projectionMatrix = flat.matrixWorld = flat.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const auto make = [&](bool canvas) {
        auto r = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), events);
        r->setSize(32, 32);
        r->setSampleCount(4);
        if (canvas) r->drawsCanvas();
        return r;
    };
    const auto present = [&](Renderer& r, WGPUTextureFormat format) {
        const Handle target = r.gpu().createTexture(32, 32, format, WGPUTextureUsage_RenderAttachment | WGPUTextureUsage_CopySrc);
        WGPUTextureView view = wgpuTextureCreateView(r.gpu().texture(target), nullptr);
        r.presentNext(view, format);
        r.render({&wall, 1}, flat, LightState{}, {0.1, 0.1, 0.1, 1});
        std::vector<uint8_t> out;
        bool done = false;
        r.gpu().readTexture(target, [&](GpuStatus, std::vector<uint8_t> px) { out = std::move(px); done = true; });
        for (int i = 0; i < 4000 && !done; ++i) {
            r.poll();
            events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        wgpuTextureViewRelease(view);
        r.gpu().destroy(target);
        return out;
    };
    const auto near = [](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
        if (a.size() != 32 * 32 * 4 || a.size() != b.size()) return false;
        for (size_t i = 0; i < a.size(); ++i)
            if (std::abs(int(a[i]) - int(b[i])) > 1) return false;
        return true;
    };
    struct Look { OutputState output; WGPUTextureFormat surface; bool eightBit; uint64_t outputPasses; };
    const OutputState plain{std::nullopt, 1, false}, filmic{shader::ToneMapping::ACESFilmic, 1, true};
    const auto canvas = make(true), whole = make(false);
    // The last row returns to the first: a game may switch tone mapping on and off while it runs.
    for (const Look& look : {Look{plain, WGPUTextureFormat_RGBA8Unorm, true, 0}, Look{plain, WGPUTextureFormat_BGRA8Unorm, true, 1},
                             Look{filmic, WGPUTextureFormat_RGBA8Unorm, false, 1}, Look{plain, WGPUTextureFormat_RGBA8Unorm, true, 0}}) {
        canvas->setOutput(look.output);
        whole->setOutput(look.output);
        const auto expected = present(*whole, look.surface);
        const uint64_t passes = outputPassesRecorded();
        const auto actual = present(*canvas, look.surface);
        CHECK(outputPassesRecorded() - passes == look.outputPasses);
        CHECK((canvas->sceneFormat() == WGPUTextureFormat_RGBA8Unorm) == look.eightBit);
        CHECK(whole->sceneFormat() == WGPUTextureFormat_RGBA16Float);
        CHECK(near(actual, expected));
        // Unpresented, the readable frame is whole too.
        canvas->render({&wall, 1}, flat, LightState{}, {0.1, 0.1, 0.1, 1});
        whole->render({&wall, 1}, flat, LightState{}, {0.1, 0.1, 0.1, 1});
        CHECK(near(read(*canvas, events), read(*whole, events)));
    }
    // A target that samples the canvas depth gets this frame's, on the first ask and after the scene moves.
    DrawItem mirror = wall;
    mirror.key = mirror.id = 2; mirror.material = &copy; mirror.nodes = &mirrorNodes;
    const auto depth = g::texture("depth", g::screenUV());
    mirrorNodes.fragmentNode = g::vec4({g::swizzle(depth, "x"), g::swizzle(depth, "x"), g::swizzle(depth, "x"), g::float_(1)});
    const auto target = canvas->sibling();
    target->setSize(8, 8);
    target->setOutput(plain);
    target->setPostSource(canvas.get());
    const auto depthRead = [&](double z) {
        wall.matrixWorld[14] = z;
        present(*canvas, WGPUTextureFormat_RGBA8Unorm);
        target->setSourceAttachments(*canvas);
        target->render({&mirror, 1}, flat, LightState{}, {0, 0, 0, 1});
        const auto pixels = read(*target, events);
        return pixels.size() == 8 * 8 * 4 ? int(pixels[(4 * 8 + 4) * 4]) : -1;
    };
    const int first = depthRead(0.25), second = depthRead(0.75);
    std::fprintf(stderr, "TN_DEBUG canvas depth read: %d (0.25), %d (0.75)\n", first, second);
    CHECK(std::abs(first - 64) <= 2);
    CHECK(std::abs(second - 191) <= 2);
}

// Bars across the view at z = -1, 2 px of white in each 4 px. A busy neighbourhood is where a stale colour hides from the
// resolve's history clamp, so it is where a trail would show.
struct BarField {
    BufferStore positions{Scalar::F32, 0};
    BufferStore indices{Scalar::U16, 0};
    BarField() {
        std::vector<float> p;
        std::vector<uint16_t> idx;
        for (int bar = -40; bar < 40; ++bar) {
            const float x0 = float(bar) * 0.4f, x1 = x0 + 0.2f;
            const auto base = uint16_t(p.size() / 3);
            p.insert(p.end(), {x0, -3, -1, x1, -3, -1, x1, 3, -1, x0, 3, -1});
            idx.insert(idx.end(), {base, uint16_t(base + 1), uint16_t(base + 2), base, uint16_t(base + 2), uint16_t(base + 3)});
        }
        positions.resize(p.size());
        positions.write(0, p.data(), p.size() * 4);
        indices.resize(idx.size());
        indices.write(0, idx.data(), idx.size() * 2);
    }
};

// What a frame keeps of an object that is not there. `with` is the resolved frame of the field and the object, `without` the
// same field resolved with no object, and `cover` the object's own footprint in a hard-edged frame. A pixel more than
// `margin` pixels from the footprint should read as the field does. The red channel's difference summed outside the
// footprint, over the same sum on the footprint (the object's own contrast), is the trail the object left.
double trailLeft(const std::vector<uint8_t>& with, const std::vector<uint8_t>& without, const std::vector<bool>& cover,
                 int width, int height, int margin) {
    double trail = 0, body = 0;
    for (int y = 0; y < height; ++y)
        for (int x = 0; x < width; ++x) {
            bool near = false;
            for (int dy = -margin; dy <= margin && !near; ++dy)
                for (int dx = -margin; dx <= margin && !near; ++dx) {
                    const int u = x + dx, v = y + dy;
                    near = u >= 0 && v >= 0 && u < width && v < height && cover[size_t(v) * width + u];
                }
            const size_t at = (size_t(y) * width + x) * 4;
            const double difference = std::abs(int(with[at]) - int(without[at]));
            if (cover[size_t(y) * width + x]) body += difference;
            else if (!near) trail += difference;
        }
    return body > 0 ? trail / body : -1;
}

// A stale colour must not outlive the object that left it. The resolve blends each frame into a history, so an object that
// moves leaves a trail unless the history it reads moves with it. A grey sphere crosses the bar field, drawn as a rigid draw
// (the renderer knows its previous matrix, so its velocity is its own) and as one instance (it does not, so the velocity
// is the camera's, zero here). The field with no sphere resolves in step with it, so both have the same jitter and history.
void traaGhostingAt(float inputScale) {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int settle = 40, moved = 8;
    constexpr float scale = 0.4f, step = 0.1f, start = -0.7f;
    BarField field;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial grey, white;
    grey.color = {0.5f, 0.5f, 0.5f};
    white.color = {1, 1, 1};
    BufferStore matrices(Scalar::F32, 16);
    DrawItem bars;
    bars.key = bars.id = 2; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    bars.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    // The sphere at `x`, as one rigid draw or as one instance.
    const auto sphereAt = [&](float x, bool instanced) {
        DrawItem item;
        item.key = item.id = 1; item.kind = MaterialKind::Basic;
        item.positions = &ball->positions; item.indices = &ball->indices; item.material = &grey;
        const float m[16] = {scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, x, 0, 0, 1};
        if (instanced) {
            item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
            matrices.write(0, m, sizeof m);
            item.instanceMatrices = &matrices; item.instanceCount = 1;
        } else {
            for (int i = 0; i < 16; ++i) item.matrixWorld[size_t(i)] = m[i];
        }
        return item;
    };
    const auto view = camera(double(width) / height);
    const auto make = [&](EventQueue& events, bool temporal) {
        auto renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer->setSize(width, height);
        renderer->setOutput(OutputState{std::nullopt, 1, false});
        if (temporal) {
            renderer->setPostGraph(temporalColour());
            renderer->setRenderScale(inputScale);
        }
        return renderer;
    };
    EventQueue plainEvents;
    auto plain = make(plainEvents, false);
    plain->render({&bars, 1}, view, LightState{}, {0, 0, 0, 1});
    const auto plainField = read(*plain, plainEvents);
    CHECK(plainField.size() == size_t{width} * height * 4);
    if (plainField.size() != size_t{width} * height * 4) return;
    const auto trails = [&](bool instanced) {
        EventQueue events, fieldEvents;
        auto mover = make(events, true);
        auto still = make(fieldEvents, true);
        std::vector<double> out;
        for (int frame = 0; frame < settle + moved; ++frame) {
            const float x = frame < settle ? start : start + step * float(frame - settle + 1);
            const std::array<DrawItem, 2> items = {bars, sphereAt(x, instanced)};
            mover->render({items.data(), items.size()}, view, LightState{}, {0, 0, 0, 1});
            still->render({&bars, 1}, view, LightState{}, {0, 0, 0, 1});
            if (frame < settle) continue;
            const auto with = read(*mover, events);
            const auto without = read(*still, fieldEvents);
            plain->render({items.data(), items.size()}, view, LightState{}, {0, 0, 0, 1});
            const auto hard = read(*plain, plainEvents);
            CHECK(with.size() == plainField.size() && without.size() == plainField.size() && hard.size() == plainField.size());
            if (with.size() != plainField.size() || without.size() != plainField.size() || hard.size() != plainField.size()) return out;
            std::vector<bool> cover(size_t{width} * height);
            for (size_t i = 0; i < cover.size(); ++i) cover[i] = std::abs(int(hard[i * 4]) - int(plainField[i * 4])) > 24;
            out.push_back(trailLeft(with, without, cover, int(width), int(height), 3));
        }
        return out;
    };
    std::fprintf(stderr, "TN_TRAA_GHOSTING_SCALE %.2f\n", inputScale);
    const auto rigid = trails(false);
    const auto instanced = trails(true);
    CHECK(rigid.size() == size_t{moved} && instanced.size() == size_t{moved});
    for (size_t i = 0; i < std::min(rigid.size(), instanced.size()); ++i)
        std::fprintf(stderr, "TN_DEBUG ghost, frame %zu of the move: trail %.3f of the sphere's contrast (rigid), %.3f (instanced)\n", i + 1, rigid[i], instanced[i]);
    if (rigid.size() != size_t{moved} || instanced.size() != size_t{moved}) return;
    // The trail sums every pixel the sphere has left, so it grows with the move: 0.46 after 8 frames of one pixel each at
    // either scale, and nothing before the third frame. The resolve's disocclusion test does not move this fixture's trail:
    // the bars hide the stale grey from the variance clip, and the depth test sees a pixel that was background in the last
    // frame too.
    // With a valid camera.matrixWorld (previously left zero-initialized, giving NaN over sky gaps at 0.72), `BarField`'s
    // gaps retain history in the dynamic neighbourhood and uncovered edges settle at 0.58 at 0.72 (`0.47` at 1.0).
    CHECK(rigid.front() < 0.05 && instanced.front() < 0.05);
    CHECK(rigid.back() < 0.7);
    // The previous frame's instance matrices give the instance the rigid draw's velocity and motion flag, so it trails exactly
    // like the rigid draw. Without them (0.22 at 1.0, 0.60 at 0.72) the instance read as incomplete motion and upsampling drew
    // the kits' instanced characters from one jittered input.
    for (size_t i = 0; i < rigid.size(); ++i) CHECK(std::abs(instanced[i] - rigid[i]) < 0.01);
}

void traaGhosting() { traaGhostingAt(1); traaGhostingAt(0.72f); }

// A mover that crosses a thin line leaves none of its colour on the line. The line is a depth edge at every pixel, and the
// resolve keeps an edge's history through the disocclusion test, so only the previous frame's motion mask shows that a
// mover stood there (UE 5.8.3 TemporalAA.usf:2175-2190). Full resolution did not read the mask: a red windmill blade
// left red dashes on the wires behind it. Nothing but the bar is red here, so red away from the bar is its stale colour.
// The wire it uncovers has no history, and one raw sample of it is far darker than the accumulated wire beside it: black
// dashes replaced the red ones. The same wires resolved with no bar in front are the settled wire it must not exceed.
void traaMoverOverThinLine() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 96, height = 64;
    constexpr int settle = 40, moved = 12;
    const auto wire = plane(8, 0.08), bar = plane(0.35, 3);
    shader::StandardMaterial dark, red;
    dark.color = {0.01f, 0.01f, 0.01f};
    red.color = {0.21f, 0.03f, 0.02f};
    const std::array<double, 4> sky = {0.4, 0.62, 0.82, 1};
    const auto view = camera(double(width) / height);
    std::array<DrawItem, 6> items;
    for (size_t i = 0; i < items.size(); ++i) {
        const auto& shape = i ? wire : bar;
        items[i].key = items[i].id = i + 1; items[i].kind = MaterialKind::Basic;
        items[i].positions = &shape->positions; items[i].indices = &shape->indices; items[i].material = i ? &dark : &red;
        items[i].matrixWorld = {1, 0.06, 0, 0, -0.06, 1, 0, 0, 0, 0, 1, 0, 0, double(i) * 0.5 - 1.5, -2, 1};
    }
    for (const float scale : {1.f, 0.72f, 0.5f}) {
        EventQueue events, settledEvents, plainEvents;
        const auto make = [&](EventQueue& queue) {
            auto renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), queue);
            renderer->setSize(width, height);
            renderer->setOutput(OutputState{std::nullopt, 1, false});
            return renderer;
        };
        auto temporal = make(events), still = make(settledEvents), plain = make(plainEvents);
        for (auto* renderer : {temporal.get(), still.get()}) {
            renderer->setPostGraph(temporalColour());
            renderer->setRenderScale(scale);
        }
        for (int frame = 0; frame < settle + moved; ++frame) {
            items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1 + 0.16 * std::max(0, frame - settle + 1), 0, 0, 1};
            temporal->render({items.data(), items.size()}, view, LightState{}, sky);
            still->render({items.data() + 1, items.size() - 1}, view, LightState{}, sky);
        }
        plain->render({items.data(), items.size()}, view, LightState{}, sky);
        const auto resolved = read(*temporal, events), settled = read(*still, settledEvents), hard = read(*plain, plainEvents);
        CHECK(resolved.size() == size_t{width} * height * 4 && settled.size() == resolved.size() && hard.size() == resolved.size());
        if (resolved.size() != size_t{width} * height * 4 || settled.size() != resolved.size() || hard.size() != resolved.size()) return;
        const auto redness = [&](const std::vector<uint8_t>& image, int x, int y) {
            const size_t at = (size_t(y) * width + x) * 4;
            return int(image[at]) - std::max(int(image[at + 1]), int(image[at + 2]));
        };
        const auto brightest = [&](const std::vector<uint8_t>& image, int x, int y) {
            const size_t at = (size_t(y) * width + x) * 4;
            return std::max({int(image[at]), int(image[at + 1]), int(image[at + 2])});
        };
        int body = 0, wires = 0, stale = 0, worst = 0;
        std::vector<int> uncovered, untouched;  // the same pixels of the wires the bar left, with and without the bar
        double ink = 0, settledInk = 0;  // how much darker than the sky the uncovered wires are, summed
        for (int y = 0; y < int(height); ++y)
            for (int x = 0; x < int(width); ++x) {
                bool near = false;
                for (int dx = -4; dx <= 4; ++dx) near |= x + dx >= 0 && x + dx < int(width) && redness(hard, x + dx, y) > 20;
                body += redness(hard, x, y) > 20;
                wires += hard[(size_t(y) * width + x) * 4 + 2] < 60 && redness(hard, x, y) <= 20;
                if (near) continue;
                stale += redness(resolved, x, y) > 4;
                worst = std::max(worst, redness(resolved, x, y));
                if (resolved[(size_t(y) * width + x) * 4] == settled[(size_t(y) * width + x) * 4]) continue;  // never covered
                uncovered.push_back(brightest(resolved, x, y));
                untouched.push_back(brightest(settled, x, y));
                ink += brightest(settled, 0, 0) - brightest(resolved, x, y);
                settledInk += brightest(settled, 0, 0) - brightest(settled, x, y);
            }
        CHECK(scale != 1 || uncovered.size() > 50);
        if (uncovered.empty()) continue;
        // The dark end, not the darkest: one pixel a frame at the bar's own rim keeps a dark clipped history.
        const auto darkEnd = [](std::vector<int>& values) {
            std::sort(values.begin(), values.end());
            return values[values.size() / 20];
        };
        const int dark = darkEnd(uncovered), settledDark = darkEnd(untouched);
        std::fprintf(stderr, "TN_TRAA_THIN_LINE scale %.2f: %d stale red pixels, worst %d (bar %d, wires %d pixels); uncovered wire dark end %d, "
                     "settled %d, ink %.2f of settled\n", scale, stale, worst, body, wires, dark, settledDark, ink / settledInk);
        CHECK(body > 100 && wires > 100);  // the bar and the wires are in the frame
        CHECK(stale == 0);
        CHECK(settledInk > 0);
        // Upsampled, the settled wire itself beads between input samples, so only full resolution holds this bound.
        if (scale == 1) CHECK(dark >= settledDark && ink > settledInk / 2);
    }
}

// The resolve counts the pixels whose history it discarded and the pixels whose history it pulled into the colour
// neighbourhood, on one frame in sixteen, and the count reaches `temporalStatus()` without stalling a frame. A still camera
// discards nothing here. A camera that slides four pixels a frame discards the strip at the edge it moves toward, where the
// history lies off screen: 141 pixels, three columns of 48 (0.046 of the frame), at every counted frame.
void traaRejection() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int frames = 70;
    BarField field;
    shader::StandardMaterial white;
    white.color = {1, 1, 1};
    DrawItem bars;
    bars.key = bars.id = 2; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    bars.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    // `camera(aspect)` moved by `x` along its own x axis; 0.1 of a world unit is 1.03 pixels at the bars' depth.
    const auto at = [&](double x) {
        CameraState c = camera(double(width) / height);
        c.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 4, 1};
        c.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, 0, -4, 1};
        return c;
    };
    struct Counted { uint32_t rejected, clamped, pixels; uint64_t frame; };
    const auto run = [&](double per) {
        EventQueue events;
        auto renderer = std::make_unique<Renderer>(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer->setSize(width, height);
        renderer->setOutput(OutputState{std::nullopt, 1, false});
        renderer->setPostGraph(temporalColour());
        std::vector<Counted> counted;
        for (int frame = 0; frame <= frames; ++frame) {
            renderer->render({&bars, 1}, at(-14 + per * frame), LightState{}, {0, 0, 0, 1});
            // The readback of a counted frame is asked for at the next render and lands on the event queue.
            for (int wait = 0; wait < 20; ++wait) {
                renderer->poll();
                events.drain();
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            const auto& status = renderer->temporalStatus();
            if (status.pixels != 0 && (counted.empty() || counted.back().frame != status.countedFrame))
                counted.push_back({status.rejected, status.clamped, status.pixels, status.countedFrame});
        }
        return counted;
    };
    auto& debug = waste::counters();
    const auto active = debug.temporalActiveFrames.load();
    const auto measured = debug.temporalMeasuredPixels.load();
    waste::setDebugEnabled(true);
    const auto still = run(0);
    const auto sliding = run(0.4);
    waste::setDebugEnabled(false);
    CHECK(debug.temporalActiveFrames.load() == active + 2 * (frames + 1));
    CHECK(debug.temporalMeasuredPixels.load() > measured);
    CHECK(debug.velocityCandidates.load() > 0);
    // History frames 16, 32, 48 and 64 are counted; the last one arrives with the render after it.
    CHECK(still.size() >= 3 && sliding.size() >= 3);
    if (still.size() < 3 || sliding.size() < 3) return;
    const auto worst = [](const std::vector<Counted>& all, bool rejected) {
        double out = 0;
        for (const auto& c : all) out = std::max(out, double(rejected ? c.rejected : c.clamped) / c.pixels);
        return out;
    };
    for (const auto* all : {&still, &sliding})
        for (const auto& c : *all) {
            CHECK(c.pixels == width * height);
            CHECK(c.frame % 16 == 0);
            std::fprintf(stderr, "TN_DEBUG rejection %s, frame %llu: rejected %u clamped %u of %u\n", all == &still ? "still" : "sliding",
                         static_cast<unsigned long long>(c.frame), c.rejected, c.clamped, c.pixels);
        }
    CHECK(worst(still, true) == 0);
    CHECK(worst(sliding, true) > 0.03 && worst(sliding, true) < 0.1);
}

// A mover that drives away from a still camera (an AI kart ahead of the player) keeps its own history when the frame is
// upsampled. Its velocity places the history, but the depth test reprojects the previous depth through the camera only, so
// the surface it moved away reads as disoccluded on every pixel, every frame: upsampling then draws the mover from one
// jittered 0.72 input (stair-stepped and blocky karts). UE 5.8.3's TemporalAA keeps a moving pixel's history and lets the
// neighbourhood clip reject it (TemporalAA.usf:1715-1770), so the upsampled resolve skips the depth test on a moving pixel.
// A transparent draw (a firefly: additive, no depth, no motion of its own) whose glow fades. The old glow sits inside the
// wide box of the high-contrast ground under it, so the clamp leaves the history alone and only the current weight moves
// it; upsampled, the old glow stayed as pale blocks and speckle (Lantern Vale judge). UE 5.8.3 Responsive AA
// (TemporalAA.usf:2277-2278) gives covered pixels a quarter of the new frame. Measured: the share of the fade the first
// frame shows on the dark gaps between the bars, which must not lag the full-resolution resolve: 0.021 against 0.074
// before the mark, 0.091 after.
void traaResponsiveTransparent() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    BarField field;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial white, glow;
    white.color = {0.8, 0.8, 0.8};
    DrawItem bars, overlay;
    bars.key = bars.id = 1; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    bars.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    overlay.key = overlay.id = 2; overlay.kind = MaterialKind::Basic;
    overlay.positions = &ball->positions; overlay.indices = &ball->indices; overlay.material = &glow;
    overlay.transparent = true; overlay.blending = 2; overlay.depthWrite = false;
    overlay.matrixWorld = {1.2f, 0, 0, 0, 0, 1.2f, 0, 0, 0, 0, 1.2f, 0, 0, 0, 0.5f, 1};
    // Mapped, as a sprite's puff is: its fragment group is chosen after the motion plan, and the mark must bind it.
    BufferStore uvs(Scalar::F32, ball->positions.count() / 3 * 2);
    overlay.uvs = &uvs;
    auto map = std::make_shared<DataTexture>();
    map->width() = map->height() = 1;
    map->generateMipmaps = false;
    map->data() = {255, 255, 255, 255};
    map->needsUpdate();
    overlay.map = map.get();
    const std::array<DrawItem, 2> items{bars, overlay};
    const auto frames = [&](float scale, std::initializer_list<std::pair<int, float>> steps) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.setPostGraph(temporalColour());
        renderer.setRenderScale(scale);
        for (const auto& [count, level] : steps) {
            glow.color = {level, level, level};
            for (int i = 0; i < count; ++i)
                renderer.render({items.data(), items.size()}, ::camera(double(width) / height), LightState{}, {0, 0, 0, 1});
        }
        return read(renderer, events);
    };
    const auto share = [&](float scale) {
        const auto low = frames(scale, {{40, 0.05f}}), stepped = frames(scale, {{40, 0.25f}, {1, 0.05f}});
        const auto high = frames(scale, {{40, 0.25f}});
        double moved = 0, full = 0;
        for (uint32_t y = height / 2 - 6; y < height / 2 + 6; ++y)
            for (uint32_t x = width / 2 - 8; x < width / 2 + 8; ++x) {
                const size_t i = (size_t(y) * width + x) * 4;
                if (high[i] - low[i] < 20 || low[i] > 120) continue;  // the dark gaps the glow lifts
                moved += high[i] - stepped[i];
                full += high[i] - low[i];
            }
        return full > 0 ? moved / full : -1.0;
    };
    const double full = share(1), upsampled = share(0.72f);
    std::fprintf(stderr, "TN_TRAA_RESPONSIVE first-frame share of a transparent step: full %.3f, upsampled %.3f\n", full, upsampled);
    CHECK(full >= 0 && upsampled >= 0);
    CHECK(full > 0.02 && upsampled >= full);
}

// A purple mover walking over striped green ground that writes its own motion, as Hop Garden's enemies cross wind grass.
// At 0.72 the sample-distance box spans both sides of the rim and holds the grey blend of the two colours, so a grey ring
// stays (the judge's halo in PRD-741). Where the neighbourhood holds two motions and two hues, the box comes from bilinear
// taps within half an output pixel instead. Measured: saturation lost against the mover's hard footprint and the bare
// ground's resolve at the same scale: full 6718, 0.72 sample-distance box 20324, taps 12814. A box from the nearest
// samples within one output pixel (9855) stair-stepped thin blades (traa_swaying_blades).
void traaMoverOverDynamicGround() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int frames = 30;
    const auto ball = sphere(32, 16);
    const auto backing = plane(40, 40);
    BarField field;
    shader::StandardMaterial grass, dark, body;
    grass.color = {0.3, 0.9, 0.2};
    dark.color = {0.02, 0.15, 0.02};
    body.color = {0.8, 0.3, 0.9};
    DrawItem ground, soil, mover;
    ground.key = ground.id = 1; ground.kind = MaterialKind::Basic;
    ground.positions = &field.positions; ground.indices = &field.indices; ground.material = &grass;
    soil.key = soil.id = 3; soil.kind = MaterialKind::Basic;
    soil.positions = &backing->positions; soil.indices = &backing->indices; soil.material = &dark;
    mover.key = mover.id = 2; mover.kind = MaterialKind::Basic;
    mover.positions = &ball->positions; mover.indices = &ball->indices; mover.material = &body;
    const auto place = [&](int frame) {
        // The ground sways by a hair, so it writes complete dynamic motion as wind grass does.
        const float sway = frame % 2 ? 2e-3f : 0.f;
        ground.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, sway, 0, 0, 1};
        soil.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, sway, 0, -1.05f, 1};
        mover.matrixWorld = {0.6f, 0, 0, 0, 0, 0.6f, 0, 0, 0, 0, 0.6f, 0, -1.5f + 0.06f * float(frame), 0, 0.5f, 1};
    };
    const auto run = [&](float scale, bool temporal, bool withMover) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        if (temporal) renderer.setPostGraph(temporalColour());
        renderer.setRenderScale(scale);
        for (int frame = temporal ? 0 : frames - 1; frame < frames; ++frame) {
            place(frame);
            const std::array<DrawItem, 3> items{soil, ground, mover};
            renderer.render({items.data(), withMover ? size_t{3} : size_t{2}}, ::camera(double(width) / height), LightState{},
                            {0, 0, 0, 1});
        }
        return read(renderer, events);
    };
    const auto now = run(1, false, true);
    const auto halo = [&](float scale) {
        const auto seen = run(scale, true, true), bare = run(scale, true, false);
        CHECK(seen.size() == now.size() && bare.size() == now.size() && now.size() == size_t{width} * height * 4);
        if (seen.size() != now.size() || bare.size() != now.size()) return -1.0;
        // Saturation lost against what the pixel shows now: the mover where it is, and the same scale's resolve of the bare
        // ground elsewhere, so the 0.72 reconstruction of the stripes is not counted. Purple and green blend to grey.
        const auto saturation = [](const std::vector<uint8_t>& p, size_t i) {
            return std::max({p[i], p[i + 1], p[i + 2]}) - std::min({p[i], p[i + 1], p[i + 2]});
        };
        double sum = 0;
        for (size_t i = 0; i < now.size(); i += 4)
            sum += std::max(0, saturation(now[i + 2] > 120 ? now : bare, i) - saturation(seen, i));
        return sum;
    };
    const double full = halo(1), upsampled = halo(0.72f);
    std::fprintf(stderr, "TN_TRAA_MOVER_HALO saturation lost on the mover's rim: full %.0f, upsampled %.0f\n", full, upsampled);
    CHECK(full > 0 && upsampled > 0);
    CHECK(upsampled < 15000);
}

// Where history is ignored (the first frame here; in play the ground a walking enemy uncovers), UE 5.8.3 widens the current
// frame's kernel to a whole input pixel (TemporalAA.usf:2203-2224), so the pixel shows the jittered input averaged, not
// one raw sample: grass behind Hop Garden's enemies speckled. Measured: the first resolved frame's mean difference from a
// 4x4-supersampled frame of slanted bars at 0.72: 45.05 with the fixed kernel, 38.95 widened.
void traaIgnoredHistoryFilter() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    BarField field;
    shader::StandardMaterial white;
    white.color = {1, 1, 1};
    DrawItem bars;
    bars.key = bars.id = 1; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    const float c = std::cos(0.35f), s = std::sin(0.35f);
    bars.matrixWorld = {c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const auto camera = ::camera(double(width) / height);
    std::vector<double> reference(size_t{width} * height, 0);
    {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width * 4, height * 4);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.render({&bars, 1}, camera, LightState{}, {0, 0, 0, 1});
        const auto big = read(renderer, events);
        CHECK(big.size() == size_t{width} * height * 64);
        if (big.size() != size_t{width} * height * 64) return;
        for (uint32_t y = 0; y < height * 4; ++y)
            for (uint32_t x = 0; x < width * 4; ++x)
                reference[size_t(y / 4) * width + x / 4] += big[(size_t(y) * width * 4 + x) * 4] / 16.0;
    }
    const auto error = [&](float scale) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.setPostGraph(temporalColour());
        renderer.setRenderScale(scale);
        renderer.render({&bars, 1}, camera, LightState{}, {0, 0, 0, 1});
        const auto pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{width} * height * 4);
        if (pixels.size() != size_t{width} * height * 4) return -1.0;
        double sum = 0;
        for (size_t i = 0; i < size_t{width} * height; ++i) sum += std::abs(pixels[i * 4] - reference[i]);
        return sum / (width * height);
    };
    const double upsampled = error(0.72f);
    std::fprintf(stderr, "TN_TRAA_IGNORED_HISTORY first frame error from supersampled at 0.72: %.2f\n", upsampled);
    CHECK(upsampled > 0 && upsampled < 42);
}

// Wind grass over still ground: thin slanted blades that sway a few pixels a frame in front of a still backing. Every blade
// edge is a footprint with two motions, and a clip box too tight for 0.72's sparse samples stair-steps it (judge: serrated
// grass and coin rims). Measured: the last frame's mean difference from a 4x4-supersampled frame of the same pose: 37.48 with
// the sample-distance box, 73.62 with a box from the samples within one output pixel.
void traaSwayingBlades() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int frames = 24;
    const auto backing = plane(40, 40);
    BarField field;
    shader::StandardMaterial white, grey;
    white.color = {1, 1, 1};
    grey.color = {0.2, 0.2, 0.2};
    DrawItem bars, soil;
    bars.key = bars.id = 1; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    soil.key = soil.id = 2; soil.kind = MaterialKind::Basic;
    soil.positions = &backing->positions; soil.indices = &backing->indices; soil.material = &grey;
    soil.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -1.05f, 1};
    const float c = std::cos(0.25f), s = std::sin(0.25f);
    const auto place = [&](int frame) {
        const float sway = 0.3f * std::sin(0.9f * float(frame));
        // Squeezed to blades under a pixel wide, as alpha-tested grass is.
        bars.matrixWorld = {0.3f * c, 0.3f * s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, sway, 0, 0, 1};
    };
    const auto camera = ::camera(double(width) / height);
    std::vector<double> reference(size_t{width} * height, 0);
    {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width * 4, height * 4);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        place(frames - 1);
        const std::array<DrawItem, 2> items{soil, bars};
        renderer.render({items.data(), items.size()}, camera, LightState{}, {0, 0, 0, 1});
        const auto big = read(renderer, events);
        CHECK(big.size() == size_t{width} * height * 64);
        if (big.size() != size_t{width} * height * 64) return;
        for (uint32_t y = 0; y < height * 4; ++y)
            for (uint32_t x = 0; x < width * 4; ++x)
                reference[size_t(y / 4) * width + x / 4] += big[(size_t(y) * width * 4 + x) * 4] / 16.0;
    }
    const auto error = [&](float scale) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.setPostGraph(temporalColour());
        renderer.setRenderScale(scale);
        for (int frame = 0; frame < frames; ++frame) {
            place(frame);
            const std::array<DrawItem, 2> items{soil, bars};
            renderer.render({items.data(), items.size()}, camera, LightState{}, {0, 0, 0, 1});
        }
        const auto pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{width} * height * 4);
        if (pixels.size() != size_t{width} * height * 4) return -1.0;
        double sum = 0;
        int count = 0;
        for (uint32_t y = 4; y < height - 4; ++y)
            for (uint32_t x = 4; x < width - 4; ++x) {
                sum += std::abs(pixels[(size_t(y) * width + x) * 4] - reference[size_t(y) * width + x]);
                ++count;
            }
        return sum / count;
    };
    const double full = error(1), upsampled = error(0.72f);
    std::fprintf(stderr, "TN_TRAA_SWAYING_BLADES error from supersampled: full %.2f, upsampled %.2f\n", full, upsampled);
    CHECK(full > 0 && upsampled > 0);
    CHECK(upsampled < 45);
}

// Embedded WGSL keeps its comments and indentation in source and ships without them (the web engine's 4 MiB budget).
void wgslStripKeepsLinesAndDropsBlanks() {
    constexpr std::string_view source = "fn f() {\n    let a = ( 1 , 2 ) ;  // note\n\n\tlet b = a.x - -a.y;\n}\n";
    constexpr auto stripped = wgslStrip<wgslStripLength(source)>(source);
    CHECK(std::string_view(stripped.text) == "fn f(){\nlet a=(1,2);\n\nlet b=a.x - -a.y;\n}\n");
}

void traaRecedingMover() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int frames = 40;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial white;
    white.color = {1, 1, 1};
    DrawItem item;
    item.key = item.id = 1; item.kind = MaterialKind::Basic;
    item.positions = &ball->positions; item.indices = &ball->indices; item.material = &white;
    const auto run = [&](float per) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.setPostGraph(temporalColour());
        renderer.setRenderScale(0.72f);
        uint32_t worst = 0;
        uint64_t last = 0;
        for (int frame = 0; frame <= frames; ++frame) {
            item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 2.5f - per * float(frame), 1};
            renderer.render({&item, 1}, slidingCamera(double(width) / height, 0), LightState{}, {0, 0, 0, 1});
            for (int wait = 0; wait < 20; ++wait) {
                renderer.poll();
                events.drain();
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            const auto& status = renderer.temporalStatus();
            if (status.pixels != 0 && status.countedFrame != last) {
                last = status.countedFrame;
                worst = std::max(worst, status.rejected);
            }
        }
        CHECK(last != 0);
        return worst;
    };
    const uint32_t still = run(0), receding = run(0.2f);
    std::fprintf(stderr, "TN_TRAA_RECEDING_MOVER still=%u receding=%u\n", still, receding);
    CHECK(still == 0);
    // Only the rim the shrinking sphere uncovers loses its history, not the sphere.
    CHECK(receding < 60);
}

// A fast camera pan (a kart at speed) over slanted bars: the upsampled history is resampled at a fractional offset every
// frame, and a bilinear fetch blurs it each time until the raw 0.72 input, stepped on the 1.39-pixel input grid, is what
// shows. UE 5.8.3 fetches upsampled history with a five-tap Catmull-Rom (TemporalAA.usf:1868-1877). The measure is the red
// channel's mean difference from a 4x4-supersampled frame of the same pose, at 0.72 against the full-resolution resolve
// under the same pan: bilinear 27.27 against 23.02, Catmull-Rom 21.88.
void traaFastPanEdges() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int frames = 24;
    constexpr double per = 1.0;  // a world unit a frame: about ten pixels at the bars' depth
    BarField field;
    shader::StandardMaterial white;
    white.color = {1, 1, 1};
    DrawItem bars;
    bars.key = bars.id = 2; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    const float c = std::cos(0.25f), s = std::sin(0.25f);
    bars.matrixWorld = {c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const auto at = [&](double x, double aspect) {
        CameraState camera = ::camera(aspect);
        camera.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 4, 1};
        camera.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, 0, -4, 1};
        return camera;
    };
    const double last = -12 + per * (frames - 1);
    std::vector<double> reference(size_t{width} * height, 0);
    {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width * 4, height * 4);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.render({&bars, 1}, at(last, double(width) / height), LightState{}, {0, 0, 0, 1});
        const auto big = read(renderer, events);
        CHECK(big.size() == size_t{width} * height * 64);
        if (big.size() != size_t{width} * height * 64) return;
        for (uint32_t y = 0; y < height * 4; ++y)
            for (uint32_t x = 0; x < width * 4; ++x)
                reference[size_t(y / 4) * width + x / 4] += big[(size_t(y) * width * 4 + x) * 4] / 16.0;
    }
    const auto error = [&](float scale) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        renderer.setPostGraph(temporalColour());
        renderer.setRenderScale(scale);
        for (int frame = 0; frame < frames; ++frame)
            renderer.render({&bars, 1}, at(-12 + per * frame, double(width) / height), LightState{}, {0, 0, 0, 1});
        const auto pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{width} * height * 4);
        if (pixels.size() != size_t{width} * height * 4) return -1.0;
        double sum = 0;
        int count = 0;
        for (uint32_t y = 4; y < height - 4; ++y)
            for (uint32_t x = 4; x < width - 4; ++x) {
                sum += std::abs(pixels[(size_t(y) * width + x) * 4] - reference[size_t(y) * width + x]);
                ++count;
            }
        return sum / count;
    };
    const double full = error(1), upsampled = error(0.72f);
    std::fprintf(stderr, "TN_TRAA_FAST_PAN error from supersampled: full %.2f, upsampled %.2f\n", full, upsampled);
    CHECK(full > 0 && upsampled > 0);
    CHECK(upsampled < full * 1.15);
}

// The same field seen by a camera that slides: the history is read where the camera's own motion moved it, so the bars keep
// their contrast. A history read at the wrong place blends neighbouring bars into grey. The measure is the spread of the red
// channel (its standard deviation) once the camera has slid for 40 frames, over the spread with the camera still.
void traaCameraPanAt(float inputScale) {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    constexpr uint32_t width = 64, height = 48;
    constexpr int frames = 40;
    BarField field;
    shader::StandardMaterial white;
    white.color = {1, 1, 1};
    DrawItem bars;
    bars.key = bars.id = 2; bars.kind = MaterialKind::Basic;
    bars.positions = &field.positions; bars.indices = &field.indices; bars.material = &white;
    bars.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    // `camera(aspect)` moved by `x` along its own x axis.
    const auto at = [&](double x) {
        CameraState c = camera(double(width) / height);
        c.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 4, 1};
        c.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, 0, -4, 1};
        return c;
    };
    const auto spread = [&](double per, bool temporal) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        if (temporal) {
            renderer.setPostGraph(temporalColour());
            renderer.setRenderScale(inputScale);
        }
        for (int frame = 0; frame < frames; ++frame)
            renderer.render({&bars, 1}, at(per * frame), LightState{}, {0, 0, 0, 1});
        const auto pixels = read(renderer, events);
        CHECK(pixels.size() == size_t{width} * height * 4);
        if (pixels.size() != size_t{width} * height * 4) return -1.0;
        double sum = 0, squares = 0;
        int count = 0;
        for (int y = 4; y < int(height) - 4; ++y)
            for (int x = 4; x < int(width) - 4; ++x) {
                const double v = pixels[(size_t(y) * width + x) * 4];
                sum += v; squares += v * v; ++count;
            }
        const double mean = sum / count;
        return std::sqrt(std::max(0.0, squares / count - mean * mean));
    };
    // One pixel per frame at the bars' depth: 0.1 of a world unit is 1.03 pixels here. The bars span 32 units, so 40 frames at
    // up to 0.15 stay inside them.
    std::fprintf(stderr, "TN_TRAA_PAN_SCALE %.2f\n", inputScale);
    const double hard = spread(0, false), still = spread(0, true), slow = spread(0.05, true), fast = spread(0.1, true), quick = spread(0.15, true);
    std::fprintf(stderr, "TN_DEBUG pan, spread of the red channel: hard %.1f, temporal still %.1f, half a pixel a frame %.1f, a pixel %.1f, a pixel and a half %.1f\n", hard, still, slow, fast, quick);
    // The resolve softens the bars' edges (still keeps 78 percent of the hard spread here) and a pan blurs a little more where
    // the history lands between two texels (half a pixel keeps 62 percent of still, a whole pixel 80). A history read where
    // the camera was, not where the camera's motion put it, blends neighbouring bars into grey and collapses all three.
    CHECK(hard > 0 && still > 0.7 * hard);
    CHECK(slow > 0.5 * still && fast > 0.6 * still && quick > 0.5 * still);
}

void traaCameraPan() { traaCameraPanAt(1); traaCameraPanAt(0.72f); }

// OrthographicCamera(-2, 2, 1, -1, 0.1, 10) at z = 5, in WebGPU clip z.
CameraState wideOrtho() {
    CameraState camera;
    camera.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1};
    camera.projectionMatrix = {0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1 / 9.9, 0, 0, 0, -0.1 / 9.9, 1};
    return camera;
}

// The alpha-transparency fixture, natively: MeshBasicMaterial planes under OrthographicCamera(-2, 2,
// 1, -1, 0.1, 10) at z = 5, 256x128, no tone mapping. Transparent planes are listed front-most
// first, so only three's back-to-front sort gets the blend right, and a renderOrder pair checks
// that renderOrder outranks depth while depthWrite stays on.
void alphaTransparency() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(256, 128);
    const auto big = plane(1.6, 1.6), small = plane(1, 1);
    struct Plane {
        Sphere* geometry;
        std::array<float, 3> color;
        bool transparent;
        float opacity;
        double x, z;
        int renderOrder;
    };
    const Plane planes[] = {{big.get(), {0, 0, 1}, true, 0.5f, 0.2, 0.5, 0},       {big.get(), {0, 1, 0}, true, 0.5f, -0.3, 0, 0},
                            {big.get(), {1, 0, 0}, false, 1, -0.8, -0.5, 0},       {small.get(), {1, 0, 1}, true, 0.6f, 1.35, -0.4, 2},
                            {small.get(), {1, 1, 0}, true, 0.6f, 1.0, 0.4, 1}};
    shader::StandardMaterial materials[5];
    std::vector<DrawItem> items(5);
    for (int k = 0; k < 5; ++k) {
        materials[k].color = planes[k].color;
        materials[k].opacity = planes[k].opacity;
        DrawItem& d = items[k];
        d.key = d.id = k + 1;  // creation order, as Object3D.id counts
        d.kind = MaterialKind::Basic;
        d.positions = &planes[k].geometry->positions;
        d.indices = &planes[k].geometry->indices;
        d.material = &materials[k];
        d.transparent = planes[k].transparent;
        d.renderOrder = planes[k].renderOrder;
        d.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, planes[k].x, 0, planes[k].z, 1};
    }
    renderer.render(items, wideOrtho(), LightState{}, {0.1, 0.1, 0.1, 1});
    const std::vector<uint8_t> px = read(renderer, events);
    if (const char* out = std::getenv("TN_RENDER_OUT"); out && px.size() == 256 * 128 * 4)
        stbi_write_png(out, 256, 128, 4, px.data(), 256 * 4);
    int worst = 0;
    const double off = goldenMismatch(px, "alpha-transparency", 256, 128, 1, worst);
    std::printf("alpha-transparency vs browser: worst %d, %.3f%% of channels over 1\n", worst, off * 100);
    CHECK(worst <= 2 && off < 0.001);
}

// The alpha-test fixture: tiles over an opaque red wall. alphaTest 0.5 discards opacity 0.4 (opaque)
// and 0.45 (transparent); opacity 0.6 stays and is drawn opaque; an opaque material ignores its
// opacity 0.3; a transparent tile at 0.55 passes the test and blends.
void alphaTest() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(256, 128);
    const auto wall = plane(4, 1.2), tile = plane(0.7, 0.7);
    struct Tile {
        std::array<float, 3> color;
        bool transparent;
        float opacity, alphaTest;
        double x;
    };
    const Tile tiles[] = {{{0, 1, 0}, false, 0.4f, 0.5f, -1.6}, {{0, 0, 1}, false, 0.6f, 0.5f, -0.8},
                          {{1, 1, 0}, false, 0.3f, 0, 0},       {{1, 0, 1}, true, 0.45f, 0.5f, 0.8},
                          {{0, 1, 1}, true, 0.55f, 0.5f, 1.6}};
    shader::StandardMaterial materials[6];
    std::vector<DrawItem> items(6);
    materials[0].color = {1, 0, 0};
    items[0].positions = &wall->positions;
    items[0].indices = &wall->indices;
    items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -0.5, 1};
    for (int k = 0; k < 5; ++k) {
        materials[k + 1].color = tiles[k].color;
        materials[k + 1].opacity = tiles[k].opacity;
        materials[k + 1].alphaTest = tiles[k].alphaTest;
        DrawItem& d = items[k + 1];
        d.positions = &tile->positions;
        d.indices = &tile->indices;
        d.transparent = tiles[k].transparent;
        d.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tiles[k].x, 0, 0, 1};
    }
    for (int k = 0; k < 6; ++k) {
        items[k].key = items[k].id = k + 1;
        items[k].kind = MaterialKind::Basic;
        items[k].material = &materials[k];
    }
    renderer.render(items, wideOrtho(), LightState{}, {0.1, 0.1, 0.1, 1});
    const std::vector<uint8_t> px = read(renderer, events);
    int worst = 0;
    const double off = goldenMismatch(px, "alpha-test", 256, 128, 1, worst);
    std::printf("alpha-test vs browser: worst %d, %.3f%% of channels over 1\n", worst, off * 100);
    CHECK(worst <= 2 && off < 0.001);
}

void alphaToCoverageMsaa() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    const auto geometry = plane(4, 2);
    shader::StandardMaterial material;
    material.color = {0, 1, 0};
    material.opacity = 0.5f;
    DrawItem item;
    item.key = item.id = 1;
    item.kind = MaterialKind::Basic;
    item.positions = &geometry->positions;
    item.indices = &geometry->indices;
    item.material = &material;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const auto draw = [&](uint32_t samples, bool coverage) {
        renderer.setSampleCount(samples);
        material.alphaToCoverage = coverage;
        renderer.render(std::span<const DrawItem>(&item, 1), wideOrtho(), LightState{}, {1, 0, 0, 1});
        return read(renderer, events);
    };
    const auto full = draw(4, false);
    const auto covered = draw(4, true);
    const auto single = draw(1, true);
    CHECK(full.size() == 16 * 16 * 4 && covered.size() == full.size() && single.size() == full.size());
    if (full.size() != 16 * 16 * 4 || covered.size() != full.size() || single.size() != full.size()) return;
    const size_t centre = (8 * 16 + 8) * 4;
    CHECK(full[centre] < 3 && full[centre + 1] > 250);
    CHECK(covered[centre] > 30 && covered[centre] < 240);
    CHECK(covered[centre + 1] > 30 && covered[centre + 1] < 240);
    // The single-sampled tile still writes every pixel, with the authored alpha.
    CHECK(single[centre] < 3 && single[centre + 1] > 30);
    CHECK(single[centre + 3] >= 127 && single[centre + 3] <= 128);
}

void alphaToCoveragePrepass() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const auto back = plane(4, 2);
    const auto front = plane(2, 2);
    const auto occluded = plane(2, 2);
    BufferStore uvs(Scalar::F32, 8);
    const float uvData[8] = {0, 1, 1, 1, 0, 0, 1, 0};
    uvs.write(0, uvData, sizeof uvData);
    auto map = std::make_shared<Texture>();
    map->width() = 4;
    map->height() = 1;
    map->generateMipmaps = false;
    map->minFilter = static_cast<uint16_t>(TextureFilter::Linear);
    map->magFilter = static_cast<uint16_t>(TextureFilter::Linear);
    map->data() = {
        255, 255, 255, 20,
        255, 255, 255, 90,
        255, 255, 255, 130,
        255, 255, 255, 255,
    };
    map->needsUpdate();
    shader::StandardMaterial materials[3];
    materials[0].color = {1, 0, 0};
    materials[1].color = {0, 1, 0};
    materials[1].opacity = 1.0f;
    materials[1].alphaTest = 0.4f;
    materials[1].alphaToCoverage = true;
    materials[2].color = {0, 0, 1};
    std::vector<DrawItem> items(3);
    items[0].positions = &back->positions;
    items[0].indices = &back->indices;
    items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -0.2, 1};
    items[1].positions = &front->positions;
    items[1].indices = &front->indices;
    items[1].uvs = &uvs;
    items[1].map = map.get();
    items[1].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0.0, 1};
    items[2].positions = &occluded->positions;
    items[2].indices = &occluded->indices;
    items[2].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -0.5, 1};
    for (int k = 0; k < 3; ++k) {
        items[k].key = items[k].id = k + 1;
        items[k].kind = MaterialKind::Basic;
        items[k].material = &materials[k];
    }
    const char* priorRaw = std::getenv("TN_PREPASS");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_PREPASS", prior->c_str(), 1);
            else unsetenv("TN_PREPASS");
        }
    } restore{prior};
    const auto renderWith = [&](const char* mode, uint32_t expectedPrepassDraws) {
        setenv("TN_PREPASS", mode, 1);
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setSampleCount(4);
        renderer.render(items, wideOrtho(), LightState{}, {0.1, 0.1, 0.1, 1});
        CHECK(renderer.lastFrame().prepassDraws == expectedPrepassDraws);
        return read(renderer, events);
    };
    const auto off = renderWith("0", 0);
    const auto on = renderWith("1", 1);
    CHECK(off.size() == 16 * 16 * 4 && on.size() == off.size());
    if (off.size() != 16 * 16 * 4 || on.size() != off.size()) return;
    int maxDiff = 0;
    for (std::size_t idx = 0; idx < off.size(); ++idx)
        maxDiff = std::max(maxDiff, std::abs(int(off[idx]) - int(on[idx])));
    CHECK(maxDiff <= 1);
    bool sawDiscarded = false, sawPartial = false, sawFull = false;
    for (int x = 4; x < 12; ++x) {
        const size_t p = (8 * 16 + x) * 4;
        const uint8_t r = on[p], g = on[p + 1], b = on[p + 2];
        CHECK(b < 3);
        if (r > 240 && g < 5) sawDiscarded = true;
        if (r > 20 && r < 240 && g > 20 && g < 240) sawPartial = true;
        if (r < 5 && g > 240) sawFull = true;
    }
    CHECK(sawDiscarded && sawPartial && sawFull);
}

void alphaHashCoverage() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(128, 128);
    const auto wall = plane(4.2, 2.2), tile = plane(1.8, 1.8);
    shader::StandardMaterial materials[2];
    materials[0].color = {1, 0, 0};
    materials[1].color = {0, 1, 1};
    materials[1].alphaHash = true;
    std::vector<DrawItem> items(2);
    for (int k = 0; k < 2; ++k) {
        items[k].key = items[k].id = k + 1;
        items[k].kind = MaterialKind::Basic;
        items[k].positions = k ? &tile->positions : &wall->positions;
        items[k].indices = k ? &tile->indices : &wall->indices;
        items[k].material = &materials[k];
        if (k == 1) { items[k].transparent = false; items[k].depthWrite = true; }
        items[k].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, k ? 0 : -0.5, 1};
    }
    for (const auto [opacity, expected] : {std::pair{0.0f, 0}, std::pair{0.5f, 1}, std::pair{1.0f, 2}}) {
        materials[1].opacity = opacity;
        renderer.render(items, wideOrtho(), LightState{}, {0, 0, 0, 1});
        const auto first = read(renderer, events);
        renderer.render(items, wideOrtho(), LightState{}, {0, 0, 0, 1});
        const auto second = read(renderer, events);
        CHECK(first.size() == 128 * 128 * 4 && first == second);
        if (first.size() != 128 * 128 * 4) continue;
        if (const char* dir = std::getenv("TN_ALPHA_HASH_OUT_DIR")) {
            std::filesystem::create_directories(dir);
            const auto path = std::filesystem::path(dir) / ("main-" + std::to_string(expected) + ".png");
            stbi_write_png(path.c_str(), 128, 128, 4, first.data(), 128 * 4);
        }
        int cyan = 0, red = 0;
        for (int y = 40; y < 88; ++y) for (int x = 40; x < 88; ++x) {
            const size_t i = (size_t(y) * 128 + x) * 4;
            if (first[i + 1] > first[i] + 32 && first[i + 2] > first[i] + 32) ++cyan;
            if (first[i] > first[i + 1] + 32 && first[i] > first[i + 2] + 32) ++red;
        }
        constexpr int pixels = 48 * 48;
        std::printf("alphaHash main opacity %.1f: cyan %d/%d, red %d/%d\n", opacity, cyan, pixels, red, pixels);
        if (expected == 0) CHECK(cyan == 0 && red == pixels);
        else if (expected == 1) CHECK(cyan > pixels / 10 && cyan < pixels * 9 / 10 && red > 0);
        else CHECK(cyan == pixels && red == 0);
    }
    BufferStore tileUvs(Scalar::F32, 8);
    const float uv[] = {0, 1, 1, 1, 0, 0, 1, 0};
    tileUvs.write(0, uv, sizeof uv);
    items[1].uvs = &tileUvs;
    materials[1].opacity = 1;
    for (const auto [alpha, expected] : {std::pair{uint8_t(0), 0}, std::pair{uint8_t(128), 1}, std::pair{uint8_t(255), 2}}) {
        auto map = std::make_shared<DataTexture>();
        map->width() = map->height() = 1;
        map->generateMipmaps = false;
        map->minFilter = map->magFilter = static_cast<uint16_t>(TextureFilter::Nearest);
        map->data() = {255, 255, 255, alpha};
        map->needsUpdate();
        items[1].map = map.get();
        renderer.render(items, wideOrtho(), LightState{}, {0, 0, 0, 1});
        const auto first = read(renderer, events);
        renderer.render(items, wideOrtho(), LightState{}, {0, 0, 0, 1});
        const auto second = read(renderer, events);
        CHECK(first.size() == 128 * 128 * 4 && first == second);
        if (first.size() != 128 * 128 * 4) continue;
        if (const char* dir = std::getenv("TN_ALPHA_HASH_OUT_DIR")) {
            std::filesystem::create_directories(dir);
            const auto path = std::filesystem::path(dir) / ("main-map-" + std::to_string(expected) + ".png");
            stbi_write_png(path.c_str(), 128, 128, 4, first.data(), 128 * 4);
        }
        int cyan = 0, red = 0;
        for (int y = 40; y < 88; ++y) for (int x = 40; x < 88; ++x) {
            const size_t i = (size_t(y) * 128 + x) * 4;
            if (first[i + 1] > first[i] + 32 && first[i + 2] > first[i] + 32) ++cyan;
            if (first[i] > first[i + 1] + 32 && first[i] > first[i + 2] + 32) ++red;
        }
        constexpr int pixels = 48 * 48;
        std::printf("alphaHash main map alpha %u: cyan %d/%d, red %d/%d\n", unsigned(alpha), cyan, pixels, red, pixels);
        if (expected == 0) CHECK(cyan == 0 && red == pixels);
        else if (expected == 1) CHECK(cyan > pixels / 10 && cyan < pixels * 9 / 10 && red > 0);
        else CHECK(cyan == pixels && red == 0);
    }
}

// A masked caster behind the camera casts into the view but has no main draw, so only the shadow pass loads its texture.
// That upload drops every bind group. It came after the visible draws chose theirs, so they drew with released handles:
// a web page lost its device when streamed trees arrived (TN_WASM_RENDERER_LOST).
void lateShadowTextureKeepsGroups() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setPresentationRevealed(true);  // a revealed scene spreads its uploads, and publishes each one late
    const auto texel = [](std::vector<uint8_t> rgba) {
        auto map = std::make_shared<DataTexture>();
        map->width() = map->height() = 1;
        map->generateMipmaps = false;
        map->minFilter = map->magFilter = static_cast<uint16_t>(TextureFilter::Nearest);
        map->data() = std::move(rgba);
        map->needsUpdate();
        return map;
    };
    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.set(0, 1, 6);
    camera.updateProjectionMatrix();
    auto groundMaterial = std::make_shared<Material>(MaterialType::Standard);
    groundMaterial->maps["map"] = texel({200, 60, 30, 255});
    auto ground = std::make_shared<Mesh>(makePlaneGeometry(20, 20), groundMaterial);
    ground->rotation.x = -kPi / 2;
    ground->setReceiveShadow(true);
    auto leaves = std::make_shared<Material>(MaterialType::Standard);
    leaves->alphaTest = 0.5;
    leaves->maps["map"] = texel({40, 90, 30, 255});
    auto tree = std::make_shared<Mesh>(makeBoxGeometry(1, 1, 1), leaves);
    tree->position.set(0, 2, 8);
    tree->setCastShadow(true);
    tree->setVisible(false);
    DirectionalLight light(Color(1, 1, 1), 3);
    light.position.set(0, 10, 12);
    light.setCastShadow(true);
    light.shadow.mapSize.set(256, 256);
    scene.add(*ground);
    scene.add(*tree);
    scene.add(light);
    scene.add(*light.target);
    RenderDatabase database;
    database.shadowMapEnabled = true;
    for (int frame = 0; frame < 3; ++frame) database.render(renderer, scene, camera, {0, 0, 0, 1});
    const uint64_t before = renderer.currentGroupEpoch(), views = renderer.texturesSeenGeneration();
    uint32_t shadowDraws = 0;  // a still caster is drawn once, then its map is kept
    tree->setVisible(true);
    bool refused = false;
    try {
        for (int frame = 0; frame < 3; ++frame) {
            database.render(renderer, scene, camera, {0, 0, 0, 1});
            shadowDraws += renderer.lastFrame().shadowDraws;
            std::fprintf(stderr, "late shadow texture frame %d: %u shadow draws\n", frame, renderer.lastFrame().shadowDraws);
        }
    } catch (const std::logic_error& error) {
        std::fprintf(stderr, "%s\n", error.what());
        refused = true;
    }
    CHECK(!refused);
    CHECK(renderer.texturesSeenGeneration() != views);          // the caster's texture did arrive late
    CHECK(renderer.currentGroupEpoch() == before);              // and its first view dropped no group
    CHECK(refused || shadowDraws > 0);                          // and the caster is in the shadow pass
    CHECK(read(renderer, events).size() == 64 * 64 * 4);
}

void alphaHashShadowCoverage() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(192, 192);
    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.set(0, 2.8, 6);
    camera.lookAt(0, -0.4, 0);
    auto groundMaterial = std::make_shared<Material>(MaterialType::Standard);
    groundMaterial->color.setRGB(0.8, 0.2, 0.1);
    auto ground = std::make_shared<Mesh>(makePlaneGeometry(6, 6), groundMaterial);
    ground->rotation.x = -kPi / 2;
    ground->position.y = -0.8;
    ground->setReceiveShadow(true);
    auto casterMaterial = std::make_shared<Material>(MaterialType::Standard);
    casterMaterial->color.setRGB(0.1, 0.8, 0.8);
    casterMaterial->alphaHash = true;
    casterMaterial->transparent = false;
    casterMaterial->depthWrite = true;
    auto caster = std::make_shared<Mesh>(makeBoxGeometry(1, 1, 1), casterMaterial);
    caster->position.y = -0.3;
    caster->setCastShadow(true);
    DirectionalLight light(Color(1, 1, 1), 3);
    light.position.set(-3, 5, 2);
    light.setCastShadow(true);
    light.shadow.mapSize.set(512, 512);
    scene.add(*ground);
    scene.add(*caster);
    scene.add(light);
    scene.add(*light.target);
    camera.updateProjectionMatrix();
    RenderDatabase database;
    database.shadowMapEnabled = true;
    caster->setVisible(false);
    database.render(renderer, scene, camera, {0.02, 0.02, 0.02, 1});
    const auto noCaster = read(renderer, events);
    if (const char* dir = std::getenv("TN_ALPHA_HASH_OUT_DIR")) {
        std::filesystem::create_directories(dir);
        const auto path = std::filesystem::path(dir) / "shadow-baseline.png";
        stbi_write_png(path.c_str(), 192, 192, 4, noCaster.data(), 192 * 4);
    }
    caster->setVisible(true);
    std::vector<uint8_t> none, half, full;
    for (const auto [opacity, slot] : {std::pair{0.0, 0}, std::pair{0.5, 1}, std::pair{1.0, 2}}) {
        casterMaterial->opacity = opacity;
        casterMaterial->needsUpdate();
        database.render(renderer, scene, camera, {0.02, 0.02, 0.02, 1});
        auto first = read(renderer, events);
        database.render(renderer, scene, camera, {0.02, 0.02, 0.02, 1});
        const auto second = read(renderer, events);
        CHECK(first.size() == 192 * 192 * 4 && first == second);
        if (first.size() != 192 * 192 * 4) continue;
        if (const char* dir = std::getenv("TN_ALPHA_HASH_OUT_DIR")) {
            std::filesystem::create_directories(dir);
            const auto path = std::filesystem::path(dir) / ("shadow-" + std::to_string(slot) + ".png");
            stbi_write_png(path.c_str(), 192, 192, 4, first.data(), 192 * 4);
        }
        if (slot == 0) none = std::move(first);
        else if (slot == 1) half = std::move(first);
        else full = std::move(first);
    }
    std::vector<uint8_t> mapNone, mapHalf, mapFull;
    for (const auto [alpha, slot] : {std::pair{uint8_t(0), 0}, std::pair{uint8_t(128), 1}, std::pair{uint8_t(255), 2}}) {
        auto map = std::make_shared<DataTexture>();
        map->width() = map->height() = 1;
        map->generateMipmaps = false;
        map->minFilter = map->magFilter = static_cast<uint16_t>(TextureFilter::Nearest);
        map->data() = {255, 255, 255, alpha};
        map->needsUpdate();
        casterMaterial->maps["map"] = map;
        casterMaterial->opacity = 1;
        casterMaterial->needsUpdate();
        database.render(renderer, scene, camera, {0.02, 0.02, 0.02, 1});
        auto first = read(renderer, events);
        database.render(renderer, scene, camera, {0.02, 0.02, 0.02, 1});
        const auto second = read(renderer, events);
        CHECK(first.size() == 192 * 192 * 4 && first == second);
        if (first.size() != 192 * 192 * 4) continue;
        if (const char* dir = std::getenv("TN_ALPHA_HASH_OUT_DIR")) {
            std::filesystem::create_directories(dir);
            const auto path = std::filesystem::path(dir) / ("shadow-map-" + std::to_string(slot) + ".png");
            stbi_write_png(path.c_str(), 192, 192, 4, first.data(), 192 * 4);
        }
        if (slot == 0) mapNone = std::move(first);
        else if (slot == 1) mapHalf = std::move(first);
        else mapFull = std::move(first);
    }
    if (noCaster.size() != 192 * 192 * 4 || none.size() != noCaster.size() || half.size() != noCaster.size() || full.size() != noCaster.size()) return;
    if (mapNone.size() != noCaster.size() || mapHalf.size() != noCaster.size() || mapFull.size() != noCaster.size()) return;
    const auto shadowPixels = [&](const std::vector<uint8_t>& pixels, const std::vector<uint8_t>& opaque) {
        uint64_t darkening = 0;
        // Compare receiver-red pixels only; the fully opaque cyan image marks the caster footprint.
        // PCF keeps the penumbra footprint while alphaHash changes its integrated shadow darkness.
        for (int y = 0; y < 192; ++y) for (int x = 0; x < 192; ++x) {
            const size_t i = (size_t(y) * 192 + x) * 4;
            const bool receiver = noCaster[i] > noCaster[i + 1] + 16 && noCaster[i] > noCaster[i + 2] + 16;
            const bool casterPixel = opaque[i + 1] > opaque[i] + 16 && opaque[i + 2] > opaque[i] + 16;
            if (!receiver || casterPixel) continue;
            for (int channel = 0; channel < 3; ++channel) {
                const int delta = int(noCaster[i + channel]) - int(pixels[i + channel]);
                if (delta > 0) darkening += delta;
            }
        }
        return darkening;
    };
    const uint64_t noShadow = shadowPixels(none, full), partialShadow = shadowPixels(half, full), fullShadow = shadowPixels(full, full);
    std::printf("alphaHash shadow receiver darkening: none %llu, half %llu, full %llu\n",
                static_cast<unsigned long long>(noShadow), static_cast<unsigned long long>(partialShadow),
                static_cast<unsigned long long>(fullShadow));
    CHECK(noShadow == 0);
    CHECK(fullShadow > 0);
    CHECK(partialShadow > fullShadow / 10 && partialShadow < fullShadow * 9 / 10);
    const uint64_t mapNoShadow = shadowPixels(mapNone, mapFull), mapPartialShadow = shadowPixels(mapHalf, mapFull), mapFullShadow = shadowPixels(mapFull, mapFull);
    std::printf("alphaHash shadow map alpha darkening: none %llu, half %llu, full %llu\n",
                static_cast<unsigned long long>(mapNoShadow), static_cast<unsigned long long>(mapPartialShadow),
                static_cast<unsigned long long>(mapFullShadow));
    CHECK(mapNoShadow == 0);
    CHECK(mapFullShadow > 0);
    CHECK(mapPartialShadow > mapFullShadow / 10 && mapPartialShadow < mapFullShadow * 9 / 10);
    casterMaterial->nodes.opacityNode = shader::graph::float_(0.5);
    casterMaterial->needsUpdate();
    bool refused = false;
    try { database.render(renderer, scene, camera, {0.02, 0.02, 0.02, 1}); }
    catch (const std::runtime_error& error) {
        refused = std::string(error.what()).starts_with("TN_NATIVE_SHADOW_ALPHA_UNSUPPORTED:");
    }
    CHECK(refused);
}

// Every uploaded mipmapped texture used to cost its own queue submit and work-done callback; the
// chains of all textures uploaded before a frame now go out as one command buffer. The first frame
// of five distinct textures submits exactly what one texture's does.
void mipmapsShareOneSubmit() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    const auto firstFrameSubmits = [&](int textureCount) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(64, 32);
        const auto geometry = plane(0.4, 0.4);
        BufferStore uvs(Scalar::F32, 8);
        const float uv[8] = {0, 1, 1, 1, 0, 0, 1, 0};
        uvs.write(0, uv, sizeof uv);
        std::vector<std::shared_ptr<DataTexture>> textures;
        shader::StandardMaterial materials[8];
        std::vector<DrawItem> items(textureCount);
        for (int k = 0; k < textureCount; ++k) {
            auto texture = std::make_shared<DataTexture>();
            texture->width() = texture->height() = 32;
            texture->generateMipmaps = true;
            texture->minFilter = static_cast<uint16_t>(TextureFilter::LinearMipmapLinear);
            texture->data().assign(32 * 32 * 4, static_cast<uint8_t>(40 * k + 20));
            texture->needsUpdate();
            textures.push_back(texture);
            DrawItem& d = items[k];
            d.key = d.id = k + 1;
            d.kind = MaterialKind::Basic;
            d.positions = &geometry->positions;
            d.indices = &geometry->indices;
            d.uvs = &uvs;
            d.material = &materials[k];
            d.map = texture.get();
            d.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.1 * k, 0, 0, 1};
        }
        const uint64_t before = renderer.gpu().submittedSerial();
        renderer.render(items, wideOrtho(), LightState{}, {0.1, 0.1, 0.1, 1});
        const uint64_t submits = renderer.gpu().submittedSerial() - before;
        // Replacing a later draw's map must preserve the earlier draw's selected bind group.
        textures.back()->needsUpdate();
        renderer.render(items, wideOrtho(), LightState{}, {0.1, 0.1, 0.1, 1});
        CHECK(renderer.lastFrame().draws == uint32_t(textureCount) + 1);
        renderer.render(items, wideOrtho(), LightState{}, {0.1, 0.1, 0.1, 1});
        return submits;
    };
    const uint64_t one = firstFrameSubmits(1), five = firstFrameSubmits(5);
    std::printf("first-frame submits: 1 texture %llu, 5 textures %llu\n", (unsigned long long)one,
                (unsigned long long)five);
    CHECK(one > 0);
    CHECK(five == one);
}

// Read the HDR target itself, so tone mapping cannot hide a lost emissive term.
void emissivePass(bool requirePixels) {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    WGPUAdapterInfo info{};
    wgpuAdapterGetInfo(context.getAdapter(), &info);
    const bool rendersPixels = info.backendType != WGPUBackendType_Null;
    wgpuAdapterInfoFreeMembers(info);
    if (requirePixels) {
        CHECK(rendersPixels);
        if (!rendersPixels) return;
    }
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
    namespace g = shader::graph;
    renderer.setPostGraph(g::bloom(g::texture("emissive", g::uv()), 0, 0, 0));
    CHECK(renderer.readEmissivePixels([](GpuStatus, std::vector<uint8_t>) {}) == GpuStatus::InvalidHandle);
    const auto geometry = plane(4, 4);
    shader::StandardMaterial material;
    material.emissive = {1, 0.5f, 0};
    material.emissiveIntensity = 4;
    DrawItem item;
    item.key = item.id = 1;
    item.kind = MaterialKind::Standard;
    item.positions = &geometry->positions; item.normals = &geometry->normals; item.indices = &geometry->indices;
    item.material = &material;
    item.matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
    for (int mode = 0; mode < 3; ++mode) {
        if (mode == 1) material.emissiveIntensity = 0;
        if (mode == 2) { item.kind = MaterialKind::Basic; material.emissiveIntensity = 4; }
        renderer.render(std::span<const DrawItem>(&item, 1), camera(1), LightState{}, {0,0,0,0});
        bool done = false;
        std::vector<uint8_t> pixels;
        const auto status = renderer.readEmissivePixels([&](GpuStatus status, std::vector<uint8_t> bytes) {
            CHECK(status == GpuStatus::Ok);
            pixels = std::move(bytes); done = true;
        });
        CHECK(status == GpuStatus::Ok);
        if (status != GpuStatus::Ok) continue;
        for (int i = 0; i < 4000 && !done; ++i) {
            renderer.poll(); events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(done && pixels.size() == 16 * 16 * 8);
        if (!rendersPixels || pixels.size() != 16 * 16 * 8) continue;
        const uint16_t expected[] = {uint16_t(mode == 0 ? 0x4400 : 0), uint16_t(mode == 0 ? 0x4000 : 0), 0};
        for (int lane = 0; lane < 3; ++lane) {
            const size_t offset = (8 * 16 + 8) * 8 + lane * 2;
            const uint16_t half = uint16_t(pixels[offset]) | (uint16_t(pixels[offset + 1]) << 8);
            CHECK(half == expected[lane]);
        }
    }
}

// PRD-635: the indirectDiffuse target holds each lit draw's indirect diffuse light alone, so a screen-space occlusion can
// darken that share and leave the sun. A plane lit by an ambient light writes the colour-shaped ambient share; adding a
// directional light brightens the frame but leaves the target unchanged; an unlit draw writes nothing.
void indirectTarget() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    WGPUAdapterInfo info{};
    wgpuAdapterGetInfo(context.getAdapter(), &info);
    const bool rendersPixels = info.backendType != WGPUBackendType_Null;
    wgpuAdapterInfoFreeMembers(info);
    CHECK(rendersPixels);
    if (!rendersPixels) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
    namespace g = shader::graph;
    renderer.setPostGraph(g::bloom(g::texture("indirectDiffuse", g::uv()), 0, 0, 0));
    CHECK(renderer.readIndirectPixels([](GpuStatus, std::vector<uint8_t>) {}) == GpuStatus::InvalidHandle);
    const auto geometry = plane(4, 4);
    const float facing[12] = {0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1};  // plane() carries no normals
    geometry->normals.resize(12);
    geometry->normals.write(0, facing, sizeof facing);
    shader::StandardMaterial material;
    material.color = {0.25f, 0.5f, 1};
    material.metalness = 0; material.roughness = 1;
    DrawItem item;
    item.key = item.id = 1;
    item.kind = MaterialKind::Standard;
    item.positions = &geometry->positions; item.normals = &geometry->normals; item.indices = &geometry->indices;
    item.material = &material;
    item.matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
    const auto centre = [&](LightState lights) {
        for (int frame = 0; frame < 2; ++frame)
            renderer.render(std::span<const DrawItem>(&item, 1), camera(1), lights, {0,0,0,0});
        std::vector<uint8_t> pixels;
        bool done = false;
        CHECK(renderer.readIndirectPixels([&](GpuStatus status, std::vector<uint8_t> bytes) {
            CHECK(status == GpuStatus::Ok);
            pixels = std::move(bytes); done = true;
        }) == GpuStatus::Ok);
        for (int i = 0; i < 4000 && !done; ++i) {
            renderer.poll(); events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        std::array<float, 3> value{-1, -1, -1};
        CHECK(done && pixels.size() == 16 * 16 * 8);
        if (pixels.size() != 16 * 16 * 8) return value;
        for (int l = 0; l < 3; ++l) {
            const size_t offset = (8 * 16 + 8) * 8 + l * 2;
            const uint16_t half = uint16_t(pixels[offset]) | uint16_t(pixels[offset + 1] << 8);
            const int exponent = (half >> 10) & 31, mantissa = half & 1023;
            value[l] = exponent ? std::ldexp(1.f + mantissa / 1024.f, exponent - 15) : std::ldexp(mantissa / 1024.f, -14);
        }
        return value;
    };
    LightState ambient;
    ambient.ambient = {2, 2, 2};
    const auto alone = centre(ambient);
    std::printf("indirect target, ambient only: %g %g %g\n", alone[0], alone[1], alone[2]);
    CHECK(alone[0] > 0.01f);
    // Lambert of the albedo: the channels keep the colour's 1 : 2 : 4 ratio.
    CHECK(std::abs(alone[1] / alone[0] - 2) < 0.05f);
    CHECK(std::abs(alone[2] / alone[0] - 4) < 0.05f);
    LightState sunlit = ambient;
    sunlit.direct.push_back(DirectLight::directional({0, 0, 1}, {3, 3, 3}));
    const auto lit = centre(sunlit);
    std::printf("indirect target, ambient and sun: %g %g %g\n", lit[0], lit[1], lit[2]);
    for (int l = 0; l < 3; ++l) CHECK(std::abs(lit[l] - alone[l]) < 0.01f * alone[l] + 0.001f);
    item.kind = MaterialKind::Basic;
    const auto unlit = centre(sunlit);
    for (int l = 0; l < 3; ++l) CHECK(unlit[l] == 0);
}

// PRD-754: in depth order (three's painterSortStable) the main pass's bundle key follows each origin's depth, so a
// camera turn that swaps two boxes' depths re-records the bundle for its order and names that cause; the state-first
// order holds the bundle across the turn, and a held pose records nothing either way. Renderer::recordCause tells order, offsets and count apart.
void cameraTurnRecords() {
    using R = Renderer;
    const std::vector<uint64_t> one(6 + 6 * 6, 0);
    std::vector<uint64_t> ab(one), ba(one);
    ab.insert(ab.end(), one.begin(), one.end()); ab[0] = 1; ab.push_back(0);
    ba.insert(ba.end(), one.begin(), one.end()); ba[42] = 1; ba.push_back(0);
    std::vector<uint64_t> offsets(ab); offsets[3] = 256;
    std::vector<uint64_t> fewer(one); fewer.push_back(0);
    const std::vector<uint32_t> two{0, 42}, single{0};
    CHECK(R::recordCause(ab, two, ab, two) == R::RecordNone);
    CHECK(R::recordCause(ab, two, ba, two) == R::RecordOrder);
    CHECK(R::recordCause(ab, two, offsets, two) == R::RecordOffset);
    CHECK(R::recordCause(ab, two, fewer, single) == R::RecordCount);
    CHECK(R::recordCause({}, {}, ab, two) == R::RecordOther);
    // Rows of different lengths (a program with more attributes) still read as a reorder.
    std::vector<uint64_t> wide(one); wide.resize(wide.size() + 6, 7); wide[0] = 2;
    std::vector<uint64_t> wn(wide), nw(one);
    wn.insert(wn.end(), one.begin(), one.end()); wn.push_back(0);
    nw.insert(nw.end(), wide.begin(), wide.end()); nw.push_back(0);
    CHECK(R::recordCause(wn, {0, 48}, nw, {0, 42}) == R::RecordOrder);

    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
    // Two geometries: draws that share a program and geometry swap without moving the key, since uniform slots follow
    // plan order and a slot's contents are rewritten each frame. Two materials: one batch would hold both in one draw.
    const std::array geometries = {plane(1, 1), plane(1, 2)};
    std::array<shader::StandardMaterial, 2> materials;
    materials[1].color = {1, 0, 0};
    std::array<DrawItem, 2> items;
    const double x[2] = {-2, 2}, z[2] = {0, -0.5};
    for (int i = 0; i < 2; ++i) {
        items[i].key = items[i].id = uint64_t(i + 1);
        items[i].kind = MaterialKind::Basic;
        items[i].positions = &geometries[i]->positions; items[i].indices = &geometries[i]->indices;
        items[i].material = &materials[i];
        items[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x[i], 0, z[i], 1};
    }
    // camera(1) at z = 4 turned by `yaw` about y: at 30 degrees the right box (farther ahead) is the nearer one.
    const auto turned = [](double yaw) {
        CameraState c = camera(1);
        const double cs = std::cos(yaw), sn = std::sin(yaw);
        c.matrixWorld = {cs, 0, -sn, 0, 0, 1, 0, 0, sn, 0, cs, 0, 0, 0, 4, 1};
        c.matrixWorldInverse = {cs, 0, sn, 0, 0, 1, 0, 0, -sn, 0, cs, 0, 4 * sn, 0, -4 * cs, 1};
        return c;
    };
    const auto frame = [&](double yaw) { renderer.render(std::span<const DrawItem>(items), turned(yaw), LightState{}, {0, 0, 0, 1}); };
    // Depth order (setStablePasses(false)) re-records the turn for its order; the state-first order keeps the bundle.
    for (const bool stable : {false, true}) {
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);
        for (int i = 0; i < 3; ++i) frame(0);
        CHECK(renderer.lastFrame().mainRecorded == 0 && renderer.lastFrame().recordCause == R::RecordNone);
        frame(30 * kPi / 180);
        std::printf("camera turn, stable passes %d: %u main draw(s) recorded, cause %u, %.4f ms recording\n", int(stable),
                    renderer.lastFrame().mainRecorded, unsigned(renderer.lastFrame().recordCause), renderer.lastFrame().recordMs);
        if (stable) CHECK(renderer.lastFrame().mainRecorded == 0 && renderer.lastFrame().recordCause == R::RecordNone);
        else CHECK(renderer.lastFrame().mainRecorded == 2 && renderer.lastFrame().recordCause == R::RecordOrder);
        frame(30 * kPi / 180);
        CHECK(renderer.lastFrame().mainRecorded == 0 && renderer.lastFrame().recordCause == R::RecordNone);
        if (!stable) continue;
        // The rows hold the old depth order for a while, then take the new one in one record.
        int sorts = 0;
        for (int i = 0; i < 500; ++i) {
            frame(30 * kPi / 180);
            if (renderer.lastFrame().mainRecorded == 0) continue;
            CHECK(renderer.lastFrame().mainRecorded == 2 && renderer.lastFrame().recordCause == R::RecordOrder);
            ++sorts;
        }
        CHECK(sorts == 1);
    }
}

// An opaque draw that writes no depth, writes no colour or tests no depth covers what was drawn before it, so its place
// in the draw order shows. The rows end at the first one, and it and the draws after it are drawn in their own order:
// a sky dome (renderOrder 10) leaves the rows on, and one between two boxes gives the pixels of a renderer without rows.
void orderBoundDrawEndsRows() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized || !rendersPixels(context)) return;
    const std::array geometries = {plane(1.5, 1.5), plane(1.5, 1.4), plane(1.5, 1.3), plane(40, 40)};
    std::array<shader::StandardMaterial, 4> materials;
    materials[0].color = {1, 0, 0}; materials[1].color = {0, 1, 0}; materials[2].color = {0, 0, 1}; materials[3].color = {1, 1, 0};
    std::array<DrawItem, 4> items;
    const double x[4] = {-0.6, 0, 0.6, 0}, z[4] = {0, -0.3, -0.6, -9};
    for (int i = 0; i < 4; ++i) {
        items[i].key = items[i].id = uint64_t(i + 1);
        items[i].kind = MaterialKind::Basic;
        items[i].positions = &geometries[i]->positions; items[i].indices = &geometries[i]->indices;
        items[i].material = &materials[i];
        items[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x[i], 0, z[i], 1};
    }
    items[3].renderOrder = 10; items[3].depthWrite = false;
    materials[2].alphaTest = 0.5f;  // a draw with a depth prepass
    struct Seen { std::vector<uint8_t> pixels; uint32_t recorded, draws, prepass; };
    const auto run = [&](bool rows) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(48, 48);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setStablePasses(rows);
        renderer.setStableRows(rows);
        std::vector<Seen> seen;
        for (int f = 0; f < 24; ++f) {
            const double yaw = (f % 8 - 4) * 10 * kPi / 180, cs = std::cos(yaw), sn = std::sin(yaw);
            CameraState c = camera(1);
            c.matrixWorld = {cs, 0, -sn, 0, 0, 1, 0, 0, sn, 0, cs, 0, 0, 0, 4, 1};
            c.matrixWorldInverse = {cs, 0, sn, 0, 0, 1, 0, 0, -sn, 0, cs, 0, 4 * sn, 0, -4 * cs, 1};
            renderer.render(std::span<const DrawItem>(items), c, LightState{}, {0, 0, 0, 1});
            const auto stats = renderer.lastFrame();
            seen.push_back({read(renderer, events), stats.mainRecorded, stats.draws, stats.prepassDraws});
        }
        return seen;
    };
    for (const bool between : {false, true}) {
        items[1].depthWrite = !between;
        const auto direct = run(false), rows = run(true);
        uint32_t recorded = 0;
        for (std::size_t f = 0; f < rows.size(); ++f) {
            CHECK(!direct[f].pixels.empty() && rows[f].pixels == direct[f].pixels);
            CHECK(rows[f].draws == direct[f].draws && rows[f].prepass == direct[f].prepass);
            if (f >= 8) recorded += rows[f].recorded;
        }
        std::printf("order-bound draw %s: %u draws recorded in 16 turns, %u depth draws\n",
                    between ? "between two boxes" : "behind the rest", recorded, rows.back().prepass);
        CHECK(rows.back().prepass == 1);
        if (!between) CHECK(recorded == 0);
    }
}

// Without retained rows the main pass replays its draws in blocks: a frame that changes one draw of 80 records that
// draw's block alone, a shorter list drops the blocks past its end, and each frame's pixels and counters match a
// renderer that records everything.
void mainPassRecordsChangedBlocks() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized || !rendersPixels(context)) return;
    const auto small = plane(0.12, 0.12), wide = plane(0.2, 0.05);
    std::array<shader::StandardMaterial, 80> materials;  // one each, so no batch holds two in one draw
    std::vector<DrawItem> items(materials.size());
    for (std::size_t i = 0; i < items.size(); ++i) {
        materials[i].color = {float(i % 3 == 0), float(i % 3 == 1), float(i % 3 == 2)};
        items[i].key = items[i].id = i + 1;
        items[i].kind = MaterialKind::Basic;
        items[i].positions = &small->positions; items[i].indices = &small->indices;
        items[i].material = &materials[i];
        items[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, double(i % 10) * 0.2 - 0.9, double(i / 10) * 0.2 - 0.7, 0, 1};
    }
    std::vector<DrawItem> changed = items;
    changed[70].positions = &wide->positions; changed[70].indices = &wide->indices;
    const std::vector<DrawItem> fewer(items.begin(), items.begin() + 40);
    struct Seen { std::vector<uint8_t> pixels; uint32_t recorded, draws; uint64_t triangles; uint32_t bundles; };
    const auto run = [&](const std::vector<const std::vector<DrawItem>*>& frames) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(64, 64);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setStablePasses(false);
        renderer.setStableRows(false);
        std::vector<Seen> seen;
        for (const auto* list : frames) {
            renderer.render(std::span<const DrawItem>(*list), camera(1), LightState{}, {0, 0, 0, 1});
            const auto& f = renderer.lastFrame();
            const uint32_t recorded = f.mainRecorded, draws = f.draws;
            const uint64_t triangles = f.triangles;
            const uint32_t bundles = f.mainBundles;
            seen.push_back({read(renderer, events), recorded, draws, triangles, bundles});
        }
        return seen;
    };
    const auto seen = run({&items, &items, &items, &changed, &changed, &fewer, &items});
    const std::vector<DrawItem>* fresh[] = {&changed, &fewer, &items};
    const std::size_t at[] = {3, 5, 6};
    for (int k = 0; k < 3; ++k) {
        const Seen whole = run({fresh[k], fresh[k], fresh[k]}).back();
        const Seen& part = seen[at[k]];
        std::printf("main blocks frame %zu: recorded %u, draws %u/%u, triangles %llu/%llu\n", at[k], part.recorded, part.draws,
                    whole.draws, (unsigned long long)part.triangles, (unsigned long long)whole.triangles);
        CHECK(!whole.pixels.empty() && part.pixels == whole.pixels);
        CHECK(part.draws == whole.draws && part.triangles == whole.triangles);
    }
    CHECK(seen[3].pixels != seen[2].pixels);  // the changed draw reached the screen
    CHECK(seen[2].recorded == 0 && seen[4].recorded == 0);
    CHECK(seen[3].recorded == 16);  // rows 64 to 79, not all 80
    // A block that changes frame after frame goes straight into the pass: one bundle at its first change, none while it
    // keeps changing, one when it settles, and every frame's picture and counters stay those of a fresh renderer.
    const std::vector<const std::vector<DrawItem>*> turning = {&items, &changed, &items, &changed, &items, &items, &items};
    const auto moved = run(turning);
    const uint32_t bundles[] = {3, 1, 0, 0, 0, 1, 0}, recorded[] = {80, 16, 16, 16, 16, 16, 0};
    for (std::size_t f = 0; f < turning.size(); ++f) {
        const Seen whole = run({turning[f]}).back();
        std::printf("moving block frame %zu: bundles %u, recorded %u, draws %u/%u\n", f, moved[f].bundles, moved[f].recorded,
                    moved[f].draws, whole.draws);
        CHECK(moved[f].bundles == bundles[f] && moved[f].recorded == recorded[f]);
        CHECK(!whole.pixels.empty() && moved[f].pixels == whole.pixels);
        CHECK(moved[f].draws == whole.draws && moved[f].triangles == whole.triangles);
    }
    // The draws after the viewport copy (from the first one that samples the frame behind it) follow the same rule, and a
    // change before the copy leaves them alone.
    std::vector<DrawItem> soft = items;
    shader::MaterialNodes behind;
    behind.colorNode = shader::graph::vec4({shader::graph::viewportDepth(shader::graph::screenUV()), shader::graph::float_(0.5),
                                            shader::graph::float_(0.25), shader::graph::float_(0.5)});
    std::array<shader::StandardMaterial, 80> softMaterials = materials;
    for (std::size_t i = 0; i < soft.size(); ++i) {
        soft[i].material = &softMaterials[i];
        if (i < 40) continue;
        soft[i].transparent = true;
        soft[i].nodes = &behind;
    }
    std::vector<DrawItem> softChanged = soft, solidChanged = soft;
    softChanged[75].positions = &wide->positions; softChanged[75].indices = &wide->indices;
    solidChanged[5].positions = &wide->positions; solidChanged[5].indices = &wide->indices;
    const std::vector<const std::vector<DrawItem>*> drifting = {&soft, &softChanged, &soft, &softChanged, &soft, &soft, &soft, &solidChanged};
    const auto drifted = run(drifting);
    const uint32_t softBundles[] = {4, 1, 0, 0, 0, 1, 0, 1}, softRecorded[] = {80, 8, 8, 8, 8, 8, 0, 32};
    for (std::size_t f = 0; f < drifting.size(); ++f) {
        const Seen whole = run({drifting[f]}).back();
        std::printf("after the copy, frame %zu: bundles %u, recorded %u, draws %u/%u\n", f, drifted[f].bundles, drifted[f].recorded,
                    drifted[f].draws, whole.draws);
        CHECK(drifted[f].bundles == softBundles[f] && drifted[f].recorded == softRecorded[f]);
        CHECK(!whole.pixels.empty() && drifted[f].pixels == whole.pixels);
        CHECK(drifted[f].draws == whole.draws && drifted[f].triangles == whole.triangles);
    }
    CHECK(drifted[1].pixels != drifted[0].pixels && drifted[0].pixels != seen[0].pixels);
}

// PRD-754: two exactly coplanar quads, where three's order (equal depth, then id) and a state order (material first)
// disagree. At equal depth the draw order picks the winner (the shooter's door trim), so the stable passes keep three's
// order: the pixels match direct encode over a camera turn.
// PRD-857: core's GPU world scene draws an InstancedMesh through geometry.setIndirect, with `count` at capacity and a
// kernel writing the instance count into the record. The engine drew `instanceCount` (capacity) and never read the
// record, so stale instances drew. Two instances, left and right; the record draws one, then two, then the record goes.
void indirectRecord() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized || !rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    BufferStore matrices(Scalar::F32, 32);
    const float placed[32] = {0.6f, 0, 0, 0, 0, 0.6f, 0, 0, 0, 0, 0.6f, 0, -1.25f, 0, 0, 1,
                              0.6f, 0, 0, 0, 0, 0.6f, 0, 0, 0, 0, 0.6f, 0, 1.25f, 0, 0, 1};
    matrices.write(0, placed, sizeof placed);
    // Two records, the second at byte 20: drawIndexedIndirect's five words (index count, instances, first index,
    // base vertex, first instance).
    BufferStore records(Scalar::U32, 10);
    const auto setInstances = [&](uint32_t instances) {
        const uint32_t words[10] = {0, 0, 0, 0, 0, static_cast<uint32_t>(ball->indices.count()), instances, 0, 0, 0};
        records.write(0, words, sizeof words);
        records.needsUpdate();  // three's attribute.needsUpdate after a CPU write
    };
    DrawItem item;
    item.key = item.id = 1; item.kind = MaterialKind::Basic; item.material = &material;
    item.positions = &ball->positions; item.indices = &ball->indices;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    item.instanceMatrices = &matrices; item.instanceCount = 2;
    constexpr uint32_t width = 32, height = 24;
    const auto halves = [&](const std::vector<uint8_t>& px) {
        std::array<int, 2> lit{};
        for (uint32_t y = 0; y < height; ++y)
            for (uint32_t x = 0; x < width; ++x)
                if (px.size() >= size_t{width} * height * 4 && px[(size_t{y} * width + x) * 4] > 128) ++lit[x < width / 2 ? 0 : 1];
        return lit;
    };
    for (const bool stable : {false, true}) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);
        uint32_t recorded = 0;
        const auto frame = [&]() {
            std::vector<uint8_t> px;
            for (int i = 0; i < 3; ++i) {  // a stable pass retains its rows from the second frame on
                renderer.render({&item, 1}, camera(double(width) / height), LightState{}, {0, 0, 0, 1});
                if (!i) recorded = renderer.lastFrame().mainRecorded;
                px = read(renderer, events);
            }
            return halves(px);
        };
        item.indirect = &records; item.indirectOffset = 20;
        setInstances(1);
        const auto one = frame();
        setInstances(2);
        const auto two = frame();
        // Only the second record draws. Reuse the bundle and then change just its offsets.
        const auto scalarDraws = renderer.lastFrame().draws;
        CHECK(scalarDraws >= 1);
        const auto multi = [&](std::vector<double> offsets, uint32_t draws, const auto& expected) {
            item.indirectOffset = IndirectOffset(std::move(offsets));
            CHECK(frame() == expected);
            CHECK(renderer.lastFrame().draws + 1 == scalarDraws + draws);
        };
        const std::array<int, 2> dark{};
        multi({0, 20, 0}, 3, two);
        CHECK(recorded == 3);
        multi({0, 0, 0}, 3, dark);
        multi({20, 20}, 2, two);
        multi({}, 0, dark);
        multi({20, 24}, 0, dark); // indexed record past the end invalidates the entire list
        multi({20, 2}, 0, dark);  // unaligned
        multi({-4}, 0, dark);
        multi({std::numeric_limits<double>::quiet_NaN()}, 0, dark);
        item.indirectOffset = 24;
        CHECK(frame() == dark);
        CHECK(renderer.lastFrame().draws + 1 == scalarDraws);
        item.indices = nullptr;
        // Four words fit at byte 24. Zero vertices in these non-indexed records.
        const uint32_t cleared[10]{};
        records.write(0, cleared, sizeof cleared);
        records.needsUpdate();
        multi({0, 24}, 2, dark);
        multi({0, 28}, 0, dark);
        item.indices = &ball->indices;
        item.indirectOffset = 20;
        setInstances(2);
        // The GPU copy is what an indirect draw reads (PRD-857): core's cull kernel writes the instance buffer on the
        // GPU and the CPU bytes never change. A CPU write with no needsUpdate leaves the GPU copy as it was, so the
        // GPU copy and the CPU bytes now disagree the same way: both instances on the right in the CPU bytes only.
        const float right[32] = {0.6f, 0, 0, 0, 0, 0.6f, 0, 0, 0, 0, 0.6f, 0, 1.25f, 0, 0, 1,
                                 0.6f, 0, 0, 0, 0, 0.6f, 0, 0, 0, 0, 0.6f, 0, 1.25f, 0, 0, 1};
        matrices.write(0, right, sizeof right);
        const auto gpuCopy = frame();
        // The draw leaves the frame while its record still holds two instances: a kept row must not draw them.
        renderer.render(std::span<const DrawItem>{}, camera(double(width) / height), LightState{}, {0, 0, 0, 1});
        const auto gone = halves(read(renderer, events));
        CHECK(gone[0] == 0 && gone[1] == 0);
        matrices.write(0, placed, sizeof placed);
        matrices.needsUpdate();
        item.indirect = nullptr; item.indirectOffset = 0;
        const auto direct = frame();
        std::printf("indirect record (stable %d): one %d|%d, two %d|%d, gpu copy %d|%d, direct %d|%d\n", stable, one[0], one[1],
                    two[0], two[1], gpuCopy[0], gpuCopy[1], direct[0], direct[1]);
        CHECK(one[0] > 20 && one[1] == 0);  // the record's one instance, not the capacity's two
        CHECK(two[0] > 20 && two[1] > 20);  // a rewritten record draws what it now says
        CHECK(gpuCopy[0] > 20 && gpuCopy[1] > 20);  // the GPU's instances, not the CPU bytes
        CHECK(direct[0] > 20 && direct[1] > 20);

        // The translucent pass has a separate plan, drawn without a bundle.
        namespace g = shader::graph;
        item.transparent = true;
        item.indirect = &records;
        // A graph without a pass bypasses postEffects_ and cannot exercise the sheet.
        const auto contact = g::gtaoEffect(g::texture("depth", g::uv()), g::texture("normal", g::uv()));
        renderer.setPostGraph(g::add(g::texture("translucent", g::uv()),
                                     g::mul(g::swizzle(g::effectNode(contact), "x"), g::float_(0))));
        item.indirectOffset = 20;
        const auto sheet = frame();
        CHECK(sheet[0] > 20 && sheet[1] > 20);
        item.indirectOffset = IndirectOffset(std::vector<double>{0, 20});
        CHECK(frame() == sheet);
        item.indirectOffset = IndirectOffset(std::vector<double>{});
        CHECK(frame() == dark);
        item.transparent = false;
    }
}

void coplanarKeepsWinner() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const auto geometry = plane(2, 2);
    std::array<shader::StandardMaterial, 2> materials;
    materials[0].color = {1, 0, 0}; materials[1].color = {0, 1, 0};
    std::array<DrawItem, 2> items;
    for (int i = 0; i < 2; ++i) {
        items[i].key = items[i].id = uint64_t(i + 1);
        items[i].kind = MaterialKind::Basic;
        items[i].positions = &geometry->positions; items[i].indices = &geometry->indices;
        items[i].material = &materials[1 - i];  // id order and material address order disagree
        items[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    }
    const auto run = [&](bool stable) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);  // the kept rows hold the depth order, so its winner too
        std::vector<std::vector<uint8_t>> frames;
        for (const double yaw : {0.0, 0.2, 0.4}) {
            CameraState c = camera(1);
            const double cs = std::cos(yaw), sn = std::sin(yaw);
            c.matrixWorld = {cs, 0, -sn, 0, 0, 1, 0, 0, sn, 0, cs, 0, 0, 0, 4, 1};
            c.matrixWorldInverse = {cs, 0, sn, 0, 0, 1, 0, 0, -sn, 0, cs, 0, 0, 0, -4, 1};
            renderer.render(std::span<const DrawItem>(items), c, LightState{}, {0, 0, 0, 1});
            frames.push_back(read(renderer, events));
        }
        return frames;
    };
    const auto direct = run(false), stable = run(true);
    for (std::size_t k = 0; k < direct.size(); ++k) {
        std::size_t differ = 0;
        for (std::size_t p = 0; p + 3 < direct[k].size(); p += 4)
            differ += !std::equal(direct[k].begin() + std::ptrdiff_t(p), direct[k].begin() + std::ptrdiff_t(p + 4), stable[k].begin() + std::ptrdiff_t(p));
        std::printf("coplanar frame %zu: %zu pixels differ\n", k, differ);
        CHECK(!direct[k].empty() && direct[k].size() == stable[k].size() && differ == 0);
    }
}

// PRD-754: a draw that leaves the frame (the render database culled it) keeps its row in the main bundle with no
// instances, so the visible set changing records nothing; the pixels and three's Info match the depth-order path that
// re-records, and the draw coming back records nothing either.
// PRD-754: transparent draws record their own bundle, keyed as the direct path keys them: a cull records what direct
// encode records, never more, and pixels match. A draw seen for the first time records alone, into a delta bundle
// drawn after the kept rows: the kept rows record nothing (firstSeen).
void cullKeepsMain(bool transparent, bool firstSeen = false) {
    using R = Renderer;
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const std::array geometries = {plane(1, 1), plane(1, 2), plane(2, 1)};
    std::array<shader::StandardMaterial, 3> materials;
    materials[0].color = {1, 0, 0}; materials[1].color = {0, 1, 0}; materials[2].color = {0, 0, 1};
    std::array<DrawItem, 3> all;
    const double x[3] = {-2.5, 0, 2.5};
    for (int i = 0; i < 3; ++i) {
        all[i].key = all[i].id = uint64_t(i + 1);
        all[i].kind = MaterialKind::Basic;
        all[i].positions = &geometries[i]->positions; all[i].indices = &geometries[i]->indices;
        all[i].material = &materials[i];
        all[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x[i], 0, 0, 1};
        all[i].transparent = transparent;
    }
    const std::vector<DrawItem> three(all.begin(), all.end()), two{all[0], all[2]};
    // The same draws through copied materials: a batch's material pointer can move between frames.
    const std::array<shader::StandardMaterial, 3> copies = materials;
    std::vector<DrawItem> copied = two;  // and a cull in the same frame, so the frame is not the last one again
    copied[0].material = &copies[0];
    copied[1].material = &copies[2];
    struct Seen { std::vector<uint8_t> pixels; uint32_t recorded, draws; uint64_t triangles; };
    const auto run = [&](bool stable) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(32, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);
        const auto frame = [&](const std::vector<DrawItem>& items) {
            renderer.render(std::span<const DrawItem>(items), camera(1), LightState{}, {0, 0, 0, 1});
            const auto& f = renderer.lastFrame();
            return Seen{read(renderer, events), f.mainRecorded, f.draws, f.triangles};
        };
        if (firstSeen) {
            for (int i = 0; i < 3; ++i) frame(two);
            return std::vector<Seen>{frame(three), frame(three)};
        }
        for (int i = 0; i < 3; ++i) frame(three);
        // A readback copy destroyed between frames binds to no draw, so it keeps the out-of-view row.
        renderer.gpu().destroy(renderer.gpu().createBuffer(256, WGPUBufferUsage_MapRead | WGPUBufferUsage_CopyDst));
        std::vector<Seen> seen{frame(two), frame(two), frame(three)};
        if (transparent) seen.push_back(frame(copied));
        return seen;
    };
    const auto direct = run(false), stable = run(true);
    for (std::size_t k = 0; k < direct.size(); ++k) {
        std::size_t covered = 0, differ = 0;
        for (std::size_t p = 0; p + 3 < direct[k].pixels.size(); p += 4) {
            const bool lit = direct[k].pixels[p] || direct[k].pixels[p + 1] || direct[k].pixels[p + 2];
            covered += lit;
            differ += !std::equal(direct[k].pixels.begin() + std::ptrdiff_t(p), direct[k].pixels.begin() + std::ptrdiff_t(p + 4),
                                  stable[k].pixels.begin() + std::ptrdiff_t(p));
        }
        std::printf("cull%s%s frame %zu: %zu covered pixels, %zu differ; recorded %u direct, %u stable; draws %u/%u, triangles %llu/%llu\n",
                    transparent ? " transparent" : "", firstSeen ? " first-seen" : "", k, covered, differ, direct[k].recorded, stable[k].recorded, direct[k].draws, stable[k].draws,
                    (unsigned long long)direct[k].triangles, (unsigned long long)stable[k].triangles);
        CHECK(!direct[k].pixels.empty() && direct[k].pixels.size() == stable[k].pixels.size());
        CHECK(covered > 0 && differ == 0);
        CHECK(direct[k].draws == stable[k].draws && direct[k].triangles == stable[k].triangles);
        if (!firstSeen) CHECK(stable[k].recorded == (transparent ? direct[k].recorded : 0));
    }
    if (firstSeen) {
        CHECK(direct[0].recorded == 3 && stable[0].recorded == 1 && stable[1].recorded == 0);
        return;
    }
    CHECK(direct[0].recorded == 2 && direct[2].recorded == 3 && direct[2].draws == direct[0].draws + 1);
    (void)sizeof(R);
}

// PRD-754: under TRAA, transparent draws that come and go and whose material pointer moves (a batch's) re-record only
// themselves in the velocity pass, and the velocity slots asked for after their appended uniform blocks do not land on them.
void transparentKeepsVelocityRows() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const std::array geometries = {plane(1, 1), plane(1, 2), plane(2, 1), plane(1, 1)};
    std::array<shader::StandardMaterial, 4> materials;
    materials[0].color = {1, 0, 0}; materials[1].color = {0, 1, 0}; materials[2].color = {0, 0, 1}; materials[3].color = {1, 1, 0};
    const std::array<shader::StandardMaterial, 4> copies = materials;
    std::vector<DrawItem> items(4);
    const double x[4] = {-2.5, 0, 2.5, 1};
    for (int i = 0; i < 4; ++i) {
        items[i].key = items[i].id = uint64_t(i + 1);
        items[i].kind = MaterialKind::Basic;
        items[i].positions = &geometries[i]->positions; items[i].indices = &geometries[i]->indices;
        items[i].material = &materials[i];
        items[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x[i], 0, 0, 1};
    }
    items[2].transparent = items[3].transparent = true;
    struct Seen { std::vector<uint8_t> pixels; uint32_t recorded; };
    const auto run = [&](bool stable) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(32, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setTraa(TraaOptions{});
        renderer.setRenderScale(0.5f);  // upscaled: the transparent draw writes its responsive mark into the velocity target
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);
        std::vector<Seen> seen;
        items[0].matrixWorld[12] = x[0] - 0.01;
        items[1].matrixWorld[12] = x[1] - 0.01;
        renderer.render(std::span<const DrawItem>(items.data(), 3), camera(1), LightState{}, {0, 0, 0, 1});
        for (int frame = 0; frame < 6; ++frame) {
            items[0].matrixWorld[12] = x[0] + frame * 0.01;
            items[1].matrixWorld[12] = x[1] + frame * 0.01;
            items[2].material = frame % 2 ? &copies[2] : &materials[2];
            renderer.render(std::span<const DrawItem>(items.data(), frame % 2 ? 4 : 3), camera(1), LightState{}, {0, 0, 0, 1});
            seen.push_back({read(renderer, events), renderer.lastFrame().auxRecorded});
        }
        return seen;
    };
    const auto direct = run(false), stable = run(true);
    for (std::size_t k = 0; k < direct.size(); ++k) {
        std::size_t differ = 0;
        int most = 0;
        for (std::size_t p = 0; p < direct[k].pixels.size() && p < stable[k].pixels.size(); ++p) {
            differ += direct[k].pixels[p] != stable[k].pixels[p];
            most = std::max(most, std::abs(int(direct[k].pixels[p]) - int(stable[k].pixels[p])));
        }
        std::printf("velocity tail frame %zu: %zu bytes differ (most %d); velocity recorded %u direct, %u stable\n", k, differ,
                    most, direct[k].recorded, stable[k].recorded);
        CHECK(!direct[k].pixels.empty() && direct[k].pixels.size() == stable[k].pixels.size() && differ == 0);
        if (k >= 2) CHECK(direct[k].recorded == (k % 2 ? 4u : 3u) && stable[k].recorded == (k % 2 ? 2u : 1u));
    }
}

// Transparent draws that change frame after frame are encoded into the pass beside the kept rows, with no bundle for one
// frame. Each frame's pixels match the path without rows, and the draws are recorded again once they hold still.
void changingTransparentMakesNoBundle() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const std::array geometries = {plane(1, 1), plane(1, 2), plane(2, 1), plane(2, 2)};
    std::array<shader::StandardMaterial, 4> materials;
    materials[0].color = {1, 0, 0}; materials[1].color = {0, 1, 0}; materials[2].color = {0, 0, 1}; materials[3].color = {1, 1, 0};
    std::vector<DrawItem> items(4);
    const double x[4] = {-1, 1, 0, 0.5};
    for (int i = 0; i < 4; ++i) {
        items[i].key = items[i].id = uint64_t(i + 1);
        items[i].kind = MaterialKind::Basic;
        items[i].positions = &geometries[i]->positions; items[i].indices = &geometries[i]->indices;
        items[i].material = &materials[i];
        items[i].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x[i], 0, 0, 1};
        items[i].transparent = i >= 2;
    }
    struct Seen { std::vector<uint8_t> pixels; uint32_t bundles, draws; };
    const auto run = [&](bool stable) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(32, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setStablePasses(stable);
        renderer.setStableRows(stable);
        std::vector<Seen> seen;
        for (int frame = 0; frame < 10; ++frame) {  // the two transparent draws swap their depth order, then hold it
            const double near = frame % 2 || frame > 6 ? 0.5 : -0.5;
            items[2].matrixWorld[14] = near;
            items[3].matrixWorld[14] = -near;
            renderer.render(std::span<const DrawItem>(items), camera(1), LightState{}, {0, 0, 0, 1});
            const uint32_t bundles = renderer.lastFrame().mainBundles, draws = renderer.lastFrame().draws;
            seen.push_back({read(renderer, events), bundles, draws});
        }
        return seen;
    };
    const auto direct = run(false), stable = run(true);
    for (std::size_t k = 0; k < direct.size(); ++k) {
        std::printf("changing transparent frame %zu: pixels %s; draws %u/%u; bundles %u direct, %u stable\n", k,
                    direct[k].pixels == stable[k].pixels ? "match" : "differ", direct[k].draws, stable[k].draws,
                    direct[k].bundles, stable[k].bundles);
        CHECK(!direct[k].pixels.empty() && direct[k].pixels == stable[k].pixels && direct[k].draws == stable[k].draws);
        if (k >= 2 && k <= 6) CHECK(stable[k].bundles == 0);
    }
    CHECK(stable[8].bundles == 1 && stable[9].bundles == 0);
}

void cullKeepsMainBundle() {
    cullKeepsMain(false); cullKeepsMain(true); cullKeepsMain(false, true);
    transparentKeepsVelocityRows();
    changingTransparentMakesNoBundle();
}

void emissiveTarget() { emissivePass(true); }
void emissiveValidation() { emissivePass(false); }

// PRD-740: a post graph that reads every post target (normal, metalness and roughness, albedo, emissive) costs one
// scene pass, which writes all four as MRT, and a steady frame replays that pass from its cached bundle, recording
// no draw. Each target still holds its own value at the lit plane's centre. An alpha-tested plane writes its targets
// where its fragment survives the test and leaves them clear where it is cut, as three's MRT and Unreal's base pass do,
// whether the graph reads every target or the normal alone.
void auxTargets(bool normalOnly, float alphaTest, float opacity, uint32_t samples = 1, bool alphaHash = false,
                bool authoredNormal = false, bool backFace = false) {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
    renderer.setSampleCount(samples);
    namespace g = shader::graph;
    const auto lane = [](const char* name) { return g::swizzle(g::texture(name, g::uv()), "x"); };
    // The bloom makes it a pass graph, which is what reads the scene targets (as emissive_target does).
    renderer.setPostGraph(normalOnly ? g::bloom(g::vec4({lane("normal"), g::float_(0), g::float_(0), g::float_(0)}), 0, 0, 0)
                                     : g::bloom(g::vec4({lane("normal"), lane("metalness"), lane("albedo"), lane("emissive")}), 0, 0, 0));
    const auto geometry = plane(4, 4);
    const float facing[12] = {0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1};  // plane() carries no normals
    geometry->normals.resize(12);
    geometry->normals.write(0, facing, sizeof facing);
    shader::StandardMaterial material;
    material.color = {0.25f, 0.5f, 1};
    material.metalness = 1; material.roughness = 0.5f;
    material.emissive = {1, 0.5f, 0}; material.emissiveIntensity = 4;
    material.alphaTest = alphaTest; material.opacity = opacity; material.alphaHash = alphaHash;
    const bool cut = (alphaTest > 0 && opacity <= alphaTest) || (alphaHash && opacity == 0);
    DrawItem item;
    shader::MaterialNodes nodes;  // the draw points at a graph it does not own
    if (authoredNormal) {
        item.nodes = &nodes;
        // A normal tilted away from the plane's own face, at length 2: three's setupNormal returns
        // vec3(normalNode) and never normalizes it, so the target must hold the authored value as written.
        nodes.normalNode = g::vec3({g::float_(0), g::float_(1), g::float_(1)});
    }
    item.key = item.id = 1;
    item.kind = MaterialKind::Standard;
    item.positions = &geometry->positions; item.normals = &geometry->normals; item.indices = &geometry->indices;
    item.material = &material;
    item.matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
    if (backFace) {
        // The plane's front face points away: a DoubleSide draw keeps its pixels.
        item.side = 2;
        item.matrixWorld = {-1,0,0,0,0,1,0,0,0,0,-1,0,0,0,0,1};
    }
    for (int frame = 0; frame < 3; ++frame)
        renderer.render(std::span<const DrawItem>(&item, 1), camera(1), LightState{}, {0,0,0,0});
    std::printf("aux targets: %u pass(es), %u draw(s) recorded on a steady frame\n", renderer.lastFrame().auxPasses,
                renderer.lastFrame().auxRecorded);
    // PRD-914 + PRD-978: the main pass writes the post targets itself (1x and 4x MSAA when device limits fit).
    const uint32_t maxBytes = renderer.deviceLimits().maxColorAttachmentBytesPerSample > 0
        ? renderer.deviceLimits().maxColorAttachmentBytesPerSample
        : 32u;
    const uint32_t neededBytes = normalOnly ? 16u : 34u;
    CHECK(renderer.lastFrame().auxPasses == (neededBytes <= maxBytes ? 0u : 1u));
    CHECK(renderer.lastFrame().auxRecorded == 0);
    const auto centre = [&](GpuStatus (Renderer::*read)(ReadbackCallback)) {
        std::vector<uint8_t> pixels;
        bool done = false;
        CHECK((renderer.*read)([&](GpuStatus status, std::vector<uint8_t> bytes) {
            CHECK(status == GpuStatus::Ok);
            pixels = std::move(bytes); done = true;
        }) == GpuStatus::Ok);
        for (int i = 0; i < 4000 && !done; ++i) {
            renderer.poll(); events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        std::array<float, 4> value{-1, -1, -1, -1};
        CHECK(done && pixels.size() == 16 * 16 * 8);
        if (pixels.size() != 16 * 16 * 8) return value;
        for (int l = 0; l < 4; ++l) {
            const size_t offset = (8 * 16 + 8) * 8 + l * 2;
            const uint16_t half = uint16_t(pixels[offset]) | uint16_t(pixels[offset + 1] << 8);
            const int exponent = (half >> 10) & 31, mantissa = half & 1023;
            value[l] = (half >> 15 ? -1.f : 1.f) * (exponent ? std::ldexp(1.f + mantissa / 1024.f, exponent - 15) : std::ldexp(mantissa / 1024.f, -14));
        }
        return value;
    };
    const auto near = [](std::array<float, 4> got, std::array<float, 4> want) {
        bool same = true;
        for (int l = 0; l < 4; ++l) same = same && std::abs(got[l] - want[l]) < 0.01f;
        if (!same) std::printf("  got %g %g %g %g, want %g %g %g %g\n", got[0], got[1], got[2], got[3], want[0], want[1], want[2], want[3]);
        return same;
    };
    // The plane faces the camera; its alpha packs metalness level 7 and roughness 0.5: 2 * 7 + 0.25 + 0.25.
    // An authored normalNode replaces that facing with its own tilt, as three's setupNormal does, and is
    // written unchanged: no normalize (this one is length 2) and no back-face flip. Without one the target
    // holds the geometry normal flipped toward the camera on a DoubleSide back face, so it reads the same
    // facing as the front does.
    const std::array<float, 4> targetFacing{0, 0, 1, 14.5f};
    const std::array<float, 4> targetAuthored{0, 1, 1, 14.5f};  // vec3(0, 1, 1), length 2
    CHECK(near(centre(&Renderer::readNormalPixels),
               cut ? std::array<float, 4>{0, 0, 0, 0} : authoredNormal ? targetAuthored : targetFacing));
    if (normalOnly) return;
    CHECK(near(centre(&Renderer::readAlbedoPixels), cut ? std::array<float, 4>{0, 0, 0, 0} : std::array<float, 4>{0.25f, 0.5f, 1, 1}));
    CHECK(near(centre(&Renderer::readEmissivePixels), cut ? std::array<float, 4>{0, 0, 0, 0} : std::array<float, 4>{4, 2, 0, 1}));
}

// A denoised pixel whose draw wrote no normal (an unlit patch) takes its face normal from the derivatives of its
// position. That normal must face the camera, as the lit plane around it does, or every lit tap weighs 0 and the
// patch keeps its own colour: an unlit red patch on a lit blue plane, the denoise over the scene, blue at its centre.
void denoiseFaceNormal() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
    namespace g = shader::graph;
    renderer.setPostGraph(g::effectNode(g::denoiseEffect(g::texture("scene", g::uv()), g::texture("depth", g::uv()),
                                                         g::texture("normal", g::uv()), 1)));
    const auto ground = plane(8, 8), patch = plane(2, 2);
    const float facing[12] = {0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1};
    ground->normals.resize(12);
    ground->normals.write(0, facing, sizeof facing);
    shader::StandardMaterial lit, unlit;
    lit.color = {0, 0, 0};
    lit.emissive = {0, 0, 1};
    unlit.color = {1, 0, 0};
    std::array<DrawItem, 2> items;
    items[0].key = items[0].id = 1;
    items[0].kind = MaterialKind::Standard;
    items[0].positions = &ground->positions; items[0].normals = &ground->normals; items[0].indices = &ground->indices;
    items[0].material = &lit;
    items[0].matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
    items[1].key = items[1].id = 2;
    items[1].kind = MaterialKind::Basic;
    items[1].positions = &patch->positions; items[1].indices = &patch->indices;
    items[1].material = &unlit;
    items[1].matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0.001,1};
    for (int frame = 0; frame < 3; ++frame)
        renderer.render(std::span<const DrawItem>(items.data(), items.size()), camera(1), LightState{}, {0,0,0,0});
    std::vector<uint8_t> pixels;
    bool done = false;
    CHECK(renderer.readPixels([&](GpuStatus status, std::vector<uint8_t> bytes) {
        CHECK(status == GpuStatus::Ok);
        pixels = std::move(bytes); done = true;
    }) == GpuStatus::Ok);
    for (int i = 0; i < 4000 && !done; ++i) {
        renderer.poll(); events.drain();
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(done && pixels.size() == 16 * 16 * 4);
    if (pixels.size() != 16 * 16 * 4) return;
    const uint8_t* centre = &pixels[(8 * 16 + 8) * 4];
    const uint8_t* edge = &pixels[(1 * 16 + 1) * 4];
    std::printf("denoise face normal: centre %u %u %u, plane %u %u %u\n", centre[0], centre[1], centre[2], edge[0], edge[1], edge[2]);
    CHECK(edge[2] > 200 && edge[0] < 20);  // the plane is blue
    CHECK(centre[0] > 20);                 // the patch is there
    CHECK(centre[2] > 20);                 // and its lit neighbours filter into it

    const auto gather = std::make_shared<g::NodeData>();
    gather->kind = g::Kind::RenderTexture;
    gather->name = "testPackedGiGather";
    gather->type = shader::Type::vec(4);
    gather->args = {g::vec4({g::float_(0.25), g::float_(0), g::float_(0), g::float_(0.25)}), g::uv()};
    gather->scale = 0.5;
    const auto depth = g::texture("depth", g::uv());
    const auto normal = g::texture("normal", g::uv());
    const auto first = g::denoiseEffect(gather, depth, normal, 1, g::DenoiseInput::IrradianceHitShare);
    const auto second = g::denoiseEffect(g::effectNode(first), depth, normal, 2, g::DenoiseInput::IrradianceOcclusion);
    first->resolutionScale = second->resolutionScale = 0.5;
    const auto packed = g::effectNode(second);
    renderer.setPostGraph(g::vec4({g::swizzle(packed, "r"), g::swizzle(packed, "a"), g::float_(0), g::float_(1)}));
    for (const uint32_t size : {16u, 28u}) {
        renderer.setSize(size, size);
        for (int frame = 0; frame < 3; ++frame)
            renderer.render(std::span<const DrawItem>(items.data(), items.size()), camera(1), LightState{}, {0,0,0,0});
        const auto result = read(renderer, events);
        CHECK(result.size() == size * size * 4);
        if (result.size() != size * size * 4) return;
        const auto at = ((size / 2) * size + (size / 2)) * 4;
        CHECK(std::abs(result[at] - 64) <= 2);
        CHECK(std::abs(result[at + 1] - 191) <= 2);
    }
    const auto packedDraws = renderer.lastFrame().draws;
    renderer.setPostGraph(nullptr);
    renderer.setSize(20, 20);
    for (int frame = 0; frame < 3; ++frame)
        renderer.render(std::span<const DrawItem>(items.data(), items.size()), camera(1), LightState{}, {0,0,0,0});
    CHECK(renderer.lastFrame().draws < packedDraws);
    CHECK(renderer.lastFrame().auxPasses == 0);
    const auto unfiltered = read(renderer, events);
    CHECK(unfiltered.size() == 20 * 20 * 4);
    if (unfiltered.size() == 20 * 20 * 4) {
        const auto at = (10 * 20 + 10) * 4;
        CHECK(unfiltered[at] > 200 && unfiltered[at + 1] < 20 && unfiltered[at + 2] < 20);
    }
}
// A material that authors its own normal (three's `normalNode`) writes that normal to the normal target, as three's
// `normalView` MRT slot does, so a post graph that reads it draws the surface it lights. Both masks: the normal alone
// and the normal beside the other three targets. The authored value may be any length (three does not normalize it),
// an alpha-tested contriband must not carry it past the cut, and a DoubleSide back face holds it unflipped.
void auxTargetsNormalNode() {
    auxTargets(true, 0, 1, 1, false, true);
    auxTargets(false, 0, 1, 1, false, true);
    auxTargets(true, 0.5f, 1, 1, false, true);       // survives the alpha test: the authored normal is written
    auxTargets(false, 0.5f, 0.4f, 1, false, true);   // cut: every target stays clear, the normal included
    auxTargets(true, 0, 1, 1, false, true, true);    // a DoubleSide back face keeps vec3(normalNode) as authored
    auxTargets(true, 0, 1, 1, false, false, true);   // and its geometry normal faces the camera
}
// buildLit (Lambert, Phong) never reads a material's `normalNode`, so its lit fragment exports no `out.normal`:
// such a draw belongs to the shared geometry-normal pass, as every draw without an authored normal does. Routing it
// to its own aux fragment built a whole lit MRT program per draw for the geometry normal the shared pass already
// writes, so the count of aux fragments is the observable: zero for Lambert, one for Standard.
void auxRoutesWrittenNormals() {
    // The separate aux pass is the route this counts: pin the flag off for the fallback `auxFragment` path.
    const char* priorRaw = std::getenv("TN_UNIFIED_AUX_MRT");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_UNIFIED_AUX_MRT", prior->c_str(), 1);
            else unsetenv("TN_UNIFIED_AUX_MRT");
        }
    } restore{prior};
    setenv("TN_UNIFIED_AUX_MRT", "0", 1);
    const auto auxFragments = [](bool authored, MaterialKind kind) {
        mystral::webgpu::Context context;
        const bool initialized = context.initializeHeadless();
        CHECK(initialized);
        if (!initialized) return uint64_t(0);
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        namespace g = shader::graph;
        const auto lane = [](const char* name) { return g::swizzle(g::texture(name, g::uv()), "x"); };
        renderer.setPostGraph(g::bloom(g::vec4({lane("normal"), g::float_(0), g::float_(0), g::float_(0)}), 0, 0, 0));
        const auto geometry = plane(4, 4);
        const float facing[12] = {0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1};
        geometry->normals.resize(12);
        geometry->normals.write(0, facing, sizeof facing);
        shader::StandardMaterial material;
        material.color = {0.25f, 0.5f, 1};
        DrawItem item;
        shader::MaterialNodes nodes;
        if (authored) {
            item.nodes = &nodes;
            nodes.normalNode = g::vec3({g::float_(0), g::float_(1), g::float_(1)});
        }
        item.key = item.id = 1;
        item.kind = kind;
        item.positions = &geometry->positions; item.normals = &geometry->normals; item.indices = &geometry->indices;
        item.material = &material;
        item.matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
        const uint64_t before = waste::counters().auxFragments.load();
        for (int frame = 0; frame < 3; ++frame)
            renderer.render(std::span<const DrawItem>(&item, 1), camera(1), LightState{}, {0,0,0,0});
        CHECK(renderer.lastFrame().auxPasses == 1);
        return waste::counters().auxFragments.load() - before;
    };
    const uint64_t lambertAuthored = auxFragments(true, MaterialKind::Lambert);
    const uint64_t lambertPlain = auxFragments(false, MaterialKind::Lambert);
    const uint64_t standardAuthored = auxFragments(true, MaterialKind::Standard);
    const uint64_t standardPlain = auxFragments(false, MaterialKind::Standard);
    std::printf("aux routing: Lambert %llu authored vs %llu plain, Standard %llu vs %llu; aux fragments built\n",
                static_cast<unsigned long long>(lambertAuthored), static_cast<unsigned long long>(lambertPlain),
                static_cast<unsigned long long>(standardAuthored), static_cast<unsigned long long>(standardPlain));
    CHECK(lambertAuthored == 0 && lambertPlain == 0);
    CHECK(standardAuthored == 1 && standardPlain == 0);
}

void auxTargetsOnePass() { auxTargets(false, 0, 1); }
// Dawn's render pass route (no dynamic rendering: Dawn forces it off on Intel Gen9 and older) keeps 9 clear values for a
// pass, and a 4x pass with five resolved colours writes 11: it overwrote its own attachment count and the driver crashed.
// On such a device the scene pass holds four colours at most at 4x, and the post targets take their own pass.
void auxTargetsWithoutDynamicRendering() {
#if defined(MYSTRAL_WEBGPU_DAWN)
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    WGPUAdapter adapter = nullptr;  // an adapter gives one device, and the context took it
    WGPURequestAdapterCallbackInfo adapterCallback{};
    adapterCallback.mode = WGPUCallbackMode_AllowProcessEvents;
    adapterCallback.userdata1 = &adapter;
    adapterCallback.callback = [](WGPURequestAdapterStatus, WGPUAdapter a, WGPUStringView, void* user, void*) {
        *static_cast<WGPUAdapter*>(user) = a;
    };
    wgpuInstanceRequestAdapter(context.getInstance(), nullptr, adapterCallback);
    wgpuInstanceProcessEvents(context.getInstance());
    CHECK(adapter != nullptr);
    if (!adapter) return;
    WGPULimits limits{};
    wgpuAdapterGetLimits(adapter, &limits);
    const char* const off = "vulkan_use_dynamic_rendering";
    WGPUDawnTogglesDescriptor toggles{};
    toggles.chain.sType = WGPUSType_DawnTogglesDescriptor;
    toggles.disabledToggleCount = 1;
    toggles.disabledToggles = &off;
    WGPUDeviceDescriptor descriptor{};
    descriptor.nextInChain = &toggles.chain;
    descriptor.requiredLimits = &limits;
    WGPUDevice device = nullptr;
    WGPURequestDeviceCallbackInfo callback{};
    callback.mode = WGPUCallbackMode_AllowProcessEvents;
    callback.userdata1 = &device;
    callback.callback = [](WGPURequestDeviceStatus, WGPUDevice d, WGPUStringView, void* user, void*) {
        *static_cast<WGPUDevice*>(user) = d;
    };
    wgpuAdapterRequestDevice(adapter, &descriptor, callback);
    wgpuInstanceProcessEvents(context.getInstance());
    CHECK(device != nullptr);
    if (!device) return;
    WGPUQueue queue = wgpuDeviceGetQueue(device);
    const auto auxPasses = [&](uint32_t samples) {
        EventQueue events;
        Renderer renderer(context.getInstance(), device, queue, events);
        renderer.setSize(16, 16);
        renderer.setSampleCount(samples);
        namespace g = shader::graph;
        const auto lane = [](const char* name) { return g::swizzle(g::texture(name, g::uv()), "x"); };
        renderer.setPostGraph(g::bloom(g::vec4({lane("normal"), lane("metalness"), lane("albedo"), lane("emissive")}), 0, 0, 0));
        const auto geometry = plane(4, 4);
        const float facing[12] = {0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1};
        geometry->normals.resize(12);
        geometry->normals.write(0, facing, sizeof facing);
        shader::StandardMaterial material;
        DrawItem item;
        item.key = item.id = 1;
        item.kind = MaterialKind::Standard;
        item.positions = &geometry->positions; item.normals = &geometry->normals; item.indices = &geometry->indices;
        item.material = &material;
        item.matrixWorld = {1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1};
        for (int frame = 0; frame < 3; ++frame)
            renderer.render(std::span<const DrawItem>(&item, 1), camera(1), LightState{}, {0,0,0,0});
        CHECK(renderer.deviceLimits().maxColorAttachmentBytesPerSample >= 34);  // else the bytes limit answers, not Dawn's
        return renderer.lastFrame().auxPasses;
    };
    const uint32_t single = auxPasses(1), multisampled = auxPasses(4);
    std::printf("without dynamic rendering: %u aux pass(es) at 1x, %u at 4x\n", single, multisampled);
    CHECK(single == 0);
    CHECK(multisampled == 1);
    wgpuQueueRelease(queue);
    wgpuDeviceRelease(device);
    wgpuAdapterRelease(adapter);
#endif
}
void auxTargetsAlphaTested() {
    auxTargets(false, 0.5f, 1);
    auxTargets(false, 0.5f, 0.4f);
    auxTargets(true, 0.5f, 1);
    auxTargets(true, 0.5f, 0.4f);
    // At 4x the pass tests LessEqual with a bias, so only the fragment's own discard keeps the cut clear.
    auxTargets(true, 0.5f, 0.4f, 4);
    auxTargets(false, 0.5f, 0.4f, 4);
    auxTargets(true, 0, 0, 4, true);  // an alpha-hashed draw at opacity 0 hashes every pixel away, at 4x too
}

void coalesceDirtyRangesTest() {
    std::vector<std::pair<uint64_t, uint64_t>> ranges;
    for (uint64_t i = 0; i < 40; ++i) ranges.emplace_back(i * 512, 256);
    ranges.emplace_back(4ull * 1024 * 1024, 256);
    std::vector<uint64_t> scratch;
    Renderer::coalesceDirtyRanges(ranges, 32, scratch);
    CHECK(ranges.size() <= 32);
    uint64_t totalBytes = 0;
    for (const auto& [offset, length] : ranges) totalBytes += length;
    CHECK(totalBytes < 64ull * 1024);
    CHECK(ranges.front().first == 0);
    CHECK(ranges.back().first == 4ull * 1024 * 1024 && ranges.back().second == 256);

    // Dense dirtiness (>50% of span) still collapses cleanly into one write.
    ranges.clear();
    for (uint64_t i = 0; i < 40; ++i) ranges.emplace_back(i * 512, 384);
    Renderer::coalesceDirtyRanges(ranges, 32, scratch);
    CHECK(ranges.size() == 1 && ranges[0].first == 0 && ranges[0].second == 39 * 512 + 384);
}

void mainInstanceFrustumCull() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;

    const auto quad = plane(1, 1);
    constexpr uint32_t kCount = 200;
    BufferStore matrices(Scalar::F32, kCount * 16);
    BufferStore tint(Scalar::F32, kCount * 3);
    std::vector<float> matData(kCount * 16, 0.0f);
    std::vector<float> tintData(kCount * 3, 0.0f);
    // 0..99 sit in front of camera (0, 0, 4) looking -Z, placed far-to-near (z = -20 .. -1 and 0)
    // so the nearest center instance (i = 99 at z = 0) draws red/blue cleanly with front-to-back order too.
    // 100..199 sit well behind camera (z = +10 .. +109) and must be culled in main pass while staying in shadow pass.
    for (uint32_t i = 0; i < kCount; ++i) {
        float* m = matData.data() + std::size_t(i) * 16;
        m[0] = m[5] = m[10] = m[15] = 1.0f;
        if (i < 100) {
            const float z = -20.0f + 0.2f * float(i);  // i=99 -> z=-0.2 (nearest), i=0 -> z=-20.0 (farthest)
            m[12] = 0.0f;
            m[13] = 0.0f;
            m[14] = z;
            tintData[i * 3 + 0] = i == 99 ? 1.0f : 0.0f;
            tintData[i * 3 + 1] = i == 99 ? 0.25f : 0.8f;
            tintData[i * 3 + 2] = i == 99 ? 0.1f : 0.9f;
        } else {
            m[12] = 0.0f;
            m[13] = 0.0f;
            m[14] = 10.0f + float(i - 100);
            tintData[i * 3 + 0] = 0.0f;
            tintData[i * 3 + 1] = 1.0f;
            tintData[i * 3 + 2] = 0.0f;
        }
    }
    matrices.write(0, matData.data(), matData.size() * sizeof(float));
    tint.write(0, tintData.data(), tintData.size() * sizeof(float));

    shader::StandardMaterial mat;
    shader::MaterialNodes nodes;
    nodes.colorNode =
        shader::graph::vec4({shader::graph::attribute("instanceTint", shader::Type::vec(3)), shader::graph::float_(1)});
    std::vector<DrawItem::CustomAttribute> attrs{{"instanceTint", &tint, true}};

    DrawItem item;
    item.key = item.id = 42;
    item.kind = MaterialKind::Basic;
    item.positions = &quad->positions;
    item.indices = &quad->indices;
    item.material = &mat;
    item.nodes = &nodes;
    item.attributes = &attrs;
    item.instanceMatrices = &matrices;
    item.instanceCount = kCount;
    item.castShadow = true;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    item.geometryBox = Box3();
    item.geometryBox->min.set(-0.5, -0.5, -0.05);
    item.geometryBox->max.set(0.5, 0.5, 0.05);

    LightState lights;
    DirectLight sun = DirectLight::directional({0, 1, 0}, {1, 1, 1});
    DirectLight::Shadow shadow;
    shadow.width = shadow.height = 32;
    shadow.view = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -40, 1};
    shadow.projection = {0.01, 0, 0, 0, 0, 0.01, 0, 0, 0, 0, -0.005, 0, 0, 0, 0.5, 1};
    shadow.matrix = shadow.projection;
    sun.shadow = shadow;
    lights.direct.push_back(sun);

    const CameraState frontCam = camera(1);
    CameraState pastAllCam = frontCam;
    pastAllCam.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -50, 1};
    pastAllCam.matrixWorldInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 50, 1};

    // The output pass draws one fullscreen triangle in addition to the scene.
    constexpr uint64_t output = 1;
    // Baseline with TN_INSTANCE_CULL=0 renders all 200 instances in main and shadow passes.
    setenv("TN_INSTANCE_CULL", "0", 1);
    std::vector<uint8_t> baselinePx;
    {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.render({&item, 1}, frontCam, lights, {0, 0, 0, 1});
        CHECK(renderer.lastFrame().triangles == output + uint64_t{kCount} * 2);
        CHECK(renderer.lastFrame().shadowTriangles == uint64_t{kCount} * 2);
        baselinePx = read(renderer, events);
    }

    // Default (TN_INSTANCE_CULL enabled): behind-camera instances culled in main pass, preserved in shadow pass,
    // aligned perInstance custom attributes preserved, settled repeat frame copies 0 instances, 0-survivor view recovers cleanly.
    unsetenv("TN_INSTANCE_CULL");
    {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});

        renderer.render({&item, 1}, frontCam, lights, {0, 0, 0, 1});
        CHECK(renderer.lastFrame().triangles == output + 200);
        CHECK(renderer.lastFrame().shadowTriangles == uint64_t{kCount} * 2);
        CHECK(renderer.lastFrame().instanceCopies == 2);
        const std::vector<uint8_t> culledPx = read(renderer, events);
        CHECK(!culledPx.empty() && culledPx == baselinePx);

        renderer.render({&item, 1}, frontCam, lights, {0, 0, 0, 1});
        CHECK(renderer.lastFrame().triangles == output + 200);
        CHECK(renderer.lastFrame().instanceCopies == 0);

        // The draw that uploads a written set also empties its update ranges.
        matrices.mergeUpdateRange(0, 16);
        matrices.needsUpdate();
        renderer.render({&item, 1}, frontCam, lights, {0, 0, 0, 1});
        CHECK(matrices.updateRanges().empty());

        // Moving through a batch changes its visible prefix, not its GPU allocation.
        CameraState midway = frontCam;
        midway.matrixWorld[14] = -10;
        midway.matrixWorldInverse[14] = 10;
        const auto before = renderer.geometry().stats().bytesUploaded;
        renderer.render({&item, 1}, midway, lights, {0, 0, 0, 1});
        const auto visible = (renderer.lastFrame().triangles - output) / 2;
        CHECK(visible > 0 && visible < 100);
        CHECK(renderer.geometry().stats().bytesUploaded - before == visible * 3 * sizeof(float));

        lights.direct[0].shadow->view[12] += 0.1;  // Redraw the cached shadow for this assertion.
        renderer.render({&item, 1}, pastAllCam, lights, {0, 0, 0, 1});
        CHECK(renderer.lastFrame().triangles == output);
        CHECK(renderer.lastFrame().shadowTriangles == uint64_t{kCount} * 2);

        renderer.render({&item, 1}, frontCam, lights, {0, 0, 0, 1});
        CHECK(renderer.lastFrame().triangles == output + 200);
        const std::vector<uint8_t> recoveredPx = read(renderer, events);
        CHECK(recoveredPx == baselinePx);
    }
}

// PRD-913 Phase 1: size the per-draw work a frame repeats without needing it. A steady frame still copies every draw's
// frame slab into its uniform slot, then compares the whole arena against the bytes the GPU holds and sends nothing, so
// the compare reads exactly the arena; a camera turn moves every slot, so the copy runs again and the compare reads at
// least the arena; a moved instance makes the storage scan read the page it wrote. Each frame fails on the counter it
// owns, so a path that came back or went away shows here and not as a pixel difference.
void uniformScanCounters() {
    struct SharedViewGuard {
        std::optional<std::string> prior;
        std::optional<std::string> priorPersistent;
        explicit SharedViewGuard(const char* value) {
            if (const char* current = std::getenv("TN_SHARED_VIEW_UNIFORM")) prior = current;
            if (const char* current = std::getenv("TN_PERSISTENT_GPU_SCENE")) priorPersistent = current;
            setenv("TN_SHARED_VIEW_UNIFORM", value, 1);
            setenv("TN_PERSISTENT_GPU_SCENE", value, 1);
        }
        ~SharedViewGuard() {
            if (prior) setenv("TN_SHARED_VIEW_UNIFORM", prior->c_str(), 1);
            else unsetenv("TN_SHARED_VIEW_UNIFORM");
            if (priorPersistent) setenv("TN_PERSISTENT_GPU_SCENE", priorPersistent->c_str(), 1);
            else unsetenv("TN_PERSISTENT_GPU_SCENE");
        }
    } guard("0");
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;

    struct Scan {
        uint64_t slabCopyBytes, slabCopyMicros, memcmpBytes, memcmpMicros, storageBytes, storageMicros;
    };
    const auto sample = [] {
        const auto& c = waste::counters();
        return Scan{c.uniformSlabCopyBytes.load(),  c.uniformSlabCopyMicros.load(),  c.uniformMemcmpBytes.load(),
                    c.uniformMemcmpMicros.load(),   c.storageSameBytesScanned.load(), c.storageSameBytesMicros.load()};
    };
    const auto since = [](const Scan& before, const Scan& after) {
        return Scan{after.slabCopyBytes - before.slabCopyBytes, after.slabCopyMicros - before.slabCopyMicros,
                    after.memcmpBytes - before.memcmpBytes,     after.memcmpMicros - before.memcmpMicros,
                    after.storageBytes - before.storageBytes,   after.storageMicros - before.storageMicros};
    };

    constexpr uint32_t kInstances = 4;
    const auto ball = sphere(16, 8);
    shader::StandardMaterial paint;
    paint.color = {0.8f, 0.5f, 0.3f};
    BufferStore matrices(Scalar::F32, kInstances * 16);
    std::vector<float> instanceData(kInstances * 16, 0.0f);
    for (uint32_t i = 0; i < kInstances; ++i) {
        float* m = instanceData.data() + std::size_t(i) * 16;
        m[0] = m[5] = m[10] = 0.5f;
        m[15] = 1.0f;
        m[12] = -1.5f + float(i);  // four half-metre instances across the view, one store they all share
        m[14] = -0.5f;
    }
    matrices.write(0, instanceData.data(), instanceData.size() * sizeof(float));

    std::array<DrawItem, 2> items;
    for (DrawItem& item : items) {
        item.kind = MaterialKind::Standard;
        item.positions = &ball->positions;
        item.normals = &ball->normals;
        item.indices = &ball->indices;
        item.material = &paint;
    }
    items[0].key = items[0].id = 1;
    items[0].instanceMatrices = &matrices;
    items[0].instanceCount = kInstances;
    items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    items[0].geometryBox = Box3();
    items[0].geometryBox->min.set(-1, -1, -1);  // the unit ball each instance scales down
    items[0].geometryBox->max.set(1, 1, 1);
    items[1].key = items[1].id = 2;
    items[1].matrixWorld = {0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 2.5, 0, 0, 1};

    LightState lights;
    const DirectLight sun = DirectLight::directional({0, 1, 0}, {1, 1, 1});
    lights.direct.push_back(sun);

    // camera(1) at z = 4 turned by `yaw` about y: a turn moves every draw's view-dependent slot, a held camera none.
    const auto turned = [](double yaw) {
        CameraState c = camera(1);
        const double cs = std::cos(yaw), sn = std::sin(yaw);
        c.matrixWorld = {cs, 0, -sn, 0, 0, 1, 0, 0, sn, 0, cs, 0, 0, 0, 4, 1};
        c.matrixWorldInverse = {cs, 0, sn, 0, 0, 1, 0, 0, -sn, 0, cs, 0, 4 * sn, 0, -4 * cs, 1};
        return c;
    };
    const CameraState held = turned(0), turnedCam = turned(0.2);

    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(32, 32);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    const std::span<const DrawItem> scene(items.data(), items.size());
    for (int frame = 0; frame < 2; ++frame)  // programs, slots and the first uploads settle
        renderer.render(scene, held, lights, {0, 0, 0, 1});

    waste::setDebugEnabled(true);
    auto before = sample();
    renderer.render(scene, held, lights, {0, 0, 0, 1});
    const Scan steady = since(before, sample());
    const uint64_t steadyBytes = renderer.lastFrame().uniformBytes;

    before = sample();
    renderer.render(scene, turnedCam, lights, {0, 0, 0, 1});
    const Scan turn = since(before, sample());
    const uint64_t turnBytes = renderer.lastFrame().uniformBytes;

    instanceData[12] += 0.25f;  // instance 0 slid 25 cm: the page it lives in no longer matches the GPU's copy
    matrices.write(0, instanceData.data(), instanceData.size() * sizeof(float));
    matrices.needsUpdate();
    before = sample();
    renderer.render(scene, held, lights, {0, 0, 0, 1});
    const Scan movedInstance = since(before, sample());
    waste::setDebugEnabled(false);

    std::fprintf(stderr,
                 "TN_DEBUG uniform scan: steady %llu slab bytes in %llu us, %llu memcmp bytes in %llu us of %llu; turn "
                 "%llu slab bytes, %llu memcmp bytes of %llu; moved instance %llu storage bytes in %llu us\n",
                 (unsigned long long)steady.slabCopyBytes, (unsigned long long)steady.slabCopyMicros,
                 (unsigned long long)steady.memcmpBytes, (unsigned long long)steady.memcmpMicros,
                 (unsigned long long)steadyBytes, (unsigned long long)turn.slabCopyBytes,
                 (unsigned long long)turn.memcmpBytes, (unsigned long long)turnBytes,
                 (unsigned long long)movedInstance.storageBytes, (unsigned long long)movedInstance.storageMicros);
    CHECK(steady.slabCopyBytes > 0);  // every draw's slot is written from its program's slab, every frame
    CHECK(steadyBytes > 0);
    CHECK(steady.memcmpBytes == steadyBytes);  // one whole-arena pass found nothing to send
    CHECK(turn.slabCopyBytes > 0);
    CHECK(turnBytes > 0);
    CHECK(turn.memcmpBytes >= turnBytes / 2);  // early-exits once half the arena is dirty
    CHECK(movedInstance.storageBytes > 0);
}

// NodeMaterial.lightsNode sums the lights it lists wherever they live: a first-person rig keeps its key and fill
// outside the scene, so they light nothing else (three's LightsNode never asks for a parent). The left box carries the
// rig, the right box is lit by the scene; each must match a scene that holds only its own lights.
void lightsNodeOutsideTheScene() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized || !rendersPixels(context)) return;
    enum class Lights { Rig, SceneOnly, RigInScene };
    const auto draw = [&](Lights lights) {
        Scene scene;
        PerspectiveCamera camera(50, 1, 0.1, 100);
        camera.position.set(0, 0, 5);
        camera.updateProjectionMatrix();
        const auto sun = std::make_shared<DirectionalLight>(Color().setHex(0xff4020), 2.0);
        sun->position.set(-3, 1, 2);
        const auto sky = std::make_shared<HemisphereLight>(Color().setHex(0x2040ff), Color().setHex(0x102010), 0.6);
        const auto ambient = std::make_shared<AmbientLight>(Color().setHex(0x203020), 0.5);
        const auto key = std::make_shared<DirectionalLight>(Color().setHex(0x40ff60), 1.6);
        key->position.set(1, 2, 3);
        const auto fill = std::make_shared<HemisphereLight>(Color().setHex(0xffff80), Color().setHex(0x804020), 0.75);
        fill->position.set(0.5, 1, 0);
        const auto glow = std::make_shared<AmbientLight>(Color().setHex(0x401040), 0.7);
        for (Light* light : std::initializer_list<Light*>{key.get(), fill.get(), glow.get()}) light->updateMatrixWorld();
        if (lights == Lights::RigInScene) { scene.add(*key); scene.add(*fill); scene.add(*glow); }
        else { scene.add(*sun); scene.add(*sky); scene.add(*ambient); }
        const auto geometry = makeBoxGeometry();
        std::shared_ptr<Mesh> boxes[2];
        for (int i = 0; i < 2; ++i) {
            const auto material = std::make_shared<Material>(MaterialType::Standard);
            material->roughness = 0.4;
            boxes[i] = std::make_shared<Mesh>(geometry, material);
            boxes[i]->position.set(i ? 1 : -1, 0, 0);
            boxes[i]->rotation.set(0.5, 0.6, 0);
            scene.add(*boxes[i]);
        }
        if (lights == Lights::Rig) {
            auto rig = std::make_shared<g::NodeData>();
            rig->kind = g::Kind::Struct; rig->name = "lights";
            for (const std::shared_ptr<Light>& light : std::initializer_list<std::shared_ptr<Light>>{key, fill, glow}) {
                auto entry = std::make_shared<g::NodeData>();
                entry->object = light;
                rig->args.push_back(std::move(entry));
            }
            boxes[0]->material->nodes.lightsNode = rig;
        }
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(64, 64);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        RenderDatabase database;
        for (int frame = 0; frame < 3; ++frame) database.render(renderer, scene, camera);  // the settled frame too
        return read(renderer, events);
    };
    const auto half = [](const std::vector<uint8_t>& pixels, bool right) {
        std::vector<uint8_t> out;
        for (std::size_t y = 0; y < 64; ++y)
            out.insert(out.end(), pixels.begin() + (y * 64 + (right ? 32 : 0)) * 4, pixels.begin() + (y * 64 + (right ? 64 : 32)) * 4);
        return out;
    };
    const char* priorRaw = std::getenv("TN_SHARED_VIEW_UNIFORM");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    for (const char* shared : {"1", "0"}) {
        setenv("TN_SHARED_VIEW_UNIFORM", shared, 1);
        const auto rig = draw(Lights::Rig), sceneOnly = draw(Lights::SceneOnly), rigInScene = draw(Lights::RigInScene);
        CHECK(rig.size() == 64 * 64 * 4 && sceneOnly.size() == rig.size() && rigInScene.size() == rig.size());
        if (rig.size() != 64 * 64 * 4 || sceneOnly.size() != rig.size() || rigInScene.size() != rig.size()) break;
        CHECK(half(sceneOnly, false) != half(rigInScene, false));
        CHECK(half(rig, false) == half(rigInScene, false));  // the rig lights its own box
        CHECK(half(rig, true) == half(sceneOnly, true));     // and nothing else
    }
    if (prior) setenv("TN_SHARED_VIEW_UNIFORM", prior->c_str(), 1);
    else unsetenv("TN_SHARED_VIEW_UNIFORM");
}

// Two first-person parts with rigs of their own (a hand and a gun): when one is out of the picture for a while, the other
// keeps its program. A rig's light holds its place among the listed ones, and a program is keyed on the lights it reads.
void listedLightsKeepTheirPrograms() {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    camera.position.set(0, 0, 5);
    camera.updateProjectionMatrix();
    const auto sun = std::make_shared<DirectionalLight>(Color().setHex(0xff4020), 2.0);
    sun->position.set(-3, 1, 2);
    scene.add(*sun);
    const auto lamp = [](uint32_t color, double x) {
        auto light = std::make_shared<DirectionalLight>(Color().setHex(color), 1.6);
        light->position.set(x, 2, 3);
        light->updateMatrixWorld();
        return light;
    };
    const auto rig = [](std::initializer_list<std::shared_ptr<Light>> lights) {
        auto node = std::make_shared<g::NodeData>();
        node->kind = g::Kind::Struct; node->name = "lights";
        for (const auto& light : lights) {
            auto entry = std::make_shared<g::NodeData>();
            entry->object = light;
            node->args.push_back(std::move(entry));
        }
        return node;
    };
    // The keys come first and the shared fill last, so a key that leaves the list would move the fill.
    auto gunKey = lamp(0x40ff60, 1), handKey = lamp(0x4060ff, -1);
    const auto fill = lamp(0xffff80, 0);
    const auto geometry = makeBoxGeometry();
    std::shared_ptr<Mesh> parts[2];
    for (int i = 0; i < 2; ++i) {
        const auto material = std::make_shared<Material>(MaterialType::Standard);
        material->roughness = 0.4;
        material->nodes.lightsNode = i ? rig({handKey, fill}) : rig({gunKey, fill});
        parts[i] = std::make_shared<Mesh>(geometry, material);
        parts[i]->position.set(i ? 1 : -1, 0, 0);
        scene.add(*parts[i]);
    }
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(64, 64);
    renderer.setOutput(OutputState{std::nullopt, 1, false});
    RenderDatabase database;
    const auto draw = [&](bool gun, bool hand) {
        parts[0]->setVisible(gun);
        parts[1]->setVisible(hand);
        for (int frame = 0; frame < 2; ++frame) database.render(renderer, scene, camera);
        return read(renderer, events);
    };
    const auto half = [](const std::vector<uint8_t>& pixels, bool right) {
        std::vector<uint8_t> out;
        for (std::size_t y = 0; y < 64; ++y)
            out.insert(out.end(), pixels.begin() + (y * 64 + (right ? 32 : 0)) * 4, pixels.begin() + (y * 64 + (right ? 64 : 32)) * 4);
        return out;
    };
    // A start compiles the parts one by one, each in a database of its own: the first picture finds those programs.
    parts[0]->setVisible(false);
    RenderDatabase{}.render(renderer, scene, camera);
    const std::size_t started = renderer.programCount();
    const auto both = draw(true, true);
    const std::size_t programs = renderer.programCount();
    CHECK(programs == started + 1);  // the gun's alone
    const auto gun = draw(true, false), hand = draw(false, true), again = draw(true, true);
    CHECK(renderer.programCount() == programs);  // nothing new to compile
    if (rendersPixels(context)) {
        CHECK(half(gun, false) == half(both, false));
        CHECK(half(hand, true) == half(both, true));
        CHECK(again == both);
    }
    // A rig that is thrown away gives its place to the next one, so a game that makes rigs for ever adds no lights.
    for (int swap = 0; swap < 4; ++swap) {
        parts[0]->material->nodes.lightsNode.reset();
        gunKey = lamp(0x40ff60, 1);
        parts[0]->material->nodes.lightsNode = rig({gunKey, fill});
        parts[0]->material->needsUpdate();
        const auto next = draw(true, true);
        if (rendersPixels(context)) CHECK(next == both);
    }
    LightState lights;
    database.prepare(scene, camera, lights);
    CHECK(lights.sceneDirect == 1 && lights.direct.size() == 4);  // the sun, two keys and the fill
}

// PRD-913 Phase 2: the frame-constant half of every draw's uniform block (camera, projection, lights, shadow
// matrices, hemisphere) moves out of the per-draw arena into one record per view, written once and bound for the
// pass. A camera turn is where that pays: the legacy path re-copies every draw's frame slab and re-uploads the whole
// arena, the shared path copies no slab and uploads one view record, for the same pixels. `TN_SHARED_VIEW_UNIFORM=0`
// restores the legacy blocks by name and says so in diagnostics.
void sharedViewUniforms() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;

    Scene scene;
    PerspectiveCamera camera(50, 1, 0.1, 100);
    auto sun = std::make_shared<DirectionalLight>(Color().setHex(0xfff2e0), 2.4);
    sun->position.set(3, 6, 5);
    sun->setCastShadow(true);
    scene.add(*sun);
    auto lamp = std::make_shared<PointLight>(Color().setHex(0xffd0a0), 12, 0, 2);
    lamp->position.set(-2.5, 1.5, 3);
    scene.add(*lamp);
    auto sky = std::make_shared<HemisphereLight>(Color().setHex(0xb0c4de), Color().setHex(0x302820), 0.7);
    scene.add(*sky);
    const auto geometry = makeBoxGeometry();
    for (int i = 0; i < 10; ++i) {  // ten distinct materials: ten uniform slots, every one a camera turn dirties
        auto material = std::make_shared<Material>(MaterialType::Standard);
        material->color.setHex(0x335577 + 0x070500 * uint32_t(i));
        material->roughness = 0.1 + 0.09 * i;
        auto mesh = std::make_shared<Mesh>(geometry, material);
        mesh->position.set(-3.6 + 0.8 * i, 0.4 * ((i % 3) - 1), -1.2 + 0.6 * (i / 4));
        mesh->rotation.set(0.2 * i, 0.15 * i, 0.1 * i);
        mesh->setCastShadow(true);
        mesh->setReceiveShadow(true);
        scene.add(*mesh);
    }

    const auto look = [&](double x, double y) {  // a moved camera: every view-dependent field of the frame moves
        camera.position.set(x, y, 12);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
    };

    const char* priorRaw = std::getenv("TN_SHARED_VIEW_UNIFORM");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_SHARED_VIEW_UNIFORM", prior->c_str(), 1);
            else unsetenv("TN_SHARED_VIEW_UNIFORM");
        }
    } restore{prior};

    struct Arm {
        uint64_t slabBytes = 0, uploadBytes = 0, firstFrameUniformBytes = 0, frameUniformBytes = 0;
        std::vector<uint8_t> pixels;
        std::vector<std::string> diagnostics;
    };
    // `flag` unset is the default shared view; "0" is the named legacy override.
    const auto measure = [&](const char* flag) {
        if (flag) setenv("TN_SHARED_VIEW_UNIFORM", flag, 1);
        else unsetenv("TN_SHARED_VIEW_UNIFORM");
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(96, 96);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        RenderDatabase database;
        database.shadowMapEnabled = true;
        look(0, 0);
        uint64_t firstUniformBytes = 0;
        for (int frame = 0; frame < 4; ++frame) {  // programs, slots and the first uploads settle
            database.render(renderer, scene, camera);
            if (frame == 0) firstUniformBytes = renderer.lastFrame().uniformBytes;
            renderer.poll();
            events.drain();
        }
        waste::setDebugEnabled(true);
        const uint64_t slabBefore = waste::counters().uniformSlabCopyBytes.load();
        const uint64_t uploadBefore = renderer.gpu().queueWriteBytes();
        look(0.8, 0.3);
        database.render(renderer, scene, camera);
        Arm arm;
        arm.slabBytes = waste::counters().uniformSlabCopyBytes.load() - slabBefore;
        arm.uploadBytes = renderer.gpu().queueWriteBytes() - uploadBefore;
        arm.firstFrameUniformBytes = firstUniformBytes;
        arm.frameUniformBytes = renderer.lastFrame().uniformBytes;
        arm.pixels = read(renderer, events);
        waste::setDebugEnabled(false);
        arm.diagnostics = renderer.diagnostics();
        return arm;
    };

    const Arm shared = measure(nullptr);
    const Arm legacy = measure("0");

    std::fprintf(stderr,
                 "TN_DEBUG shared view uniforms: default %llu slab bytes, %llu uploaded, %llu/%llu arena; legacy %llu slab "
                 "bytes, %llu uploaded, %llu/%llu arena\n",
                 (unsigned long long)shared.slabBytes, (unsigned long long)shared.uploadBytes,
                 (unsigned long long)shared.firstFrameUniformBytes, (unsigned long long)shared.frameUniformBytes,
                 (unsigned long long)legacy.slabBytes, (unsigned long long)legacy.uploadBytes,
                 (unsigned long long)legacy.firstFrameUniformBytes, (unsigned long long)legacy.frameUniformBytes);
    CHECK(shared.slabBytes == 0);  // a turn writes the view record once, never a draw's block
    CHECK(legacy.slabBytes > 0);   // the override restores one slab copy per draw
    CHECK(shared.firstFrameUniformBytes < legacy.firstFrameUniformBytes);
    CHECK(shared.uploadBytes * 4 <= legacy.uploadBytes);
    bool reported = false;
    for (const std::string& note : legacy.diagnostics)
        if (note.find("TN_SHARED_VIEW_UNIFORM=0") != std::string::npos) reported = true;
    CHECK(reported);  // the override is reported, never silent
    // Same picture: the shared record carries the same bytes, they just stop riding in every draw's block.
    CHECK(shared.pixels.size() == 96 * 96 * 4 && legacy.pixels.size() == shared.pixels.size());
    int worst = 0;
    for (std::size_t i = 0; i < shared.pixels.size() && shared.pixels.size() == legacy.pixels.size(); ++i)
        worst = std::max(worst, std::abs(int(shared.pixels[i]) - int(legacy.pixels[i])));
    CHECK(worst <= 2);
}

// PRD-914 Phase 1: an opaque draw whose model matrix, skinning, position node and instance revision are unchanged
// since the previous frame takes fillVelocity()'s camera reprojection instead of redrawing into the velocity target.
// Static meshes therefore emit no velocity draw and movers keep their own velocity, and TN_STATIC_VELOCITY=1 restores
// the static draws and reports the override by name. A temporal effect replaces multisampling, so both requested
// sample counts draw the scene through the same single-sampled velocity path.
void traaDynamicOnlyVelocity() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    const std::size_t vertices = ball->positions.count() / 3;
    BufferStore skinIndices(Scalar::U16, vertices * 4), skinWeights(Scalar::F32, vertices * 4);
    const std::vector<uint16_t> zero(vertices * 4, 0);
    std::vector<float> weights(vertices * 4, 0);
    for (std::size_t i = 0; i < vertices; ++i) weights[i * 4] = 1;
    skinIndices.write(0, zero.data(), zero.size() * sizeof(uint16_t));
    skinWeights.write(0, weights.data(), weights.size() * sizeof(float));
    shader::StandardMaterial material;
    const float identity[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const char* priorRaw = std::getenv("TN_STATIC_VELOCITY");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_STATIC_VELOCITY", prior->c_str(), 1);
            else unsetenv("TN_STATIC_VELOCITY");
        }
    } restore{prior};
    const auto directory = std::filesystem::current_path() /
        ("traa-dynamic-only-velocity-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    constexpr uint32_t width = 32, height = 24;
    const auto readVelocity = [&](const std::filesystem::path& folder, int frame) {
        std::ifstream file(folder / ("frame-" + std::to_string(frame) + "-velocity.bin"), std::ios::binary);
        CHECK(file.good());
        std::vector<float> texels(size_t{width} * height * 4);
        file.read(reinterpret_cast<char*>(texels.data()), std::streamsize(texels.size() * sizeof(float)));
        return texels;
    };
    BufferStore staticMatrices(Scalar::F32, 16);
    staticMatrices.write(0, identity, sizeof identity);
    // One rigid and one instanced sphere that never move, under a camera sliding 0.02 along x per frame.
    const auto staticArm = [&](uint32_t samples, const std::string& label, bool forceStatic) {
        if (forceStatic) setenv("TN_STATIC_VELOCITY", "1", 1);
        else unsetenv("TN_STATIC_VELOCITY");
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{});
        renderer.setSampleCount(samples);
        renderer.setTraa(TraaOptions{});
        auto* pass = renderer.traaDebugPass();
        pass->enableDebugDump(6, 6);
        DrawItem items[2];
        for (int i = 0; i < 2; ++i) {
            items[i].key = items[i].id = uint64_t(i + 1);
            items[i].kind = MaterialKind::Basic;
            items[i].positions = &ball->positions; items[i].indices = &ball->indices; items[i].material = &material;
        }
        items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.9, 0, 0, 1};
        items[1].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.9, 0, 0, 1};
        items[1].instanceMatrices = &staticMatrices; items[1].instanceCount = 1;
        const auto folder = directory / (label + (forceStatic ? "-static-only-forced" : "-static-only-default"));
        bool reported = false;
        for (int frame = 0; frame <= 6; ++frame) {
            renderer.render(std::span<const DrawItem>(items, 2), slidingCamera(double(width) / height, frame),
                            LightState{}, {0, 0, 0, 1});
            if (forceStatic) {
                CHECK(renderer.lastFrame().velocityDraws == 2);
                for (const auto& note : renderer.diagnostics())
                    reported = reported || note.rfind("TN_STATIC_VELOCITY=1", 0) == 0;
            } else if (frame >= 1) {
                CHECK(renderer.lastFrame().velocityDraws == 0);
            }
            tn::fixture::finishTraaDump(*pass, context.getInstance(), folder);
        }
        if (forceStatic) CHECK(reported);
        return readVelocity(folder, 6);
    };
    // Two static spheres and three movers: a rigid sphere, a skinned sphere and an instanced sphere, each sliding 0.02
    // along x per frame under a still camera.
    const auto mixedArm = [&](uint32_t samples, const std::string& label, bool forceStatic) {
        if (forceStatic) setenv("TN_STATIC_VELOCITY", "1", 1);
        else unsetenv("TN_STATIC_VELOCITY");
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{});
        renderer.setSampleCount(samples);
        renderer.setTraa(TraaOptions{});
        auto* pass = renderer.traaDebugPass();
        pass->enableDebugDump(20, 20);
        BufferStore movingMatrices(Scalar::F32, 16);
        std::vector<float> bones(identity, identity + 16);
        std::vector<DrawItem> items(5);
        for (int i = 0; i < 5; ++i) {
            items[i].key = items[i].id = uint64_t(i + 1);
            items[i].kind = MaterialKind::Basic;
            items[i].positions = &ball->positions; items[i].indices = &ball->indices; items[i].material = &material;
        }
        items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1.4, 0.5, 0, 1};
        items[1].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1.4, 0.5, 0, 1};
        items[1].instanceMatrices = &staticMatrices; items[1].instanceCount = 1;
        items[2].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.4, 0, 1};
        items[3].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0.5, -0.4, 0, 1};
        items[3].skinIndices = &skinIndices; items[3].skinWeights = &skinWeights; items[3].boneMatrices = &bones;
        items[3].bindMatrix = items[3].bindMatrixInverse = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        items[4].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -0.5, -0.4, 0, 1};
        items[4].instanceMatrices = &movingMatrices; items[4].instanceCount = 1;
        const auto folder = directory / (label + (forceStatic ? "-mixed-forced" : "-mixed-default"));
        std::array<float, 16> moving = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        bool reported = false;
        for (int frame = 0; frame <= 20; ++frame) {
            const float offset = 0.02f * float(frame);
            items[2].matrixWorld[12] = offset;
            bones[12] = offset;
            moving[12] = offset;
            movingMatrices.write(0, moving.data(), moving.size() * sizeof(float));
            renderer.render(items, slidingCamera(double(width) / height, 0), LightState{}, {0, 0, 0, 1});
            if (frame == 20) {
                CHECK(renderer.lastFrame().velocityDraws == (forceStatic ? 5u : 3u));
                for (const auto& note : renderer.diagnostics())
                    reported = reported || note.rfind("TN_STATIC_VELOCITY=1", 0) == 0;
            }
            tn::fixture::finishTraaDump(*pass, context.getInstance(), folder);
        }
        if (forceStatic) CHECK(reported);
        return readVelocity(folder, 20);
    };
    for (const uint32_t samples : {1u, 4u}) {
        const std::string label = "samples-" + std::to_string(samples);
        const auto staticDefault = staticArm(samples, label, false);
        const auto staticForced = staticArm(samples, label, true);
        for (size_t texel = 0; texel < size_t{width} * height; ++texel) {
            CHECK(staticDefault[texel * 4 + 2] == 1.0f && staticDefault[texel * 4 + 3] == 1.0f);
            CHECK(std::abs(staticDefault[texel * 4] - staticForced[texel * 4]) < 1e-4f);
            CHECK(std::abs(staticDefault[texel * 4 + 1] - staticForced[texel * 4 + 1]) < 1e-4f);
        }
        const auto mixedDefault = mixedArm(samples, label, false);
        const auto mixedForced = mixedArm(samples, label, true);
        size_t moving = 0;
        for (size_t texel = 0; texel < size_t{width} * height; ++texel) {
            const float x = mixedDefault[texel * 4], y = mixedDefault[texel * 4 + 1];
            const float z = mixedDefault[texel * 4 + 2], w = mixedDefault[texel * 4 + 3];
            if (std::abs(x) > 0.004f || std::abs(y) > 0.004f || z == 3.0f) ++moving;
            CHECK(w == 1.0f && mixedForced[texel * 4 + 3] == 1.0f);
            CHECK(z == 1.0f || z == 3.0f);
            CHECK(mixedForced[texel * 4 + 2] == z);
            CHECK(std::abs(x - mixedForced[texel * 4]) <= 1e-3f);
            CHECK(std::abs(y - mixedForced[texel * 4 + 1]) <= 1e-3f);
        }
        CHECK(moving > 10);
    }
    std::filesystem::remove_all(directory);
}
// PRD-914: a draw's deformation record is kept across frames instead of rebuilt every frame, so a steady frame
// allocates nothing per draw and its velocity still matches the TN_STATIC_VELOCITY=1 path. A compile between frames
// must change no submitted state, and a mover's matrix or an instanced store's write must still redraw velocity on
// the frame it changes.
void traaStaticZeroChurn() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const auto ball = sphere(32, 16);
    shader::StandardMaterial material;
    const float identity[16] = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    const char* priorRaw = std::getenv("TN_STATIC_VELOCITY");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_STATIC_VELOCITY", prior->c_str(), 1);
            else unsetenv("TN_STATIC_VELOCITY");
        }
    } restore{prior};
    const auto directory = std::filesystem::current_path() /
        ("traa-static-zero-churn-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    constexpr uint32_t width = 32, height = 24;
    constexpr int lastFrame = 6;  // frame 0 seeds the history; frames 2..6 are the steady ones the dump covers
    const auto readVelocity = [&](const std::filesystem::path& folder, int frame) {
        std::ifstream file(folder / ("frame-" + std::to_string(frame) + "-velocity.bin"), std::ios::binary);
        CHECK(file.good());
        std::vector<float> texels(size_t{width} * height * 4);
        file.read(reinterpret_cast<char*>(texels.data()), std::streamsize(texels.size() * sizeof(float)));
        return texels;
    };
    // A rigid sphere and an instanced sphere that never move, and a rigid sphere sliding 0.02 along x per frame, all
    // under a still camera. The instance store is rewritten once, on frame 4.
    struct Arm {
        std::array<uint32_t, lastFrame + 1> draws{};
        std::array<std::vector<float>, lastFrame - 1> velocity;
    };
    const auto arm = [&](bool forceStatic) {
        if (forceStatic) setenv("TN_STATIC_VELOCITY", "1", 1);
        else unsetenv("TN_STATIC_VELOCITY");
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{});
        renderer.setSampleCount(1);
        renderer.setTraa(TraaOptions{});
        auto* pass = renderer.traaDebugPass();
        pass->enableDebugDump(2, lastFrame);
        BufferStore instanced(Scalar::F32, 16);
        instanced.write(0, identity, sizeof identity);
        std::vector<DrawItem> items(3);
        for (int i = 0; i < 3; ++i) {
            items[i].key = items[i].id = uint64_t(i + 1);
            items[i].kind = MaterialKind::Basic;
            items[i].positions = &ball->positions; items[i].indices = &ball->indices; items[i].material = &material;
        }
        items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -1.1, 0.4, 0, 1};
        items[1].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.4, 0, 1};
        items[1].instanceMatrices = &instanced; items[1].instanceCount = 1;
        items[2].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1.1, 0.4, 0, 1};
        const auto folder = directory / (forceStatic ? "forced" : "default");
        const auto view = slidingCamera(double(width) / height, 1);
        Arm result;
        for (int frame = 0; frame <= lastFrame; ++frame) {
            items[2].matrixWorld[12] = 1.1 + 0.02 * frame;
            if (frame == 4) {
                const std::array<float, 16> moved = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0.12f, 0, 1};
                instanced.write(0, moved.data(), moved.size() * sizeof(float));
            }
            // Preparation between submitted frames: it must neither draw velocity nor disturb a kept record.
            if (frame == 2 && !forceStatic) renderer.compileAsync(items, view, LightState{});
            renderer.render(items, view, LightState{}, {0, 0, 0, 1});
            result.draws[size_t(frame)] = renderer.lastFrame().velocityDraws;
            tn::fixture::finishTraaDump(*pass, context.getInstance(), folder);
            if (frame >= 2) result.velocity[size_t(frame - 2)] = readVelocity(folder, frame);
        }
        return result;
    };
    const auto steady = arm(false);
    const auto forced = arm(true);
    // No frame redraws a static draw: the seed frame reuses the camera reprojection for the rigid one and waits one
    // frame for the instanced one's previous storage, and every later frame keeps the records it already holds.
    CHECK(steady.draws[0] == 1);
    for (int frame = 1; frame <= lastFrame; ++frame) {
        // The mover always, plus the draw whose instance store the write moved on its own frame.
        CHECK(steady.draws[size_t(frame)] == (frame == 4 ? 2u : 1u));
        CHECK(forced.draws[size_t(frame)] == 3);
    }
    std::size_t moving = 0;
    for (std::size_t i = 0; i < steady.velocity.size(); ++i) {
        const auto& texels = steady.velocity[i];
        const auto& reference = forced.velocity[i];
        CHECK(texels.size() == reference.size() && texels.size() == size_t{width} * height * 4);
        if (texels.size() != reference.size()) break;
        for (std::size_t texel = 0; texel < size_t{width} * height; ++texel) {
            CHECK(std::abs(texels[texel * 4] - reference[texel * 4]) <= 1e-3f);
            CHECK(std::abs(texels[texel * 4 + 1] - reference[texel * 4 + 1]) <= 1e-3f);
            if (i + 2 == std::size_t(lastFrame) && (std::abs(texels[texel * 4]) > 0.004f || std::abs(texels[texel * 4 + 1]) > 0.004f)) ++moving;
        }
    }
    CHECK(moving > 10);  // the mover's own velocity is drawn, not the camera's
    std::filesystem::remove_all(directory);
}
// PRD-914: at sampleCount 1 one unified base pass writes the scene colour and every post target the graph reads,
// named targets and custom slots alike, instead of a second aux pass over the same draws. The named fallback
// (TN_UNIFIED_AUX_MRT=0) must produce the same pixels on every target, and a draw that writes no surface (an unlit
// Basic patch) must keep the named targets clear while its colour still draws.
void unifiedBasepassMrt() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const char* priorRaw = std::getenv("TN_UNIFIED_AUX_MRT");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_UNIFIED_AUX_MRT", prior->c_str(), 1);
            else unsetenv("TN_UNIFIED_AUX_MRT");
        }
    } restore{prior};

    constexpr uint32_t width = 32, height = 32;
    namespace g = shader::graph;
    const auto lane = [](const char* name) { return g::swizzle(g::texture(name, g::uv()), "x"); };
    // Reads all five named targets plus one custom MRT slot: 5 + 1 fits beside `color` in the eight attachments.
    const auto sources = g::vec4({g::add(lane("normal"), lane("metalness")), g::add(lane("roughness"), lane("albedo")),
                                  g::add(lane("emissive"), lane("indirectDiffuse")), lane("customSlot")});

    const auto big = plane(2, 2), small = plane(1.6, 1.6);
    const float facing[12] = {0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1};
    big->normals.resize(12);
    big->normals.write(0, facing, sizeof facing);
    small->normals.resize(12);
    small->normals.write(0, facing, sizeof facing);

    shader::StandardMaterial litMaterial;
    litMaterial.color = {0.25f, 0.5f, 1};
    litMaterial.metalness = 1; litMaterial.roughness = 0.5f;
    litMaterial.emissive = {1, 0.5f, 0}; litMaterial.emissiveIntensity = 4;
    shader::StandardMaterial cutMaterial = litMaterial;
    cutMaterial.alphaTest = 0.5f; cutMaterial.opacity = 0.4f;
    shader::StandardMaterial basicMaterial;
    basicMaterial.color = {1, 0, 0};
    shader::StandardMaterial blendMaterial = litMaterial;
    blendMaterial.opacity = 0.5f;

    shader::MaterialNodes litNodes;
    litNodes.normalNode = g::vec3({g::float_(0), g::float_(1), g::float_(1)});
    litNodes.mrt = {{"customSlot", g::vec4({g::float_(0.5), g::float_(0.75), g::float_(1), g::float_(1)})}};
    std::array<DrawItem, 4> items;
    items[0].key = items[0].id = 1;
    items[0].kind = MaterialKind::Standard;
    items[0].positions = &big->positions; items[0].normals = &big->normals; items[0].indices = &big->indices;
    items[0].material = &litMaterial;
    items[0].nodes = &litNodes;
    items[0].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    items[1].key = items[1].id = 2;
    items[1].kind = MaterialKind::Standard;
    items[1].positions = &small->positions; items[1].normals = &small->normals; items[1].indices = &small->indices;
    items[1].material = &cutMaterial;
    items[1].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, -3, -3, 1};
    items[2].key = items[2].id = 3;
    items[2].kind = MaterialKind::Basic;
    items[2].positions = &small->positions; items[2].indices = &small->indices;
    items[2].material = &basicMaterial;
    items[2].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -3, 3, -3, 1};
    items[3].key = items[3].id = 4;
    items[3].kind = MaterialKind::Standard;
    items[3].positions = &small->positions; items[3].normals = &small->normals; items[3].indices = &small->indices;
    items[3].material = &blendMaterial;
    items[3].transparent = true;
    items[3].depthWrite = false;
    items[3].matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -3, -3, -3, 1};

    const auto pixelOf = [&](double x, double y, double z) {
        const double depth = 4.0 - z;  // camera(1) sits at z = 4 looking down -z
        const double tanHalf = std::tan(25.0 * kPi / 180.0);
        const auto px = static_cast<std::size_t>((x / (depth * tanHalf) * 0.5 + 0.5) * width);
        const auto py = static_cast<std::size_t>((1.0 - (y / (depth * tanHalf) * 0.5 + 0.5)) * height);
        return py * width + px;
    };
    const auto decodeHalf = [](const std::vector<uint8_t>& bytes, std::size_t component) {
        const uint16_t half = uint16_t(bytes[component * 2]) | uint16_t(bytes[component * 2 + 1] << 8);
        const int exponent = (half >> 10) & 31, mantissa = half & 1023;
        return (half >> 15 ? -1.f : 1.f) *
               (exponent ? std::ldexp(1.f + mantissa / 1024.f, exponent - 15) : std::ldexp(mantissa / 1024.f, -14));
    };
    struct Arm {
        uint32_t auxPasses = 0;
        std::vector<std::string> diagnostics;
        std::vector<uint8_t> colour, normal, albedo, emissive, indirect, custom;
    };
    const auto run = [&](const char* flag, uint32_t samples = 1) {
        if (flag) setenv("TN_UNIFIED_AUX_MRT", flag, 1);
        else unsetenv("TN_UNIFIED_AUX_MRT");
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{shader::ToneMapping::Linear, 1, false});
        renderer.setSampleCount(samples);
        // The final frame keeps the scene colour and adds the aux reads, so the Basic patch's colour is visible.
        renderer.setPostGraph(g::add(g::texture("scene", g::uv()), g::bloom(sources, 0, 0, 0)));
        uint64_t keys = 0;
        for (int frame = 0; frame < 3; ++frame) {
            renderer.render(std::span<const DrawItem>(items.data(), items.size()), camera(1), LightState{}, {0.1, 0.1, 0.1, 1});
            if (frame == 0) keys = renderer.baseAuxKeys();
        }
        CHECK(renderer.baseAuxKeys() == keys);  // a still frame finds its fragments without building a text key
        Arm arm;
        arm.auxPasses = renderer.lastFrame().auxPasses;
        arm.diagnostics = renderer.diagnostics();
        const auto fetch = [&](GpuStatus (Renderer::*method)(ReadbackCallback)) {
            std::vector<uint8_t> out;
            bool done = false;
            CHECK((renderer.*method)([&](GpuStatus status, std::vector<uint8_t> bytes) {
                CHECK(status == GpuStatus::Ok);
                out = std::move(bytes); done = true;
            }) == GpuStatus::Ok);
            for (int i = 0; i < 4000 && !done; ++i) {
                renderer.poll(); events.drain();
                if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            CHECK(done);
            return out;
        };
        arm.colour = fetch(&Renderer::readPixels);
        arm.normal = fetch(&Renderer::readNormalPixels);
        arm.albedo = fetch(&Renderer::readAlbedoPixels);
        arm.emissive = fetch(&Renderer::readEmissivePixels);
        arm.indirect = fetch(&Renderer::readIndirectPixels);
        bool done = false;
        CHECK(renderer.readMrtPixels("customSlot", 0, 0, width, height,
            [&](GpuStatus status, std::vector<uint8_t> bytes) {
                CHECK(status == GpuStatus::Ok);
                arm.custom = std::move(bytes); done = true;
            }) == GpuStatus::Ok);
        for (int i = 0; i < 4000 && !done; ++i) {
            renderer.poll(); events.drain();
            if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(done);
        return arm;
    };
    const Arm unified = run(nullptr), separate = run("0");
    std::printf("unified base pass: %u aux pass(es) beside %u; colour %zu/%zu bytes, custom slot %zu/%zu\n",
                unified.auxPasses, separate.auxPasses, unified.colour.size(), separate.colour.size(),
                unified.custom.size(), separate.custom.size());
    CHECK(unified.auxPasses == 0);
    CHECK(separate.auxPasses == 1);
    CHECK(std::find(separate.diagnostics.begin(), separate.diagnostics.end(),
                    "TN_UNIFIED_AUX_MRT=0: separate aux pass enabled") != separate.diagnostics.end());
    CHECK(unified.colour.size() == std::size_t(width) * height * 4 && separate.colour.size() == unified.colour.size());
    if (unified.colour.size() != separate.colour.size()) return;
    std::size_t colourDiff = 0;
    for (std::size_t i = 0; i < unified.colour.size(); ++i)
        colourDiff += std::abs(int(unified.colour[i]) - int(separate.colour[i])) > 1;
    CHECK(colourDiff == 0);
    const auto sameFloats = [&](const std::vector<uint8_t>& a, const std::vector<uint8_t>& b) {
        if (a.size() != b.size() || a.empty() || a.size() % 2) return false;
        for (std::size_t c = 0; c < a.size() / 2; ++c)
            if (std::abs(decodeHalf(a, c) - decodeHalf(b, c)) > 1e-3f) return false;
        return true;
    };
    CHECK(unified.normal.size() == std::size_t(width) * height * 8);
    CHECK(sameFloats(unified.normal, separate.normal));
    CHECK(sameFloats(unified.albedo, separate.albedo));
    CHECK(sameFloats(unified.emissive, separate.emissive));
    CHECK(sameFloats(unified.indirect, separate.indirect));
    CHECK(sameFloats(unified.custom, separate.custom));
    // The lit plane's authored normal and custom slot land in the unified pass, exactly as the aux pass wrote them.
    const std::size_t litPixel = pixelOf(0, 0, 0);
    CHECK(std::abs(decodeHalf(unified.normal, litPixel * 4 + 1) - 1.0f) < 1e-3f);
    CHECK(std::abs(decodeHalf(unified.normal, litPixel * 4 + 2) - 1.0f) < 1e-3f);
    CHECK(std::abs(decodeHalf(unified.custom, litPixel * 4) - 0.5f) < 1e-3f);
    CHECK(std::abs(decodeHalf(unified.custom, litPixel * 4 + 1) - 0.75f) < 1e-3f);
    // The unlit Basic patch draws its colour and leaves every named target (and the custom slot) clear.
    const std::size_t basic = pixelOf(-3, 3, -3);
    CHECK(unified.colour[basic * 4] > 200 && unified.colour[basic * 4 + 1] < 40 && unified.colour[basic * 4 + 2] < 40);
    const auto clearAt = [&](const std::vector<uint8_t>& bytes) {
        for (int c = 0; c < 4; ++c)
            if (std::abs(decodeHalf(bytes, basic * 4 + c)) > 1e-4f) return false;
        return true;
    };
    CHECK(clearAt(unified.normal) && clearAt(unified.albedo) && clearAt(unified.emissive) &&
          clearAt(unified.indirect) && clearAt(unified.custom));
    // The cut alpha-tested patch writes nothing: its background stays clear too.
    const std::size_t cut = pixelOf(3, -3, -3);
    const auto cutClear = [&](const std::vector<uint8_t>& bytes) {
        for (int c = 0; c < 4; ++c)
            if (std::abs(decodeHalf(bytes, cut * 4 + c)) > 1e-4f) return false;
        return true;
    };
    CHECK(cutClear(unified.normal) && cutClear(unified.albedo) && cutClear(unified.emissive) &&
          cutClear(unified.indirect) && cutClear(unified.custom));

    // PRD-978: 4x MSAA also uses the unified base pass when attachment byte budget fits, and matches separate aux on
    // interior targets while resolving MSAA edges cleanly.
    const Arm unified4x = run(nullptr, 4), separate4x = run("0", 4);
    WGPULimits limits{};
    wgpuDeviceGetLimits(context.getDevice(), &limits);
    const uint32_t limitBytes = limits.maxColorAttachmentBytesPerSample > 0 ? limits.maxColorAttachmentBytesPerSample : 32u;
    CHECK(unified4x.auxPasses == (50u <= limitBytes ? 0u : 1u));
    CHECK(separate4x.auxPasses == 1);
    CHECK(unified4x.colour.size() == std::size_t(width) * height * 4 &&
          unified4x.colour.size() == separate4x.colour.size());
    CHECK(std::abs(decodeHalf(unified4x.normal, litPixel * 4 + 1) - 1.0f) < 1e-3f);
    CHECK(std::abs(decodeHalf(unified4x.normal, litPixel * 4 + 2) - 1.0f) < 1e-3f);
    CHECK(std::abs(decodeHalf(unified4x.custom, litPixel * 4) - 0.5f) < 1e-3f);
    CHECK(std::abs(decodeHalf(unified4x.custom, litPixel * 4 + 1) - 0.75f) < 1e-3f);
    CHECK(unified4x.colour[basic * 4] > 200 && unified4x.colour[basic * 4 + 1] < 40 &&
          unified4x.colour[basic * 4 + 2] < 40);
    CHECK(clearAt(unified4x.normal) && clearAt(unified4x.albedo) && clearAt(unified4x.emissive) &&
          clearAt(unified4x.indirect) && clearAt(unified4x.custom));
    CHECK(cutClear(unified4x.normal) && cutClear(unified4x.albedo) && cutClear(unified4x.emissive) &&
          cutClear(unified4x.indirect) && cutClear(unified4x.custom));
    for (std::size_t c = 0; c < 4; ++c) {
        CHECK(std::abs(decodeHalf(unified4x.normal, litPixel * 4 + c) -
                       decodeHalf(separate4x.normal, litPixel * 4 + c)) < 1e-3f);
        CHECK(std::abs(decodeHalf(unified4x.albedo, litPixel * 4 + c) -
                       decodeHalf(separate4x.albedo, litPixel * 4 + c)) < 1e-3f);
        CHECK(std::abs(decodeHalf(unified4x.emissive, litPixel * 4 + c) -
                       decodeHalf(separate4x.emissive, litPixel * 4 + c)) < 1e-3f);
        CHECK(std::abs(decodeHalf(unified4x.indirect, litPixel * 4 + c) -
                       decodeHalf(separate4x.indirect, litPixel * 4 + c)) < 1e-3f);
        CHECK(std::abs(decodeHalf(unified4x.custom, litPixel * 4 + c) -
                       decodeHalf(separate4x.custom, litPixel * 4 + c)) < 1e-3f);
    }
}

// PRD-914 Phase 3: with TRAA on, a compute pass frustum-culls an instanced mesh's instances and the main and velocity
// passes draw exactly its survivors through one indirect record. Both passes index current and previous transforms by
// the persistent original instance id, so a camera pan's motion vectors match the TN_GPU_INSTANCE_CULL=0 arm: culling
// under temporal AA changes cost, never the picture.
void traaGpuInstanceCull() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    CHECK(rendersPixels(context));
    if (!rendersPixels(context)) return;
    const char* priorRaw = std::getenv("TN_GPU_INSTANCE_CULL");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_GPU_INSTANCE_CULL", prior->c_str(), 1);
            else unsetenv("TN_GPU_INSTANCE_CULL");
        }
    } restore{prior};

    constexpr uint32_t width = 48, height = 36, kCount = 64, kFront = 32;
    const double aspect = double(width) / height;
    const auto ball = sphere(16, 8);
    shader::StandardMaterial material;
    shader::MaterialNodes nodes;
    BufferStore matrices(Scalar::F32, kCount * 16);
    std::vector<float> baseX(kCount, 0.0f);
    std::vector<float> matData(kCount * 16, 0.0f);
    for (uint32_t i = 0; i < kCount; ++i) {
        float* m = matData.data() + std::size_t(i) * 16;
        m[0] = m[5] = m[10] = m[15] = 1.0f;
        if (i < kFront) {  // in front of camera (0, 0, 4) looking down -z, every sphere well inside the 50-degree view
            baseX[i] = (float(i % 4) - 1.5f) * 0.8f;
            m[13] = (i / 4) % 2 == 0 ? 0.5f : -0.5f;
            m[14] = -2.0f - float(i / 8) * 3.0f;
        } else {  // behind the camera: z = +10 .. +30, so the near plane rejects all of them
            baseX[i] = (float(i % 4) - 1.5f) * 0.5f;
            m[14] = 10.0f + float(i - kFront) * 0.65f;
        }
        m[12] = baseX[i];
    }
    matrices.write(0, matData.data(), matData.size() * sizeof(float));

    DrawItem item;
    item.key = item.id = 42;
    item.kind = MaterialKind::Basic;
    item.positions = &ball->positions;
    item.indices = &ball->indices;
    item.material = &material;
    item.nodes = &nodes;
    item.instanceMatrices = &matrices;
    item.instanceCount = kCount;
    item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
    item.geometryBox = Box3();
    item.geometryBox->min.set(-1, -1, -1);
    item.geometryBox->max.set(1, 1, 1);

    const auto directory = std::filesystem::current_path() /
        ("traa-gpu-instance-cull-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
    struct Arm {
        std::vector<uint32_t> survivors;
        uint32_t culledDraws = 0, pastAll = UINT32_MAX;
        bool reported = false;
        std::vector<uint8_t> colour;
        std::vector<float> velocity;
    };
    const auto run = [&](bool enabled) {
        if (enabled) unsetenv("TN_GPU_INSTANCE_CULL");
        else setenv("TN_GPU_INSTANCE_CULL", "0", 1);
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(width, height);
        renderer.setOutput(OutputState{});
        renderer.setTraa(TraaOptions{});
        auto* pass = renderer.traaDebugPass();
        pass->enableDebugDump(20, 20);
        const auto folder = directory / (enabled ? "default" : "no-gpu-cull");
        Arm arm;
        // The record's second word is the instance count the compute pass wrote; frame 0..14 still, 15..20 a pan.
        const auto readArgsCount = [&]() -> uint32_t {
            std::vector<uint8_t> bytes;
            bool done = false;
            CHECK(renderer.readGpuCullArgs(1, [&](GpuStatus status, std::vector<uint8_t> out) {
                if (status == GpuStatus::Ok) bytes = std::move(out);
                done = true;
            }) == GpuStatus::Ok);
            for (int i = 0; i < 4000 && !done; ++i) {
                renderer.poll();
                events.drain();
                if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            CHECK(done && bytes.size() == 20);
            uint32_t words[5] = {};
            if (bytes.size() == 20) std::memcpy(words, bytes.data(), sizeof words);
            return words[1];
        };
        for (int frame = 0; frame <= 20; ++frame) {
            for (uint32_t i = 0; i < kCount; ++i)
                matData[std::size_t(i) * 16 + 12] = baseX[i] + 0.02f * float(frame);
            matrices.write(0, matData.data(), matData.size() * sizeof(float));
            matrices.needsUpdate();
            renderer.render({&item, 1}, frame < 15 ? camera(aspect) : slidingCamera(aspect, frame - 15),
                            LightState{}, {0, 0, 0, 1});
            arm.culledDraws = renderer.lastFrame().gpuCulledDraws;
            if (enabled) arm.survivors.push_back(readArgsCount());
            for (const auto& note : renderer.diagnostics())
                arm.reported = arm.reported || note.rfind("TN_GPU_INSTANCE_CULL=0", 0) == 0;
            tn::fixture::finishTraaDump(*pass, context.getInstance(), folder);
        }
        // A camera far to the side of both rows: the frustum holds no instance at all.
        CameraState pastAll = camera(aspect);
        pastAll.matrixWorld[12] = 200;
        pastAll.matrixWorldInverse[12] = -200;
        renderer.render({&item, 1}, pastAll, LightState{}, {0, 0, 0, 1});
        arm.pastAll = enabled ? readArgsCount() : 0;
        arm.colour = read(renderer, events);
        std::ifstream file(folder / "frame-20-velocity.bin", std::ios::binary);
        CHECK(file.good());
        arm.velocity.resize(std::size_t{width} * height * 4);
        if (file.good()) file.read(reinterpret_cast<char*>(arm.velocity.data()),
                                   std::streamsize(arm.velocity.size() * sizeof(float)));
        CHECK(file.good());
        return arm;
    };
    const Arm culled = run(true), cpu = run(false);
    std::printf("gpu instance cull under TRAA: %u draw(s), %u/%u survivors, past-all %u; no-cull %u\n",
                culled.culledDraws, culled.survivors.front(), culled.survivors.back(), culled.pastAll,
                cpu.culledDraws);
    CHECK(culled.culledDraws == 1);
    CHECK(cpu.culledDraws == 0);
    CHECK(!culled.reported && cpu.reported);  // the override is reported, never silent
    CHECK(culled.survivors.size() == 21);
    for (std::size_t frame = 0; frame < 15 && frame < culled.survivors.size(); ++frame)
        CHECK(culled.survivors[frame] == kFront);
    CHECK(culled.pastAll == 0);
    // Same picture: the survivors the compute pass kept are the instances the no-cull arm drew.
    CHECK(culled.colour.size() == std::size_t{width} * height * 4 && cpu.colour.size() == culled.colour.size());
    if (culled.colour.size() == cpu.colour.size()) {
        int worst = 0;
        for (std::size_t i = 0; i < culled.colour.size(); ++i)
            worst = std::max(worst, std::abs(int(culled.colour[i]) - int(cpu.colour[i])));
        CHECK(worst <= 2);
    }
    // Motion vectors: the moving instances keep TRAA's dynamic mark, and the two arms agree on every texel.
    CHECK(culled.velocity.size() == std::size_t{width} * height * 4 && cpu.velocity.size() == culled.velocity.size());
    if (culled.velocity.size() == cpu.velocity.size()) {
        std::size_t moving = 0;
        for (std::size_t texel = 0; texel < std::size_t{width} * height; ++texel) {
            if (culled.velocity[texel * 4 + 2] == 3.0f && culled.velocity[texel * 4 + 3] == 1.0f) ++moving;
            CHECK(std::abs(culled.velocity[texel * 4] - cpu.velocity[texel * 4]) <= 1e-3f);
            CHECK(std::abs(culled.velocity[texel * 4 + 1] - cpu.velocity[texel * 4 + 1]) <= 1e-3f);
        }
        CHECK(moving > 20);
    }
    std::filesystem::remove_all(directory);
}

// A settled static shadow batch carries its own AutoLOD chain and the largest scale of the meshes it merged: a static
// page picks its rung from those two, with no per-mesh lookup and no main draw matrix. It must pick the rung the
// individual path picks at the same scale, and must not coarsen at all once that scale puts every rung's error past the
// page's budget (a rung coarser than the budget allows is a facet on the shadow's edge).
void shadowBatchLodRungs() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    const auto ball = sphere(16, 8);                 // the caster the main pass draws
    const auto coarse = makeSphereGeometry(1, 6, 3);  // one AutoLOD rung: a quarter of the triangles
    shader::StandardMaterial paint;
    auto material = std::make_shared<Material>(MaterialType::Standard);
    auto meshGeometry = makeSphereGeometry(1, 16, 8);
    Mesh mesh(meshGeometry, material);

    constexpr int kFrames = 8;  // the atlas grants one clip level a frame, so the later ones hold every level
    struct Arm {
        std::array<uint64_t, kFrames> triangles{};
        uint64_t total = 0;
    };
    // `chain`: the batch's own chain (null: the caster reads `control.lods` by object id). `scale`: the batch's largest
    // mesh scale, zero for a caster that has none. `lod`: whether the atlas holds a chain for the mesh at all.
    const auto arm = [&](const shadows::ShadowLodChain* chain, double scale, bool lod) {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setSize(16, 16);
        renderer.setOutput(OutputState{});
        shadows::AtlasOptions atlas;
        atlas.clipExtents = {16, 48, 144};
        atlas.mapSize = 256; atlas.pageTexels = 64;
        atlas.staticAfterFrames = 2;  // a caster's pages are its static pages within the run
        atlas.shadowLodBias = true;
        // A tiny error, so every level whose budget allows anything draws the rung.
        if (lod) atlas.control->lods[mesh.id()] = shadows::ShadowLodChain{{coarse}, {1e-6}};
        renderer.setVirtualShadow(0, atlas);

        DrawItem item;
        item.key = item.id = 1;
        item.variantStamp = 1;
        item.kind = MaterialKind::Standard;
        item.positions = &ball->positions; item.normals = &ball->normals; item.indices = &ball->indices;
        item.material = &paint;
        item.matrixWorld = {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        item.geometryBox = Box3();
        item.geometryBox->min.set(-1, -1, -1);
        item.geometryBox->max.set(1, 1, 1);
        item.castShadow = true;
        item.shadowLodChain = chain;
        item.shadowLodMaxScale = scale;
        if (chain == nullptr) item.shadowObject = &mesh;  // the individual path reads its chain by object id

        LightState lights;
        DirectLight sun = DirectLight::directional({0.35, 1, 0.2}, {1, 1, 1});
        sun.id = 1;
        sun.shadow = DirectLight::Shadow{};
        lights.direct.push_back(sun);
        Arm result;
        for (int frame = 0; frame < kFrames; ++frame) {
            renderer.render({&item, 1}, camera(1), lights, {0, 0, 0, 1});
            result.triangles[std::size_t(frame)] = renderer.lastFrame().shadowTriangles;
            result.total += renderer.lastFrame().shadowTriangles;
        }
        const auto& notes = renderer.diagnostics();
        CHECK(std::none_of(notes.begin(), notes.end(), [](const std::string& note) {
            return note.rfind("TN_VIRTUAL_SHADOW", 0) == 0 || note.rfind("TN_NATIVE_PIPELINE_REFUSED", 0) == 0;
        }));
        return result;
    };
    const shadows::ShadowLodChain chain{{coarse}, {1e-6}};
    const Arm plain = arm(nullptr, 0.0, false);       // nobody has a chain: the fine geometry at every level
    const Arm object = arm(nullptr, 0.0, true);       // the individual path, reading the chain by object id
    const Arm batch = arm(&chain, 1.0, false);        // the batch, at the scale its meshes were merged at
    const Arm conservative = arm(&chain, 1e9, false); // a scale no rung's error fits: never coarser than shown
    std::fprintf(stderr, "shadow batch LOD triangles: plain %llu, object %llu, batch %llu, conservative %llu\n",
                 (unsigned long long)plain.total, (unsigned long long)object.total,
                 (unsigned long long)batch.total, (unsigned long long)conservative.total);
    CHECK(plain.total > 0);
    CHECK(object.total < plain.total);                    // the individual path drew the coarse rung somewhere
    CHECK(batch.total == object.total);                   // the batch picked the same rung from its own chain
    CHECK(batch.triangles == object.triangles);           // ...level for level
    CHECK(conservative.total == plain.total);             // a scale the rung cannot meet keeps the main geometry
    CHECK(conservative.triangles == plain.triangles);
}

// The geometry cache probes a 256-slot direct-mapped table before its map, so a frame's repeated syncs answer without a
// hash descent. Three hundred stores cannot all hold a slot: a collision must never answer for another store, a version
// bump must send exactly its window, and a forgotten or swept store must leave no slot that speaks for it.
void geometryCacheQuickSlots() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    EventQueue events;
    GpuResources gpu(context.getInstance(), context.getDevice(), context.getQueue(), events, 1);
    GeometryCache cache(gpu);
    constexpr std::size_t kStores = 300;  // more than the table's 256 slots
    std::vector<std::unique_ptr<BufferStore>> stores;
    stores.reserve(kStores);
    for (std::size_t i = 0; i < kStores; ++i) {
        stores.push_back(std::make_unique<BufferStore>(Scalar::F32, 4));
        const std::array<float, 4> data{float(i), 1, 2, 3};
        stores.back()->write(0, data.data(), sizeof data);
    }
    std::vector<Handle> handles;
    handles.reserve(kStores);
    for (auto& store : stores) handles.push_back(cache.sync(*store, WGPUBufferUsage_Vertex));
    CHECK(cache.stats().fullUploads == kStores);
    CHECK(cache.entries() == kStores);
    CHECK(cache.resolved(*stores[17]).buffer.index == handles[17].index);
    // The steady state: a slot that still holds the store answers at once, the map answers the ones a collision
    // evicted, and neither moves a copy.
    for (std::size_t i = 0; i < kStores; ++i) {
        const Handle again = cache.sync(*stores[i], WGPUBufferUsage_Vertex);
        CHECK(again.index == handles[i].index && again.generation == handles[i].generation);
    }
    CHECK(cache.stats().fullUploads == kStores);
    CHECK(cache.stats().rangeUploads == 0);
    // A version bump with an update range sends that window and nothing else.
    const uint64_t uploadedBefore = cache.stats().bytesUploaded;
    const float moved = 9;
    stores[7]->write(0, &moved, sizeof moved);
    stores[7]->addUpdateRange(0, 1);  // one F32 element
    stores[7]->needsUpdate();
    cache.sync(*stores[7], WGPUBufferUsage_Vertex);
    CHECK(cache.stats().rangeUploads == 1);
    CHECK(cache.stats().bytesUploaded == uploadedBefore + 4);
    CHECK(cache.resolved(*stores[7]).buffer.index == handles[7].index);  // a range upload keeps the copy
    // A forgotten store's slot must not answer for the address it leaves behind.
    cache.forget(*stores[7]);
    CHECK(cache.entries() == kStores - 1);
    bool dropped = false;
    try { cache.resolved(*stores[7]); } catch (const std::runtime_error&) { dropped = true; }
    CHECK(dropped);
    const Handle recreated = cache.sync(*stores[7], WGPUBufferUsage_Vertex);
    CHECK(cache.stats().fullUploads == kStores + 1);  // nothing answered, so a fresh copy went up
    CHECK(cache.resolved(*stores[7]).buffer.index == recreated.index);
    // A shared-owned store is swept once it dies; the slots it and its neighbours filled are dropped with it.
    auto dying = std::make_shared<BufferStore>(Scalar::F32, 8);
    const std::array<float, 8> dyingData{};
    dying->write(0, dyingData.data(), sizeof dyingData);
    cache.sync(*dying, WGPUBufferUsage_Vertex);
    CHECK(cache.stats().fullUploads == kStores + 2);
    cache.sweep();  // nothing released since the last one: no walk
    const uint64_t sweeps = cache.stats().sweeps;
    dying.reset();
    cache.sweep();
    CHECK(cache.stats().sweeps == sweeps + 1);
    CHECK(cache.entries() == kStores);
    for (std::size_t i = 0; i < kStores; ++i) {
        const Handle again = cache.sync(*stores[i], WGPUBufferUsage_Vertex);
        if (i != 7) CHECK(again.index == handles[i].index && again.generation == handles[i].generation);
        CHECK(cache.resolved(*stores[i]).buffer.index == again.index);
    }
    CHECK(cache.stats().fullUploads == kStores + 2);  // a swept neighbour never invalidated a surviving copy
}

// A record keeps the velocity program and its support verdict, and a page's casters keep the grouped depth pipeline
// they share: a steady frame resolves no program key at all, draws the same motion, and compiles nothing.
void velocityAndShadowGroupCaches() {
    mystral::webgpu::Context context;
    const bool initialized = context.initializeHeadless();
    CHECK(initialized);
    if (!initialized) return;
    // Grouped page rows are the legacy per-page CPU path; PRD-775's GPU pages draw one row per caster.
    const char* priorRaw = std::getenv("TN_VSM_GPU_PAGES");
    const std::optional<std::string> prior = priorRaw ? std::optional<std::string>(priorRaw) : std::nullopt;
    struct RestoreEnv {
        std::optional<std::string> prior;
        ~RestoreEnv() {
            if (prior) setenv("TN_VSM_GPU_PAGES", prior->c_str(), 1);
            else unsetenv("TN_VSM_GPU_PAGES");
        }
    } restore{prior};
    setenv("TN_VSM_GPU_PAGES", "0", 1);
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    renderer.setSize(16, 16);
    renderer.setOutput(OutputState{});
    renderer.setSampleCount(1);
    renderer.setTraa(TraaOptions{});
    shadows::AtlasOptions atlas;
    atlas.clipExtents = {16, 48, 144};
    atlas.mapSize = 256; atlas.pageTexels = 64;
    atlas.staticAfterFrames = 2;
    renderer.setVirtualShadow(0, atlas);

    const auto ball = sphere(16, 8);
    shader::StandardMaterial paint;
    constexpr std::size_t kCasters = 6;
    std::vector<DrawItem> items(kCasters + 1);
    std::vector<DrawCache> caches(items.size());
    for (std::size_t i = 0; i < items.size(); ++i) {
        DrawItem& item = items[i];
        item.key = item.id = uint64_t(i + 1);
        item.variantStamp = 1;
        item.kind = MaterialKind::Standard;
        item.positions = &ball->positions; item.normals = &ball->normals; item.indices = &ball->indices;
        item.material = &paint;
        item.cache = &caches[i];
        item.castShadow = i < kCasters;
        item.instanceCount = 1;
        item.matrixWorld = {0.25, 0, 0, 0, 0, 0.25, 0, 0, 0, 0, 0.25, 0, -0.9 + 0.36 * double(i % 6), 0.3 * double(i % 2), 0, 1};
        item.geometryBox = Box3();
        item.geometryBox->min.set(-1, -1, -1);
        item.geometryBox->max.set(1, 1, 1);
    }
    LightState lights;
    DirectLight sun = DirectLight::directional({0.35, 1, 0.2}, {1, 1, 1});
    sun.id = 1;
    sun.shadow = DirectLight::Shadow{};
    lights.direct.push_back(sun);

    std::array<uint32_t, 6> velocityDraws{};
    uint32_t groupRows = 0, shadowDraws = 0;
    for (int frame = 0; frame < 6; ++frame) {
        items[kCasters].matrixWorld[12] = 1.6 + 0.05 * frame;  // the one mover: rigid, its own motion each frame
        const uint64_t keysBefore = renderer.programKeyBuilds(), compilesBefore = renderer.pipelines().compiles();
        renderer.render(items, camera(1), lights, {0, 0, 0, 1});
        velocityDraws[std::size_t(frame)] = renderer.lastFrame().velocityDraws;
        groupRows = std::max(groupRows, renderer.lastFrame().shadowGroupRows);
        shadowDraws = std::max(shadowDraws, renderer.lastFrame().shadowDraws);
        const uint64_t keyDelta = renderer.programKeyBuilds() - keysBefore;
        std::fprintf(stderr, "velocity/group caches frame %d: %u velocity, %u shadow draws, %u grouped rows, %llu keys, %llu compiles\n",
                     frame, renderer.lastFrame().velocityDraws, renderer.lastFrame().shadowDraws,
                     renderer.lastFrame().shadowGroupRows, (unsigned long long)keyDelta,
                     (unsigned long long)(renderer.pipelines().compiles() - compilesBefore));
        // A settled frame resolves no depth or main program key: the record's velocity program, its depth program
        // and every page's grouped pipeline answered from their caches. The mover's own velocity pipeline is first
        // asked for on the frame it starts moving, so the compile count is read from the frame after that one.
        if (frame != 0) {
            CHECK(keyDelta == 0);
            CHECK(renderer.lastFrame().velocityDraws == 1);  // the mover alone, from the program it kept
        }
        if (frame >= 2) CHECK(renderer.pipelines().compiles() == compilesBefore);
    }
    CHECK(groupRows > 0);  // the casters shared rows, so a page's pipeline was found by its key
    CHECK(shadowDraws > 0);
    for (int frame = 1; frame < 6; ++frame) CHECK(velocityDraws[std::size_t(frame)] == 1);
    const auto& notes = renderer.diagnostics();
    CHECK(std::none_of(notes.begin(), notes.end(), [](const std::string& note) {
        return note.rfind("TN_TRAA", 0) == 0 || note.rfind("TN_NATIVE_PIPELINE_REFUSED", 0) == 0;
    }));
}

}  // namespace

TN_TEST_MAIN({"history_depth_rows", historyDepthRows}, {"aux_targets_without_dynamic_rendering", auxTargetsWithoutDynamicRendering}, {"raw_target_scene_only", rawTargetOmitsUnusedOutput}, {"resize_readback", resizeReadback}, {"camera_turn_records", cameraTurnRecords}, {"order_bound_draw_ends_rows", orderBoundDrawEndsRows}, {"main_pass_records_changed_blocks", mainPassRecordsChangedBlocks}, {"coplanar_keeps_winner", coplanarKeepsWinner}, {"cull_keeps_main_bundle", cullKeepsMainBundle}, {"emissive_target", emissiveTarget}, {"indirect_target", indirectTarget}, {"aux_targets_one_pass", auxTargetsOnePass}, {"aux_targets_alpha_tested", auxTargetsAlphaTested}, {"aux_targets_normal_node", auxTargetsNormalNode}, {"aux_routes_written_normals", auxRoutesWrittenNormals}, {"unified_basepass_mrt", unifiedBasepassMrt}, {"denoise_face_normal", denoiseFaceNormal}, {"emissive_validation", emissiveValidation}, {"output_ramp", outputRamp},
             {"traa_alpha", traaAlpha},
             {"traa_reset_seed", traaResetSeed},
             {"traa_resolve_blend", traaResolveBlend},
             {"traa_camera_velocity", traaCameraVelocity},
             {"traa_skinned_velocity", traaSkinnedVelocity},
             {"traa_camera_held_skinned_velocity", traaCameraHeldSkinnedVelocity},
             {"frame_delta_skips_compiles", frameDeltaSkipsCompiles},
             {"traa_instanced_velocity", traaInstancedVelocity},
             {"traa_alpha_tested_velocity", traaAlphaTestedVelocity},
             {"traa_manual_jitter", traaManualJitter},
             {"traa_deformation_velocity", traaDeformationVelocity},
             {"traa_feeds_the_chain", traaFeedsTheChain},
             {"velocity_needs_traa", velocityNeedsTraa},
             {"traa_replaces_multisampling", traaReplacesMultisampling},
             {"traa_converges_edges", traaConvergesEdges},
             {"traa_late_resolve", traaLateResolve},
             {"traa_history_swap", traaHistorySwap},
             {"traa_history_swap_is_bit_identical", traaHistorySwapIsBitIdentical},
             {"sibling_reads_the_live_scene", siblingReadsTheLiveScene},
             {"canvas_frame", canvasFrame},
             {"traa_ghosting", traaGhosting}, {"traa_mover_over_thin_line", traaMoverOverThinLine},
             {"traa_camera_pan", traaCameraPan},
             {"traa_rejection", traaRejection},
             {"traa_receding_mover", traaRecedingMover},
             {"wgsl_strip", wgslStripKeepsLinesAndDropsBlanks},
             {"traa_swaying_blades", traaSwayingBlades},
             {"traa_ignored_history_filter", traaIgnoredHistoryFilter},
             {"traa_mover_over_dynamic_ground", traaMoverOverDynamicGround},
             {"traa_responsive_transparent", traaResponsiveTransparent},
             {"traa_fast_pan_edges", traaFastPanEdges},
             {"output_screen_size", outputScreenSize}, {"post_stage_is_metered", postStageIsMetered},
#if defined(MYSTRAL_WEBGPU_DAWN)
             {"traa_velocity_footprint", traaVelocityFootprint},
             {"traa_validation", traaValidation},
#endif
             {"lit_reference", litReference},
             {"lambert_reference", lambertReference},
             {"phong_reference", phongReference},
             {"physical_reference", physicalReference},
             {"alpha_transparency", alphaTransparency},
             {"alpha_test", alphaTest},
             {"alpha_to_coverage_msaa", alphaToCoverageMsaa},
             {"alpha_to_coverage_prepass", alphaToCoveragePrepass},
             {"alpha_hash_coverage", alphaHashCoverage},
             {"alpha_hash_shadow_coverage", alphaHashShadowCoverage},
             {"late_shadow_texture_keeps_groups", lateShadowTextureKeepsGroups},
             {"mipmaps_share_one_submit", mipmapsShareOneSubmit},
             {"indirect_record", indirectRecord},
             {"draw_range_updates_pixels", drawRangeUpdatesPixels},
             {"coalesce_dirty_ranges", coalesceDirtyRangesTest},
             {"main_instance_frustum_cull", mainInstanceFrustumCull},
             {"uniform_scan_counters", uniformScanCounters},
             {"shared_view_uniforms", sharedViewUniforms},
             {"lights_node_outside_the_scene", lightsNodeOutsideTheScene},
             {"listed_lights_keep_their_programs", listedLightsKeepTheirPrograms},
              {"traa_dynamic_only_velocity", traaDynamicOnlyVelocity},
              {"traa_static_zero_churn", traaStaticZeroChurn},
              {"velocity_and_shadow_group_caches", velocityAndShadowGroupCaches},
              {"geometry_cache_quick_slots", geometryCacheQuickSlots},
              {"shadow_batch_lod_rungs", shadowBatchLodRungs},
              {"traa_gpu_instance_cull", traaGpuInstanceCull})
