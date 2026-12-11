// The in-process player resolves handles just as the V8 and Wasm hosts do.
// The generated scriptw module sees only its numeric object IDs.
#include "engine/abi/abi_internal.h"
#include "engine/renderer/render_database.h"
#include "mystral/webgpu/context.h"

#include <chrono>
#include <cstdio>
#include <stdexcept>
#include <thread>

extern "C" tn_handle_t bind_handle(double id);

using namespace tn::engine;

extern "C" uint32_t playerSurfaceSize() { return 128; }

extern "C" uint32_t playerRender(double sceneId, double cameraId) try {
    auto* scene = tn::abi::objectOf(bind_handle(sceneId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!scene || !tn::binding::isObject3DClass(scene->cls) || !camera ||
        (camera->cls != "PerspectiveCamera" && camera->cls != "OrthographicCamera"))
        return 0;

    const uint32_t size = playerSurfaceSize();
    // Register destruction after Dawn loads Vulkan so the device dies before the driver.
    static auto context = [] {
        auto device = std::make_unique<mystral::webgpu::Context>();
        if (!device->initializeHeadless())
            throw std::runtime_error("headless initialization failed");
        return device;
    }();
    static EventQueue events;
    static Renderer renderer(context->getInstance(), context->getDevice(), context->getQueue(), events);
    renderer.setSize(size, size);
    static RenderDatabase database;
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
