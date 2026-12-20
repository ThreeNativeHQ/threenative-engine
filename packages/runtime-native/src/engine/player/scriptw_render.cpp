#include "engine/renderer/presentation.h"
#include <SDL3/SDL.h>
#include <filesystem>
#include "mystral/platform/input.h"
#include "mystral/platform/window.h"
#include "mystral/console_markers.h"
#ifdef TN_SCRIPTW_HUD
#include "mystral/platform/ui_overlay.h"
#include "mystral/canvas/canvas2d.h"
#include <cerrno>
#include <deque>
extern "C" int tn_css_ui_backdrop(int (*source)(uint8_t*, size_t));
static int playerBackdrop(uint8_t* dst, size_t size);
#endif
// The in-process player resolves handles just as the V8 and Wasm hosts do.
// The generated scriptw module sees only its numeric object IDs.
#include "engine/abi/abi_internal.h"
#include "threenative/abi/tn_anim.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/assets/gltf/loader.h"
#include "engine/renderer/compute.h"
#include "engine/player/replay_storage.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/render_target_pass.h"
#include "mystral/webgpu/context.h"

#include <algorithm>
#include <numeric>
#include <vector>
#include <chrono>
#include <cstdlib>
#include <cmath>
#include "engine/foundation/flags.h"
#include <cstdio>
#include <cstring>
#include <stdexcept>

extern "C" tn_handle_t bind_handle(double id);

using namespace tn::engine;

// The surface is fixed for the lifetime of the player: any 16:9 size, as a playtest viewport asks.
extern "C" uint32_t playerSurfaceSize() {
    const char* mode = flags::read<flags::ScriptwWindow>();
    if (!mode) return 128;
    unsigned width = 0, height = 0;
    char tail = 0;
    if (std::sscanf(mode, "%ux%u%c", &width, &height, &tail) == 2 && width >= 64 && width <= 16384 &&
        width % 16 == 0 && height == width * 9 / 16) return width;
    std::fprintf(stderr, "TN_SCRIPTW_WINDOW expects a 16:9 WIDTHxHEIGHT with WIDTH a multiple of 16, got %s\n", mode);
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

// Read a model's relative uri beside it under TN_PLAYER_ASSETS, as the V8 player does inside TNPK:
// the cook moves shared images to ../shared. Nothing outside the asset root resolves.
static std::vector<uint8_t> readBeside(const std::string& model, const std::string& uri) {
    const char* root = flags::read<flags::PlayerAssets>();
    if (!root || uri.empty() || uri.starts_with('/') || uri.find("://") != std::string::npos ||
        uri.find('\\') != std::string::npos) return {};
    // A site-absolute model URL (/village/houses.glb) names the asset root, as the web serves it.
    const std::string_view path = std::string_view(model).substr(model.find_first_not_of('/') == std::string::npos ? model.size() : model.find_first_not_of('/'));
    const auto separator = path.find_last_of('/');
    const std::string directory = separator == std::string::npos ? std::string{} : std::string(path.substr(0, separator + 1));
    const auto relative = std::filesystem::path(directory + uri).lexically_normal();
    if (relative.empty() || relative.has_root_path() || *relative.begin() == "..") return {};
    std::FILE* file = std::fopen((std::filesystem::path(root) / relative).c_str(), "rb");
    // A model loaded by its source URL (assets/x.glb, see host.c) reads its cooked images beside x.glb.
    if (!file && *relative.begin() == "assets")
        file = std::fopen((std::filesystem::path(root) / relative.lexically_relative("assets")).c_str(), "rb");
    if (!file) return {};
    std::vector<uint8_t> data;
    uint8_t chunk[65536];
    for (size_t n; (n = std::fread(chunk, 1, sizeof(chunk), file)) > 0;) data.insert(data.end(), chunk, chunk + n);
    std::fclose(file);
    return data;
}

extern "C" double playerDecodeModel(const uint8_t* bytes, size_t size, const uint8_t* path, size_t pathSize) try {
    pendingClips.clear();
    if (!bytes || !size) return 0;
    const std::string modelPath(reinterpret_cast<const char*>(path), path ? pathSize : 0);
    std::deque<std::vector<uint8_t>> files;
    gltf::LoadOptions options;
    options.readUri = [&](const std::string& uri) -> std::span<const uint8_t> {
        files.push_back(readBeside(modelPath, uri));
        return files.back();
    };
    auto model = gltf::load({bytes, size}, options);
    if (!model.error.empty()) throw std::runtime_error(model.error);
    if (!model.scene) throw std::runtime_error("missing default scene");
    std::string undecoded;
    model.scene->traverse([](Object3D& object, void* result) {
        auto* mesh = dynamic_cast<Mesh*>(&object);
        if (!mesh || !mesh->material) return;
        for (const auto& [slot, map] : mesh->material->maps)
            if (map && !map->hasImage() && static_cast<std::string*>(result)->empty())
                *static_cast<std::string*>(result) = slot + " on " + object.name;
    }, &undecoded);
    if (!undecoded.empty())
        throw std::runtime_error("TN_NATIVE_GLTF_IMAGE_UNSUPPORTED " + modelPath + ": " + undecoded);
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

static bool playerFlag(const char* name, const char* value, bool fallback = false) {
    if (!value || !*value) return fallback;
    if (!std::strcmp(value,"1") || !std::strcmp(value,"on")) return true;
    if (!std::strcmp(value,"0") || !std::strcmp(value,"off")) return false;
    throw std::runtime_error(name);
}

// Same span as the desktop host: wall time includes present, thread CPU excludes it.
struct FrameMeter {
    using Clock = std::chrono::steady_clock;
    Clock::time_point start, previous;
    uint64_t gpuSamples = 0;
    double cpuStart = 0;
    uint32_t frame = 0;
    bool enabled = false;
    bool gpu = false;
    uint32_t window = 0;
    std::vector<double> intervals, durations, gpuMs;

    static void distribution(const char* name, std::vector<double>& values) {
        std::sort(values.begin(), values.end());
        const double mean = std::accumulate(values.begin(), values.end(), 0.0) / values.size();
        const auto percentile = [&](double p){ return values[std::ceil(values.size()*p)-1]; };
        std::printf(",\"%s\":{\"samples\":%zu,\"mean\":%.6f,\"p50\":%.6f,\"p95\":%.6f,\"p99\":%.6f}",
            name, values.size(), mean, percentile(.50), percentile(.95), percentile(.99));
        values.clear();
    }

    void budget() {
        if (durations.size() != 300) return;
        const double elapsed = std::accumulate(intervals.begin(), intervals.end(), 0.0);
        const auto hitches = std::count_if(intervals.begin(), intervals.end(), [](double ms){return ms >= 2000;});
        std::printf(TN_MARKER_FRAME_BUDGET ":{\"window\":%u,\"frames\":%zu,\"presents\":%zu,"
                    "\"fps\":%.6f,\"presentedFps\":%.6f,\"hitches\":%lld",
                    ++window, durations.size(), durations.size(), 1000*intervals.size()/elapsed,
                    1000*intervals.size()/elapsed, static_cast<long long>(hitches));
        distribution("frame", durations);
        distribution("presented", intervals);
        if (!gpuMs.empty()) distribution("gpu", gpuMs);
        std::puts("}");
    }

    static double cpu() {
        timespec ts{};
        if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &ts)) throw std::runtime_error("TN_THREAD_CLOCK");
        return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
    }
    void finish(Clock::time_point swap, double cpuEnd, Renderer& renderer) {
        const auto now = Clock::now();
        const auto samples = renderer.gpuSamples();
        const auto ms = [](auto d){ return std::chrono::duration<double,std::milli>(d).count(); };
        std::printf(TN_MARKER_PLAYER_FRAME ":{\"frame\":%u,\"frameMs\":%.6f,\"cpuFrameMs\":%.6f,"
                    "\"cpuFrameCpuMs\":%.6f,\"presentedMs\":%.6f,\"gpuTiming\":{"
                    "\"enabled\":%s,\"fresh\":%s,\"elapsedMs\":%.6f}}\n",
                    frame, ms(now-start), ms(swap-start), cpuEnd-cpuStart,
                    previous == Clock::time_point{} ? 0 : ms(now-previous),
                    gpu ? "true" : "false", samples>gpuSamples ? "true" : "false",
                    samples ? renderer.lastGpuMs() : 0);
        durations.push_back(ms(now-start));
        if (previous != Clock::time_point{}) intervals.push_back(ms(now-previous));
        if (gpu && samples>gpuSamples) gpuMs.push_back(renderer.lastGpuMs());
        budget();
        previous = now;
        gpuSamples = samples;
    }
};
static FrameMeter meter;
extern "C" uint32_t playerBeginFrame(uint32_t frame) try {
    if (!meter.frame) {
        meter.enabled = playerFlag(flags::PlayerMetrics.name, flags::read<flags::PlayerMetrics>());
        meter.gpu = meter.enabled && playerFlag(flags::PlayerGpuTiming.name, flags::read<flags::PlayerGpuTiming>());
    }
    meter.frame = frame;
    if (meter.enabled) {
        meter.start = FrameMeter::Clock::now();
        meter.cpuStart = FrameMeter::cpu();
    }
    return 1;
} catch (const std::exception& e) {
    std::fprintf(stderr,"TN_SCRIPTW_METRICS: %s\n",e.what());
    return 0;
}

