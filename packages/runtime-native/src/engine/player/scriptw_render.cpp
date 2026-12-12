// The in-process player resolves handles just as the V8 and Wasm hosts do.
// The generated scriptw module sees only its numeric object IDs.
#include "engine/abi/abi_internal.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/assets/gltf/loader.h"
#include "engine/renderer/compute.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/render_target_pass.h"
#include "mystral/webgpu/context.h"

#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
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

extern "C" tn_context_t* tn_context();
extern "C" double playerAdopt(tn_handle_t);

// The player drains clips synchronously before yielding back to the asset queue.
static thread_local std::vector<std::shared_ptr<animation::AnimationClip>> pendingClips;

extern "C" double playerDecodeModel(const uint8_t* bytes, size_t size) try {
    pendingClips.clear();
    if (!bytes || !size) return 0;
    auto model = gltf::load({bytes, size});
    if (!model.error.empty()) throw std::runtime_error(model.error);
    if (!model.scene) throw std::runtime_error("missing default scene");
    bool undecoded = false;
    model.scene->traverse([](Object3D& object, void* result) {
        auto* mesh = dynamic_cast<Mesh*>(&object);
        if (!mesh || !mesh->material) return;
        for (const auto& [slot, map] : mesh->material->maps)
            if (map && !map->hasImage()) *static_cast<bool*>(result) = true;
    }, &undecoded);
    if (undecoded) throw std::runtime_error("TN_NATIVE_GLTF_IMAGE_UNSUPPORTED");
    pendingClips = std::move(model.animations);
    return playerAdopt(tn::abi::shareObject(tn_context(), "Group", model.scene));
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_GLTF: %s\n", error.what());
    return 0;
}

