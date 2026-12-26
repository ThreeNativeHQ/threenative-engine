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
#include <condition_variable>  // TN_WORKER_ONLY: CssHudWorker parks its HUD thread and joins one paint
#include <deque>
#include <future>
#include <mutex>
#include <thread>
extern "C" int tn_css_ui_backdrop(int (*source)(uint8_t*, size_t));
extern "C" int tn_css_ui_canvas(uint32_t id, uint32_t width, uint32_t height, const uint8_t* pixels, size_t size);
static int playerBackdrop(uint8_t* dst, size_t size);
using HudCanvas = std::pair<uint32_t, mystral::canvas::ImageData>;
#endif
// The in-process player resolves handles just as the V8 and Wasm hosts do.
// The generated scriptw module sees only its numeric object IDs.
#include "engine/abi/abi_internal.h"
#include "threenative/abi/tn_anim.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/assets/gltf/loader.h"
#include "engine/renderer/compute.h"
#include "engine/renderer/lod/instanced_lod.h"
#include "engine/renderer/lod/model_lod.h"
#include "engine/player/replay_storage.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/gpu_resources.h"
#include "engine/renderer/render_target_pass.h"
#include "mystral/webgpu/context.h"

#if defined(__linux__)
#include <pthread.h>
#endif

#include <algorithm>
#include <numeric>
#include <unordered_set>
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
    if (!gltf::decodeImage(bytes, size, texture.width(), texture.height(), texture.data())) return 0;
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
    void finish(Clock::time_point swap, double cpuEnd, Renderer& renderer,
                int64_t overrideSamples = -1, double overrideGpuMs = 0) {
        const auto now = Clock::now();
        const auto samples = overrideSamples >= 0 ? static_cast<uint64_t>(overrideSamples) : renderer.gpuSamples();
        const double lastMs = overrideSamples >= 0 ? overrideGpuMs : (samples ? renderer.lastGpuMs() : 0);
        const auto ms = [](auto d){ return std::chrono::duration<double,std::milli>(d).count(); };
        std::printf(TN_MARKER_PLAYER_FRAME ":{\"frame\":%u,\"frameMs\":%.6f,\"cpuFrameMs\":%.6f,"
                    "\"cpuFrameCpuMs\":%.6f,\"presentedMs\":%.6f,\"gpuTiming\":{"
                    "\"enabled\":%s,\"fresh\":%s,\"elapsedMs\":%.6f}}\n",
                    frame, ms(now-start), ms(swap-start), cpuEnd-cpuStart,
                    previous == Clock::time_point{} ? 0 : ms(now-previous),
                    gpu ? "true" : "false", samples>gpuSamples ? "true" : "false",
                    lastMs);
        durations.push_back(ms(now-start));
        if (previous != Clock::time_point{}) intervals.push_back(ms(now-previous));
        if (gpu && samples>gpuSamples) gpuMs.push_back(lastMs);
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

#if defined(TN_SCRIPTW_HUD) && !defined(TN_SCRIPTW_WEB_UI)
struct PublishedHud {
    std::vector<uint8_t> pixels;
    uint32_t width = 0;
    uint32_t height = 0;
    uint32_t stride = 0;
    uint64_t counter = 0;
};

static bool uiDirUsesBackdropFilter(const char* dir) {
    if (!dir || !*dir) return false;
    std::error_code ec;
    for (std::filesystem::recursive_directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec)) {
        if (!it->is_regular_file(ec)) continue;
        const auto ext = it->path().extension();
        if (ext != ".css" && ext != ".html") continue;
        std::FILE* file = std::fopen(it->path().c_str(), "rb");
        if (!file) continue;
        std::string content;
        char buf[4096];
        size_t n = 0;
        while ((n = std::fread(buf, 1, sizeof(buf), file)) > 0) content.append(buf, n);
        std::fclose(file);
        if (content.find("backdrop-filter") != std::string::npos) return true;
    }
    return false;
}

class CssHudWorker {
public:
    ~CssHudWorker() { stop(); }

    bool start(const std::string& dir) {
        std::promise<bool> readyPromise;
        auto readyFuture = readyPromise.get_future();
        thread_ = std::thread([this, dir, ready = std::move(readyPromise)]() mutable {
#if defined(__linux__)
            pthread_setname_np(pthread_self(), "tn-hud");
#endif
            const bool ok = mystral::platform::attachDesktopCssUi(dir);
            {
                std::lock_guard lock(mutex_);
                attached_ = ok;
            }
            ready.set_value(ok);
            if (!ok) return;
            for (;;) {
                std::deque<Batch> pendingBatches;
                std::deque<std::function<void()>> pendingSync;
                {
                    std::unique_lock lock(mutex_);
                    work_.wait(lock, [this] { return stopping_ || hasWork(); });  // TN_WORKER_ONLY: only inside the HUD thread
                    if (stopping_ && !hasWork()) break;
                    busy_ = true;
                    pendingBatches.swap(batches_);
                    pendingSync.swap(syncOps_);
                    pumpRequested_ = false;
                }
                bool failed = false;
                for (const auto& batch : pendingBatches) {
                    if (!mystral::platform::postUiMessage(batch.json)) {
                        failed = true;
                        break;
                    }
                    for (const auto& [id, image] : batch.canvases) {
                        if (tn_css_ui_canvas(id, image.width, image.height, image.data.data(), image.data.size()) != 1) {
                            failed = true;
                            break;
                        }
                    }
                    if (failed) break;
                }
                for (auto& op : pendingSync) op();
                bool doRender = false;
                {
                    std::lock_guard lock(mutex_);
                    doRender = !stopping_ && !failed && attached_;
                }
                if (doRender) {
                    mystral::platform::pumpUiOverlay();
                    mystral::platform::UiOverlayFrame ui{};
                    if (mystral::platform::uiOverlayFrame(ui)) {
                        if (ui.counter != lastCounter_ || !latest_) {
                            auto next = std::make_shared<PublishedHud>();
                            next->width = ui.width;
                            next->height = ui.height;
                            next->stride = ui.stride;
                            next->counter = ui.counter;
                            const size_t bytes = size_t(ui.stride ? ui.stride : ui.width * 4) * ui.height;
                            next->pixels.assign(ui.pixels, ui.pixels + bytes);
                            lastCounter_ = ui.counter;
                            std::lock_guard lock(mutex_);
                            latest_ = std::move(next);
                        }
                    } else {
                        failed = true;
                    }
                }
                {
                    std::lock_guard lock(mutex_);
                    if (failed) paintFailed_ = true;
                    busy_ = false;
                    if (!hasWork()) idle_.notify_all();
                }
            }
            if (attached_) {
                mystral::platform::detachDesktopUiOverlay();
                std::lock_guard lock(mutex_);
                attached_ = false;
            }
        });
        const bool ok = readyFuture.get();
        if (!ok && thread_.joinable()) thread_.join();
        return ok;
    }

    void pushBatch(std::string json, std::vector<HudCanvas> canvases) {
        {
            std::lock_guard lock(mutex_);
            batches_.push_back({std::move(json), std::move(canvases)});
        }
        work_.notify_one();
    }

    void requestPumpIfIdle() {
        {
            std::lock_guard lock(mutex_);
            if (busy_ || hasWork() || stopping_) return;
            pumpRequested_ = true;
        }
        work_.notify_one();
    }