struct Desktop {
    SDL_Window* window = nullptr;
    bool hudActive = false;
    bool hudPress = false;
    bool hudRightPress = false;
    bool quit = false;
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
        if (!flags::read<flags::ScriptwWindow>()) {
#ifdef TN_SCRIPTW_HUD
            throw std::runtime_error("TN_SCRIPTW_HUD requires a window");
#endif
            if (!device->initializeHeadless()) throw std::runtime_error("headless initialization failed");
            return;
        }
        SDL_SetHint(SDL_HINT_VIDEO_DRIVER, "x11");
#ifdef TN_SCRIPTW_WEB_UI
        // As the V8 player: the web view attaches to an X11 surface, so GTK takes X11 too.
        setenv("GDK_BACKEND", "x11", 1);
#endif
        if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS)) throw std::runtime_error(SDL_GetError());
        const auto size = playerSurfaceSize();
        SDL_WindowFlags flags = SDL_WINDOW_VULKAN;
        // A capture reads the window, and a window manager fits a display-sized window into its work
        // area (1920x1016 under KWin's panel and title bar). Borderless fullscreen at the display's own
        // size keeps the requested client area. A smaller window already fits.
        if (const char* hold = flags::read<flags::ScriptwCaptureFrame>(); hold && *hold) {
            const SDL_DisplayMode* mode = SDL_GetDesktopDisplayMode(SDL_GetPrimaryDisplay());
            if (mode && mode->w == static_cast<int>(size) && mode->h == static_cast<int>(playerSurfaceHeight()))
                flags |= SDL_WINDOW_FULLSCREEN;
        }
        // TN_PLAYER_FULLSCREEN, as the V8 player reads it (run.cpp): the launcher sets it from
        // `display.fullscreen`, and --fullscreen or --windowed override it.
        if (const char* full = flags::read<flags::PlayerFullscreen>();
            full && (std::strcmp(full, "1") == 0 || std::strcmp(full, "on") == 0))
            flags |= SDL_WINDOW_FULLSCREEN;
        window = SDL_CreateWindow("ThreeNative Scriptw", size, playerSurfaceHeight(), flags);
        if (!window) throw std::runtime_error(SDL_GetError());
        if (flags & SDL_WINDOW_FULLSCREEN) SDL_SyncWindow(window);
        auto properties = SDL_GetWindowProperties(window);
        auto display = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, nullptr);
        auto id = SDL_GetNumberProperty(properties, SDL_PROP_WINDOW_X11_WINDOW_NUMBER, 0);
        if (!display || !id || !device->initialize() ||
            !device->createSurfaceWithDisplay(display, reinterpret_cast<void*>(static_cast<uintptr_t>(id)),
                                              mystral::webgpu::Context::PLATFORM_XLIB) ||
            !device->configureSurface(size, playerSurfaceHeight(), playerFlag(flags::PlayerVsync.name, flags::read<flags::PlayerVsync>(),true)))
            throw std::runtime_error("TN_SCRIPTW_SURFACE");
        presenter = std::make_unique<Presenter>(*device);
