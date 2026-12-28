// A new picture size replaces every texture of the old size, and the old ones must be destroyed, not only
// released. In a browser a released texture keeps its memory until the page's garbage collector runs. The collector
// does not see graphics memory, so a slider for the render scale filled an 8 GB card in about 13 steps.
// `disposed`: the same for `texture.dispose()`. A game that swapped its paintings kept every old one on the card.

#include "check.h"
#include "engine/renderer/post/traa.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/renderer.h"
#include "engine/scene/texture.h"
#include "engine/shader/graph/post_effects.h"
#include "mystral/webgpu/context.h"

#include <array>
#include <chrono>
#include <memory>
#include <thread>

using namespace tn::engine;

namespace {
int live = 0;  // textures created and not destroyed. A release alone does not count
}

extern "C" WGPUTexture __real_wgpuDeviceCreateTexture(WGPUDevice, const WGPUTextureDescriptor*);
extern "C" WGPUTexture __wrap_wgpuDeviceCreateTexture(WGPUDevice device, const WGPUTextureDescriptor* desc) {
    ++live;
    return __real_wgpuDeviceCreateTexture(device, desc);
}
extern "C" void __real_wgpuTextureDestroy(WGPUTexture);
extern "C" void __wrap_wgpuTextureDestroy(WGPUTexture texture) {
    --live;
    __real_wgpuTextureDestroy(texture);
}

namespace {

void resizes(bool temporal) {
    namespace g = shader::graph;
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    wgpuDevicePushErrorScope(context.getDevice(), WGPUErrorFilter_Validation);
    {
        EventQueue events;
        Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
        renderer.setOutput(OutputState{std::nullopt, 1, false});
        if (temporal) renderer.setTraa(TraaOptions{});
        else renderer.setSampleCount(4);
        const auto scene = g::texture("scene", g::uv());
        renderer.setPostGraph(g::add(g::add(scene, g::texture("normal", g::uv())), g::bloom(scene, 0.7, 0.5, 0.2)));
        CameraState camera;
        camera.projectionMatrix = camera.matrixWorld = camera.matrixWorldInverse =
            {1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1};
        // Draws at one size, waits for the card, and gives the textures that still hold memory.
        const auto texturesAt = [&](uint32_t width, uint32_t height, float scale) {
            renderer.setRenderScale(scale);
            renderer.setSize(width, height);
            for (int frame = 0; frame < 3; ++frame) renderer.render({}, camera, LightState{}, {1, 1, 1, 1});
            for (int i = 0; i < 5000 && renderer.gpu().completedSerial() < renderer.gpu().submittedSerial(); ++i) {
                renderer.poll();
                events.drain();
                std::this_thread::sleep_for(std::chrono::milliseconds(1));
            }
            renderer.render({}, camera, LightState{}, {1, 1, 1, 1});
            return live;
        };
        texturesAt(64, 32, 1);
        const int first = texturesAt(96, 48, 1);
        for (int turn = 0; turn < 5; ++turn) {
            texturesAt(64, 32, temporal ? 0.5f : 1.f);
            const int now = texturesAt(96, 48, 1);
            if (now != first) std::fprintf(stderr, "turn %d: %d textures, %d at first\n", turn, now, first);
            CHECK(now == first);
        }
    }
    bool done = false;
    WGPUPopErrorScopeCallbackInfo info{};
    info.mode = WGPUCallbackMode_AllowProcessEvents;
    info.userdata1 = &done;
    info.callback = [](WGPUPopErrorScopeStatus status, WGPUErrorType type, WGPUStringView message, void* user, void*) {
        if (type != WGPUErrorType_NoError) std::fprintf(stderr, "%.*s\n", int(message.length), message.data);
        CHECK(status == WGPUPopErrorScopeStatus_Success && type == WGPUErrorType_NoError);
        *static_cast<bool*>(user) = true;
    };
    wgpuDevicePopErrorScope(context.getDevice(), info);
    for (int i = 0; i < 2000 && !done; ++i) {
        wgpuInstanceProcessEvents(context.getInstance());
        if (!done) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    CHECK(done);
}

void disposed() {
    mystral::webgpu::Context context;
    CHECK(context.initializeHeadless());
    EventQueue events;
    Renderer renderer(context.getInstance(), context.getDevice(), context.getQueue(), events);
    // Uploads a sky, bakes the light of it, disposes it, and gives the textures that still hold memory.
    const auto cycle = [&] {
        const auto sky = std::make_shared<DataTexture>();
        sky->mapping = 303;
        sky->width() = 128;
        sky->height() = 64;
        sky->data().assign(size_t(sky->width()) * sky->height() * 4, 255);
        sky->needsUpdate();
        std::array<DrawItem, 1> items{};
        items[0].envMap = sky.get();
        const int before = live;
        bool ready = false;
        for (int i = 0; i < 5000 && !(ready = renderer.prepareEnvironments(items)); ++i) {
            renderer.poll();
            events.drain();
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        CHECK(ready);
        CHECK(live > before);
        sky->dispose();
        CHECK(renderer.prepareEnvironments({}));
        CHECK(renderer.materialTextureCount() == 0);
        return live;
    };
    const int first = cycle();  // the shared tables of the bake stay
    for (int turn = 0; turn < 3; ++turn) {
        const int now = cycle();
        if (now != first) std::fprintf(stderr, "turn %d: %d textures, %d at first\n", turn, now, first);
        CHECK(now == first);
    }
}

void multisampled() { resizes(false); }
void temporal() { resizes(true); }

}  // namespace

TN_TEST_MAIN({"multisampled", multisampled}, {"temporal", temporal}, {"disposed", disposed})
