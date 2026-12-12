#include "engine/renderer/presentation.h"
#include <SDL3/SDL.h>
#include "mystral/platform/input.h"
#include "mystral/platform/window.h"
#ifdef TN_SCRIPTW_HUD
#include "mystral/platform/ui_overlay.h"
#endif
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
#include <cstdlib>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <thread>

extern "C" tn_handle_t bind_handle(double id);

using namespace tn::engine;

// The two qualification surfaces are fixed for the lifetime of the player.
extern "C" uint32_t playerSurfaceSize() {
    const char* mode = std::getenv("TN_SCRIPTW_WINDOW");
    if (!mode) return 128;
    if (!std::strcmp(mode, "1920x1080")) return 1920;
    if (!std::strcmp(mode, "1280x720")) return 1280;
    std::fprintf(stderr, "TN_SCRIPTW_WINDOW expects 1920x1080 or 1280x720\n");
    std::exit(2);
}
extern "C" uint32_t playerSurfaceHeight() {
    const auto width = playerSurfaceSize();
    return width == 128 ? width : width * 9 / 16;
}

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

struct Desktop {
    SDL_Window* window = nullptr;
    bool hudActive = false;
    std::unique_ptr<mystral::webgpu::Context> device = std::make_unique<mystral::webgpu::Context>();
    std::unique_ptr<Presenter> presenter;
    ~Desktop() {
        presenter.reset();
        device.reset();
        if (window) {
            SDL_DestroyWindow(window);
            SDL_Quit();
        }
    }
    void open() {
        if (!std::getenv("TN_SCRIPTW_WINDOW")) {
#ifdef TN_SCRIPTW_HUD
            throw std::runtime_error("TN_SCRIPTW_HUD requires a window");
#endif
            if (!device->initializeHeadless()) throw std::runtime_error("headless initialization failed");
            return;
        }
        SDL_SetHint(SDL_HINT_VIDEO_DRIVER, "x11");
        if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS)) throw std::runtime_error(SDL_GetError());
        const auto size = playerSurfaceSize();
        window = SDL_CreateWindow("ThreeNative Scriptw", size, playerSurfaceHeight(), SDL_WINDOW_VULKAN);
        if (!window) throw std::runtime_error(SDL_GetError());
        auto properties = SDL_GetWindowProperties(window);
        auto display = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, nullptr);
        auto id = SDL_GetNumberProperty(properties, SDL_PROP_WINDOW_X11_WINDOW_NUMBER, 0);
        if (!display || !id || !device->initialize() ||
            !device->createSurfaceWithDisplay(display, reinterpret_cast<void*>(static_cast<uintptr_t>(id)),
                                              mystral::webgpu::Context::PLATFORM_XLIB) ||
            !device->configureSurface(size, playerSurfaceHeight(), true))
            throw std::runtime_error("TN_SCRIPTW_SURFACE");
        presenter = std::make_unique<Presenter>(*device);
#ifdef TN_SCRIPTW_HUD
        mystral::platform::setUiOverlayWindow(window);
        const char* dir = std::getenv("TN_SCRIPTW_UI");
        if (!dir || !mystral::platform::attachDesktopCssUi(dir))
            throw std::runtime_error("TN_SCRIPTW_HUD_ATTACH");
#endif
    }
};

static Desktop& desktop() {
    static auto state = [] {
        auto app = std::make_unique<Desktop>();
        app->open();
        return app;
    }();
    return *state;
}
static mystral::webgpu::Context& playerDevice() { return *desktop().device; }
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

// The event queue owns the completion, so disposing an in-flight copy only
// drops the script's reference. No script memory is retained across frames.
struct PlayerStorageRead {
    bool ready = false;
    std::vector<uint8_t> bytes;
};
using StorageTicket = std::shared_ptr<PlayerStorageRead>;

static BufferAttribute* playerGpuStorage(double id) {
    auto* object = tn::abi::objectOf(bind_handle(id));
    return object && object->cls == "InstancedBufferAttribute"
               ? static_cast<BufferAttribute*>(object->ptr.get()) : nullptr;
}

extern "C" StorageTicket* playerGpuStorageRead(double id) try {
    auto* attribute = playerGpuStorage(id);
    if (!attribute) return nullptr;
    auto copy = std::make_shared<PlayerStorageRead>();
    auto status = playerRenderer().renderer.readStorage(*attribute, [copy](GpuStatus result, std::vector<uint8_t> bytes) {
        if (result == GpuStatus::Ok) copy->bytes = std::move(bytes);
        copy->ready = true;
    });
    return status == GpuStatus::Ok ? new StorageTicket(copy) : nullptr;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_STORAGE_READ: %s\n", error.what());
    return nullptr;
}