#ifdef TN_SCRIPTW_HUD
        mystral::platform::setUiOverlayWindow(window);
        const char* dir = flags::read<flags::ScriptwUi>();
#ifdef TN_SCRIPTW_WEB_UI
        // PRD-1003: the game's own web UI in the WebKit overlay the V8 player uses, fed tn:state frames.
        if (!dir || !mystral::platform::attachDesktopUiOverlay(dir))
            throw std::runtime_error("TN_SCRIPTW_HUD_ATTACH");
        hudActive = true;
#else
        if (!dir || !mystral::platform::attachDesktopCssUi(dir))
            throw std::runtime_error("TN_SCRIPTW_HUD_ATTACH");
#endif
        if (tn_css_ui_backdrop(playerBackdrop) != 1)
            throw std::runtime_error("TN_SCRIPTW_HUD_BACKDROP");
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
static std::string adapterFields[2];
extern "C" int32_t playerAdapterField(uint32_t field, uint8_t* out, size_t capacity) {
    if (field >= 2) return -1;
    const auto& text = adapterFields[field];
    if (text.size() > INT32_MAX) return -1;
    if (capacity >= text.size() && !text.empty()) std::memcpy(out, text.data(), text.size());
    return static_cast<int32_t>(text.size());
}
extern "C" uint32_t playerAdapter() try {
    WGPUAdapterInfo info = {};
    if (wgpuAdapterGetInfo(playerDevice().getAdapter(), &info) != WGPUStatus_Success) return 0;
    const auto type = info.adapterType;
    const auto text = [](WGPUStringView view) {
        if (!view.data) return std::string{};
        return view.length == WGPU_STRLEN ? std::string(view.data) : std::string(view.data,view.length);
    };
    adapterFields[0] = text(info.vendor);
    adapterFields[1] = text(info.architecture);
    wgpuAdapterInfoFreeMembers(info);
    if (type == WGPUAdapterType_CPU) return 2;
    if (type == WGPUAdapterType_DiscreteGPU) return 3;
    if (type == WGPUAdapterType_IntegratedGPU) return 4;
    return 1;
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
        : renderer(context.getInstance(), context.getDevice(), context.getQueue(), events) {
        renderer.setGpuTimer(playerFlag(flags::PlayerMetrics.name, flags::read<flags::PlayerMetrics>()) && playerFlag(flags::PlayerGpuTiming.name, flags::read<flags::PlayerGpuTiming>()));
    }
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
static unsigned pendingStorage = 0;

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
        --pendingStorage;
        copy->ready = true;
    });
    if (status == GpuStatus::Ok) ++pendingStorage;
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

static std::vector<uint8_t> readPixels(RenderTarget* target, uint32_t x, uint32_t y, uint32_t width, uint32_t height, bool presented = false) {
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
    const auto status = target ? readRenderTarget(*target, x, y, width, height, done) :
                        presented ? renderer.readPresented(done) : renderer.readPixels(done);
    if (status != GpuStatus::Ok) {
        std::fprintf(stderr, "TN_SCRIPTW_READBACK: status=%d target=%p presented=%d\n", int(status), (void*)target, presented ? 1 : 0);
        return {};
    }
    // Bounded by a deadline, never by a sleep (native_engine_no_blocking_waits): the copy lands on a later drain.
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    while (!capture->done && std::chrono::steady_clock::now() < deadline) {
        renderer.poll();
        events.drain();
    }
    if (!capture->done) std::fprintf(stderr, "TN_SCRIPTW_READBACK: timeout target=%p\n", (void*)target);
    return std::move(capture->pixels);
}

