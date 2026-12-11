// The in-process player resolves handles just as the V8 and Wasm hosts do.
// The generated scriptw module sees only its numeric object IDs.
#include "engine/abi/abi_internal.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/renderer/render_database.h"
#include "mystral/webgpu/context.h"

#include <chrono>
#include <cstdio>
#include <stdexcept>
#include <thread>

extern "C" tn_handle_t bind_handle(double id);

using namespace tn::engine;

extern "C" uint32_t playerSurfaceSize() { return 128; }

extern "C" uint32_t playerDecodeImage(double textureId, const uint8_t* bytes, size_t size) try {
    auto* object = tn::abi::objectOf(bind_handle(textureId));
    if (!object || object->cls != "Texture" || !bytes || !size ||
        gltf::imageFormat(bytes, size) == gltf::ImageFormat::Unknown) return 0;
    auto& texture = *static_cast<Texture*>(object->ptr.get());
    if (!gltf::decodeImage(bytes, size, texture.width, texture.height, texture.data)) return 0;
    texture.needsUpdate();
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_IMAGE_DECODE: %s\n", error.what());
    return 0;
}

static mystral::webgpu::Context& playerDevice() {
    // Register destruction after Dawn loads Vulkan so the device dies before the driver.
    static auto context = [] {
        auto device = std::make_unique<mystral::webgpu::Context>();
        if (!device->initializeHeadless())
            throw std::runtime_error("headless initialization failed");
        return device;
    }();
    return *context;
}

extern "C" uint32_t playerAdapter() try {
    WGPUAdapterInfo info = {};
    if (wgpuAdapterGetInfo(playerDevice().getAdapter(), &info) != WGPUStatus_Success) return 0;
    const bool software = info.adapterType == WGPUAdapterType_CPU;
    wgpuAdapterInfoFreeMembers(info);
    return software ? 2 : 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_ADAPTER: %s\n", error.what());
    return 0;
}

struct PlayerRenderer {
    EventQueue events;
    Renderer renderer;
    RenderDatabase database;
    explicit PlayerRenderer(mystral::webgpu::Context& context)
        : renderer(context.getInstance(), context.getDevice(), context.getQueue(), events) {}
};

static PlayerRenderer& playerRenderer() {
    static PlayerRenderer state(playerDevice());
    return state;
}

// Read with enabled=2 and type=0. Bit zero records enabled, the other bits retain the filter even when off.
extern "C" uint32_t playerShadows(uint32_t enabled, uint32_t type) try {
    auto& database = playerRenderer().database;
    if (enabled <= 1) database.shadowMapEnabled = enabled;
    if (type == 1 || type == 2) database.shadowMapType = type;
    return database.shadowMapType * 2 + database.shadowMapEnabled;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_SHADOWS: %s\n", error.what());
    return 0;
}

static uint32_t draw(double sceneId, double cameraId, bool warmup) try {
    auto* scene = tn::abi::objectOf(bind_handle(sceneId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!scene || !tn::binding::isObject3DClass(scene->cls) || !camera ||
        (camera->cls != "PerspectiveCamera" && camera->cls != "OrthographicCamera"))
        return 0;

    const uint32_t size = playerSurfaceSize();
    auto& [events, renderer, database] = playerRenderer();
    renderer.setSize(size, size);
    if (warmup) {
        auto pipelines = database.compileAsync(renderer, *static_cast<Object3D*>(scene->ptr.get()),
                                               *static_cast<Camera*>(camera->ptr.get()));
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
        for (const auto& pipeline : pipelines) {
            while (!pipeline->ready()) {
                renderer.poll();
                events.drain();
                if (std::chrono::steady_clock::now() >= deadline)
                    throw std::runtime_error("pipeline warmup timed out");
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            pipeline->get();
        }
        return 1;
    }
    if (!database.render(renderer, *static_cast<Object3D*>(scene->ptr.get()), *static_cast<Camera*>(camera->ptr.get()),
                         {0, 0, 0, 1}) ||
        !renderer.lastFrame().draws)
        return 0;

    struct Capture {
        bool done = false;
        std::vector<uint8_t> pixels;
    };
    auto capture = std::make_shared<Capture>();
    if (renderer.readPixels([capture](GpuStatus status, std::vector<uint8_t> bytes) {
            if (status == GpuStatus::Ok)
                capture->pixels = std::move(bytes);
            capture->done = true;
        }) != GpuStatus::Ok)
        return 0;
    for (int i = 0; i < 4000 && !capture->done; ++i) {
        renderer.poll();
        events.drain();
        if (!capture->done)
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    const auto& pixels = capture->pixels;
    if (pixels.size() != size * size * 4)
        return 0;
    // A clear-only frame has a checksum too. Require visible variation for this first-tick probe.
    bool varied = false;
    uint32_t hash = 2166136261u;
    for (size_t i = 0; i < pixels.size(); ++i) {
        varied |= pixels[i] != pixels[i % 4];
        hash = (hash ^ pixels[i]) * 16777619u;
    }
    return varied ? hash : 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_RENDER: %s\n", error.what());
    return 0;
}

extern "C" uint32_t playerCompile(double sceneId, double cameraId) { return draw(sceneId, cameraId, true); }
extern "C" uint32_t playerRender(double sceneId, double cameraId) { return draw(sceneId, cameraId, false); }