    void wait() {
        std::unique_lock lock(mutex_);
        idle_.wait(lock, [this] { return !busy_ && !hasWork(); });  // TN_WORKER_ONLY: CssHudWorker::wait paint join
    }

    template <typename Fn>
    auto runSync(Fn&& fn) -> decltype(fn()) {
        using Ret = decltype(fn());
        auto promise = std::make_shared<std::promise<Ret>>();
        auto future = promise->get_future();
        {
            std::lock_guard lock(mutex_);
            syncOps_.push_back([fn = std::forward<Fn>(fn), promise]() mutable {
                try {
                    if constexpr (std::is_void_v<Ret>) {
                        fn();
                        promise->set_value();
                    } else {
                        promise->set_value(fn());
                    }
                } catch (...) {
                    promise->set_exception(std::current_exception());
                }
            });
        }
        work_.notify_one();
        return future.get();
    }

    std::shared_ptr<const PublishedHud> latest() const {
        std::lock_guard lock(mutex_);
        return latest_;
    }

    bool failed() const {
        std::lock_guard lock(mutex_);
        return paintFailed_;
    }

    void stop() {
        if (!thread_.joinable()) return;
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
        }
        work_.notify_one();
        thread_.join();
    }

private:
    struct Batch {
        std::string json;
        std::vector<HudCanvas> canvases;
    };
    // Call with mutex_ held.
    bool hasWork() const { return !batches_.empty() || !syncOps_.empty() || pumpRequested_; }
    mutable std::mutex mutex_;
    std::condition_variable work_;  // TN_WORKER_ONLY: parks the HUD thread between batches
    std::condition_variable idle_;  // TN_WORKER_ONLY: CssHudWorker::wait, the first-paint and capture join
    std::deque<Batch> batches_;
    std::deque<std::function<void()>> syncOps_;
    bool pumpRequested_ = false;
    bool busy_ = false;
    bool stopping_ = false;
    bool attached_ = false;
    bool paintFailed_ = false;
    uint64_t lastCounter_ = 0;
    std::shared_ptr<const PublishedHud> latest_;
    std::thread thread_;
};
#endif