extern "C" uint32_t playerReadTarget(double id, uint32_t x, uint32_t y, uint32_t width, uint32_t height, uint8_t* out,
                                     size_t length) try {
    auto* target = targetOf(id);
    // FloatType reads float32 rows; every other type reads the engine's half rows (render_target_pass.h).
    if (!target || !out || !length || width > 16384 || height > 16384 ||
        size_t(width) * height * 4 * (target->texture->isFloat() ? sizeof(float) : 2) != length)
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

static double lastWorldPass[8]{};
static uint32_t draw(double sceneId, double cameraId, bool warmup, RenderTarget* target = nullptr,
                     double targetSceneId = 0) try {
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
        auto* lit = targetSceneId == 0 ? scene : tn::abi::objectOf(bind_handle(targetSceneId));
        if (!lit || !tn::binding::isObject3DClass(lit->cls)) return 0;
        auto pipelines = database.compileAsync(renderer, *static_cast<Object3D*>(scene->ptr.get()),
                                               *static_cast<Camera*>(camera->ptr.get()),
                                               static_cast<Object3D*>(lit->ptr.get()));
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
        for (const auto& pipeline : pipelines) {
            while (!pipeline->ready()) {
                renderer.poll();
                events.drain();
                if (std::chrono::steady_clock::now() >= deadline)
                    throw std::runtime_error("pipeline warmup timed out");
            }
            if (!pipeline->get())
                throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: async creation returned null");
        }
        return 1;
    }
    renderer.setGpuTimerSourceFrame(meter.frame);
    uint64_t result = 0;
    const auto renderDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    do {
        result = database.render(renderer, *static_cast<Object3D*>(scene->ptr.get()), *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1});
        if (result || !renderer.environmentPending()) break;
        renderer.poll();
        events.drain();
        if (std::chrono::steady_clock::now() >= renderDeadline)
            throw std::runtime_error("environment bake timed out");
    } while (true);
    if (!result || !renderer.lastFrame().draws) {
        std::fprintf(stderr, "TN_SCRIPTW_RENDER: empty result=%llu draws=%u\n",
                     static_cast<unsigned long long>(result), renderer.lastFrame().draws);
        for (const auto& d : renderer.diagnostics()) std::fprintf(stderr, "  %s\n", d.c_str());
        return 0;
    }

    // Match V8Game::frameDrawn. An asynchronous resolve during swap belongs to the next draw.
    const bool timed = meter.gpu && renderer.gpuSamples() && meter.frame >= renderer.gpuSourceFrame();
    lastWorldPass[4] = timed ? double(renderer.gpuSourceFrame()) : -1;
    lastWorldPass[5] = timed ? renderer.lastGpuMs() : -1;
    lastWorldPass[6] = timed ? double(meter.frame - renderer.gpuSourceFrame()) : -1;
    lastWorldPass[7] = double(renderer.pipelines().compiles());
    if (desktop().presenter) return 1;
    const auto pixels = readPixels(nullptr, 0, 0, size, playerSurfaceHeight());
    if (pixels.size() != size * playerSurfaceHeight() * 4) {
        std::fprintf(stderr, "TN_SCRIPTW_READBACK: got=%zu want=%zu size=%u height=%u draws=%u\n",
                     pixels.size(), size_t(size) * playerSurfaceHeight() * 4, size, playerSurfaceHeight(), renderer.lastFrame().draws);
        return 0;
    }
    // A loading cover or fade-to-black is a uniform frame, not a failed draw: the headless loop
    // requires a non-zero checksum, so return one rather than rejecting the frame.
    uint32_t hash = 2166136261u;
    for (size_t i = 0; i < pixels.size(); ++i)
        hash = (hash ^ pixels[i]) * 16777619u;
    return hash == 0 ? 1 : hash;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_RENDER: %s\n", error.what());
    return 0;
}

extern "C" uint32_t playerCompile(double sceneId, double cameraId) { return draw(sceneId, cameraId, true); }
// three's compileAsync(root, camera, targetScene): the pipelines root's draw takes under targetScene's lights.
extern "C" uint32_t playerCompileIn(double rootId, double cameraId, double sceneId) {
    return draw(rootId, cameraId, true, nullptr, sceneId);
}
extern "C" uint32_t playerRender(double sceneId, double cameraId) { return draw(sceneId, cameraId, false); }

// core's transparent canvas layer (a canvas HUD) over this frame's output, as v8_main.cpp drawOverlay
// draws it: its own renderer and database, no clear, no post, no tone curve.
extern "C" uint32_t playerRenderOverlay(double sceneId, double cameraId) try {
    auto* scene = tn::abi::objectOf(bind_handle(sceneId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!scene || !tn::binding::isObject3DClass(scene->cls) || !camera || camera->cls != "OrthographicCamera") return 0;
    auto& renderer = playerRenderer().renderer;
    if (!renderer.outputColorView()) return 0;
    static RenderDatabase overlayDatabase;
    Renderer& target = renderer.overlayRenderer();
    Renderer::PresentScope present(target, renderer.outputColorView(), WGPUTextureFormat_RGBA8Unorm);
    overlayDatabase.render(target, *static_cast<Object3D*>(scene->ptr.get()), *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 0});
    for (const auto& diagnostic : overlayDatabase.diagnostics()) std::fprintf(stderr, "TN_SCRIPTW_OVERLAY: %s\n", diagnostic.c_str());
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_OVERLAY: %s\n", error.what());
    return 0;
}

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

// three's RenderPipeline / renderer.setOutputNode on the main player renderer.
extern "C" uint32_t playerSetPostGraph(double graphId) try {
    if (!(graphId >= 0 && graphId <= 9007199254740991. && graphId == std::floor(graphId))) return 0;
    auto graph = graphId ? tn::abi::tslNode(tn_context(), static_cast<uint64_t>(graphId)) : shader::graph::Node{};
    if (graphId && !graph) return 0;
    playerRenderer().renderer.setPostGraph(graph);
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_POST_GRAPH: %s\n", error.what());
    return 0;
}

// One synchronous rig. The mixer owns stride history across steady ticks, as on V8.
extern "C" uint32_t playerAnimationTick(double mixer, double action, double body, double dt,
                                        double speed, double rate, bool sync, bool reset, bool step,
                                        uint8_t* output, size_t size) {
    double result[3]{};
    if (!output || size != sizeof(result)) return 0;
    const tn_handle_t handles[] = {bind_handle(mixer), bind_handle(action), bind_handle(body ? body : mixer)};
    const auto flags = TN_ANIM_RIG_ACTION | (body ? TN_ANIM_RIG_BODY : 0u) | (step ? TN_ANIM_RIG_STEP : 0u) |
        (sync ? TN_ANIM_RIG_STRIDE_SYNC : 0u) | (reset ? TN_ANIM_RIG_RESET : 0u);
    const double values[TN_ANIM_RIG_VALUES] = {dt, dt, speed, rate, double(flags)};
    tn_diagnostic_t diagnostic{};
    if (tn_anim_tick(tn_context(), handles, values, 1, result, &diagnostic) != TN_OK) {
        std::fprintf(stderr, "TN_NATIVE_ANIMATION: %s\n", diagnostic.message);
        tn_diagnostic_release(&diagnostic);
        return 0;
    }
    std::memcpy(output, result, size);
    return 1;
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
    return counter < 8 ? lastWorldPass[counter] : -1;
}