extern "C" int32_t playerGpuStoragePoll(StorageTicket* ticket, uint8_t* out, size_t size) try {
    if (!ticket) return -1;
    auto& state = playerRenderer();
    state.renderer.poll();
    state.events.drain();
    if (!(*ticket)->ready) return 0;
    if ((*ticket)->bytes.size() != size || !size) return -1;
    std::memcpy(out, (*ticket)->bytes.data(), size);
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_STORAGE_POLL: %s\n", error.what());
    return -1;
}

extern "C" void playerGpuStorageDrop(StorageTicket* ticket) { delete ticket; }

extern "C" void playerGpuStorageRelease(double id) {
    if (auto* attribute = playerGpuStorage(id)) playerRenderer().renderer.releaseStorage(*attribute);
}

extern "C" uint32_t playerComputeBatch(const uint8_t* input, size_t size) try {
    if (size % sizeof(double)) return 0;
    std::vector<ComputeDispatch> passes;
    passes.reserve(size / sizeof(double));
    for (size_t offset = 0; offset < size; offset += sizeof(double)) {
        double id;
        std::memcpy(&id, input + offset, sizeof(id));
        if (!(id >= 1 && id <= 9007199254740991. && id == std::floor(id))) return 0;
        auto node = tn::abi::tslNode(tn_context(), static_cast<uint64_t>(id));
        if (!node) return 0;
        passes.push_back(ComputeDispatch::of(node));
    }
    bool ok = true;
    playerRenderer().renderer.dispatchCompute(passes, [&](const std::string& reason) {
        std::fprintf(stderr, "TN_NATIVE_COMPUTE: %s\n", reason.c_str());
        ok = false;
    });
    return ok;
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
    renderer.setSize(size, playerSurfaceHeight());
    if (target) {
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
        for (;;) {
            const auto refused =
                renderToTarget(renderer, *target, *static_cast<Object3D*>(scene->ptr.get()),
                               *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1}, database.shadowMapEnabled);
            if (!refused.empty()) throw std::runtime_error(refused.front());
            if (!renderTargetEnvironmentPending(*target)) break;
            // Target renderers batch submits until presentation. This bake waits on its own serial.
            renderer.gpu().flushSubmits();
            renderer.poll();
            events.drain();
            if (std::chrono::steady_clock::now() >= deadline)
                throw std::runtime_error("target environment bake timed out");
        }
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

    if (desktop().presenter) return 1;
    const auto pixels = readPixels(nullptr, 0, 0, size, playerSurfaceHeight());
    if (pixels.size() != size * playerSurfaceHeight() * 4)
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

// Reuse the engine's shadowNode record setter, including all atlas validation.
extern "C" uint32_t playerVirtualShadow(double shadow, double mapSize, const uint8_t* bytes, size_t size) {
    if (!bytes || size % sizeof(double)) return 0;
    const size_t count = size / sizeof(double);
    if (count < 5 || (count - 3) % 2) return 0;
    const size_t levels = (count - 3) / 2;
    std::vector<double> data(count);
    std::memcpy(data.data(), bytes, size);
    tn_value_t fields[22]{};
    size_t used = 0;
    auto field = [&](const char* name, uint32_t kind) -> tn_value_t& {
        auto& key = fields[used++];
        key.kind = TN_VALUE_STRING;
        key.text = name;
        key.count = std::strlen(name);
        auto& value = fields[used++];
        value.kind = kind;
        return value;
    };
    auto& clips = field("clipExtents", TN_VALUE_NUMBERS);
    clips.numbers = data.data(); clips.count = levels;
    auto& delays = field("invalidationDelay", TN_VALUE_NUMBERS);
    delays.numbers = data.data() + levels; delays.count = levels;
    field("minCasterTexels", TN_VALUE_NUMBER).number = data[count-3];
    field("staticAfterFrames", TN_VALUE_NUMBER).number = data[count-2];
    field("expensiveRefreshShare", TN_VALUE_NUMBER).number = data[count-1];
    field("mapSize", TN_VALUE_NUMBER).number = mapSize;
    field("moverMapSize", TN_VALUE_NUMBER).number = mapSize;
    for (const auto* flag : {"adaptiveCasterGate", "adaptiveRefresh", "shadowLodBias", "followViewFocus"})
        field(flag, TN_VALUE_BOOL).boolean = 1;
    tn_value_t record{};
    record.kind = TN_VALUE_RECORD;
    record.count = used / 2;
    record.values = fields;
    tn_diagnostic_t diagnostic{};
    if (tn_set(bind_handle(shadow), "shadowNode", &record, &diagnostic) == TN_OK) return 1;
    std::fprintf(stderr,"TN_NATIVE_VSM: %s\n",diagnostic.message);
    tn_diagnostic_release(&diagnostic);
    return 0;
}

static double lastWorldPass[4]{};
static void recordWorld(const Renderer::FrameStats& stats) {
    lastWorldPass[0] = double(stats.draws);
    lastWorldPass[1] = double(stats.triangles);
    lastWorldPass[2] = double(stats.shadowDraws);
    lastWorldPass[3] = double(stats.shadowTriangles);
}

// Snapshot only the world draw, before the fullscreen resolve and canvas overlay.
extern "C" uint32_t playerRecordWorld(double targetId) {
    if (targetId == 0) {
        recordWorld(playerRenderer().renderer.lastFrame());
        return 1;
    }
    const auto* target = targetOf(targetId);
    const auto* stats = target ? renderTargetFrameStats(*target) : nullptr;
    if (!stats) return 0;
    recordWorld(*stats);
    return 1;
}

extern "C" double playerWorldCounter(uint32_t counter) {
    return counter < 4 ? lastWorldPass[counter] : -1;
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
    if (drawn) recordWorld(renderer.lastFrame());
    return drawn;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_POST: %s\n", error.what());
    return 0;
}

#ifdef TN_SCRIPTW_HUD
// The CSS document is thread-local. Release it before C++ static destruction.
extern "C" void playerHudClose() {
    mystral::platform::detachDesktopUiOverlay();
    mystral::platform::setUiOverlayWindow(nullptr);
}

extern "C" uint32_t playerHud(const uint8_t* bytes, size_t length) try {
    if (!bytes || !length || std::memchr(bytes, 0, length)) return 0;
    if (!mystral::platform::postUiMessage(std::string(reinterpret_cast<const char*>(bytes), length))) return 0;
    desktop().hudActive = true;
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_HUD: %s\n", error.what());
    return 0;
}
#endif

void mystral::platform::getWindowSize(int* width, int* height) {
    *width = playerSurfaceSize();
    *height = playerSurfaceHeight();
}

// Event deltas last one tick. Buttons and position are sampled alongside the held keys.
static float wheel = 0;
extern "C" int32_t playerLiveKeys(bool captured, uint8_t* out, size_t capacity) try {
    if (std::getenv("TN_PLAYER_KEYS") || !std::getenv("TN_SCRIPTW_WINDOW")) return 0;
    SDL_PumpEvents();
    auto* window = SDL_GetKeyboardFocus();
    if (window && SDL_GetWindowRelativeMouseMode(window) != captured &&
        !SDL_SetWindowRelativeMouseMode(window, captured))
        throw std::runtime_error(SDL_GetError());
    float x, y, dx, dy;
    const auto buttons = SDL_GetMouseState(&x, &y);
    SDL_GetRelativeMouseState(&dx, &dy);
    const int length = std::snprintf(reinterpret_cast<char*>(out), capacity,
        "MouseX=%g,MouseY=%g,MouseDX=%g,MouseDY=%g,Scroll=%g%s%s%s%s%s",
        x, y, dx, dy, wheel,
        buttons & SDL_BUTTON_LMASK ? ",Mouse0" : "",
        buttons & SDL_BUTTON_MMASK ? ",Mouse1" : "",
        buttons & SDL_BUTTON_RMASK ? ",Mouse2" : "",
        buttons & SDL_BUTTON_X1MASK ? ",Mouse3" : "",
        buttons & SDL_BUTTON_X2MASK ? ",Mouse4" : "");
    if (length < 0 || size_t(length) >= capacity) return -1;
    wheel = 0;
    size_t used = size_t(length);
    int count = 0;
    const bool* held = SDL_GetKeyboardState(&count);
    for (int i = 0; i < count; ++i) {
        if (!held[i]) continue;
        auto code = mystral::platform::sdlKeyToDOMCode(0, i);
        if (code == "Unidentified") continue;
        if (used + code.size() + 1 > capacity) return -1;
        if (used) out[used++] = ',';
        std::memcpy(out + used, code.data(), code.size());
        used += code.size();
    }
    return static_cast<int32_t>(used);
} catch (...) {
    return -1;
}

extern "C" uint32_t playerPresent() try {
    auto& app = desktop();
    if (!app.presenter) return 1;
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        if (event.type == SDL_EVENT_QUIT) return 3;
        // Same units as the host DOM wheel mapping and core InputMap.
        if (event.type == SDL_EVENT_MOUSE_WHEEL) wheel += event.wheel.y * 1.2f;
    }
    Presenter::Frame frame;
#ifdef TN_SCRIPTW_HUD
    if (app.hudActive) {
        mystral::platform::pumpUiOverlay();
        mystral::platform::UiOverlayFrame ui;
        if (!mystral::platform::uiOverlayFrame(ui)) return 0;
        playerRenderer().renderer.setOverlay(ui.pixels, ui.width, ui.height, ui.counter, ui.stride, !ui.isRgba);
    }
#endif
    if (!app.presenter->begin(frame)) return 0;
    playerRenderer().renderer.blitTo(app.device->getQueue(), frame.color,
        static_cast<WGPUTextureFormat>(app.device->getPreferredFormat()));
    if (!app.presenter->present()) return 0;
    static bool first = true;
    if (first) std::printf("TN_SCRIPTW_PRESENT %ux%u\n", frame.width, frame.height);
    first = false;
    return 2;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_PRESENT_FAILED: %s\n", error.what());
    return 0;
}