struct Desktop {
    SDL_Window* window = nullptr;
    bool hudActive = false;
    bool hudPress = false;
    bool hudRightPress = false;
    bool quit = false;
    std::unique_ptr<mystral::webgpu::Context> device = std::make_unique<mystral::webgpu::Context>();
    std::unique_ptr<Presenter> presenter;
    std::shared_ptr<GpuThread> gpuThread;
    std::shared_ptr<GpuThread> renderThread;
    std::vector<std::function<void()>> encodeJobs;
    std::vector<std::shared_ptr<void>> encodeKeepAlive;
    Renderer* pendingWorldRenderer = nullptr;
    bool firstPresented = false;
    bool renderJobPosted = false;
    bool gpuPresentInFlight = false;
    std::mutex stateMutex;
    std::exception_ptr renderError;  // guarded by stateMutex: first worker failure
    uint64_t presentPosted = 0;
    uint64_t presentCompleted = 0;
    uint64_t presentFailed = 0;
    double lastPresentCompletedMs = 0;
    double lastPresentIntervalMs = 0;
    bool havePresentCompletion = false;
#if defined(TN_SCRIPTW_HUD) && !defined(TN_SCRIPTW_WEB_UI)
    std::unique_ptr<CssHudWorker> hudWorker;
    std::shared_ptr<const PublishedHud> activeHud;
    uint64_t appliedHudCounter = 0;
#endif
    ~Desktop() {
        if (renderThread) renderThread->wait();
        renderJobPosted = false;
        encodeJobs.clear();
        encodeKeepAlive.clear();
        pendingWorldRenderer = nullptr;
        renderThread.reset();
        if (gpuThread) gpuThread->wait();
        gpuPresentInFlight = false;
        gpuThread.reset();
        if (renderError) {
            try { std::rethrow_exception(std::exchange(renderError, nullptr)); }
            catch (const std::exception& error) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR: %s\n", error.what()); }
            catch (...) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR\n"); }
        }
#if defined(TN_SCRIPTW_HUD) && !defined(TN_SCRIPTW_WEB_UI)
        if (hudWorker) {
            hudWorker->stop();
            hudWorker.reset();
        }
        activeHud.reset();
#endif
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
        if (!dir || !mystral::platform::attachDesktopUiOverlay(dir, device->sharedPictureLayouts()))
            throw std::runtime_error("TN_SCRIPTW_HUD_ATTACH");
        if (tn_css_ui_backdrop(playerBackdrop) != 1)
            throw std::runtime_error("TN_SCRIPTW_HUD_BACKDROP");
        hudActive = true;
#else
        const char* hudThreadFlag = flags::read<flags::HudThread>();
        const bool useHudWorker = dir && !(hudThreadFlag && std::strcmp(hudThreadFlag, "0") == 0) &&
                                  !uiDirUsesBackdropFilter(dir);
        if (useHudWorker) {
            hudWorker = std::make_unique<CssHudWorker>();
            if (!hudWorker->start(dir)) throw std::runtime_error("TN_SCRIPTW_HUD_ATTACH");
        } else {
            if (!dir || !mystral::platform::attachDesktopCssUi(dir))
                throw std::runtime_error("TN_SCRIPTW_HUD_ATTACH");
            if (tn_css_ui_backdrop(playerBackdrop) != 1)
                throw std::runtime_error("TN_SCRIPTW_HUD_BACKDROP");
        }
#endif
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
static void waitGpuThread(bool drain = true);
static void releasePostRenderers();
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
    ~PlayerRenderer() {
        auto& app = desktop();
        if (app.renderThread && app.renderJobPosted) {
            app.renderThread->wait();
            app.renderJobPosted = false;
        }
        if (app.gpuThread && app.gpuPresentInFlight) {
            app.gpuThread->wait();
            app.gpuPresentInFlight = false;
        }
        app.encodeJobs.clear();
        app.encodeKeepAlive.clear();
        app.pendingWorldRenderer = nullptr;
        if (renderer.framePending()) renderer.cancelPendingFrame();
        releasePostRenderers();
        std::exception_ptr error;
        {
            std::lock_guard lock(app.stateMutex);
            error = std::exchange(app.renderError, nullptr);
        }
        if (error) {
            try { std::rethrow_exception(error); }
            catch (const std::exception& e) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR: %s\n", e.what()); }
            catch (...) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR\n"); }
        }
        tn_context_destroy(owner, nullptr);
    }
    EventQueue events;
    Renderer renderer;
    RenderDatabase database;
    explicit PlayerRenderer(mystral::webgpu::Context& context)
        : renderer(context.getInstance(), context.getDevice(), context.getQueue(), events) {
        renderer.setGpuTimer(playerFlag(flags::PlayerMetrics.name, flags::read<flags::PlayerMetrics>()) && playerFlag(flags::PlayerGpuTiming.name, flags::read<flags::PlayerGpuTiming>()));
        auto& app = desktop();
        if (const char* flag = flags::read<flags::GpuThread>(); app.presenter && !(flag && std::strcmp(flag, "0") == 0)) {
            app.gpuThread = std::make_shared<GpuThread>();
            app.gpuThread->post([] {
#if defined(__linux__)
                pthread_setname_np(pthread_self(), "tn-gpu");
#endif
            });
            app.gpuThread->wait();
            renderer.gpu().setThread(app.gpuThread);
            if (const char* rtFlag = flags::read<flags::RenderThread>(); !(rtFlag && std::strcmp(rtFlag, "0") == 0)) {
                app.renderThread = std::make_shared<GpuThread>();
                app.renderThread->post([] {
#if defined(__linux__)
                    pthread_setname_np(pthread_self(), "tn-render");
#endif
                });
                app.renderThread->wait();
            }
        }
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
    waitGpuThread();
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

static void recordWorld(const Renderer::FrameStats& stats);
static bool isCaptureFrame() {
    const char* hold = flags::read<flags::ScriptwCaptureFrame>();
    return hold && *hold &&
        (std::string(",") + hold + ",").find("," + std::to_string(meter.frame) + ",") != std::string::npos;
}
static bool canOffloadRender(const Desktop& app) {
    return app.renderThread && app.gpuThread && app.presenter && app.firstPresented;
}

static double steadyNowMs() {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
}
static void recordRenderError(Desktop& app, std::exception_ptr error) {
    std::lock_guard lock(app.stateMutex);
    if (!app.renderError) app.renderError = std::move(error);
}
static void notePresentPosted(Desktop& app) {
    std::lock_guard lock(app.stateMutex);
    ++app.presentPosted;
}
static void notePresentCompleted(Desktop& app) {
    std::lock_guard lock(app.stateMutex);
    const double now = steadyNowMs();
    if (app.havePresentCompletion) app.lastPresentIntervalMs = now - app.lastPresentCompletedMs;
    app.lastPresentCompletedMs = now;
    app.havePresentCompletion = true;
    ++app.presentCompleted;
}
static void notePresentFailed(Desktop& app, std::exception_ptr error = std::current_exception()) {
    std::lock_guard lock(app.stateMutex);
    ++app.presentFailed;
    if (!app.renderError) app.renderError = std::move(error);
}
static std::exception_ptr takeRenderError(Desktop& app) {
    std::lock_guard lock(app.stateMutex);
    return std::exchange(app.renderError, nullptr);
}

static void waitGpuThread(bool drain) {
    auto& app = desktop();
    const bool waitedRender = app.renderThread && app.renderJobPosted;
    if (waitedRender) {
        app.renderThread->wait();
        app.renderJobPosted = false;
    }
    const bool waitedGpu = app.gpuPresentInFlight && app.gpuThread;
    if (waitedGpu) {
        app.gpuThread->wait();
        app.gpuPresentInFlight = false;
    }
    if (!app.encodeJobs.empty()) {
        auto jobs = std::move(app.encodeJobs);
        auto keep = std::move(app.encodeKeepAlive);
        app.encodeJobs.clear();
        app.encodeKeepAlive.clear();
        try {
            for (auto& job : jobs) job();
        } catch (...) {
            jobs.clear();
            keep.clear();
            auto& state = playerRenderer();
            if (state.renderer.framePending()) state.renderer.cancelPendingFrame();
            notePresentFailed(app);
            if (!drain) {
                try { std::rethrow_exception(takeRenderError(app)); }
                catch (const std::exception& error) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR: %s\n", error.what()); }
                catch (...) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR\n"); }
                return;
            }
            throw;
        }
        keep.clear();
    }
    if (app.pendingWorldRenderer) {
        auto* world = app.pendingWorldRenderer;
        app.pendingWorldRenderer = nullptr;
        if (drain) {
            world->collectFrame();
            recordWorld(world->lastFrame());
        }
    }
    auto error = takeRenderError(app);
    if (error) {
        if (drain) {
            auto& state = playerRenderer();
            if (state.renderer.framePending()) state.renderer.cancelPendingFrame();
            std::rethrow_exception(error);
        }
        try { std::rethrow_exception(error); }
        catch (const std::exception& e) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR: %s\n", e.what()); }
        catch (...) { std::fprintf(stderr, "TN_SCRIPTW_RENDER_ERROR\n"); }
        return;
    }
    if (!drain || (!waitedRender && !waitedGpu)) return;
    auto& state = playerRenderer();
    if (app.renderThread) state.renderer.collectFrame();
    state.renderer.poll();
    state.events.drain();
    player::drainReplayStorage(state.renderer, pendingStorage);
}

static BufferAttribute* playerGpuStorage(double id) {
    auto* object = tn::abi::objectOf(bind_handle(id));
    return object && object->cls == "InstancedBufferAttribute"
               ? static_cast<BufferAttribute*>(object->ptr.get()) : nullptr;
}

extern "C" StorageTicket* playerGpuStorageRead(double id) try {
    auto* attribute = playerGpuStorage(id);
    if (!attribute) return nullptr;
    waitGpuThread();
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
    waitGpuThread();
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
    if (auto* attribute = playerGpuStorage(id)) {
        waitGpuThread();
        playerRenderer().renderer.releaseStorage(*attribute);
    }
}

extern "C" uint32_t playerComputeBatch(const uint8_t* input, size_t size) try {
    if (size % sizeof(double)) return 0;
    waitGpuThread();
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
    waitGpuThread();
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

static double lastWorldPass[14]{};

static uint32_t geometryElements(const BufferGeometry& geometry) {
    if (geometry.index) return geometry.index->count();
    const auto it = geometry.attributes.find("position");
    return it == geometry.attributes.end() ? 0 : it->second->count();
}

static uint32_t instancedPoolCapacity(uint32_t capacity) {
    uint32_t wanted = 64;
    while (wanted < capacity) wanted *= 2;
    return wanted;
}

static void splitInstancedPartitions(const InstancedMesh& mesh, std::vector<uint32_t>& indices,
                                     uint32_t limit, std::vector<std::vector<uint32_t>>& groups) {
    if (indices.size() <= limit) {
        groups.push_back(std::move(indices));
        return;
    }
    Matrix4 read;
    const auto axisValue = [&](uint32_t index, int component) {
        mesh.getMatrixAt(index, read);
        return read.elements[static_cast<size_t>(12 + component)];
    };
    int axis = 0;
    double extent = -1;
    for (int component = 0; component < 3; ++component) {
        double min = std::numeric_limits<double>::infinity();
        double max = -std::numeric_limits<double>::infinity();
        for (uint32_t index : indices) {
            const double value = axisValue(index, component);
            min = std::min(min, value);
            max = std::max(max, value);
        }
        if (max - min > extent) {
            extent = max - min;
            axis = component;
        }
    }
    std::stable_sort(indices.begin(), indices.end(), [&](uint32_t a, uint32_t b) {
        return axisValue(a, axis) < axisValue(b, axis);
    });
    const auto mid = static_cast<std::ptrdiff_t>(indices.size() / 2);
    std::vector<uint32_t> lower(indices.begin(), indices.begin() + mid);
    std::vector<uint32_t> upper(indices.begin() + mid, indices.end());
    splitInstancedPartitions(mesh, lower, limit, groups);
    splitInstancedPartitions(mesh, upper, limit, groups);
}

static std::vector<std::pair<std::weak_ptr<InstancedMesh>, lod::InstancedLodState>>& instancedLodEntries() {
    static std::vector<std::pair<std::weak_ptr<InstancedMesh>, lod::InstancedLodState>> entries;
    return entries;
}

static void selectInstancedLodsForScene(Object3D* scenePtr, Camera* camPtr) {
    if (!scenePtr || !camPtr || instancedLodEntries().empty()) return;
    camPtr->updateMatrixWorld();
    auto& entries = instancedLodEntries();
    std::erase_if(entries, [](const auto& item) { return item.first.expired(); });
    for (auto& [weakMesh, lodState] : entries) {
        auto mesh = weakMesh.lock();
        if (!mesh || mesh->parent == nullptr) continue;
        const Object3D* root = mesh.get();
        while (root->parent) root = root->parent;
        if (root != scenePtr) continue;
        double triangles = 0;
        lod::selectInstancedLods(*mesh, lodState, *camPtr, double(playerSurfaceHeight()), lod::lodBias(), triangles);
    }
}

extern "C" uint32_t playerInstancedLodAttach(double meshId, const uint8_t* geomBytes, size_t geomSize,
                                             const uint8_t* distBytes, size_t distSize) try {
    auto* entry = tn::abi::objectOf(bind_handle(meshId));
    auto mesh = (entry && entry->cls == "InstancedMesh") ? std::static_pointer_cast<InstancedMesh>(entry->ptr) : nullptr;
    if (!mesh || !geomBytes || !distBytes || geomSize != distSize || geomSize % sizeof(double)) return 0;
    const size_t n = geomSize / sizeof(double);
    if (n == 0) return 1;
    std::vector<double> geomIds(n);
    std::vector<double> rawDists(n);
    std::memcpy(geomIds.data(), geomBytes, geomSize);
    std::memcpy(rawDists.data(), distBytes, distSize);

    auto base = mesh->geometry;
    if (!base) return 0;
    std::vector<std::shared_ptr<BufferGeometry>> levels{base};
    std::vector<double> distances{0.0};
    double prev = 0.0;
    for (size_t i = 0; i < n; ++i) {
        if (!std::isfinite(rawDists[i]) || rawDists[i] <= prev) return 0;
        prev = rawDists[i];
        auto* geomEntry = tn::abi::objectOf(bind_handle(geomIds[i]));
        auto geom = (geomEntry && geomEntry->cls == "BufferGeometry")
                        ? std::static_pointer_cast<BufferGeometry>(geomEntry->ptr)
                        : nullptr;
        if (!geom || geometryElements(*geom) < 3) continue;
        levels.push_back(geom);
        distances.push_back(rawDists[i]);
    }
    if (levels.size() < 2) return 1;

    base->computeBoundingSphere();
    const Sphere local = base->boundingSphere ? *base->boundingSphere : Sphere();
    auto carrier = std::make_shared<BufferGeometry>();
    for (const auto& attr : base->attributes) carrier->setAttribute(attr.first, attr.second);
    carrier->boundingBox = base->boundingBox;
    carrier->boundingSphere = base->boundingSphere;
    carrier->setIndexFromArray({});
    carrier->setDrawRange(0, 0);
    mesh->geometry = carrier;

    const uint32_t count = mesh->count;
    const uint32_t limit = count > 0 ? static_cast<uint32_t>(std::ceil(std::sqrt(double(count)))) : 1u;
    std::vector<uint32_t> all(count);
    for (uint32_t i = 0; i < count; ++i) all[i] = i;
    std::vector<std::vector<uint32_t>> groups;
    if (count > 0) splitInstancedPartitions(*mesh, all, limit, groups);

    const uint32_t slotsCap = mesh->instanceMatrix ? mesh->instanceMatrix->count() : instancedPoolCapacity(count);
    std::vector<uint32_t> partitionOf(slotsCap, 0);
    for (size_t p = 0; p < groups.size(); ++p)
        for (uint32_t index : groups[p]) partitionOf[index] = static_cast<uint32_t>(p);

    const std::string label = mesh->name.empty() ? "unnamed" : mesh->name;
    const uint32_t spare = slotsCap > count ? slotsCap - count : 0;
    std::vector<std::shared_ptr<InstancedMesh>> children;
    children.reserve(groups.size() * levels.size());
    for (size_t p = 0; p < groups.size(); ++p) {
        for (size_t l = 0; l < levels.size(); ++l) {
            const uint32_t childSlots = static_cast<uint32_t>(groups[p].size()) + (p == 0 ? spare : 0);
            auto child = std::make_shared<InstancedMesh>(levels[l], mesh->material, std::max(1u, childSlots));
            child->name = label + ":cell" + std::to_string(p) + ":lod" + std::to_string(l);
            child->count = 0;
            child->setCastShadow(mesh->castShadow());
            child->setReceiveShadow(mesh->receiveShadow());
            child->setLayerMask(mesh->layers().mask);
            child->setVisible(true);
            child->frustumCulled = true;
            child->lodShadowSuppressed = true;
            mesh->add(*child);
            children.push_back(std::move(child));
        }
    }

    mesh->lodShadowGeometry = base;
    mesh->lodShadowRungs.clear();
    mesh->lodShadowErrors.clear();
    mesh->lodShadowMaxScale = 0.0;

    lod::InstancedLodState state;
    state.children = std::move(children);
    state.levelCount = levels.size();
    state.distances = std::move(distances);
    state.budget = 4.0;
    state.hysteresis = 0.15;
    state.partitionOf = std::move(partitionOf);
    state.states.assign(slotsCap, 0);
    state.local = local;

    auto& list = instancedLodEntries();
    std::erase_if(list, [&](const auto& item) {
        auto locked = item.first.lock();
        return !locked || locked.get() == mesh.get();
    });
    list.emplace_back(mesh, std::move(state));
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_INSTANCED_LOD: %s\n", error.what());
    return 0;
}

static uint32_t draw(double sceneId, double cameraId, bool warmup, RenderTarget* target = nullptr,
                     double targetSceneId = 0) try {
    auto* scene = tn::abi::objectOf(bind_handle(sceneId));
    auto* camera = tn::abi::objectOf(bind_handle(cameraId));
    if (!scene || !tn::binding::isObject3DClass(scene->cls) || !camera ||
        (camera->cls != "PerspectiveCamera" && camera->cls != "OrthographicCamera"))
        return 0;

    auto& app = desktop();
    const bool deferThisDraw = !warmup && !target && !app.encodeJobs.empty();
    if (!deferThisDraw) waitGpuThread();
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
    if (!warmup && !target && !deferThisDraw)
        selectInstancedLodsForScene(static_cast<Object3D*>(scene->ptr.get()), static_cast<Camera*>(camera->ptr.get()));
    if (deferThisDraw) {
        // Snapshot the previous frame's resolved timestamps before pushing encode work for this frame.
        const bool timed = meter.gpu && renderer.gpuSamples() && meter.frame >= renderer.gpuSourceFrame();
        lastWorldPass[4] = timed ? double(renderer.gpuSourceFrame()) : -1;
        lastWorldPass[5] = timed ? renderer.lastGpuMs() : -1;
        lastWorldPass[6] = timed ? double(meter.frame - renderer.gpuSourceFrame()) : -1;
        lastWorldPass[7] = double(renderer.pipelines().compiles());
        const auto gpuSegments = timed ? renderer.lastGpuSegments() : std::array<double, kGpuSegments>{};
        for (size_t i = 0; i < kGpuSegments; ++i) lastWorldPass[8 + i] = timed ? gpuSegments[i] : -1;
    }
    renderer.setGpuTimerSourceFrame(meter.frame);
    struct ResetEncodeJobs {
        RenderDatabase& db;
        bool active;
        ~ResetEncodeJobs() { if (active) db.encodeJobs = nullptr; }
    } resetEncode{database, deferThisDraw};
    if (deferThisDraw) database.encodeJobs = &app.encodeJobs;
    uint64_t result = 0;
    const auto renderDeadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    do {
        result = database.render(renderer, *static_cast<Object3D*>(scene->ptr.get()), *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1});
        if (result || !renderer.environmentPending()) break;
        if (deferThisDraw) {
            auto jobs = std::move(app.encodeJobs);
            auto keep = std::move(app.encodeKeepAlive);
            app.encodeJobs.clear();
            app.encodeKeepAlive.clear();
            for (auto& job : jobs) job();
            keep.clear();
            database.encodeJobs = nullptr;
            resetEncode.active = false;
        }
        renderer.poll();
        events.drain();
        if (std::chrono::steady_clock::now() >= renderDeadline)
            throw std::runtime_error("environment bake timed out");
    } while (true);
    if (!result || (!deferThisDraw && !renderer.lastFrame().draws)) {
        std::fprintf(stderr, "TN_SCRIPTW_RENDER: empty result=%llu draws=%u\n",
                     static_cast<unsigned long long>(result), renderer.lastFrame().draws);
        for (const auto& d : renderer.diagnostics()) std::fprintf(stderr, "  %s\n", d.c_str());
        return 0;
    }

    if (!deferThisDraw) {
        // Match V8Game::frameDrawn. An asynchronous resolve during swap belongs to the next draw.
        const bool timed = meter.gpu && renderer.gpuSamples() && meter.frame >= renderer.gpuSourceFrame();
        lastWorldPass[4] = timed ? double(renderer.gpuSourceFrame()) : -1;
        lastWorldPass[5] = timed ? renderer.lastGpuMs() : -1;
        lastWorldPass[6] = timed ? double(meter.frame - renderer.gpuSourceFrame()) : -1;
        lastWorldPass[7] = double(renderer.pipelines().compiles());
        const auto gpuSegments = timed ? renderer.lastGpuSegments() : std::array<double, kGpuSegments>{};
        for (size_t i = 0; i < kGpuSegments; ++i) lastWorldPass[8 + i] = timed ? gpuSegments[i] : -1;
    }
    if (app.presenter) return 1;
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
    waitGpuThread();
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

// The deferred target worker never reads game-owned mutable objects. The fullscreen quad and
// camera are frozen into job-owned copies at queue time; later JS material swaps, transform writes
// or disposal cannot race the render thread with a shared mesh.
static std::shared_ptr<Mesh> snapshotQuadRoot(const Mesh& source, const std::shared_ptr<Material>& material) {
    auto copy = std::make_shared<Mesh>(source.geometry, material);
    copy->copy(source);
    copy->geometry = source.geometry;
    copy->material = material;
    copy->materials = source.materials;
    copy->morphTargetInfluences = source.morphTargetInfluences;
    copy->count = source.count;
    copy->matrixAutoUpdate = false;
    copy->matrixWorldAutoUpdate = false;
    copy->matrixWorldNeedsUpdate = false;
    return copy;
}

static std::shared_ptr<Camera> snapshotCamera(const Camera& source) {
    std::shared_ptr<Camera> copy;
    if (const auto* perspective = dynamic_cast<const PerspectiveCamera*>(&source)) {
        auto c = std::make_shared<PerspectiveCamera>();
        c->copy(*perspective);
        copy = std::move(c);
    } else {
        auto c = std::make_shared<OrthographicCamera>();
        c->copy(*static_cast<const OrthographicCamera*>(&source));
        copy = std::move(c);
    }
    copy->matrixAutoUpdate = false;
    copy->matrixWorldAutoUpdate = false;
    copy->matrixWorldNeedsUpdate = false;
    return copy;
}

extern "C" uint32_t playerDrawTarget(double targetId, double rootId, double cameraId) try {
    auto& app = desktop();
    if (!app.encodeJobs.empty()) {
        auto* targetObj = tn::abi::objectOf(bind_handle(targetId));
        auto* rootObj = tn::abi::objectOf(bind_handle(rootId));
        auto* cameraObj = tn::abi::objectOf(bind_handle(cameraId));
        if (!targetObj || targetObj->cls != "RenderTarget" || !rootObj ||
            !tn::binding::isObject3DClass(rootObj->cls) || !cameraObj ||
            (cameraObj->cls != "PerspectiveCamera" && cameraObj->cls != "OrthographicCamera"))
            return 0;
        auto* rt = static_cast<RenderTarget*>(targetObj->ptr.get());
        auto targetGpu = rt->gpu;
        auto targetShared = targetObj->ptr;
        auto rootShared = rootObj->ptr;
        auto cameraShared = cameraObj->ptr;
        auto* sourceRoot = static_cast<Object3D*>(rootShared.get());
        auto* sourceCamera = static_cast<Camera*>(cameraShared.get());
        auto* sourceMesh = dynamic_cast<Mesh*>(sourceRoot);
        if (sourceRoot->matrixWorldAutoUpdate) sourceRoot->updateMatrixWorld();
        if (sourceCamera->matrixWorldAutoUpdate) sourceCamera->updateMatrixWorld();
        const bool shadowMapEnabled = playerRenderer().database.shadowMapEnabled;
        if (!sourceMesh || !sourceMesh->children.empty() || sourceMesh->onBeforeRender) {
            // Rare non-quad roots keep the existing synchronous ownership path instead of sharing live state.
            waitGpuThread();
            const auto refused = renderToTarget(playerRenderer().renderer, *rt, *sourceRoot, *sourceCamera,
                                                {0, 0, 0, 1}, shadowMapEnabled);
            if (!refused.empty()) throw std::runtime_error(refused.front());
            return 1;
        }
        auto materialShared = sourceMesh->material;
        auto rootSnapshot = snapshotQuadRoot(*sourceMesh, materialShared);
        auto cameraSnapshot = snapshotCamera(*sourceCamera);
        if (targetGpu) app.encodeKeepAlive.push_back(targetGpu);
        app.encodeKeepAlive.push_back(targetShared);
        app.encodeKeepAlive.push_back(rootSnapshot);
        app.encodeKeepAlive.push_back(cameraSnapshot);
        if (materialShared) app.encodeKeepAlive.push_back(materialShared);
        app.encodeJobs.push_back([targetShared, rootSnapshot, cameraSnapshot, shadowMapEnabled]() {
            auto& main = playerRenderer();
            auto* target = static_cast<RenderTarget*>(targetShared.get());
            const auto refused = renderToTarget(main.renderer, *target, *rootSnapshot, *cameraSnapshot,
                                                {0, 0, 0, 1}, shadowMapEnabled);
            if (!refused.empty()) throw std::runtime_error(refused.front());
        });
        return 1;
    }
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
    waitGpuThread();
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
    waitGpuThread();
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

extern "C" uint32_t playerAnimationTickBatch(uint32_t count, const uint8_t* input, size_t inputSize,
                                             uint8_t* output, size_t outputSize) {
    if (count == 0) return 1;
    constexpr size_t kInputDoubles = 7;
    if (!input || !output || inputSize != size_t(count) * kInputDoubles * sizeof(double) ||
        outputSize != size_t(count) * 3 * sizeof(double))
        return 0;
    std::vector<tn_handle_t> handles(size_t(count) * 3);
    std::vector<double> values(size_t(count) * TN_ANIM_RIG_VALUES);
    std::vector<double> result(size_t(count) * 3);
    for (uint32_t i = 0; i < count; ++i) {
        double row[kInputDoubles]{};
        std::memcpy(row, input + size_t(i) * kInputDoubles * sizeof(double), sizeof(row));
        const double mixer = row[0];
        const double action = row[1];
        const double body = row[2];
        const uint32_t bits = static_cast<uint32_t>(row[6]);
        handles[size_t(i) * 3 + 0] = bind_handle(mixer);
        handles[size_t(i) * 3 + 1] = bind_handle(action);
        handles[size_t(i) * 3 + 2] = bind_handle(body ? body : mixer);
        const auto flags = TN_ANIM_RIG_ACTION | (body ? TN_ANIM_RIG_BODY : 0u) |
                           ((bits & 1u) ? TN_ANIM_RIG_STEP : 0u) |
                           ((bits & 2u) ? TN_ANIM_RIG_STRIDE_SYNC : 0u) |
                           ((bits & 4u) ? TN_ANIM_RIG_RESET : 0u);
        double* dst = values.data() + size_t(i) * TN_ANIM_RIG_VALUES;
        dst[0] = row[3];
        dst[1] = row[3];
        dst[2] = row[4];
        dst[3] = row[5];
        dst[4] = double(flags);
    }
    tn_diagnostic_t diagnostic{};
    if (tn_anim_tick(tn_context(), handles.data(), values.data(), count, result.data(), &diagnostic) != TN_OK) {
        std::fprintf(stderr, "TN_NATIVE_ANIMATION: %s\n", diagnostic.message);
        tn_diagnostic_release(&diagnostic);
        return 0;
    }
    std::memcpy(output, result.data(), outputSize);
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
    if (counter < 14) return lastWorldPass[counter];
    auto& app = desktop();
    std::lock_guard lock(app.stateMutex);
    switch (counter) {
        case 14: return double(app.presentPosted);
        case 15: return double(app.presentCompleted);
        case 16: return double(app.presentFailed);
        case 17: return app.havePresentCompletion ? app.lastPresentCompletedMs : -1;
        case 18: return app.havePresentCompletion ? app.lastPresentIntervalMs : -1;
        case 19: return double(app.presentPosted - app.presentCompleted - app.presentFailed);
        default: return -1;
    }
}

// The scene attachment is HDR, before exposure or AA. The post sibling owns it until reset.
static Renderer* meterSource = nullptr;
extern "C" uint32_t playerDrawMeter(double targetId, double rootId, double cameraId) try {
    if (!meterSource) return 2;  // seed on first draw
    waitGpuThread();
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

struct PostRenderer {
    std::unique_ptr<Renderer> renderer;
    RenderDatabase database;
    shader::graph::Node graph;
    PostRenderer(Renderer& owner, shader::graph::Node node, bool world)
        : renderer(owner.sibling()), database(owner.features()), graph(std::move(node)) {
        renderer->setPostGraph(graph);
        if (world) renderer->setWorldTimerSegments(true);
    }
};
// Adaptation swaps between two graphs bound to different history targets.
static std::unique_ptr<PostRenderer> currentPost, previousPost, antialiasPost;
static void releasePostRenderers() {
    meterSource = nullptr;
    currentPost.reset();
    previousPost.reset();
    antialiasPost.reset();
}

// A render target's ordinary sibling skips output. Run the scene post graph on
// an output-capable sibling instead, borrowing the HDR target for this draw.
extern "C" uint32_t playerDrawPost(double targetId, double rootId, double cameraId,
                                   double graphId, uint32_t samples) try {
    waitGpuThread();
    auto& main = playerRenderer();
    if (!graphId && !targetId && !rootId && !cameraId && !samples) {
        releasePostRenderers();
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
    auto& selected = samples == 1 ? antialiasPost : currentPost;
    if (samples == 1) {
        if (!antialiasPost || antialiasPost->graph != graph) antialiasPost = std::make_unique<PostRenderer>(main.renderer, graph, false);
    } else if (!currentPost || currentPost->graph != graph) {
        meterSource = nullptr;
        if (previousPost && previousPost->graph == graph) currentPost.swap(previousPost);
        else {
            auto next = std::make_unique<PostRenderer>(main.renderer, graph, true);
            previousPost = std::move(currentPost);
            currentPost = std::move(next);
        }
    }
    auto& renderer = *selected->renderer;
    auto& database = selected->database;
    database.shadowMapEnabled = main.database.shadowMapEnabled;
    database.shadowMapType = main.database.shadowMapType;
    renderer.setSampleCount(samples ? samples : 1);
    renderer.setSize(target->width, target->height);
    static const bool phaseSplit = [] {
        const char* v = flags::once<flags::DebugPhaseBreakdown>();
        return v && *v && std::strcmp(v, "0") != 0 && std::strcmp(v, "false") != 0;
    }();
    const auto lodStart = phaseSplit ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
    if (samples != 1)
        selectInstancedLodsForScene(static_cast<Object3D*>(root->ptr.get()), static_cast<Camera*>(camera->ptr.get()));
    const double lodMs = phaseSplit
        ? std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - lodStart).count()
        : 0.0;
    auto view = renderTargetView(main.renderer, *target);
    if (!view) return 0;
    Renderer::PresentScope output(renderer, view, WGPUTextureFormat_RGBA16Float);
    // The sibling has its own PMREM cache. render() advances a pending bake one packet and draws nothing, so only a
    // frame that waits on a bake draws again: a baked scene costs one prepare, as on V8. A compile prepare before
    // every frame doubled the projection work and consumed the batch rows' moves (the windmill sails held a pose).
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(30);
    auto& app = desktop();
    const bool offThread = samples != 1 && canOffloadRender(app);
    bool drawn = false;
    bool deferred = offThread;
    std::array<double, 2> splitMs{};
    struct ResetPostEncode {
        RenderDatabase& db;
        bool active;
        ~ResetPostEncode() { if (active) db.encodeJobs = nullptr; }
    } resetPost{database, deferred};
    if (deferred) database.encodeJobs = &app.encodeJobs;
    while (!(drawn = database.render(renderer, *static_cast<Object3D*>(root->ptr.get()),
                                     *static_cast<Camera*>(camera->ptr.get()), {0, 0, 0, 1},
                                     phaseSplit ? &splitMs : nullptr)) &&
           renderer.environmentPending()) {
        if (deferred) {
            auto jobs = std::move(app.encodeJobs);
            auto keep = std::move(app.encodeKeepAlive);
            app.encodeJobs.clear();
            app.encodeKeepAlive.clear();
            for (auto& job : jobs) job();
            keep.clear();
            database.encodeJobs = nullptr;
            resetPost.active = false;
            deferred = false;
        }
        renderer.poll();
        main.events.drain();
        if (std::chrono::steady_clock::now() >= deadline)
            throw std::runtime_error("post environment bake timed out");
    }
    if (deferred && drawn) {
        if (target->gpu) app.encodeKeepAlive.push_back(target->gpu);
        app.pendingWorldRenderer = &renderer;
    }
    if (phaseSplit && drawn && samples != 1) {
        static uint32_t splitCount = 0;
        static double sumLod = 0, sumPrep = 0, sumEnc = 0;
        sumLod += lodMs;
        sumPrep += splitMs[0];
        sumEnc += splitMs[1];
        if (++splitCount == 120) {
            std::printf("TN_CONTACT_SPLIT {\"frames\":120,\"lodMs\":%.2f,\"prepareMs\":%.2f,\"encodeSubmitMs\":%.2f}\n",
                         sumLod / 120.0, sumPrep / 120.0, sumEnc / 120.0);
            splitCount = 0;
            sumLod = sumPrep = sumEnc = 0;
        }
    }
    if (!database.diagnostics().empty()) throw std::runtime_error(database.diagnostics().front());
    static std::unordered_set<std::string> seenDiagnostics;
    for (const auto& diagnostic : renderer.diagnostics()) {
        // Transparent draws use depth-derived normals. Keep the renderer's note visible without per-frame spam.
        if (!diagnostic.starts_with("TN_POST_NORMAL_SKIPPED: ")) throw std::runtime_error(diagnostic);
        if (seenDiagnostics.insert(diagnostic).second)
            std::fprintf(stdout, "%s\n", diagnostic.c_str());
    }
    if (drawn && samples != 1) {
        meterSource = &renderer;
        if (!deferred) recordWorld(renderer.lastFrame());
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

// Drain every queued encode/present and release post siblings before the generated teardown
// disposes scenes and TSL state. A late worker failure reaches JS here instead of running on freed resources.
extern "C" uint32_t playerDrain() try {
    waitGpuThread(true);
    releasePostRenderers();
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_DRAIN: %s\n", error.what());
    return 0;
} catch (...) {
    std::fprintf(stderr, "TN_SCRIPTW_DRAIN\n");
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
    if (!playerDrain()) std::fprintf(stderr, "TN_SCRIPTW_SHUTDOWN_DRAIN\n");
#if defined(TN_SCRIPTW_HUD) && !defined(TN_SCRIPTW_WEB_UI)
    auto& app = desktop();
    if (app.hudWorker) {
        app.hudWorker->stop();
        app.hudWorker.reset();
    } else {
        mystral::platform::detachDesktopUiOverlay();
    }
#else
    mystral::platform::detachDesktopUiOverlay();
#endif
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
    waitGpuThread();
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
    std::vector<HudCanvas> uploads;
    uploads.swap(pendingHudCanvases);
    auto& app = desktop();
#if defined(TN_SCRIPTW_HUD) && !defined(TN_SCRIPTW_WEB_UI)
    if (app.hudWorker) {
        if (app.hudWorker->failed()) return 0;
        app.hudWorker->pushBatch(std::string(reinterpret_cast<const char*>(bytes), length), std::move(uploads));
        app.hudActive = true;
        return 1;
    }
#endif
    if (!mystral::platform::postUiMessage(std::string(reinterpret_cast<const char*>(bytes), length))) return 0;
    for (const auto& [id, image] : uploads) {
        if (tn_css_ui_canvas(id, image.width, image.height, image.data.data(), image.data.size()) != 1) return 0;
    }
    app.hudActive = true;
    return 1;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_HUD: %s\n", error.what());
    return 0;
}

// Lockstep replay delivers a click where the harness says, by the route a real mouse takes in
// pumpPlayerEvents: kind 0 presses, 1 moves, 2 releases, at a point in 0..1 of the window.
extern "C" uint32_t playerReplayPointer(uint32_t kind, double x, double y) {
    auto route = [&](Desktop& app) -> uint32_t {
        using mystral::platform::uiOverlayRoutePointer;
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
    };
    auto& app = desktop();
#if defined(TN_SCRIPTW_HUD) && !defined(TN_SCRIPTW_WEB_UI)
    if (app.hudWorker) return app.hudWorker->runSync([&] { return route(app); });
#endif
    return route(app);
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
        if (app.hudActive && !SDL_GetWindowRelativeMouseMode(app.window) &&
            (event.type == SDL_EVENT_MOUSE_MOTION || event.type == SDL_EVENT_MOUSE_BUTTON_DOWN ||
             event.type == SDL_EVENT_MOUSE_BUTTON_UP || event.type == SDL_EVENT_WINDOW_FOCUS_LOST)) {
            int width, height;
            if (!SDL_GetWindowSize(app.window, &width, &height) || width <= 0 || height <= 0) continue;
            const float w = static_cast<float>(width), h = static_cast<float>(height);
            auto routeEvent = [&] {
                using mystral::platform::uiOverlayRoutePointer;
                if (event.type == SDL_EVENT_MOUSE_MOTION) {
                    if (tn_css_ui_canvas_pointer(1, event.motion.x / w, event.motion.y / h, 0) == 1) return;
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
                        return;
                    }
                    const bool owned = canvas || uiOverlayRoutePointer(down ? "pointerdown" : "pointerup",
                        event.button.x / w, event.button.y / h, down, 1);
                    app.hudPress = down && owned;
                } else if (event.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
                    uiOverlayRoutePointer("pointercancel", 0, 0, 0, 1);
                    tn_css_ui_canvas_pointer(3, 0, 0, 0);
                    app.hudPress = app.hudRightPress = false;
                }
            };
#if !defined(TN_SCRIPTW_WEB_UI)
            if (app.hudWorker) app.hudWorker->runSync(routeEvent);
            else routeEvent();
#else
            routeEvent();
#endif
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
    if (app.encodeJobs.empty()) waitGpuThread();
    Presenter::Frame frame;
    frame.width = playerSurfaceSize();
    frame.height = playerSurfaceHeight();
    static bool first = true;
    const bool capturing = isCaptureFrame();
#ifdef TN_SCRIPTW_HUD
    if (app.hudActive) {
#ifdef TN_SCRIPTW_WEB_UI
        mystral::platform::pumpUiOverlay();
        mystral::platform::UiOverlayFrame ui;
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
        if (app.hudWorker) {
            if (first || capturing) app.hudWorker->wait();
            else app.hudWorker->requestPumpIfIdle();
            auto hud = app.hudWorker->latest();
            if (app.hudWorker->failed()) return 0;
            if (!hud) {
                app.hudWorker->wait();
                hud = app.hudWorker->latest();
                if (app.hudWorker->failed() || !hud) return 0;
            }
            app.activeHud = std::move(hud);
            if (app.activeHud->counter != app.appliedHudCounter) {
                app.appliedHudCounter = app.activeHud->counter;
                playerRenderer().renderer.setOverlay(app.activeHud->pixels.data(), app.activeHud->width,
                    app.activeHud->height, app.activeHud->counter, app.activeHud->stride, false);
            }
        } else {
            mystral::platform::pumpUiOverlay();
            mystral::platform::UiOverlayFrame ui;
            if (!mystral::platform::uiOverlayFrame(ui)) return 0;
            playerRenderer().renderer.setOverlay(ui.pixels, ui.width, ui.height, ui.counter, ui.stride, !ui.isRgba);
        }
#endif
    }
#endif
    auto& state = playerRenderer();
    const auto format = static_cast<WGPUTextureFormat>(app.device->getPreferredFormat());
    const uint64_t preSamples = state.renderer.gpuSamples();
    const double preGpuMs = preSamples ? state.renderer.lastGpuMs() : 0;
    bool offThreadPresented = false;
    bool usedRenderThread = false;
    if (!app.encodeJobs.empty()) {
        auto jobs = std::move(app.encodeJobs);
        auto keep = std::move(app.encodeKeepAlive);
        app.encodeJobs.clear();
        app.encodeKeepAlive.clear();
        if (app.renderThread && app.gpuThread && !first) {
            notePresentPosted(app);
            app.renderJobPosted = true;
            app.gpuPresentInFlight = true;
            usedRenderThread = true;
            offThreadPresented = true;
            app.renderThread->post([jobs = std::move(jobs), keep = std::move(keep),
                                    renderer = &state.renderer, presenter = app.presenter.get(),
                                    queue = app.device->getQueue(), gpuThread = app.gpuThread,
                                    owner = &app, format]() mutable {
                try {
                    for (auto& job : jobs) job();
                    jobs.clear();
                    keep.clear();
                    auto plan = renderer->prepareBlit(format);
                    if (!plan) throw std::runtime_error("TN_SCRIPTW_PRESENT_PLAN");
                    gpuThread->post([plan = *plan, presenter, queue, owner]() mutable {
                        try {
                            Presenter::Frame asyncFrame;
                            if (!presenter->begin(asyncFrame)) {
                                wgpuBindGroupRelease(plan.group);
                                if (plan.overGroup) wgpuBindGroupRelease(plan.overGroup);
                                throw std::runtime_error("TN_SCRIPTW_PRESENT_BEGIN");
                            }
                            WGPUCommandBuffer commands = Renderer::encodeBlit(plan, asyncFrame.color);
                            if (!commands) throw std::runtime_error("TN_SCRIPTW_PRESENT_ENCODE");
                            wgpuQueueSubmit(queue, 1, &commands);
                            wgpuCommandBufferRelease(commands);
                            if (!presenter->present()) throw std::runtime_error("TN_SCRIPTW_PRESENT_FAILED");
                            notePresentCompleted(*owner);
                        } catch (...) {
                            notePresentFailed(*owner);
                        }
                    });
                } catch (...) {
                    jobs.clear();
                    keep.clear();
                    if (renderer->framePending()) renderer->cancelPendingFrame();
                    notePresentFailed(*owner);
                }
            });
        } else {
            try {
                for (auto& job : jobs) job();
            } catch (...) {
                jobs.clear();
                keep.clear();
                if (state.renderer.framePending()) state.renderer.cancelPendingFrame();
                notePresentFailed(app);
                throw;
            }
            keep.clear();
        }
    }
    if (!offThreadPresented && app.gpuThread && !first) {
        if (auto plan = state.renderer.prepareBlit(format)) {
            notePresentPosted(app);
            app.gpuThread->post([plan = *plan, presenter = app.presenter.get(), queue = app.device->getQueue(),
                                 owner = &app]() mutable {
                try {
                    Presenter::Frame asyncFrame;
                    if (!presenter->begin(asyncFrame)) {
                        wgpuBindGroupRelease(plan.group);
                        if (plan.overGroup) wgpuBindGroupRelease(plan.overGroup);
                        throw std::runtime_error("TN_SCRIPTW_PRESENT_BEGIN");
                    }
                    WGPUCommandBuffer commands = Renderer::encodeBlit(plan, asyncFrame.color);
                    if (!commands) throw std::runtime_error("TN_SCRIPTW_PRESENT_ENCODE");
                    wgpuQueueSubmit(queue, 1, &commands);
                    wgpuCommandBufferRelease(commands);
                    if (!presenter->present()) throw std::runtime_error("TN_SCRIPTW_PRESENT_FAILED");
                    notePresentCompleted(*owner);
                } catch (...) {
                    notePresentFailed(*owner);
                }
            });
            app.gpuPresentInFlight = true;
            offThreadPresented = true;
        }
    }
    double cpuEnd = 0;
    FrameMeter::Clock::time_point swap{};
    if (!offThreadPresented) {
        notePresentPosted(app);
        if (!app.presenter->begin(frame)) {
            notePresentFailed(app, std::make_exception_ptr(std::runtime_error("TN_SCRIPTW_PRESENT_BEGIN")));
            return 0;
        }
        state.renderer.blitTo(app.device->getQueue(), frame.color, format);
        if (app.gpuThread) app.gpuThread->wait();
        swap = meter.enabled ? FrameMeter::Clock::now() : FrameMeter::Clock::time_point{};
        cpuEnd = meter.enabled ? FrameMeter::cpu() : 0;
        if (!app.presenter->present()) {
            notePresentFailed(app, std::make_exception_ptr(std::runtime_error("TN_SCRIPTW_PRESENT_FAILED")));
            return 0;
        }
        notePresentCompleted(app);
        app.firstPresented = true;
    } else {
        swap = meter.enabled ? FrameMeter::Clock::now() : FrameMeter::Clock::time_point{};
        cpuEnd = meter.enabled ? FrameMeter::cpu() : 0;
    }
    if (!offThreadPresented) {
        // As in the V8 player, service asynchronous readbacks and retirements
        // even on frames without a screenshot or an explicit storage read.
        for (int i = 0; !app.gpuThread && i < 100000 && state.events.pending(); ++i) {
            state.renderer.poll();
            state.events.drain();
        }
        state.renderer.poll();
        state.events.drain();
        player::drainReplayStorage(state.renderer, pendingStorage);
    }
    if (meter.enabled) {
        if (usedRenderThread) meter.finish(swap, cpuEnd, state.renderer, static_cast<int64_t>(preSamples), preGpuMs);
        else meter.finish(swap, cpuEnd, state.renderer);
    }
    if (first) {
        std::printf("TN_SCRIPTW_PRESENT %ux%u\n", frame.width, frame.height);
        std::fflush(stdout);
    }
    first = false;
    // Capture reads the same final output the async blit presented, after waiting for that real
    // worker present to complete. RenderThread stays enabled for initial and steady captures.
    if (capturing) {
        const auto* dir = flags::read<flags::ScriptwCaptureDir>();
        if (!dir || !*dir) return 0;
        waitGpuThread();
        const auto path = std::filesystem::path(dir) / std::to_string(meter.frame);
        const auto pixels = readPixels(nullptr, 0, 0, frame.width, frame.height, true);
        if (pixels.size() != size_t(frame.width) * frame.height * 4) return 0;
        auto* file = std::fopen(path.c_str(), "wbx");
        if (!file) return 0;
        const auto count = std::fwrite(pixels.data(), 1, pixels.size(), file);
        if (std::fclose(file) || count != pixels.size()) return 0;
        uint64_t posted = 0, completed = 0, failed = 0;
        {
            std::lock_guard lock(app.stateMutex);
            posted = app.presentPosted;
            completed = app.presentCompleted;
            failed = app.presentFailed;
        }
        std::printf("TN_SCRIPTW_CAPTURE_SOURCE {\"frame\":%u,\"renderThreadConfigured\":%s,"
                    "\"renderThreadUsed\":%s,\"posted\":%llu,\"completed\":%llu,\"failed\":%llu}\n",
                    meter.frame, app.renderThread ? "true" : "false", usedRenderThread ? "true" : "false",
                    static_cast<unsigned long long>(posted), static_cast<unsigned long long>(completed),
                    static_cast<unsigned long long>(failed));
        std::printf("TN_SCRIPTW_WINDOW_READY %u %ux%u\n", meter.frame, frame.width, frame.height);
        std::fflush(stdout);
        if (std::getchar() != '\n') throw std::runtime_error("TN_SCRIPTW_CAPTURE_ACK");
    }
    return 2;
} catch (const std::exception& error) {
    std::fprintf(stderr, "TN_SCRIPTW_PRESENT_FAILED: %s\n", error.what());
    return 0;
}