// The scene attachment is HDR, before exposure or AA. The post sibling owns it until reset.
static Renderer* meterSource = nullptr;
extern "C" uint32_t playerDrawMeter(double targetId, double rootId, double cameraId) try {
    if (!meterSource) return 2;  // seed on first draw
    auto* target = targetOf(targetId);
    auto* root = tn::abi::objectOf(bind_handle(rootId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!target || !root || !tn::binding::isObject3DClass(root->cls) || !camera ||
        camera->cls != "OrthographicCamera") return 0;
    const auto refused = renderToTarget(*meterSource, *target, *static_cast<Object3D*>(root->ptr.get()),
                                        *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1}, false);
    if (!refused.empty()) throw std::runtime_error(refused.front());
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_NATIVE_METER_INPUT: %s\n", error.what());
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
    static std::unique_ptr<Post> current, previous, antialias;
    if (!graphId && !targetId && !rootId && !cameraId && !samples) {
        meterSource = nullptr;
        current.reset();
        previous.reset();
        antialias.reset();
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
    // The final fullscreen AA pass is independent of the two alternating exposure histories.
    auto& selected = samples == 1 ? antialias : current;
    if (samples == 1) {
        if (!antialias || antialias->graph != graph) antialias = std::make_unique<Post>(main.renderer, graph);
    } else if (!current || current->graph != graph) {
        meterSource = nullptr;
        if (previous && previous->graph == graph) current.swap(previous);
        else {
            auto next = std::make_unique<Post>(main.renderer, graph);
            previous = std::move(current);
            current = std::move(next);
        }
    }
    auto& renderer = *selected->renderer;
    auto& database = selected->database;
    database.shadowMapEnabled = main.database.shadowMapEnabled;
    database.shadowMapType = main.database.shadowMapType;
    renderer.setSampleCount(samples ? samples : 1);
    renderer.setSize(target->width, target->height);
    auto view = renderTargetView(main.renderer, *target);
    if (!view) return 0;
    Renderer::PresentScope output(renderer, view, WGPUTextureFormat_RGBA16Float);
    // The sibling has its own PMREM cache. render() advances a pending bake one packet and draws nothing, so only a
    // frame that waits on a bake draws again: a baked scene costs one prepare, as on V8. A compile prepare before
    // every frame doubled the projection work and consumed the batch rows' moves (the windmill sails held a pose).
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    bool drawn = false;
    while (!(drawn = database.render(renderer, *static_cast<Object3D*>(root->ptr.get()),
                                     *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1})) &&
           renderer.environmentPending()) {
        renderer.poll();
        main.events.drain();
        if (std::chrono::steady_clock::now() >= deadline)
            throw std::runtime_error("post environment bake timed out");
    }
    if (!database.diagnostics().empty()) throw std::runtime_error(database.diagnostics().front());
    for (const auto& diagnostic : renderer.diagnostics()) {
        // Transparent draws use depth-derived normals. Keep the renderer's note visible.
        if (!diagnostic.starts_with("TN_POST_NORMAL_SKIPPED: ")) throw std::runtime_error(diagnostic);
        std::fprintf(stdout, "%s\n", diagnostic.c_str());
    }
    if (drawn && samples != 1) {
        meterSource = &renderer;
        recordWorld(renderer.lastFrame());
    } else if (drawn) {
        // V8 runs AA in the world graph. Its input here is a separate copy of that world.
        lastWorldPass[0] += renderer.lastFrame().postDraws;
        lastWorldPass[1] += renderer.lastFrame().postDraws;
    }
    return drawn;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_POST: %s\n", error.what());
    return 0;
}

#ifdef TN_SCRIPTW_HUD
// Read the resolved game texture before UI composition. The CSS painter
// requests it at most once per frame and only for a live backdrop blur.
static int playerBackdrop(uint8_t* dst, size_t size) try {
    const auto width = playerSurfaceSize(), height = playerSurfaceHeight();
    if (!dst || size != size_t(width) * height * 4) return 0;
    const auto pixels = readPixels(nullptr, 0, 0, width, height);
    if (pixels.size() != size) return 0;
    std::memcpy(dst, pixels.data(), size);
    static bool first = true;
    if (first) std::printf("TN_SCRIPTW_BACKDROP %ux%u\n", width, height);
    first = false;
    return 1;
} catch (...) {
    return 0;
}

// The CSS document is thread-local. Release it before C++ static destruction.
extern "C" void playerHudClose() {
    mystral::platform::detachDesktopUiOverlay();
    mystral::platform::setUiOverlayWindow(nullptr);
}

static double hudValue = NAN;
static bool hudDragging = false;
extern "C" double playerHudValue() { return hudValue; }
extern "C" uint32_t playerHudDragging() { return hudDragging; }

// The resolved, display-encoded scene is still separate from the CSS overlay
// until blitTo(). Encode only on demand, with the same stb writer as Mailbox.
extern "C" unsigned char* stbi_write_png_to_mem(const unsigned char*, int, int, int, int, int*);
static uint32_t hudCaptureBytes = 0;
extern "C" uint32_t playerHudCaptureBytes() { return hudCaptureBytes; }