extern "C" double playerModelClip(uint32_t index) try {
    if (index >= pendingClips.size()) {
        pendingClips.clear();
        return 0;
    }
    return playerAdopt(tn::abi::shareObject(tn_context(), "AnimationClip", pendingClips[index]));
} catch (const std::exception&) {
    pendingClips.clear();
    return -1;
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
    // Destroy graph textures while the renderer and its event queue are still live.
    tn_context_t* owner = tn_context();
    ~PlayerRenderer() { tn_context_destroy(owner, nullptr); }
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

extern "C" uint32_t playerCompute(double id) try {
    if (!(id >= 1 && id <= 9007199254740991. && id == std::floor(id))) return 0;
    auto node = tn::abi::tslNode(tn_context(), static_cast<uint64_t>(id));
    if (!node) return 0;
    playerRenderer().renderer.dispatchCompute(ComputeDispatch::of(node));
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_COMPUTE: %s\n", error.what());
    return 0;
}

extern "C" uint32_t playerShadows(uint32_t enabled, uint32_t type) try {
    auto& database = playerRenderer().database;
    if (enabled > 1 || (type != 1 && type != 2)) return 0;
    database.shadowMapEnabled = enabled;
    database.shadowMapType = type;
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_SHADOWS: %s\n", error.what());
    return 0;
}

static RenderTarget* targetOf(double id) {
    auto* object = tn::abi::objectOf(bind_handle(id));
    return object && object->cls == "RenderTarget" ? static_cast<RenderTarget*>(object->ptr.get()) : nullptr;
}

static std::vector<uint8_t> readPixels(RenderTarget* target, uint32_t x, uint32_t y, uint32_t width, uint32_t height) {
    auto& [owner, events, renderer, database] = playerRenderer();
    struct Capture {
        bool done = false;
        std::vector<uint8_t> pixels;
    };
    auto capture = std::make_shared<Capture>();
    auto done = [capture](GpuStatus status, std::vector<uint8_t> bytes) {
        if (status == GpuStatus::Ok)
            capture->pixels = std::move(bytes);
        capture->done = true;
    };
    const auto status = target ? readRenderTarget(*target, x, y, width, height, done) : renderer.readPixels(done);
    if (status != GpuStatus::Ok)
        return {};
    for (int i = 0; i < 4000 && !capture->done; ++i) {
        renderer.poll();
        events.drain();
        if (!capture->done)
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    return std::move(capture->pixels);
}

extern "C" uint32_t playerReadTarget(double id, uint32_t x, uint32_t y, uint32_t width, uint32_t height, uint8_t* out,
                                     size_t length) try {
    auto* target = targetOf(id);
    if (!target || !target->texture->isFloat() || !out || !length || width > 16384 || height > 16384 ||
        size_t(width) * height * 4 * sizeof(float) != length)
        return 0;
    const auto bytes = readPixels(target, x, y, width, height);
    if (bytes.size() != length)
        return 0;
    std::memcpy(out, bytes.data(), length);
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_READ_TARGET: %s\n", error.what());
    return 0;
}

static uint32_t draw(double sceneId, double cameraId, bool warmup, RenderTarget* target = nullptr) try {
    auto* scene = tn::abi::objectOf(bind_handle(sceneId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!scene || !tn::binding::isObject3DClass(scene->cls) || !camera ||
        (camera->cls != "PerspectiveCamera" && camera->cls != "OrthographicCamera"))
        return 0;

    const uint32_t size = playerSurfaceSize();
    auto& [owner, events, renderer, database] = playerRenderer();
    renderer.setSize(size, size);
    if (target) {
        const auto refused =
            renderToTarget(renderer, *target, *static_cast<Object3D*>(scene->ptr.get()),
                           *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1}, database.shadowMapEnabled);
        if (!refused.empty())
            throw std::runtime_error(refused.front());
        return 1;
    }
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
            if (!pipeline->get())
                throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: async creation returned null");
        }
        return 1;
    }
    if (!database.render(renderer, *static_cast<Object3D*>(scene->ptr.get()), *static_cast<Camera*>(camera->ptr.get()),
                         {0, 0, 0, 1}) ||
        !renderer.lastFrame().draws)
        return 0;

    const auto pixels = readPixels(nullptr, 0, 0, size, size);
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

extern "C" uint32_t playerDrawTarget(double targetId, double rootId, double cameraId) try {
    auto* target = targetOf(targetId);
    return target ? draw(rootId, cameraId, false, target) : 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_RENDER_TARGET: %s\n", error.what());
    return 0;
}

extern "C" uint32_t playerOutput(double mapping, double exposure, double customId) try {
    std::string refusal;
    if (!(customId >= 0 && customId <= 9007199254740991. && customId == std::floor(customId))) return 0;
    auto custom = customId ? tn::abi::tslNode(tn_context(), static_cast<uint64_t>(customId)) : nullptr;
    if ((customId && !custom) || (mapping != 5 && customId)) return 0;
    const auto state = outputStateOf(mapping, exposure, "srgb", refusal, custom);
    if (!state)
        throw std::runtime_error(refusal);
    playerRenderer().renderer.setOutput(*state);
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_OUTPUT: %s\n", error.what());
    return 0;
}

// A render target's ordinary sibling skips output. Run the scene post graph on
// an output-capable sibling instead, borrowing the HDR target for this draw.
extern "C" uint32_t playerDrawPost(double targetId, double rootId, double cameraId,
                                   double graphId, uint32_t samples) try {
    auto& main = playerRenderer();
    struct Post {
        std::unique_ptr<Renderer> renderer;
        RenderDatabase database;
        shader::graph::Node graph;
        Post(Renderer& owner, shader::graph::Node node)
            : renderer(owner.sibling()), database(owner.features()), graph(std::move(node)) {
            renderer->setPostGraph(graph);
        }
    };
    // Adaptation swaps between two graphs bound to different history targets.
    static std::unique_ptr<Post> current, previous;
    if (!graphId && !targetId && !rootId && !cameraId && !samples) {
        current.reset();
        previous.reset();
        return 1;
    }
    if (!(graphId >= 1 && graphId <= 9007199254740991. && graphId == std::floor(graphId)) ||
        (samples != 0 && samples != 1 && samples != 4)) return 0;
    auto graph = tn::abi::tslNode(tn_context(), static_cast<uint64_t>(graphId));
    auto* target = targetOf(targetId);
    auto* root = tn::abi::objectOf(bind_handle(rootId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!graph || !target || !target->texture || target->texture->type != kTextureHalfFloatType ||
        target->texture->format != kTextureRGBAFormat || target->layers > 1 || !target->more.empty() ||
        !root || !tn::binding::isObject3DClass(root->cls) || !camera ||
        (camera->cls != "PerspectiveCamera" && camera->cls != "OrthographicCamera")) return 0;
    if (!current || current->graph != graph) {
        if (previous && previous->graph == graph) current.swap(previous);
        else {
            auto next = std::make_unique<Post>(main.renderer, graph);
            previous = std::move(current);
            current = std::move(next);
        }
    }
    auto& renderer = *current->renderer;
    auto& database = current->database;
    database.shadowMapEnabled = main.database.shadowMapEnabled;
    database.shadowMapType = main.database.shadowMapType;
    renderer.setSampleCount(samples ? samples : 1);
    renderer.setSize(target->width, target->height);
    // The sibling has its own PMREM cache. Advance its bake before presenting.
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    while (!database.prepareEnvironments(renderer, *static_cast<Object3D*>(root->ptr.get()),
                                         *static_cast<Camera*>(camera->ptr.get()))) {
        renderer.poll();
        main.events.drain();
        if (std::chrono::steady_clock::now() >= deadline)
            throw std::runtime_error("post environment bake timed out");
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    }
    auto view = renderTargetView(main.renderer, *target);
    if (!view) return 0;
    Renderer::PresentScope output(renderer, view, WGPUTextureFormat_RGBA16Float);
    const bool drawn = database.render(renderer, *static_cast<Object3D*>(root->ptr.get()),
                                       *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1});
    if (!database.diagnostics().empty()) throw std::runtime_error(database.diagnostics().front());
    for (const auto& diagnostic : renderer.diagnostics()) {
        // Transparent draws use depth-derived normals. Keep the renderer's note visible.
        if (!diagnostic.starts_with("TN_POST_NORMAL_SKIPPED: ")) throw std::runtime_error(diagnostic);
        std::fprintf(stdout, "%s\n", diagnostic.c_str());
    }
    return drawn;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_POST: %s\n", error.what());
    return 0;
}