static uint32_t saveScenePng(const std::vector<uint8_t>& pixels, uint32_t width, uint32_t height,
                             int64_t timestamp) {
    const char* home = flags::read<flags::Home>();
    if (!home || *home != '/' || !width || !height || pixels.size() != size_t(width) * height * 4) return 0;
    int length = 0;
    std::unique_ptr<unsigned char, decltype(&std::free)> png(
        stbi_write_png_to_mem(pixels.data(), width * 4, width, height, 4, &length), &std::free);
    constexpr unsigned char signature[] = {137, 80, 78, 71, 13, 10, 26, 10};
    if (!png || length < 8 || std::memcmp(png.get(), signature, sizeof(signature))) return 0;

    // Verify the encoded image itself. Alpha variation alone is not a scene.
    std::vector<uint8_t> decoded;
    uint32_t w, h;
    if (!gltf::decodeImage(png.get(), length, w, h, decoded) || w != width || h != height) return 0;
    size_t offset = 4;
    while (offset < decoded.size() && !std::memcmp(decoded.data(), decoded.data() + offset, 3)) offset += 4;
    if (offset >= decoded.size()) return 0;

    const auto downloads = std::filesystem::path(home) / "Downloads";
    std::filesystem::create_directories(downloads);
    const auto stem = "scene-" + std::to_string(timestamp);
    for (unsigned attempt = 0; attempt < 100; ++attempt) {
        const auto path = downloads / (stem + (attempt ? "-" + std::to_string(attempt) : "") + ".png");
        auto* file = std::fopen(path.c_str(), "wbx");
        if (!file) {
            if (errno == EEXIST) continue;
            return 0;
        }
        const auto written = std::fwrite(png.get(), 1, length, file);
        if (std::fclose(file) != 0 || written != size_t(length)) {
            std::remove(path.c_str());
            return 0;
        }
        std::printf("TN_SCRIPTW_CAPTURE %ux%u %d bytes %s\n", width, height, length, path.c_str());
        return length;
    }
    return 0;
}

extern "C" uint32_t playerHudCapture() try {
    hudCaptureBytes = 0;
    const auto width = playerSurfaceSize(), height = playerSurfaceHeight();
    const auto now = std::chrono::system_clock::now().time_since_epoch();
    hudCaptureBytes = saveScenePng(readPixels(nullptr, 0, 0, width, height), width, height,
                                   std::chrono::duration_cast<std::chrono::milliseconds>(now).count());
    return hudCaptureBytes != 0;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_CAPTURE: %s\n", error.what());
    return 0;
}

extern "C" uint32_t playerHudModifiers() {
    const SDL_Keymod mods = SDL_GetModState();
    return ((mods & SDL_KMOD_CTRL) ? 1u : 0u) | ((mods & SDL_KMOD_SHIFT) ? 2u : 0u);
}
// prefers-reduced-motion as the CSS host answers it: the replay pin, else the desktop's GTK setting.
extern "C" uint32_t playerHudReducedMotion() {
    return static_cast<uint32_t>(mystral::platform::uiOverlayHostReducedMotion());
}
extern "C" uint32_t playerHudFullscreen() {
    return (SDL_GetWindowFlags(desktop().window) & SDL_WINDOW_FULLSCREEN) != 0;
}
extern "C" int32_t playerHudSetFullscreen(bool enabled) {
    auto& app = desktop();
    if (!SDL_SetWindowFullscreen(app.window, enabled) || !SDL_SyncWindow(app.window)) return -1;
    int w, h;
    if (!SDL_GetWindowSizeInPixels(app.window, &w, &h) || w <= 0 || h <= 0 ||
        !app.presenter->resize(w, h)) return -1;
    return static_cast<int32_t>(playerHudFullscreen());
}

extern "C" int tn_css_ui_canvas(uint32_t id, uint32_t width, uint32_t height, const uint8_t* pixels, size_t size);
extern "C" int tn_css_ui_canvas_pointer(uint32_t kind, float x, float y, uint32_t button);
#ifdef TN_SCRIPTW_WEB_UI
// The WebKit page paints its own canvases and backdrop; the native-css hooks have nothing to do.
extern "C" int tn_css_ui_backdrop(int (*)(uint8_t*, size_t)) { return 1; }
extern "C" int tn_css_ui_canvas(uint32_t, uint32_t, uint32_t, const uint8_t*, size_t) { return 1; }
extern "C" int tn_css_ui_canvas_pointer(uint32_t, float, float, uint32_t) { return 0; }
// The game posts tn:state frames and reads tn:intent / tn:ready frames back, as core's UI bridge does.
extern "C" uint32_t playerWebUi(const uint8_t* bytes, size_t length) {
    if (!bytes || !length || std::memchr(bytes, 0, length)) return 0;
    return mystral::platform::postUiMessage(std::string(reinterpret_cast<const char*>(bytes), length)) ? 1 : 0;
}
extern "C" int32_t playerWebUiTake(uint8_t* out, size_t capacity) {
    static std::string held;
    // The host's own frames stay here, as in the V8 player: hit regions decide which clicks the
    // page gets, so a page whose regions never land here can never be clicked.
    while (held.empty()) {
        if (!mystral::platform::takeUiMessage(held)) return -1;
        if (mystral::platform::applyUiHitRegionsFrame(held) || mystral::platform::applyUiFullscreenFrame(held)) held.clear();
    }
    if (held.size() > capacity) return -static_cast<int32_t>(held.size()) - 2;
    std::memcpy(out, held.data(), held.size());
    const auto size = static_cast<int32_t>(held.size());
    held.clear();
    return size;
}
#endif

// A first paint and its CSS element can arrive together. Hold each raster
// until the batch has mounted the element in the CSS document.
using HudCanvas = std::pair<uint32_t, mystral::canvas::ImageData>;
static std::vector<HudCanvas> pendingHudCanvases;
extern "C" uint32_t playerHudCanvas(uint32_t id, double handle) try {
    auto* object = tn::abi::objectOf(bind_handle(handle));
    if (!id || !object || (object->cls != "OffscreenCanvas" && object->cls != "HTMLCanvasElement")) return 0;
    auto* canvas = static_cast<mystral::canvas::Canvas2DContext*>(object->ptr.get());
    pendingHudCanvases.emplace_back(id, canvas->getImageData(0, 0, canvas->getWidth(), canvas->getHeight()));
    return 1;
} catch (...) {
    return 0;
}
static double hudPointX, hudPointY;
static unsigned hudButton;
extern "C" double playerHudPointX() { return hudPointX; }
extern "C" double playerHudPointY() { return hudPointY; }
extern "C" uint32_t playerHudButton() { return hudButton; }

// The CSS host queues one event for each listener along the bubble path.
// Its event wire format starts with type and id, before the optional dispatch.
extern "C" uint32_t playerHudAction() {
    std::string event;
    unsigned id;
    hudValue = NAN;
    hudDragging = false;
    while (mystral::platform::takeUiMessage(event)) {
        if (std::sscanf(event.c_str(), R"({"type":"canvas","id":%u,"x":%lf,"y":%lf,"button":%u})",
                        &id, &hudPointX, &hudPointY, &hudButton) == 4) return id;
        char phase[6] = {};
        double value;
        if (std::sscanf(event.c_str(), R"({"type":"change","id":%u,"value":%lf,"dragging":%5[a-z]})",
                        &id, &value, phase) == 3 && std::isfinite(value) &&
            (!std::strcmp(phase, "true") || !std::strcmp(phase, "false"))) {
            hudValue = value;
            hudDragging = !std::strcmp(phase, "true");
            return id;
        }
        if (std::sscanf(event.c_str(), R"({"type":"click","id":%u)", &id) == 1 ||
            std::sscanf(event.c_str(), R"({"type":"pointerdown","id":%u)", &id) == 1) return id;
    }
    return 0;
}

extern "C" uint32_t playerHud(const uint8_t* bytes, size_t length) try {
    if (!bytes || !length || std::memchr(bytes, 0, length)) return 0;
    if (!mystral::platform::postUiMessage(std::string(reinterpret_cast<const char*>(bytes), length))) return 0;
    std::vector<HudCanvas> uploads;
    uploads.swap(pendingHudCanvases);
    for (const auto& [id, image] : uploads) {
        if (tn_css_ui_canvas(id, image.width, image.height, image.data.data(), image.data.size()) != 1) return 0;
    }
    desktop().hudActive = true;
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_HUD: %s\n", error.what());
    return 0;
}

// Lockstep replay delivers a click where the harness says, by the route a real mouse takes in
// pumpPlayerEvents: kind 0 presses, 1 moves, 2 releases, at a point in 0..1 of the window.
extern "C" uint32_t playerReplayPointer(uint32_t kind, double x, double y) {
    using mystral::platform::uiOverlayRoutePointer;
    auto& app = desktop();
    const float nx = static_cast<float>(x), ny = static_cast<float>(y);
    if (kind == 1) {
        if (tn_css_ui_canvas_pointer(1, nx, ny, 0) == 1) return 1;
        return uiOverlayRoutePointer("pointermove", nx, ny, app.hudPress, 1) ? 1 : 0;
    }
    const bool down = kind == 0;
    const bool canvas = tn_css_ui_canvas_pointer(down ? 0 : 2, nx, ny, 0) == 1;
    const bool owned = canvas || uiOverlayRoutePointer(down ? "pointerdown" : "pointerup", nx, ny, down, 1);
    app.hudPress = down && owned;
    return owned ? 1 : 0;
}
#else
extern "C" uint32_t playerReplayPointer(uint32_t, double, double) { return 0; }
#endif

void mystral::platform::getWindowSize(int* width, int* height) {
    *width = playerSurfaceSize();
    *height = playerSurfaceHeight();
}

// Event deltas last one tick. Buttons and position are sampled alongside the held keys.
static float wheel = 0;
static void pumpPlayerEvents(Desktop& app) {
    SDL_Event event;
    while (SDL_PollEvent(&event)) {
        if (event.type == SDL_EVENT_QUIT) app.quit = true;
#ifdef TN_SCRIPTW_HUD
        if (app.hudActive && !SDL_GetWindowRelativeMouseMode(app.window)) {
            using mystral::platform::uiOverlayRoutePointer;
            int width, height;
            if (!SDL_GetWindowSize(app.window, &width, &height) || width <= 0 || height <= 0) continue;
            const float w = static_cast<float>(width), h = static_cast<float>(height);
            if (event.type == SDL_EVENT_MOUSE_MOTION) {
                if (tn_css_ui_canvas_pointer(1, event.motion.x / w, event.motion.y / h, 0) == 1) continue;
                uiOverlayRoutePointer("pointermove", event.motion.x / w, event.motion.y / h,
                                      event.motion.state & SDL_BUTTON_LMASK, 1);
            } else if ((event.type == SDL_EVENT_MOUSE_BUTTON_DOWN || event.type == SDL_EVENT_MOUSE_BUTTON_UP)
                       && (event.button.button == SDL_BUTTON_LEFT || event.button.button == SDL_BUTTON_RIGHT)) {
                const bool down = event.type == SDL_EVENT_MOUSE_BUTTON_DOWN;
                const bool right = event.button.button == SDL_BUTTON_RIGHT;
                const bool canvas = tn_css_ui_canvas_pointer(down ? 0 : 2, event.button.x / w, event.button.y / h,
                                                             right ? 2 : 0) == 1;
                if (right) {
                    app.hudRightPress = down && canvas;
                    continue;
                }
                const bool owned = canvas || uiOverlayRoutePointer(down ? "pointerdown" : "pointerup",
                    event.button.x / w, event.button.y / h, down, 1);
                app.hudPress = down && owned;
            } else if (event.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
                uiOverlayRoutePointer("pointercancel", 0, 0, 0, 1);
                tn_css_ui_canvas_pointer(3, 0, 0, 0);
                app.hudPress = app.hudRightPress = false;
            }
        }
#endif
        // Same units as the host DOM wheel mapping and core InputMap.
        if (event.type == SDL_EVENT_MOUSE_WHEEL) wheel += event.wheel.y * 1.2f;
    }
}

extern "C" int32_t playerLiveKeys(bool captured, uint8_t* out, size_t capacity) try {
    if (flags::read<flags::PlayerKeys>() || !flags::read<flags::ScriptwWindow>()) return 0;
    auto& app = desktop();
    if (app.hudActive) pumpPlayerEvents(app);
    else SDL_PumpEvents();
    auto* window = SDL_GetKeyboardFocus();
    if (window && SDL_GetWindowRelativeMouseMode(window) != captured &&
        !SDL_SetWindowRelativeMouseMode(window, captured))
        throw std::runtime_error(SDL_GetError());
    float x, y, dx, dy;
    auto buttons = SDL_GetMouseState(&x, &y);
    if (app.hudPress) buttons &= ~SDL_BUTTON_LMASK;
    if (app.hudRightPress) buttons &= ~SDL_BUTTON_RMASK;
    SDL_GetRelativeMouseState(&dx, &dy);
#ifdef TN_SCRIPTW_HUD
    // Fullscreen changes the window, while the player and CSS canvas remain
    // in the configured coordinate system.
    int width, height;
    if (SDL_GetWindowSize(app.window, &width, &height) && width > 0 && height > 0) {
        x *= static_cast<float>(playerSurfaceSize()) / width;
        y *= static_cast<float>(playerSurfaceHeight()) / height;
    }
#endif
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
    pumpPlayerEvents(app);
    if (app.quit) return 3;
    Presenter::Frame frame;
#ifdef TN_SCRIPTW_HUD
    if (app.hudActive) {
        mystral::platform::pumpUiOverlay();
        mystral::platform::UiOverlayFrame ui;
#ifdef TN_SCRIPTW_WEB_UI
        // WebKit paints on its own thread: compose its newest frame when there is one, as V8 does.
        static uint64_t uiCounter = 0, readyCounter = 0;
        static bool armed = false, revealed = false;
        static std::chrono::steady_clock::time_point readyAt;
        if (mystral::platform::uiOverlayFrame(ui)) {
            playerRenderer().renderer.setOverlay(ui.pixels, ui.width, ui.height, ui.counter, ui.stride, !ui.isRgba);
            uiCounter = ui.counter;
        }
        // On the web the page is the first paint, so the world never shows without its UI. Hold the
        // window until the page has said tn:ready and a frame painted after that is composed. The
        // 500 ms fallback keeps a page that paints nothing new from holding the window forever.
        if (!revealed) {
            const auto now = std::chrono::steady_clock::now();
            if (!armed && mystral::platform::uiReadyIntentReceived()) {
                armed = true;
                readyCounter = uiCounter;
                readyAt = now;
            }
            revealed = armed && (uiCounter > readyCounter || now - readyAt > std::chrono::milliseconds(500));
            if (!revealed) {
                SDL_Delay(4);
                return 1;
            }
        }
#else
        if (!mystral::platform::uiOverlayFrame(ui)) return 0;
        playerRenderer().renderer.setOverlay(ui.pixels, ui.width, ui.height, ui.counter, ui.stride, !ui.isRgba);
#endif
    }
#endif
    if (!app.presenter->begin(frame)) return 0;
    playerRenderer().renderer.blitTo(app.device->getQueue(), frame.color,
        static_cast<WGPUTextureFormat>(app.device->getPreferredFormat()));
    const auto swap = meter.enabled ? FrameMeter::Clock::now() : FrameMeter::Clock::time_point{};
    const double cpuEnd = meter.enabled ? FrameMeter::cpu() : 0;
    if (!app.presenter->present()) return 0;
    // As in the V8 player, service asynchronous readbacks and retirements
    // even on frames without a screenshot or an explicit storage read.
    auto& state = playerRenderer();
    for (int i = 0; i < 100000 && state.events.pending(); ++i) {
        state.renderer.poll();
        state.events.drain();
    }
    state.renderer.poll();
    state.events.drain();
    player::drainReplayStorage(state.renderer, pendingStorage);
    if (meter.enabled) meter.finish(swap,cpuEnd,state.renderer);
    static bool first = true;
    if (first) {
        std::printf("TN_SCRIPTW_PRESENT %ux%u\n", frame.width, frame.height);
        std::fflush(stdout);
    }
    first = false;
    // Use the same final blit (including the native HUD) as V8. A window manager can
    // expose an earlier buffer even while this thread waits for a screenshot.
    if (const char* hold = flags::read<flags::ScriptwCaptureFrame>(); hold && *hold &&
        (std::string(",") + hold + ",").find("," + std::to_string(meter.frame) + ",") != std::string::npos) {
        const auto* dir = flags::read<flags::ScriptwCaptureDir>();
        if (!dir || !*dir) return 0;
        const auto path = std::filesystem::path(dir) / std::to_string(meter.frame);
        const auto pixels = readPixels(nullptr, 0, 0, frame.width, frame.height, true);
        if (pixels.size() != size_t(frame.width) * frame.height * 4) return 0;
        auto* file = std::fopen(path.c_str(), "wbx");
        if (!file) return 0;
        const auto count = std::fwrite(pixels.data(), 1, pixels.size(), file);
        if (std::fclose(file) || count != pixels.size()) return 0;
        std::printf("TN_SCRIPTW_WINDOW_READY %u %ux%u\n", meter.frame, frame.width, frame.height);
        std::fflush(stdout);
        if (std::getchar() != '\n') throw std::runtime_error("TN_SCRIPTW_CAPTURE_ACK");
    }
    return 2;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_PRESENT_FAILED: %s\n", error.what());
    return 0;
}
