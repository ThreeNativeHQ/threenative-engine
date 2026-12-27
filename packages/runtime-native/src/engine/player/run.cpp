// The native-engine desktop player loop (PRD-529 phase 2, PRD-531 phase 3): an SDL window on the
// display the playtest runner provides, the engine's fixed-step clock, the render database into the
// renderer, the presentation of that frame, and the mailbox the runner talks to. It names no game:
// the C++ demo and a V8 game bundle both arrive as a `player::Game`.
#include "engine/player/run.h"
#include "engine/foundation/flags.h"
#include "engine/foundation/waste_counters.h"

#include <SDL3/SDL.h>
#if defined(__ANDROID__)
#include <android/native_window.h>
#include <android/log.h>
#endif

#if defined(__linux__) && !defined(__ANDROID__)
#include <dirent.h>
#include <dlfcn.h>
#include <sched.h>
#include <sys/resource.h>
#endif
#if !defined(_WIN32)
#include <pthread.h>
#endif
#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <tlhelp32.h>
#include "mystral/platform/windows_scheduling.h"
// minwindef.h defines `near` and `far` as empty 16-bit pointer qualifiers; the engine's cameras and fog name fields so.
#undef near
#undef far
#endif
#if defined(__APPLE__)
#include <pthread/qos.h>
#endif
#include <atomic>
#include <thread>
#include <mutex>
#include <condition_variable>  // TN_WORKER_ONLY: the UI guard's own thread sleeps on it
#include <deque>
#include <cerrno>
#if defined(__linux__)
#include <linux/perf_event.h>
#include <sys/syscall.h>
#include <unistd.h>
#endif
#include <chrono>
#include <climits>
#include <cmath>
#include <ctime>
#include <array>
#include <cstring>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <stdexcept>
#include <vector>

#include "engine/animation/mixer.h"
#include "engine/inspect/endpoint.h"
#include "engine/player/mailbox.h"
#include "engine/renderer/compile_meter.h"
#include "engine/renderer/frame_gate.h"
#include "engine/renderer/presentation.h"
#include "engine/renderer/render_database.h"
#include "engine/scene/projected_cull.h"
#include "engine/world/loop/fixed_step.h"
#include "mystral/console_markers.h"
#include "mystral/platform/thread_name.h"
#include "mystral/webgpu/context.h"
#include "mystral/webgpu/presentation.h"
#include "mystral/webgpu_compat.h"

#if defined(TN_PS4)
// libkernel's wall clock in microseconds: the reference E5 checks std::chrono::steady_clock against.
extern "C" uint64_t sceKernelGetProcessTime();
#endif

// The legacy host's SDL-to-DOM input translation (platform/input.cpp), which declares none of these.
namespace mystral::platform {
void processKeyboardEvent(const SDL_KeyboardEvent& event, bool isDown);
void processMouseMotion(const SDL_MouseMotionEvent& event);
void processMouseButton(const SDL_MouseButtonEvent& event, bool isDown);
void processMouseWheel(const SDL_MouseWheelEvent& event);

// input.cpp's touch path scales by the window; the player owns exactly one, and does not link platform/window.cpp.
void getWindowSize(int* width, int* height) {
    int count = 0;
    SDL_Window** windows = SDL_GetWindows(&count);
    *width = *height = 0;
    if (windows != nullptr && count > 0) SDL_GetWindowSize(windows[0], width, height);
    SDL_free(windows);
}
}  // namespace mystral::platform

using namespace tn::engine;

namespace tn::engine::player {

namespace {
// Same numeric ids as core's render spans and GAME_SPANS; the host owns the wall clock.
constexpr const char* kGameSpanNames[] = {
    "compute", "beforeRender", "sceneUpdate", "reconcile", "clustered", "lod", "cull",
    "mainPass", "shadowPass", "reflectionPass", "nestedPass", "projectObject", "sort", "draw",
    "terrainBlock", "terrainSeam", "animationUpdate", "skinnedWrite", "input", "scheduler", "plugins", "sceneCallbacks", "entities", "afterPhysics", "mixer",
    "stride", "blend", "transport", "publish", "playtest", "hostUpdate", "hostFrame", "ui",
    "gc", "view", "loop", "state", "contacts", "transitions", "objectGraph", "physicsStep",
    "physicsRead", "physicsApply", "characterMove", "animationPlay", "inputVector", "graphVisit"};
constexpr size_t kGameSpanCount = std::size(kGameSpanNames);
// The host-owned spans (GAME_SPANS leaves them out); native-engine-game-spans.spec.ts pins these to the names.
constexpr int kHostUpdateSpan = 30;
constexpr int kHostFrameSpan = 31;
constexpr int kGcSpan = 33;
struct GameSpans {
    struct Entry { int id; std::chrono::steady_clock::time_point start; double childMs; };
    std::array<Entry, 64> stack{};
    size_t depth = 0;
    std::array<double, kGameSpanCount> inclusive{}, exclusive{};
    std::array<uint64_t, kGameSpanCount> calls{};
    bool invalid = false;
} gameSpans;
}

// Process-relative like a page's performance.now(); the origin is fixed at static init.
static const auto kWallOrigin = std::chrono::steady_clock::now();
double wallMs() {
    return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - kWallOrigin).count();
}

double gameSpan(int id, int action) {
    if ((id < 0 && action != 0) || (action != 0 && action != 1)) {
        gameSpans.invalid = true;
        return -1;
    }
    if (id == -1) {
        const char* flag = flags::read<flags::GameSpans>();
        return flag && std::strcmp(flag, "1") == 0 ? 1 : 0;
    }
    if (id == -2) return wallMs();
    if (id == -3) return 0;  // diagnostic no-op: measures the runtime-to-engine call, not clock_gettime
    if (id < 0 || size_t(id) >= kGameSpanCount) {
        gameSpans.invalid = true;
        return -1;
    }
    // Mailbox observations between frames are outside gameJsMs's update/pre-render windows.
    if (gameSpans.depth == 0 && id != kHostUpdateSpan && id != kHostFrameSpan) return 0;
    if ((action == 0 && gameSpans.depth == gameSpans.stack.size()) ||
        (action == 1 && (gameSpans.depth == 0 || gameSpans.stack[gameSpans.depth - 1].id != id))) {
        gameSpans.invalid = true;
        return -1;
    }
    const auto now = std::chrono::steady_clock::now();
    if (action == 0) gameSpans.stack[gameSpans.depth++] = {id, now, 0};
    else {
        const auto entry = gameSpans.stack[--gameSpans.depth];
        const double ms = std::chrono::duration<double, std::milli>(now - entry.start).count();
        gameSpans.inclusive[id] += ms;
        gameSpans.exclusive[id] += ms - entry.childMs;
        ++gameSpans.calls[id];
        if (gameSpans.depth) gameSpans.stack[gameSpans.depth - 1].childMs += ms;
    }
    return 0;
}

json::Value gameSpanTiming(double gameMs) {
    if (gameSpans.invalid || gameSpans.depth) throw std::runtime_error("TN_GAME_SPANS_INVALID");
    std::vector<std::pair<std::string, json::Value>> spans;
    double measured = 0;
    for (size_t id = 0; id < kGameSpanCount; ++id) {
        measured += gameSpans.exclusive[id];
        spans.emplace_back(kGameSpanNames[id], json::Value::makeObject({
            {"ms", json::Value::makeNumber(gameSpans.inclusive[id])},
            {"selfMs", json::Value::makeNumber(gameSpans.exclusive[id])},
            {"calls", json::Value::makeNumber(gameSpans.calls[id])}}));
    }
    gameSpans = {};
    return json::Value::makeObject({{"gameJsMs", json::Value::makeNumber(gameMs)},
        {"residualMs", json::Value::makeNumber(gameMs - measured)},
        {"spans", json::Value::makeObject(std::move(spans))}});
}

/** The high-performance adapter's `info` fields, empty ones left out; empty when there is none. */
std::vector<std::pair<std::string, std::string>> adapterIdentity() {
    struct Request {
        WGPUAdapter adapter = nullptr;
        bool done = false;
    } request;
    WGPUInstance instance = wgpuCreateInstance(nullptr);
    if (!instance) return {};
    WGPURequestAdapterOptions options = {};
    options.powerPreference = mystral::webgpu::prefersLowPowerAdapter() ? WGPUPowerPreference_LowPower : WGPUPowerPreference_HighPerformance;
#if WGPU_USES_CALLBACK_INFO_PATTERN
    WGPURequestAdapterCallbackInfo callback = {};
    callback.mode = WGPUCallbackMode_AllowProcessEvents;
    callback.callback = [](WGPURequestAdapterStatus status, WGPUAdapter adapter, WGPUStringView, void* data, void*) {
        auto& r = *static_cast<Request*>(data);
        if (status == WGPURequestAdapterStatus_Success) r.adapter = adapter;
        r.done = true;
    };
    callback.userdata1 = &request;
    wgpuInstanceRequestAdapter(instance, &options, callback);
#else
    wgpuInstanceRequestAdapter(instance, &options, [](WGPURequestAdapterStatus status, WGPUAdapter adapter, char const*, void* data) {
        auto& r = *static_cast<Request*>(data);
        if (status == WGPURequestAdapterStatus_Success) r.adapter = adapter;
        r.done = true;
    }, &request);
#endif
    for (int i = 0; i < 1000000 && !request.done; ++i) wgpuInstanceProcessEvents(instance);
    std::vector<std::pair<std::string, std::string>> fields;
    if (request.adapter) {
        WGPUAdapterInfo info = {};
        wgpuAdapterGetInfo(request.adapter, &info);
        for (const auto& [name, value] : {std::pair{"architecture", WGPU_PRINT_STRING_VIEW(info.architecture)},
                                          std::pair{"description", WGPU_PRINT_STRING_VIEW(info.description)},
                                          std::pair{"device", WGPU_PRINT_STRING_VIEW(info.device)},
                                          std::pair{"vendor", WGPU_PRINT_STRING_VIEW(info.vendor)}})
            if (!value.empty() && value != "unknown") fields.emplace_back(name, value);  // the macro's empty
        wgpuAdapterInfoFreeMembers(info);
        wgpuAdapterRelease(request.adapter);
    }
    wgpuInstanceRelease(instance);
    return fields;
}


namespace {

constexpr uint32_t kWidth = 1280;
constexpr uint32_t kHeight = 720;
constexpr double kTickStep = 1.0 / 60;
constexpr double kMaxElapsed = 1.0 / 20;  // loop.ts MAX_PHYSICS_DELTA_SECONDS: a late frame slows the game instead of making the next one later still
// How long a launched runner may take to send its first request before the host stops holding the
// boot for it. The game's own attach timeout is the same 30 s (PLAYTEST_ATTACH_TIMEOUT_MS), so the
// two never disagree about when a missing runner is a failure.
constexpr double kRunnerAttachGraceMs = 30000;
#if defined(__ANDROID__)
// The legacy Android host uses Immediate/Mailbox at 60 Hz and the software/display pacing cap.
constexpr bool kSurfaceVsync = false;
#else
constexpr bool kSurfaceVsync = true;
#endif

/**
 * A measurement run states its surface: TN_PLAYER_WIDTH and TN_PLAYER_HEIGHT size the window (the
 * drawing buffer follows it), TN_PLAYER_VSYNC=0 presents uncapped as the legacy host's `--no-vsync`
 * does. Read once; an unreadable value stops the player by name rather than measuring a surface
 * nobody asked for. Unset, every default is unchanged. TN_PLAYER_TITLE names the window (a packaged
 * game passes its `window.title`).
 */
struct SurfaceConfig {
    uint32_t width = kWidth, height = kHeight;
    bool vsync = kSurfaceVsync;
    std::string title = "ThreeNative native engine";
    bool priority = true;  // PRD-859: TN_PLAYER_PRIORITY=normal (`display.priority: "normal"`) keeps the OS default
    bool fullscreen = false;  // TN_PLAYER_FULLSCREEN=1 (`display.fullscreen`): borderless desktop fullscreen; unset stays windowed
    bool maximized = false;   // TN_PLAYER_MAXIMIZED=1 (`window.maximized`): a windowed start fills the work area
    bool resizable = true;    // TN_PLAYER_RESIZABLE=0 (`window.resizable: false`): a fixed-size window
    std::string problem;
};

SurfaceConfig readSurfaceConfig() {
    SurfaceConfig config;
    const auto dimension = [&](const char* text, const char* name, uint32_t& into) {
        if (text == nullptr || text[0] == '\0') return;
        char* end = nullptr;
        const unsigned long value = std::strtoul(text, &end, 10);
        if (*end != '\0' || value < 64 || value > 16384) {
            config.problem = std::string(name) + " must be an integer from 64 to 16384, got '" + text + "'";
            return;
        }
        into = static_cast<uint32_t>(value);
    };
    dimension(flags::read<flags::PlayerWidth>(), flags::PlayerWidth.name, config.width);
    dimension(flags::read<flags::PlayerHeight>(), flags::PlayerHeight.name, config.height);
    if (const char* text = flags::read<flags::PlayerTitle>(); text != nullptr && text[0] != '\0') config.title = text;
    if (const char* text = flags::read<flags::PlayerVsync>(); text != nullptr && text[0] != '\0') {
        if (std::strcmp(text, "0") == 0 || std::strcmp(text, "off") == 0) config.vsync = false;
        else if (std::strcmp(text, "1") == 0 || std::strcmp(text, "on") == 0) config.vsync = true;
        else config.problem = std::string("TN_PLAYER_VSYNC must be 0, 1, off or on, got '") + text + "'";
    }
    const auto toggle = [&](const char* text, const char* name, bool& into) {
        if (text == nullptr || text[0] == '\0') return;
        if (std::strcmp(text, "0") == 0 || std::strcmp(text, "off") == 0) into = false;
        else if (std::strcmp(text, "1") == 0 || std::strcmp(text, "on") == 0) into = true;
        else config.problem = std::string(name) + " must be 0, 1, off or on, got '" + text + "'";
    };
    toggle(flags::read<flags::PlayerFullscreen>(), flags::PlayerFullscreen.name, config.fullscreen);
    toggle(flags::read<flags::PlayerMaximized>(), flags::PlayerMaximized.name, config.maximized);
    toggle(flags::read<flags::PlayerResizable>(), flags::PlayerResizable.name, config.resizable);
    if (const char* text = flags::read<flags::PlayerPriority>(); text != nullptr && text[0] != '\0') {
        if (std::strcmp(text, "normal") == 0) config.priority = false;
        else if (std::strcmp(text, "game") != 0)
            config.problem = std::string("TN_PLAYER_PRIORITY must be game or normal, got '") + text + "'";
    }
    if (const char* text = flags::read<flags::PlayerGpu>(); text != nullptr && text[0] != '\0' &&
        std::strcmp(text, "discrete") != 0 && std::strcmp(text, "integrated") != 0)
        config.problem = std::string("TN_PLAYER_GPU must be discrete or integrated, got '") + text + "'";
    return config;
}

const SurfaceConfig& surfaceConfig() {
    static const SurfaceConfig config = readSurfaceConfig();
    return config;
}

void startupStage(const char* stage) {
#if defined(__ANDROID__)
    __android_log_print(ANDROID_LOG_INFO, "TN_Player", "TN_PLAYER_STAGE: %s", stage);
#elif defined(TN_PS4)
    // PS4 has no logcat and no shell to ask: stdout is the only account of how far boot got, and
    // shadPS4 shows it as [stdout] (E1/E4 rely on the same).
    std::printf("TN_PLAYER_STAGE: %s\n", stage);
#else
    (void)stage;
#endif
}

struct Window {
    SDL_Window* handle = nullptr;
#if defined(__APPLE__)
    SDL_MetalView metalView = nullptr;
#endif
#if defined(__ANDROID__)
    mystral::webgpu::Context* context = nullptr;
    std::unique_ptr<Presenter>* presenter = nullptr;
    bool resumeSurface = false;
#endif
    uint32_t width = kWidth;
    uint32_t height = kHeight;
    int buttons = 0;  // held mouse buttons in DOM bits, as the events so far say
    struct Waiting { SDL_Event event; bool offered; };  // `offered`: the UI has seen it and declined it
    std::deque<Waiting> waiting;  // events the UI guard took off SDL's queue, for the next pump
};

#if defined(__linux__) && !defined(__ANDROID__)
/**
 * A window manager shows `_NET_WM_NAME` (UTF-8). SDL's static X11 build leaves it unset and writes
 * `WM_NAME` through the locale, so a title with a dash shows as "MIDWAY â Open Pacific" in the title
 * bar. libX11 is already loaded by SDL (RTLD_NOLOAD finds it); the player sets the property itself.
 */
void publishUtf8Title(SDL_Window* window, const std::string& title) {
    void* x11 = dlopen("libX11.so.6", RTLD_NOW | RTLD_NOLOAD);
    if (x11 == nullptr) return;
    using InternAtom = unsigned long (*)(void*, const char*, int);
    using ChangeProperty = int (*)(void*, unsigned long, unsigned long, unsigned long, int, int, const unsigned char*, int);
    using Flush = int (*)(void*);
    const auto intern = reinterpret_cast<InternAtom>(dlsym(x11, "XInternAtom"));
    const auto change = reinterpret_cast<ChangeProperty>(dlsym(x11, "XChangeProperty"));
    const auto flush = reinterpret_cast<Flush>(dlsym(x11, "XFlush"));
    const SDL_PropertiesID properties = SDL_GetWindowProperties(window);
    void* display = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, nullptr);
    const auto id = static_cast<unsigned long>(SDL_GetNumberProperty(properties, SDL_PROP_WINDOW_X11_WINDOW_NUMBER, 0));
    if (intern == nullptr || change == nullptr || flush == nullptr || display == nullptr || id == 0) return;
    change(display, id, intern(display, "_NET_WM_NAME", 0), intern(display, "UTF8_STRING", 0), 8, 0 /* PropModeReplace */,
           reinterpret_cast<const unsigned char*>(title.data()), static_cast<int>(title.size()));
    flush(display);
}
#endif

/** The legacy host's platform presentation flags, without web-view or UI branches. */
bool openWindow(Window& window) {
#if defined(__ANDROID__)
    SDL_SetHint(SDL_HINT_ANDROID_BLOCK_ON_PAUSE, "1");
#endif
#if defined(__linux__) && !defined(__ANDROID__)
    // Dawn's Xlib surface needs the X11 backend, as src/platform/window.cpp forces on Linux.
    // SDL reads the hint in SDL_Init: set after it, a Wayland session keeps Wayland and no surface.
    SDL_SetHint(SDL_HINT_VIDEO_DRIVER, "x11");
#endif
#if defined(TN_PS4)
    // The dummy driver owns the window handle the loop sizes its drawing buffer from and the events
    // it pumps; the frame itself reaches the screen through Dawn's VideoOut swapchain (context.cpp's
    // PLATFORM_PS4). It is opt-in: SDL3's DUMMY_Available (SDL_nullvideo.c) accepts only a hint that
    // names it, so without this line SDL_Init fails with "No available video device" and the player
    // falls back to a headless run that presents nothing.
    SDL_SetHint(SDL_HINT_VIDEO_DRIVER, "dummy");
#endif
    if (!SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS)) {
        std::printf("[Playtest] SDL_Init failed: %s\n", SDL_GetError());
        return false;
    }
#if !defined(TN_PS4)
    // navigator.getGamepads() (gamepads.cpp) opened this on its first call, the first gameplay tick:
    // the udev and HIDAPI scan froze the frame after the reveal for 85-170 ms with no pad attached.
    // Opened here, it is paid before the window shows. A failure leaves pads off, not the game.
    SDL_InitSubSystem(SDL_INIT_GAMEPAD);
#endif
    SDL_WindowFlags flags = surfaceConfig().resizable ? SDL_WINDOW_RESIZABLE : 0;
    if (surfaceConfig().fullscreen) flags |= SDL_WINDOW_FULLSCREEN;  // SDL3: borderless, at the desktop size
    else if (surfaceConfig().maximized) flags |= SDL_WINDOW_MAXIMIZED;  // `window.maximized` applies only to a windowed start
#if defined(__APPLE__)
    flags |= SDL_WINDOW_METAL;
#elif defined(_WIN32) || defined(TN_PS4)
    // A plain window: the frame reaches the screen through Dawn's own surface (DXGI on Windows, the
    // VideoOut swapchain on PS4, context.cpp's PLATFORM_PS4). SDL_WINDOW_VULKAN exists for SDL's own
    // Vulkan path, and the dummy driver a console runs refuses it.
#else
    flags |= SDL_WINDOW_VULKAN;
#endif
    window.handle = SDL_CreateWindow(surfaceConfig().title.c_str(), static_cast<int>(surfaceConfig().width),
                                     static_cast<int>(surfaceConfig().height), flags);
    if (!window.handle) {
        std::printf("[Playtest] SDL_CreateWindow failed: %s\n", SDL_GetError());
        return false;
    }
#if defined(__linux__) && !defined(__ANDROID__)
    publishUtf8Title(window.handle, surfaceConfig().title);
#endif
    // The window manager resizes a fullscreen window after creation; wait for it so the first surface has the real size.
    if (surfaceConfig().fullscreen) SDL_SyncWindow(window.handle);
    int width = 0, height = 0;
    SDL_GetWindowSize(window.handle, &width, &height);
    if (width <= 0 || height <= 0)
        return false;
    window.width = static_cast<uint32_t>(width);
    window.height = static_cast<uint32_t>(height);
    std::printf("TN_PLAYER_WINDOW: title '%s', %dx%d\n", SDL_GetWindowTitle(window.handle), width, height);
    // PRD-986: which adapter the player asks Dawn for, and whether the game overrode the default.
    const bool integrated = mystral::webgpu::prefersLowPowerAdapter();
    std::printf("TN_PLAYER_GPU preference=%s override=%s\n", integrated ? "low-power" : "high-performance",
                integrated ? "integrated" : "none");
    return true;
}

/** SDL exposes the native handles needed by the host's existing Dawn surface API. */
bool surfaceForWindow(mystral::webgpu::Context& context, Window& window) {
#if defined(TN_PS4)
    // The dummy video driver owns no native handle, and the PS4 has no window to name: the surface
    // is the VideoOut scanout (context.cpp's PLATFORM_PS4 branch). The window is still the event
    // source and the size the drawing buffer follows.
    (void)window;
    return context.createSurfaceWithDisplay(nullptr, nullptr, mystral::webgpu::Context::PLATFORM_PS4);
#elif defined(__ANDROID__)
    void* native = SDL_GetPointerProperty(SDL_GetWindowProperties(window.handle),
                                         SDL_PROP_WINDOW_ANDROID_WINDOW_POINTER, nullptr);
    return native && context.createSurface(native, mystral::webgpu::Context::PLATFORM_ANDROID);
#elif defined(__APPLE__)
    window.metalView = SDL_Metal_CreateView(window.handle);
    void* layer = window.metalView ? SDL_Metal_GetLayer(window.metalView) : nullptr;
    return layer && context.createSurface(layer, mystral::webgpu::Context::PLATFORM_METAL);
#elif defined(_WIN32)
    void* hwnd = SDL_GetPointerProperty(SDL_GetWindowProperties(window.handle),
                                       SDL_PROP_WINDOW_WIN32_HWND_POINTER, nullptr);
    return hwnd && context.createSurface(hwnd, mystral::webgpu::Context::PLATFORM_WINDOWS);
#else
    SDL_PropertiesID properties = SDL_GetWindowProperties(window.handle);
    void* display = SDL_GetPointerProperty(properties, SDL_PROP_WINDOW_X11_DISPLAY_POINTER, nullptr);
    const auto id = SDL_GetNumberProperty(properties, SDL_PROP_WINDOW_X11_WINDOW_NUMBER, 0);
    if (!display || id == 0) {
        std::printf("[Playtest] The window carries no X11 handle, so there is no surface to present into.\n");
        return false;
    }
    return context.createSurfaceWithDisplay(display, reinterpret_cast<void*>(static_cast<std::uintptr_t>(id)),
                                           mystral::webgpu::Context::PLATFORM_XLIB);
#endif
}

#if defined(__ANDROID__)
// SDL's Android pump queues this event on the game thread before blocking on pause. A polled
// handler runs too late: the Java SurfaceView may already have destroyed its ANativeWindow.
bool SDLCALL lifecycleWatch(void* data, SDL_Event* event) {
    auto& window = *static_cast<Window*>(data);
    if (event->type == SDL_EVENT_WILL_ENTER_BACKGROUND) {
        window.presenter->reset();
        window.context->releaseSurface();
        window.resumeSurface = true;
        startupStage("surface-released"); // acknowledgement before SDL parks the game thread
    }
    return true;
}
#endif

/**
 * The mouse reaches an attached UI first, as on the legacy host (PRD-554), in window-normalized coordinates; true when
 * the UI took the event, and what it declines is the game's. The held buttons come from the events in their order:
 * SDL_GetMouseState answers for the end of the whole batch, so a press and release pumped together were neither.
 */
bool offerToUi(Window& window, const Game& game, const SDL_Event& event) {
    const bool motion = event.type == SDL_EVENT_MOUSE_MOTION, down = event.type == SDL_EVENT_MOUSE_BUTTON_DOWN;
    if (!motion && !down && event.type != SDL_EVENT_MOUSE_BUTTON_UP) return false;
    if (!motion) {
        const int button = event.button.button == SDL_BUTTON_LEFT ? 1 : event.button.button == SDL_BUTTON_RIGHT ? 2
                         : event.button.button == SDL_BUTTON_MIDDLE ? 4 : 0;
        window.buttons = down ? window.buttons | button : window.buttons & ~button;
    }
    if (!game.uiPointer || window.width == 0 || window.height == 0) return false;
    // A captured pointer is the game's, as under a page's pointer lock: the cursor's hidden position under a HUD
    // region took the whole mouse look. A release still ends a press the page holds.
    if (event.type != SDL_EVENT_MOUSE_BUTTON_UP && SDL_GetWindowRelativeMouseMode(window.handle)) return false;
    const float x = motion ? event.motion.x : event.button.x, y = motion ? event.motion.y : event.button.y;
    return game.uiPointer(motion ? "pointermove" : down ? "pointerdown" : "pointerup", x / float(window.width),
                          y / float(window.height), window.buttons);
}

/** Quits on a close request or the code a game asked for; a runner ends a run with SIGTERM, not a window message. */
bool pumpEvents(Window& window, const Game& game) {
    // A game's `process.exit(code)` ends the loop on the next pump; step() reads the same hook for the code.
    if (game.exitCode && game.exitCode() >= 0) return false;
    SDL_Event event;
    while (true) {
        bool offered = false;
        if (!window.waiting.empty()) {
            event = window.waiting.front().event;
            offered = window.waiting.front().offered;
            window.waiting.pop_front();
        } else if (!SDL_PollEvent(&event)) {
            break;
        }
        if (event.type == SDL_EVENT_QUIT || event.type == SDL_EVENT_WINDOW_CLOSE_REQUESTED)
            return false;
        // A window the person minimized or hid is the page visibility a game saves on (PRD-906).
        if (event.type == SDL_EVENT_WINDOW_MINIMIZED || event.type == SDL_EVENT_WINDOW_HIDDEN) {
            if (game.visibility) game.visibility(true);
            continue;
        }
        if (event.type == SDL_EVENT_WINDOW_RESTORED || event.type == SDL_EVENT_WINDOW_SHOWN) {
            if (game.visibility) game.visibility(false);
            continue;
        }
        // A browser ends pointer lock when its window loses the focus, and tells the page. SDL keeps the capture
        // and takes the mouse again on return, so the game never learns that the player left.
        if (event.type == SDL_EVENT_WINDOW_FOCUS_LOST) {
            window.buttons = 0;  // their releases go to another window
            if (game.uiPointer) game.uiPointer("pointercancel", 0, 0, 0);
            if (game.pointerLost && SDL_GetWindowRelativeMouseMode(window.handle)) game.pointerLost();
            continue;
        }
        if (!offered && offerToUi(window, game, event)) continue;
        // A person's keys, mouse and wheel become the DOM events the game's listeners read, through the
        // legacy host's translation (platform/input.cpp); a game runtime installs the callbacks.
        switch (event.type) {
            case SDL_EVENT_KEY_DOWN:
                // A browser takes Escape under a pointer lock: it ends the lock, the page hears that and no key.
                // A game that pauses on the lost lock kept the mouse here and had no pause. A free Escape is the game's.
                if (event.key.key == SDLK_ESCAPE && game.pointerLost && SDL_GetWindowRelativeMouseMode(window.handle)) {
                    game.pointerLost();
                    continue;
                }
                // F11 leaves or re-enters fullscreen; the game still sees the key.
                if (event.key.key == SDLK_F11 && !event.key.repeat)
                    SDL_SetWindowFullscreen(window.handle, !(SDL_GetWindowFlags(window.handle) & SDL_WINDOW_FULLSCREEN));
                mystral::platform::processKeyboardEvent(event.key, true);
                continue;
            case SDL_EVENT_KEY_UP: mystral::platform::processKeyboardEvent(event.key, false); continue;
            case SDL_EVENT_MOUSE_MOTION: mystral::platform::processMouseMotion(event.motion); continue;
            case SDL_EVENT_MOUSE_BUTTON_DOWN: mystral::platform::processMouseButton(event.button, true); continue;
            case SDL_EVENT_MOUSE_BUTTON_UP: mystral::platform::processMouseButton(event.button, false); continue;
            case SDL_EVENT_MOUSE_WHEEL: mystral::platform::processMouseWheel(event.wheel); continue;
            default: break;
        }
        if (event.type != SDL_EVENT_WINDOW_RESIZED && event.type != SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED)
            continue;
        int width = 0, height = 0;
        SDL_GetWindowSize(window.handle, &width, &height);
        if (width > 0 && height > 0) {
            window.width = static_cast<uint32_t>(width);
            window.height = static_cast<uint32_t>(height);
        }
    }
    return true;
}

}  // namespace

const char* presentModeName() { return surfaceConfig().vsync ? "fifo" : "immediate"; }

SurfaceSize configuredSurface() { return {surfaceConfig().width, surfaceConfig().height}; }

double threadCpuMs() {
#if defined(__linux__)
    timespec now{};
    if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &now) == 0) return double(now.tv_sec) * 1e3 + double(now.tv_nsec) / 1e6;
#endif
    return -1;
}

// Instructions this thread retired in user space, from a counter opened on first use; -1 where the kernel
// refuses one (perf_event_paranoid above 2, a VM without a PMU). On a shared host, load and clock speed move
// thread CPU time by more than a small cut saves; this count barely moves, so an A/B can read it (PRD-610).
double threadInstructions() {
#if defined(__linux__)
    thread_local const int counter = [] {
        perf_event_attr attr{};
        attr.type = PERF_TYPE_HARDWARE;
        attr.size = sizeof(attr);
        attr.config = PERF_COUNT_HW_INSTRUCTIONS;
        attr.exclude_kernel = 1;
        attr.exclude_hv = 1;
        return int(syscall(SYS_perf_event_open, &attr, 0, -1, -1, 0));
    }();
    uint64_t count = 0;
    if (counter >= 0 && read(counter, &count, sizeof(count)) == ssize_t(sizeof(count))) return double(count);
#endif
    return -1;
}

double threadCycles() {
#if defined(__linux__)
    thread_local const int counter = [] {
        perf_event_attr attr{};
        attr.type = PERF_TYPE_HARDWARE;
        attr.size = sizeof(attr);
        attr.config = PERF_COUNT_HW_CPU_CYCLES;
        attr.exclude_kernel = 1;
        attr.exclude_hv = 1;
        return int(syscall(SYS_perf_event_open, &attr, 0, -1, -1, 0));
    }();
    uint64_t count = 0;
    if (counter >= 0 && read(counter, &count, sizeof(count)) == ssize_t(sizeof(count))) return double(count);
#endif
    return -1;
}

json::Value frameTiming(double gameMs, double renderMs, double cpuMs, double frameMs, uint64_t bridgeCalls,
                        uint64_t tick, uint64_t updates, double gameCpuMs, double cpuFrameCpuMs, double presentCpuMs,
                        double renderCpuMs) {
    using V = json::Value;
    std::vector<std::pair<std::string, V>> members{
        {"gameJsMs", V::makeNumber(gameMs)}, {"renderMs", V::makeNumber(renderMs)},
        {"cpuFrameMs", V::makeNumber(cpuMs)}, {"frameMs", V::makeNumber(frameMs)},
        {"bridgeCalls", V::makeNumber(double(bridgeCalls))},
        {"tick", V::makeNumber(double(tick))}, {"updates", V::makeNumber(double(updates))}};
    if (gameCpuMs >= 0) members.emplace_back("gameJsCpuMs", V::makeNumber(gameCpuMs));
    if (cpuFrameCpuMs >= 0) members.emplace_back("cpuFrameCpuMs", V::makeNumber(cpuFrameCpuMs));
    if (presentCpuMs >= 0) members.emplace_back("presentCpuMs", V::makeNumber(presentCpuMs));
    if (renderCpuMs >= 0) members.emplace_back("renderCpuMs", V::makeNumber(renderCpuMs));
    return V::makeObject(std::move(members));
}

/**
 * PRD-859: a frame-critical thread names itself, so the priority sweep keeps it raised and lowers every other thread.
 * Runs on that thread, as its first job.
 */
#if defined(_WIN32) || defined(__APPLE__)
/**
 * Windows and macOS keep each frame-critical thread by its id, not its name (`tn-gpu` is the present worker). On
 * Windows the sweep raises them; on macOS a thread can set only its own QoS, so each one sets it here and stores what
 * the OS reads back. 0 means the thread never started.
 */
std::atomic<uint64_t> gPresentThread{0}, gRenderThread{0};
std::atomic<int> gPresentQos{0}, gRenderQos{0};
#endif
#if defined(_WIN32)
/** PRD-986: frame-critical threads that joined MMCSS "Games"; each thread joins for itself. */
std::atomic<int> gMmcssJoined{0};
#endif
#if defined(__APPLE__)
/** QoS of the calling thread, as the OS reads it back (pthread_get_qos_class_np). */
int selfQos() {
    qos_class_t qos = QOS_CLASS_UNSPECIFIED;
    int relative = 0;
    pthread_get_qos_class_np(pthread_self(), &qos, &relative);
    return static_cast<int>(qos);
}
#endif

void frameCriticalThread(const char* name) {
    const bool present = std::strcmp(name, "tn-gpu") == 0;
#if defined(__linux__)
    (void)present;
    pthread_setname_np(pthread_self(), name);
#elif defined(_WIN32)
    (present ? gPresentThread : gRenderThread) = GetCurrentThreadId();  // first, so the report never counts more joins than threads
    if (surfaceConfig().priority && mystral::platform::joinGamesTask()) ++gMmcssJoined;
#elif defined(__APPLE__)
    pthread_setname_np(name);
    // PRD-859: QOS_CLASS_USER_INTERACTIVE is the class macOS gives the work that draws the next frame.
    if (surfaceConfig().priority) pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
    uint64_t id = 0;
    pthread_threadid_np(nullptr, &id);
    (present ? gPresentThread : gRenderThread) = id;
    (present ? gPresentQos : gRenderQos) = selfQos();
#else
    (void)present;
#endif
}

#if defined(__linux__) && !defined(__ANDROID__)
/**
 * PRD-610: the game thread keeps its own cores. It takes one L3 domain (a Ryzen CCD), or one physical
 * core where all cores share one L3. Every other thread of the player and its child processes (the GPU
 * present worker, the render thread, shader compiles, V8 workers, the HUD overlay and its WebKit
 * processes) runs on the remaining CPUs. On Xvfb the NVIDIA present waits in a busy loop, and sharing
 * cores with it cost the game thread 15 to 30% of its IPC on Midway.
 * Placement starts from the core the firmware ranks last (ACPI CPPC) among the fastest by max frequency:
 * the scheduler packs other busy work onto top-ranked cores first, and a game thread pinned there
 * competed with it.
 */
struct ThreadPlacement {
    cpu_set_t helpers{};
    std::chrono::steady_clock::time_point lastSweep{};

    static long readNumber(const std::string& path) {
        long value = -1;
        if (std::FILE* file = std::fopen(path.c_str(), "r")) {
            if (std::fscanf(file, "%ld", &value) != 1) value = -1;
            std::fclose(file);
        }
        return value;
    }
    /** A sysfs CPU list ("11,23", "6-11,18-23") as a set; empty when unreadable. */
    static cpu_set_t readList(const std::string& path) {
        cpu_set_t set;
        CPU_ZERO(&set);
        if (std::FILE* file = std::fopen(path.c_str(), "r")) {
            int first = 0, last = 0;
            char separator = 0;
            while (std::fscanf(file, "%d", &first) == 1) {
                last = first;
                if (std::fscanf(file, "%c", &separator) == 1 && separator == '-' && std::fscanf(file, "%d", &last) == 1)
                    std::fscanf(file, "%c", &separator);
                for (int c = first; c <= last && c < CPU_SETSIZE; ++c) CPU_SET(c, &set);
            }
            std::fclose(file);
        }
        return set;
    }
    /**
     * PRD-859: the game thread wins the CPU. The frame-critical threads (the game thread, and the threads that name
     * themselves `tn-render`, `tn-gpu` and `tn-jobs`) ask for nice -10 (Unreal's TPri_AboveNormal on Unix), through
     * setpriority when RLIMIT_NICE allows it, else rtkit. The child processes (the WebKit page) are raised too: the
     * page is what the player sees and clicks, its pictures are painted on the CPU, and at nice +10 a busy PC showed a
     * menu's hover seconds late. The player's own `tn-bg` workers (asset loads, decodes, shader compiles, telemetry)
     * run at nice 0: they yield to the frame, and not to the PC's other programs, which stretched the start. Every other
     * thread (V8's worker pool, Dawn's swapchain queues, SDL's audio device) keeps its own priority: lowering those
     * stretched the loaded frame tail on the real shooter (PRD-986). A sweep a second reaches threads started later.
     * TN_PLAYER_PRIORITY=normal turns it all off. A failed raise is reported, never fatal.
     */
    static constexpr int kRaised = -10, kBackground = 0;
    /** Known background work: a thread the player itself named `tn-bg...` (PRD-986). */
    static bool knownBackground(const std::string& name) {
        return name.rfind(mystral::platform::kBackgroundThreadPrefix, 0) == 0;
    }
    bool placed = false, priority = false, scoped = false;
    pid_t game = 0;
    std::set<int> refused;            // tids whose raise setpriority refused, asked for once each
    std::string source = "none", reason, rtkitProblem, reported;
    struct Readout { int game = INT_MIN, render = INT_MIN, present = INT_MIN, jobs = INT_MIN, page = INT_MIN, background = INT_MAX; };
    Readout readout;

    static int niceOf(int tid) {
        errno = 0;
        const int value = getpriority(PRIO_PROCESS, static_cast<id_t>(tid));
        return errno == 0 ? value : INT_MIN;
    }
    static std::string commOf(int pid, const char* tid) {
        char name[32] = {};
        if (std::FILE* file = std::fopen(("/proc/" + std::to_string(pid) + "/task/" + tid + "/comm").c_str(), "r")) {
            if (!std::fgets(name, sizeof name, file)) name[0] = 0;
            std::fclose(file);
        }
        std::string text = name;
        while (!text.empty() && (text.back() == '\n' || text.back() == ' ')) text.pop_back();
        return text;
    }
    /** rtkit's MakeThreadHighPriority over the system bus, through libsystemd loaded at run time (no build dependency). */
    bool rtkitRaise(int tid) {
        struct BusError { const char* name; const char* message; int needFree; };
        using Open = int (*)(void**);
        using Call = int (*)(void*, const char*, const char*, const char*, const char*, BusError*, void**, const char*, ...);
        using Free = void (*)(BusError*);
        static void* library = dlopen("libsystemd.so.0", RTLD_NOW | RTLD_LOCAL);
        static const auto open = library ? reinterpret_cast<Open>(dlsym(library, "sd_bus_open_system")) : nullptr;
        static const auto call = library ? reinterpret_cast<Call>(dlsym(library, "sd_bus_call_method")) : nullptr;
        static const auto release = library ? reinterpret_cast<Free>(dlsym(library, "sd_bus_error_free")) : nullptr;
        static void* bus = nullptr;  // ponytail: opened once and kept for the process; the sweep is its only user
        if (!open || !call || !release) return rtkitProblem = "no-libsystemd", false;
        if (!bus) {
            if (const int status = open(&bus); status < 0) return bus = nullptr, rtkitProblem = "no-system-bus:" + std::to_string(-status), false;
        }
        BusError error{nullptr, nullptr, 0};
        const int status = call(bus, "org.freedesktop.RealtimeKit1", "/org/freedesktop/RealtimeKit1", "org.freedesktop.RealtimeKit1",
                                "MakeThreadHighPriority", &error, nullptr, "ti", static_cast<uint64_t>(tid), static_cast<int32_t>(kRaised));
        if (status < 0) rtkitProblem = error.name ? error.name : "errno:" + std::to_string(-status);
        release(&error);
        return status >= 0;
    }
    /**
     * The player's own systemd scope with the largest CPU weight, as a desktop launcher gives a game. A nice value
     * ranks threads only inside one cgroup: a game started from a terminal shared that terminal's group with every
     * build in it, and nice -10 won 62% of a contended core where this wins 97%. Child processes started later (the
     * page) join it. No user systemd: the group stays, and the report says scope=none.
     */
    bool ownScope() {
        using Open = int (*)(void**);
        using Call = int (*)(void*, const char*, const char*, const char*, const char*, void*, void**, const char*, ...);
        using Close = void* (*)(void*);
        void* library = dlopen("libsystemd.so.0", RTLD_NOW | RTLD_LOCAL);
        if (!library) return false;
        const auto open = reinterpret_cast<Open>(dlsym(library, "sd_bus_open_user"));
        const auto call = reinterpret_cast<Call>(dlsym(library, "sd_bus_call_method"));
        const auto close = reinterpret_cast<Close>(dlsym(library, "sd_bus_flush_close_unref"));
        void* user = nullptr;
        if (!open || !call || !close || open(&user) < 0) return false;
        const std::string unit = "app-threenative-" + std::to_string(getpid()) + ".scope";
        const int status = call(user, "org.freedesktop.systemd1", "/org/freedesktop/systemd1", "org.freedesktop.systemd1.Manager",
                                "StartTransientUnit", nullptr, nullptr, "ssa(sv)a(sa(sv))", unit.c_str(), "fail",
                                3, "PIDs", "au", 1, static_cast<uint32_t>(getpid()), "CPUWeight", "t", uint64_t{10000},
                                "Slice", "s", "app.slice", 0);
        close(user);
        return status >= 0;
    }
    void raise(int pid, int tid) {
        if (niceOf(tid) <= kRaised || refused.count(tid)) return;
        if (setpriority(PRIO_PROCESS, static_cast<id_t>(tid), kRaised) == 0) {
            source = "setpriority";
            return;
        }
        const int error = errno;
        refused.insert(tid);
        // rtkit takes only the caller's own threads, and WebKit asks it for the page's process by itself.
        if (pid != getpid()) return;
        if (rtkitRaise(tid)) {
            source = "rtkit";
            return;
        }
        // Unreal's rule: a refused raise is logged once and is not an error, since Unix does not let a user raise by default.
        if (reason.empty())
            std::fprintf(stderr, "TN_PROCESS_PRIORITY_RAISE_REFUSED: setpriority %s, rtkit %s; the frame-critical threads keep nice 0.\n",
                         error == EACCES ? "EACCES" : error == EPERM ? "EPERM" : std::to_string(error).c_str(), rtkitProblem.c_str());
        reason = error == EACCES ? "EACCES" : error == EPERM ? "EPERM" : std::to_string(error);
    }
    /** Background work runs at 0: a worker inherits the raised game thread's value, or a low one the player started with. */
    void lower(int tid) {
        const int value = niceOf(tid);
        if (value == INT_MIN) return;  // the thread exited between readdir and getpriority
        if (value != kBackground) setpriority(PRIO_PROCESS, static_cast<id_t>(tid), kBackground);
        readout.background = std::min(readout.background, niceOf(tid));
    }
    void report() {
        const auto value = [](int nice) { return nice == INT_MIN || nice == INT_MAX ? std::string("none") : std::to_string(nice); };
        std::string line = "game=" + value(readout.game) + " render=" + value(readout.render) + " present=" + value(readout.present) +
                           " jobs=" + value(readout.jobs) + " page=" + value(readout.page) + " background=" + value(readout.background) +
                           " source=" + (priority ? source : "none") + " scope=" + (scoped ? "own" : "none");
        if (priority && source == "none" && !reason.empty()) line += " reason=" + reason + " rtkit=" + rtkitProblem;
        line += priority ? " override=none" : " override=normal";
        if (line == reported) return;
        reported = line;
        std::printf("TN_PROCESS_PRIORITY %s\n", line.c_str());
        std::fflush(stdout);
    }
    void start() {
        game = static_cast<pid_t>(syscall(SYS_gettid));
        priority = surfaceConfig().priority;
        scoped = priority && ownScope();
        placed = place();
        sweep();
    }
    bool place() {
        cpu_set_t allowed;
        if (sched_getaffinity(0, sizeof allowed, &allowed) != 0 || CPU_COUNT(&allowed) < 4) return false;
        int chosen = -1;
        // The fastest cores by max frequency first (P-cores on a hybrid CPU), then the last CPPC rank among them.
        const auto cpuFile = [](int c, const char* name) { return "/sys/devices/system/cpu/cpu" + std::to_string(c) + name; };
        long fastest = -1, lowest = LONG_MAX;
        for (int c = 0; c < CPU_SETSIZE; ++c)
            if (CPU_ISSET(c, &allowed)) fastest = std::max(fastest, readNumber(cpuFile(c, "/cpufreq/cpuinfo_max_freq")));
        for (int c = 0; c < CPU_SETSIZE; ++c) {
            if (!CPU_ISSET(c, &allowed) || readNumber(cpuFile(c, "/cpufreq/cpuinfo_max_freq")) != fastest) continue;
            const long rank = std::max(0L, readNumber(cpuFile(c, "/acpi_cppc/highest_perf")));
            if (rank <= lowest) lowest = rank, chosen = c;
        }
        // Several L3 domains (a Ryzen CCD): the game thread takes the chosen core's domain and the helpers the
        // others, so neither shares a core or an L3 with the other. One shared L3: the game thread takes the core.
        const std::string base = "/sys/devices/system/cpu/cpu" + std::to_string(chosen);
        const cpu_set_t domain = readList(base + "/cache/index3/shared_cpu_list");
        cpu_set_t main;
        CPU_AND(&main, &domain, &allowed);
        const bool oneCore = CPU_COUNT(&main) == 0 || CPU_EQUAL(&main, &allowed);
        if (oneCore) {
            const cpu_set_t core = readList(base + "/topology/thread_siblings_list");
            CPU_AND(&main, &core, &allowed);
        }
        if (CPU_COUNT(&main) == 0) CPU_SET(chosen, &main);
        CPU_XOR(&helpers, &allowed, &main);
        if (CPU_COUNT(&helpers) == 0 || sched_setaffinity(0, sizeof main, &main) != 0) return false;
        // In a domain of its own the game thread has cores to spare, and a new worker loses more by the move to the
        // other L3 than it takes: the sweep moves it later.
        if (oneCore) {
            static cpu_set_t published;  // a worker may outlive the placement
            published = helpers;
            mystral::platform::helperCpus.store(&published, std::memory_order_release);
        }
        std::string cpus;
        for (int c = 0; c < CPU_SETSIZE; ++c)
            if (CPU_ISSET(c, &main)) cpus += (cpus.empty() ? "" : ",") + std::to_string(c);
        std::printf("TN_THREAD_PLACEMENT main=%s helpers=%d\n", cpus.c_str(), CPU_COUNT(&helpers));
        return true;
    }
    /**
     * Moves every thread but the game one, and every descendant process, onto the helpers; raises the frame-critical
     * threads of the player and lowers known background work (PRD-859, PRD-986).
     */
    void moveTasks(int pid, bool self) {
        const std::string root = "/proc/" + std::to_string(pid) + "/task";
        DIR* tasks = opendir(root.c_str());
        if (!tasks) return;
        while (const dirent* entry = readdir(tasks)) {
            const int tid = std::atoi(entry->d_name);
            if (tid <= 0) continue;
            if (placed && (!self || tid != game)) sched_setaffinity(tid, sizeof helpers, &helpers);
            const std::string name = commOf(pid, entry->d_name);
            // The sandbox of WPE WebKit keeps a `bwrap` that only waits for the page's process, and refuses the raise.
            int* critical = !self ? (name == "bwrap" ? nullptr : &readout.page) : tid == game ? &readout.game : name == "tn-render" ? &readout.render
                                                         : name == "tn-gpu" ? &readout.present
                                                         : name == mystral::platform::kFrameJobThreadName ? &readout.jobs
                                                                           : nullptr;
            if (critical) {
                if (priority) raise(pid, tid);
                // The worst value in the class: the job pool has several threads and reports the least raised. The page is
                // the main thread of the process that draws it: its helpers, and threads that WebKit and Mesa lower, are not.
                const bool counts = self || (tid == pid && name.find("WebProces") != std::string::npos);
                if (const int value = niceOf(tid); counts && value != INT_MIN && value > *critical) *critical = value;
            } else if (self && knownBackground(name)) {
                if (priority) lower(tid);
                else if (const int value = niceOf(tid); value != INT_MIN) readout.background = std::min(readout.background, value);
            }
            // Any other thread keeps its own priority (PRD-986): an unnamed thread is not known background work.
            // Children are listed per thread; WebKit's processes hang off the overlay's thread.
            if (std::FILE* file = std::fopen((root + "/" + entry->d_name + "/children").c_str(), "r")) {
                int child = 0;
                while (std::fscanf(file, "%d", &child) == 1) moveTasks(child, false);
                std::fclose(file);
            }
        }
        closedir(tasks);
    }
    void sweep() {
        lastSweep = std::chrono::steady_clock::now();
        readout = {};
        moveTasks(static_cast<int>(getpid()), true);
        report();
    }
    /** Threads started after `start` inherit the game thread's core and nice value. A worker that names itself leaves
     *  a single core at once (thread_name.h); a sweep a second moves every other one and sets the nice values. */
    void sweepIfDue() {
        if (game != 0 && std::chrono::steady_clock::now() - lastSweep >= std::chrono::seconds(1)) sweep();
    }
};
#elif defined(_WIN32)
/**
 * PRD-859 on Windows: the frame-critical threads (the game thread, the present worker and the render thread) run at
 * THREAD_PRIORITY_HIGHEST and every other thread of the player at
 * THREAD_PRIORITY_NORMAL, inside HIGH_PRIORITY_CLASS. The page's processes (WebView2) get that class too, since they
 * paint what the player sees and clicks. That is the most Windows gives short of realtime, which can starve the mouse and
 * needs admin. A sweep a second reaches threads started later. The values
 * are read back with GetThreadPriority. PRD-986: the same threads also join the MMCSS "Games" task, and the line
 * reports how many of the started ones did (`mmcss=2/3`). TN_PLAYER_PRIORITY=normal changes no thread.
 */
struct ThreadPlacement {
    bool priority = false;
    DWORD game = 0;
    bool gameMmcss = false;
    std::chrono::steady_clock::time_point lastSweep{};
    std::string reported;

    void start() {
        game = GetCurrentThreadId();
        priority = surfaceConfig().priority;
        gameMmcss = priority && mystral::platform::joinGamesTask();
        if (gameMmcss) ++gMmcssJoined;
        sweep();
    }
    /** This process and its descendants (WebView2's) run in HIGH_PRIORITY_CLASS; a child does not inherit it. */
    static void raiseProcesses() {
        SetPriorityClass(GetCurrentProcess(), HIGH_PRIORITY_CLASS);
        const HANDLE processes = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (processes == INVALID_HANDLE_VALUE) return;
        std::set<DWORD> family{GetCurrentProcessId()};
        PROCESSENTRY32 entry{};
        entry.dwSize = sizeof entry;
        // A parent is listed before its child in practice; one that is not is met by the next sweep.
        for (BOOL more = Process32First(processes, &entry); more; more = Process32Next(processes, &entry)) {
            if (!family.contains(entry.th32ParentProcessID) || !family.insert(entry.th32ProcessID).second) continue;
            const HANDLE child = OpenProcess(PROCESS_SET_INFORMATION, FALSE, entry.th32ProcessID);
            if (!child) continue;
            SetPriorityClass(child, HIGH_PRIORITY_CLASS);
            CloseHandle(child);
        }
        CloseHandle(processes);
    }
    void sweep() {
        lastSweep = std::chrono::steady_clock::now();
        if (priority) raiseProcesses();
        int readGame = INT_MIN, readRender = INT_MIN, readPresent = INT_MIN, background = INT_MIN;
        const DWORD present = static_cast<DWORD>(gPresentThread.load()), render = static_cast<DWORD>(gRenderThread.load());
        const HANDLE threads = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
        if (threads == INVALID_HANDLE_VALUE) return;
        THREADENTRY32 entry{};
        entry.dwSize = sizeof entry;
        for (BOOL more = Thread32First(threads, &entry); more; more = Thread32Next(threads, &entry)) {
            if (entry.th32OwnerProcessID != GetCurrentProcessId()) continue;
            const DWORD tid = entry.th32ThreadID;
            const HANDLE thread = OpenThread(THREAD_SET_LIMITED_INFORMATION | THREAD_QUERY_LIMITED_INFORMATION, FALSE, tid);
            if (!thread) continue;
            int* critical = tid == game ? &readGame : tid == render ? &readRender : tid == present ? &readPresent : nullptr;
            const int wanted = critical ? THREAD_PRIORITY_HIGHEST : THREAD_PRIORITY_NORMAL;
            if (priority && GetThreadPriority(thread) != wanted) SetThreadPriority(thread, wanted);
            const int value = GetThreadPriority(thread);
            CloseHandle(thread);
            if (critical) *critical = value; else background = std::max(background, value);
        }
        CloseHandle(threads);
        const auto text = [](int value) { return value == INT_MIN ? std::string("none") : std::to_string(value); };
        // The highest background value is reported: every other background thread reads at or below it.
        const std::string line = "game=" + text(readGame) + " render=" + text(readRender) + " present=" + text(readPresent) +
                                 " background=" + text(background) + " source=" + (priority ? "SetThreadPriority" : "none") +
                                 " gameTid=" + std::to_string(game) + " renderTid=" + std::to_string(render) +
                                 " presentTid=" + std::to_string(present) + " gameMmcss=" + (gameMmcss ? "1" : "0") +
                                 (priority ? " mmcss=" + std::to_string(gMmcssJoined.load()) + "/" +
                                                 std::to_string(1 + (present != 0) + (render != 0))
                                           : std::string()) +
                                 (priority ? " override=none" : " override=normal");
        if (line == reported) return;
        reported = line;
        std::printf("TN_PROCESS_PRIORITY %s\n", line.c_str());
        std::fflush(stdout);
    }
    void sweepIfDue() {
        if (game != 0 && std::chrono::steady_clock::now() - lastSweep >= std::chrono::seconds(1)) sweep();
    }
};
#elif defined(__APPLE__)
/**
 * PRD-859 on macOS: a thread can set only its own QoS, so the game thread sets QOS_CLASS_USER_INTERACTIVE here and the
 * present and render threads in frameCriticalThread. Threads the player does not create (V8, Dawn, the system) keep
 * their own QoS: `background=default`. Game Mode comes from the packaged Info.plist (LSSupportsGameMode).
 */
struct ThreadPlacement {
    bool priority = false;
    std::chrono::steady_clock::time_point lastSweep{};
    std::string reported;
    int gameQos = 0;

    static std::string name(int qos) {
        switch (qos) {
        case QOS_CLASS_USER_INTERACTIVE: return "user-interactive";
        case QOS_CLASS_USER_INITIATED: return "user-initiated";
        case QOS_CLASS_DEFAULT: return "default";
        case QOS_CLASS_UTILITY: return "utility";
        case QOS_CLASS_BACKGROUND: return "background";
        case QOS_CLASS_UNSPECIFIED: return "unspecified";
        default: return std::to_string(qos);
        }
    }
    void start() {
        priority = surfaceConfig().priority;
        if (priority) pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
        gameQos = selfQos();
        sweep();
    }
    void sweep() {
        lastSweep = std::chrono::steady_clock::now();
        const auto text = [](const std::atomic<uint64_t>& id, const std::atomic<int>& qos) { return id ? name(qos) : std::string("none"); };
        const std::string line = "game=" + name(gameQos) + " render=" + text(gRenderThread, gRenderQos) + " present=" +
                                 text(gPresentThread, gPresentQos) + " background=default source=" + (priority ? "qos" : "none") +
                                 (priority ? " override=none" : " override=normal");
        if (line == reported) return;
        reported = line;
        std::printf("TN_PROCESS_PRIORITY %s\n", line.c_str());
        std::fflush(stdout);
    }
    void sweepIfDue() {
        if (std::chrono::steady_clock::now() - lastSweep >= std::chrono::seconds(1)) sweep();
    }
};
#else
struct ThreadPlacement {
    void start() {}
    void sweepIfDue() {}
};
#endif

/**
 * Keeps the web UI alive while the game's script holds the game thread. That thread also reads the mouse and presents,
 * so a five-second turn of a load behind a menu was five seconds of a dead menu. When a turn passes `kLongTurn`, this
 * thread asks the script engine to break in (Game::interruptScript) and the session serves the UI there, on its own
 * thread: input to the page, the page's newest picture to the window. A quiet UI costs the load an event pump.
 *
 * A render is such a call, and the first of a loaded world uploads every texture: there the renderer asks between two
 * uploads (Renderer::setBetweenUploads), and `due()` answers.
 *
 * ponytail: any other native call cannot be broken into, so a long one still holds the UI; it belongs on a worker.
 */
class UiGuard {
public:
    static constexpr std::chrono::milliseconds kLongTurn{16};
    UiGuard(std::function<void(std::function<void()>*)> interrupt, std::function<void(int64_t waitedMs)> serve)
        : interrupt_(std::move(interrupt)) {
        breakIn() = [this, serve = std::move(serve)] {
            asked_ = false;
            // Asked while the frame waited for its vblank: the UI was served there, and one more present takes a refresh.
            if (now() - servedAt_ <= kLongTurn.count()) return;
            serve(now() - servedAt_);
            served();
        };
        served();
        thread_ = std::thread([this] {
            std::unique_lock lock(mutex_);
            // TN_WORKER_ONLY: the guard's own thread sleeps between looks at the clock
            while (!wake_.wait_for(lock, kLongTurn / 2, [this] { return stopping_; }))
                if (now() - servedAt_ > kLongTurn.count() && !asked_.exchange(true)) interrupt_(&breakIn());
        });
    }
    ~UiGuard() {
        {
            std::lock_guard lock(mutex_);
            stopping_ = true;
        }
        wake_.notify_one();
        thread_.join();
        breakIn() = [] {};  // the engine may still hold a request
    }
    /** The UI was just served, by the loop or from inside a long turn. */
    void served() { servedAt_ = now(); }
    /** Inside a render: each picture there costs the load a present, so 20 a second. */
    bool due() const { return now() - servedAt_ > 50; }

private:
    static std::function<void()>& breakIn() {
        static std::function<void()> call = [] {};
        return call;
    }
    static int64_t now() {
        return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
    }
    std::function<void(std::function<void()>*)> interrupt_;
    std::atomic<int64_t> servedAt_{0};
    std::atomic<bool> asked_{false};
    std::mutex mutex_;
    std::condition_variable wake_;  // TN_WORKER_ONLY: ends the guard's sleep at shutdown
    bool stopping_ = false;
    std::thread thread_;
};

struct Session {
    Game game;
    /** When the last present's early acquire came back, which is a vblank (steady clock, ns). */
    std::atomic<int64_t> vblankNs{0};
    /** A present behind a new game state waits for the page's picture of it, while the next vblank is far enough. */
    void awaitUiState() {
        const SDL_DisplayMode* mode = SDL_GetCurrentDisplayMode(SDL_GetDisplayForWindow(window.handle));
        if (!game.uiAwait || !surfaceConfig().vsync || !mode || mode->refresh_rate <= 0 || vblankNs == 0) return;
        const std::chrono::nanoseconds next(vblankNs + static_cast<int64_t>(1e9 / mode->refresh_rate));
        game.uiAwait(std::chrono::steady_clock::time_point(next - std::chrono::milliseconds(3)));
    }
    Window window;
    std::unique_ptr<mystral::webgpu::Context> context;
    std::unique_ptr<Presenter> presenter;
    EventQueue events;
    std::unique_ptr<Renderer> renderer;
    // PRD-610 AC-9: submit, acquire, blit, present and the device poll run here, off the game thread,
    // while the next frame's JS runs. TN_GPU_THREAD=0 keeps them on the game thread.
    std::shared_ptr<GpuThread> gpuThread;
    double gpuThreadCpuMs = -1;  // the GPU thread's CPU for the previous frame's present job
    double gpuJobCpuMs = -1;     // written by that job; copied above only after a wait
    std::chrono::steady_clock::time_point uiTakenAt;  // measured runs: drawUi took a new picture, for the next present
    double uiPresentMs = -1;     // from there to its present; the frame's line reports it once
    double uiJobPresentMs = -1;  // written by the present job; moved above only after a wait
    // PRD-613: the encode half of the frame (every pass, main and reflections) runs here, off the game
    // thread, while the next frame's JS runs. On by default; TN_RENDER_THREAD=0 turns it off and GPU timing runs
    // keep it off. It needs the GPU thread.
    // The game thread touches the renderer only after waitRenderThread() and before it posts the next job.
    std::shared_ptr<GpuThread> renderThread;
    std::vector<std::function<void()>> encodeJobs;  // this frame's passes, in order; the job reads them, so they live here
    double renderThreadCpuMs = -1;  // the render thread's CPU for the previous frame's job
    double renderJobCpuMs = -1;     // written by that job; copied above only after a wait
    std::exception_ptr renderError;  // an encode failure, rethrown on the game thread at the next handoff
    bool renderJobPosted = false;
    uint64_t barriers = 0;           // since the last metrics line: the script reached the renderer and waited here
    double barrierMs = 0;
    uint64_t renderFallbacks = 0;    // frames that took the inline path while the render thread was on
    /**
     * Dawn holds its device lock for the whole present, including a FIFO acquire's wait for vblank
     * (`GetCurrentTexture`) and an X11 copy (`xcb_put_image` on Xvfb), so a present running beside the game's
     * JavaScript stalls every wgpu call that script makes, such as a synchronous target draw (PRD-854). After a
     * frame whose script touched the renderer, the next present waits here and the next frame-boundary wait posts
     * it; any other frame posts its present at once, so it still overlaps the next frame's script.
     * A script that touched the renderer once does it again: a game that draws a target every few frames met the
     * present on each of them (13 ms of a 16.7 ms frame). So the present stays behind for kTouchMemory frames.
     */
    static constexpr int kTouchMemory = 120;
    int touchedFrames = 0;
    std::function<void()> pendingPresent;  // runs on the game thread: takes the page's newest picture, then posts
    bool rendererTouched = false;  // the game's script reached the render barrier since the last frame was posted
    /**
     * Waits for the frame in flight: the render thread first, then the GPU thread its job fed, after posting the
     * pending present. `present` false (the game's mid-frame barrier) stops after the render thread.
     */
    void waitRenderThread(bool rethrow, bool present = true) {
        if (renderThread) {
            renderThread->wait();
            if (renderJobPosted) renderThreadCpuMs = renderJobCpuMs;
            renderJobPosted = false;
        }
        if (gpuThread && present) {
            if (pendingPresent) std::exchange(pendingPresent, nullptr)();
            gpuThread->wait();
            gpuThreadCpuMs = gpuJobCpuMs;
            if (uiJobPresentMs >= 0) uiPresentMs = std::exchange(uiJobPresentMs, -1);
        }
        if (renderThread && renderer) renderer->collectFrame();
        if (rethrow && renderError) std::rethrow_exception(std::exchange(renderError, nullptr));
    }
    world::FixedStepClock clock{kTickStep, 5, kMaxElapsed};
    uint64_t drivenTicks = 0;
    double nowMs = 0;
    std::unique_ptr<inspect::Endpoint> endpoint;
    std::unique_ptr<Mailbox> mailbox;
    Object3D* scene;
    Camera* camera;
    std::function<void()> renderFrame;
    std::function<bool()> refreshView;
    std::chrono::steady_clock::time_point freeRunStart;
    std::optional<std::chrono::steady_clock::time_point> attachWaitStart;
    RenderDatabase database{RenderFeatures::native()};
    bool runner = false, initialized = false, readbackInFlight = false, firstFrame = true;
    bool viewFailed = false;
    bool countedReplay = [] {
        const char* value = flags::read<flags::PlayerCountedStartup>();
        return value && std::strcmp(value, "1") == 0;
    }();
    bool metrics = flags::read<flags::PlayerMetrics>() != nullptr || gameSpan(-1, 0) == 1;
    bool gpuTiming = metrics && flags::read<flags::PlayerGpuTiming>() && std::strcmp(flags::read<flags::PlayerGpuTiming>(), "1") == 0;
    uint64_t previousGpuSamples = 0;
    bool mainThreadCpuEnabled = [] {
        const char* flag = flags::read<flags::PlayerMainThreadCpu>();
        const char* metricsFlag = flags::read<flags::PlayerMetrics>();
        return metricsFlag && std::strcmp(metricsFlag, "1") == 0 && flag && std::strcmp(flag, "1") == 0;
    }();
    bool spans = gameSpan(-1, 0) == 1;
    uint64_t measuredFrames = 0, previousCrossings = 0, updateTicks = 0;
    // Headless pacing: the last tick this loop drew, and whether it has drawn at all. A window's
    // present paces the loop; without one the loop would submit thousands of frames a second and
    // queue them ahead of the next readback faster than a software GPU executes them.
    uint64_t lastRenderedTick = UINT64_MAX;
    bool hasRendered = false;
    FrameGate headlessGate;
#if defined(TN_PS4)
    // A console has no frame meter and no shell to ask: the frames this loop presented are counted
    // here and printed every 100 by step(), which is the account a judged run reads.
    uint64_t presentedFrames = 0;
    double ps4JsMs = 0.0;
    std::chrono::steady_clock::time_point ps4WindowStart{};
    uint64_t ps4WindowKernelUs = 0;
#endif
    std::set<std::string> renderNotes;  // a renderer note (a skipped draw) prints once, not every frame
    double updateMs = 0, readyMs = 0, updateCpuMs = 0, updateInstructions = 0, updateCycles = 0;
    double updateMixerCpuMs = 0;
    uint64_t updateMixerCalls = 0;
    double updateCullCpuMs = 0;
    uint64_t updateCullCalls = 0;
    void update(double dt) {
        const auto begin = metrics ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        const double cpuBegin = metrics ? threadCpuMs() : -1;
        const auto cullBegin = metrics ? ProjectedCull::cpuTiming : ProjectedCull::CpuTiming{};
        const auto mixerBegin = metrics ? animation::AnimationMixer::cpuTiming : animation::AnimationMixer::CpuTiming{};
        const double instructionsBegin = metrics ? threadInstructions() : -1;
        const double cyclesBegin = metrics ? threadCycles() : -1;
        if (spans) gameSpan(kHostUpdateSpan, 0);
        if (game.update) game.update(dt);
        if (spans) gameSpan(kHostUpdateSpan, 1);
        if (metrics) updateMs += std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count();
        if (cpuBegin >= 0) updateCpuMs += threadCpuMs() - cpuBegin;
        if (metrics) {
            updateMixerCpuMs += animation::AnimationMixer::cpuTiming.ms - mixerBegin.ms;
            updateMixerCalls += animation::AnimationMixer::cpuTiming.calls - mixerBegin.calls;
            updateCullCpuMs += ProjectedCull::cpuTiming.ms - cullBegin.ms;
            updateCullCalls += ProjectedCull::cpuTiming.calls - cullBegin.calls;
        }
        if (instructionsBegin >= 0) updateInstructions += threadInstructions() - instructionsBegin;
        if (cyclesBegin >= 0) updateCycles += threadCycles() - cyclesBegin;
        if (metrics) ++updateTicks;
    }
#if defined(__ANDROID__)
    bool watching = false;
#endif
    explicit Session(const Game& source) : game(source), scene(game.scene), camera(game.camera) {
        ProjectedCull::cpuTiming = {metrics ? &threadCpuMs : nullptr};
        animation::AnimationMixer::cpuTiming = {metrics ? &threadCpuMs : nullptr};
        // Benchmarks need one rendered sample per driven simulation tick, not a batch of 600 updates.
        if (metrics || countedReplay) game.renderEachTick = true;
        if (spans) gameSpans = {};
    }
    uint64_t tick() const { return runner ? drivenTicks : clock.tick(); }
    ThreadPlacement placement;
    std::unique_ptr<UiGuard> uiGuard;
    bool drawing = false;  // the renderer is mid-frame: script called from there must not present
    bool pictureWhole = false;  // the renderer holds a finished frame: not after new targets, nor before the overlay
    std::shared_ptr<std::atomic<bool>> uiPresenting = std::make_shared<std::atomic<bool>>(false);
    bool drawUi();
    void serveUi(bool betweenUploads = false);
    void offerInput();
    int initialize();
    int step();
    ~Session();
};

/** Upload the page's newest picture. True when there was one: a measured run prints it, so a test can time a click. */
bool Session::drawUi() {
    const uint64_t uploads = renderer->overlayUploads();
    game.uiDraw(*renderer);
    if (renderer->overlayUploads() == uploads) return false;
    if (metrics) {
        uiTakenAt = std::chrono::steady_clock::now();
        std::printf("TN_UI_PICTURE:{\"uiPicture\":%llu}\n", static_cast<unsigned long long>(renderer->overlayUploads()));
        std::fflush(stdout);
    }
    return true;
}

/** The mouse to the page between two pumps of the loop. What is the game's waits for the loop's own pump, in its order. */
void Session::offerInput() {
    SDL_Event event;
    while (SDL_PollEvent(&event))
        if (!offerToUi(window, game, event)) window.waiting.push_back({event, true});
}

/**
 * Inside a long turn of the game's script or a long render (UiGuard): the UI gets its input, and the window the UI's
 * newest picture. `betweenUploads`: the renderer asks, where its last finished frame is still whole.
 */
void Session::serveUi(bool betweenUploads) {
    offerInput();
    // A present still waiting for its vblank would hold the load for the rest of it.
    if ((!betweenUploads && (drawing || RenderDatabase::rendering())) || firstFrame || !pictureWhole ||
        !presenter || !gpuThread || *uiPresenting || presenter->width() != window.width || presenter->height() != window.height) return;
    waitRenderThread(false);
    if (!drawUi()) return;
    uiTakenAt = {};  // uiPresentMs times the frames' own presents
    const auto format = static_cast<WGPUTextureFormat>(context->getPreferredFormat());
    if (auto plan = renderer->prepareBlit(format)) {
        *uiPresenting = true;
        gpuThread->post([plan = *plan, presenter = presenter.get(), queue = context->getQueue(), presenting = uiPresenting]() mutable {
            Presenter::Frame frame;
            if (WGPUCommandBuffer commands = presenter->begin(frame) ? Renderer::encodeBlit(plan, frame.color) : nullptr) {
                wgpuQueueSubmit(queue, 1, &commands);
                wgpuCommandBufferRelease(commands);
                presenter->present();
                presenter->begin(frame);  // as in renderFrame
            } else {
                wgpuBindGroupRelease(plan.group);
                if (plan.overGroup) wgpuBindGroupRelease(plan.overGroup);
            }
            *presenting = false;
        });
    }
}

int Session::initialize() {
    if (const char* rt = flags::read<flags::RenderThread>(); gpuTiming && rt && std::strcmp(rt, "1") == 0) {
        std::fprintf(stderr, "TN_PLAYER_GPU_TIMING_UNSUPPORTED: TN_RENDER_THREAD=1 has no synchronized GPU timing snapshot.\n");
        return 2;
    }
    if (!game.view && (game.scene == nullptr || game.camera == nullptr)) {
        std::printf("TN_PLAYER_NO_SCENE: %s carries no scene or camera.\n", game.name.c_str());
        return 1;
    }

    if (!surfaceConfig().problem.empty()) {
        std::printf("TN_PLAYER_ENV: %s\n", surfaceConfig().problem.c_str());
        return 1;
    }
    startupStage("sdl-window-begin");
    const bool windowed = openWindow(window);
    startupStage(windowed ? "sdl-window-ready" : "sdl-window-failed");
    // A game's UI over this window (PRD-554); one that asked for a UI and cannot show it stops by name
    // rather than playing behind an empty rectangle. On Linux the page shares its pictures with the graphics
    // device, so it starts after the device there, and before it everywhere else.
    const auto attachUi = [&](const std::vector<uint64_t>& pictureLayouts, std::pair<uint32_t, uint32_t> card) {
        return !game.uiAttach || game.uiAttach(windowed ? window.handle : nullptr, pictureLayouts, card);
    };
#if !defined(__linux__) || defined(__ANDROID__)
    if (!attachUi({}, {})) return 1;
#endif
    auto candidate = std::make_unique<mystral::webgpu::Context>();
    startupStage("webgpu-surface-begin");
    if (windowed && candidate->initialize() && surfaceForWindow(*candidate, window) &&
        candidate->configureSurface(window.width, window.height, surfaceConfig().vsync)) {
        context = std::move(candidate);
        presenter = std::make_unique<Presenter>(*context);
    } else {
        // The window is the product path. Without a display or a surface the game still runs, so a
        // scenario can inspect and advance it; only the presented frame is missing.
#if defined(__ANDROID__)
        std::printf("TN_PLAYER_ANDROID_SURFACE_FAILED\n");
        return 2; // a device run must never silently become headless
#endif
        std::printf("[Playtest] No presentable surface; running headless.\n");
        context = std::make_unique<mystral::webgpu::Context>();
        if (!context->initializeHeadless())
            return 2;
    }
    startupStage("webgpu-surface-ready");
#if defined(__linux__) && !defined(__ANDROID__)
    WGPUAdapterInfo card = {};
    wgpuAdapterGetInfo(context->getAdapter(), &card);
    const bool attachedUi = attachUi(context->sharedPictureLayouts(), {card.vendorID, card.deviceID});
    wgpuAdapterInfoFreeMembers(card);
    if (!attachedUi) return 1;
#endif

#if defined(__ANDROID__)
    mystral::webgpu::notePresentationFramesStopped();
    mystral::webgpu::setPresentationCapHz(60);
    window.context = context.get();
    window.presenter = &presenter;
    if (!SDL_AddEventWatch(lifecycleWatch, &window)) {
        std::fprintf(stderr, "TN_PLAYER_ANDROID_EVENT_WATCH_FAILED: %s\n", SDL_GetError());
        return 2;
    }
    watching = true;
#endif
    startupStage("renderer-begin");
    // PRD-840: the native host's render choices. PRD-754's A/B knobs, for a paired run from one build: TN_STABLE_PASSES=0
    // encodes the shadow passes directly, and TN_STABLE_ROWS=1 also replays the main, aux and velocity passes from
    // state-ordered rows (off: it moves coplanar pixels).
    RenderFeatures features = RenderFeatures::native();
    if (const char* flag = flags::read<flags::StablePasses>(); flag && std::strcmp(flag, "0") == 0) features.stablePasses = false;
    if (const char* flag = flags::read<flags::StableRows>(); flag && std::strcmp(flag, "1") == 0) features.stableRows = true;
    renderer = std::make_unique<Renderer>(context->getInstance(), context->getDevice(), context->getQueue(), events, features);
    const uint32_t width = presenter ? presenter->width() : surfaceConfig().width;
    const uint32_t height = presenter ? presenter->height() : surfaceConfig().height;
    CompileMeter::enabled() = metrics;
    renderer->setGpuTimer(gpuTiming);
    renderer->setSize(width, height);
    renderer->setOutput(OutputState{shader::ToneMapping::ACESFilmic, 1, true});
#if !defined(__ANDROID__)
    if (const char* flag = flags::read<flags::GpuThread>(); presenter && !(flag && std::strcmp(flag, "0") == 0)) {
        gpuThread = std::make_shared<GpuThread>();
        gpuThread->post([] { frameCriticalThread("tn-gpu"); });
        gpuThread->wait();
        renderer->gpu().setThread(gpuThread);
        // Only a game that fences its own renderer touches (setRenderBarrier) can share the renderer with a thread.
        if (const char* rt = flags::read<flags::RenderThread>(); !gpuTiming && !(rt && std::strcmp(rt, "0") == 0) && game.setRenderBarrier) {
            renderThread = std::make_shared<GpuThread>();
            renderThread->post([] { frameCriticalThread("tn-render"); });
            renderThread->wait();
            renderer->collectFrame();
            game.setRenderBarrier([this](bool touch) {
                rendererTouched |= touch;
                const auto begin = metrics ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
                waitRenderThread(false, false);
                barriers += touch;
                if (metrics) barrierMs += std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count();
            });
        }
    }
#endif
    startupStage("renderer-ready");
    initialized = true;
    startupStage("game-initialize-begin");
    if (game.initialize)
        game.initialize(*renderer);
    startupStage("game-initialize-ready");
    placement.start();

    clock.start(0);
    inspect::Host host;
    host.scene = game.scene;
    host.gameRuntime = game.gameRuntime;
    host.renderEachTick = game.renderEachTick;
    host.observe = game.observe;
    host.tick = [this] { return tick(); };
    host.setLiveClock = [this](bool) {
        waitRenderThread(true);
        clock = world::FixedStepClock{kTickStep, 5, kMaxElapsed};
        clock.start(0);
        freeRunStart = std::chrono::steady_clock::now();
    };
    host.step = [this] {
        // A runner requests updates directly; the wall-time accumulator may bank zero or two.
        ++drivenTicks;
        update(kTickStep);
        if (game.renderEachTick && renderFrame)
            renderFrame();
    };
    // What the scenario schema can read: the profile describe reports, a state snapshot a scenario
    // compares across labelled steps, and whatever else the game registers.
    host.resource = [this](const std::string& id) -> json::Value {
        if (id == "surface")
            return json::Value::makeObject({
                {"deviceCreations", json::Value::makeNumber(context->deviceCreations())},
                {"surfaceCreations", json::Value::makeNumber(context->surfaceCreations())}});
        if (id == "profile")
            return json::Value::makeObject({{"engine", json::Value::makeString("native")},
                                            {"gameRuntime", json::Value::makeString(game.gameRuntime)}});
        if (id == "render") {
            const auto pass = [](const Renderer::FrameStats::SkinnedPass& stats) {
                return json::Value::makeObject({{"skinnedBatches", json::Value::makeNumber(stats.batches)},
                                                {"skinnedDraws", json::Value::makeNumber(stats.draws)},
                                                {"skinnedExactDraws", json::Value::makeNumber(stats.exactDraws)},
                                                {"skinnedInstances", json::Value::makeNumber(stats.instances)}});
            };
            const auto& stats = renderer->lastFrame();
            return json::Value::makeObject({{"main", pass(stats.mainSkinned)}, {"shadow", pass(stats.shadowSkinned)}});
        }
        return game.resource ? game.resource(id, tick()) : json::Value::makeNull();
    };
    endpoint = std::make_unique<inspect::Endpoint>(std::move(host));
    if (game.attach)
        game.attach(*endpoint);
    refreshView = [this] {
        if (!game.view) return true;
        std::string error;
        if (game.view(scene, camera, error) < 0) {
            viewFailed = true;
            return std::printf("TN_PLAYER_VIEW: %s\n", error.c_str()), false;
        }
        endpoint->setScene(scene);
        return true;
    };

    mailbox = std::make_unique<Mailbox>(Mailbox::rootFromEnvironment());
    runner = mailbox->announceReady();
    startupStage(runner ? "mailbox-ready" : "mailbox-off");
    std::printf("[Playtest] threenative-native-engine ready: game %s, runtime %s, %ux%u, mailbox %s\n",
                game.name.c_str(), game.gameRuntime.c_str(), renderer->width(), renderer->height(),
                runner ? "on" : "off");

    if (windowed && game.uiDraw && game.interruptScript)
        uiGuard = std::make_unique<UiGuard>(game.interruptScript, [this](int64_t waitedMs) {
            // A native call cannot be interrupted, so the script stands right after the one that took this long.
            if (metrics && waitedMs > 100 && game.scriptPlace)
                std::printf("TN_UI_STALL:{\"ms\":%lld,\"after\":\"%s\"}\n", static_cast<long long>(waitedMs), game.scriptPlace().c_str());
            serveUi();
        });
    // A frame whose present still waits shows these targets: it goes out before they are replaced.
    renderer->beforeTargetsChange = [this] {
        waitRenderThread(false);
        pictureWhole = false;
    };
    if (uiGuard) {
        database.betweenBuilds = [this, gameThread = std::this_thread::get_id()] {
            if (!uiGuard || std::this_thread::get_id() != gameThread || !uiGuard->due()) return;
            serveUi(true);
            uiGuard->served();
        };
        renderer->setBetweenUploads(database.betweenBuilds);
    }
    freeRunStart = std::chrono::steady_clock::now();
    database.shadowMapEnabled = game.shadowMapEnabled;
    // Diagnostic (PRD-613 stage 0): per-frame prepare split and upload bytes in TN_PLAYER_FRAME.
    database.profiling = metrics && flags::read<flags::RenderPrepareSplit>() != nullptr;
    previousCrossings = (game.bridgeCalls ? game.bridgeCalls() : 0);
    renderFrame = [this, lastWorldVisits = Object3D::matrixEvaluations(),
                   lastJoinVisits = Object3D::joinDependencyVisits(),
                   lastBoundaryVisits = Object3D::gpuBoundaryVisits(),
                   lastProjectionVisits = Object3D::gpuProjectionVisits_,
                   lastValidationVisits = Object3D::gpuValidationVisits_,
                   lastMaintenanceVisits = Object3D::gpuMaintenanceVisits_]() mutable {
        const auto frameBegin = metrics ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        const double cpuFrameBegin = metrics ? threadCpuMs() : -1;
        const auto cullBegin = metrics ? ProjectedCull::cpuTiming : ProjectedCull::CpuTiming{};
        const auto mixerBegin = metrics ? animation::AnimationMixer::cpuTiming : animation::AnimationMixer::CpuTiming{};
        const double instructionsFrameBegin = metrics ? threadInstructions() : -1;
        const double cyclesFrameBegin = metrics ? threadCycles() : -1;
        if (spans) gameSpan(kHostFrameSpan, 0);
        double presentMs = 0, presentCpuMs = 0, gameCpuMs = -1, presentInstructions = 0, presentCycles = 0;
        double presentCpuStart = -1, presentCpuEnd = -1;
        bool presentTimed = false;
        std::optional<json::Value> frameSpans;
        const auto elapsed = [](auto begin) {
            return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count();
        };
        if (firstFrame) startupStage("first-render-begin");
        if (spans) gameSpan(kGcSpan, 0);
        // PRD-986: the safe point is not frame work, so a GC it runs is counted between frames.
        auto& frameOpen = tn::engine::waste::counters().frameOpen;
        frameOpen.store(false, std::memory_order_relaxed);
        if (game.afterRender)  // after the previous frame; between frames, never inside one
            game.afterRender();
        frameOpen.store(true, std::memory_order_relaxed);
        if (spans) gameSpan(kGcSpan, 1);
        const double cpuAfterRender = metrics ? threadCpuMs() : -1;
        if (!refreshView()) { if (spans) gameSpan(kHostFrameSpan, 1); return; }

        bool resized = false;
        if (presenter && (presenter->width() != window.width || presenter->height() != window.height)) {
            waitRenderThread(true);  // the previous present still uses the surface
            resized = true;
            presenter->resize(window.width, window.height);
            renderer->setSize(presenter->width(), presenter->height());
            if (game.uiResize) game.uiResize(int(window.width), int(window.height));
        }
        // Nothing is drawn until the game publishes its view, as a page's canvas stays blank while it loads.
        const bool withoutView = scene == nullptr || camera == nullptr;
        if (withoutView) {
            if (game.frameWithoutView) game.frameWithoutView();
            // A loading screen drawn before the world is published is still presented, and so is the web UI:
            // its start screen stands while the game loads behind it, as on the web.
            const bool webUi = presenter && game.uiDraw && game.drawOverlay;
            if (!webUi && (!game.overlay || game.overlay() == 0)) {
                if (spans) { gameSpan(kHostFrameSpan, 1); gameSpanTiming(0); }
                renderer->poll();
                events.drain();
                return;
            }
        }
        // core restores its projected cull inside beforeRender, before this C++ draw: hold it until the
        // frame ends so the draw sees the hides, as a browser draw inside render() does.
        ProjectedCull::holdRestores(true);
        struct ReleaseCull {
            ~ReleaseCull() { ProjectedCull::holdRestores(false); ProjectedCull::releaseHeld(); }
        } releaseCull;
        if (!withoutView && game.beforeRender) game.beforeRender(*renderer, database);
        drawing = true;
        struct Drawn {
            bool& drawing;
            ~Drawn() { drawing = false; }
        } drawn{drawing};
        // Frame callbacks can replace the published view and release its previous owners.
        if (!withoutView && (!refreshView() || scene == nullptr || camera == nullptr)) { if (spans) gameSpan(kHostFrameSpan, 1); return; }
        const int overlay = withoutView ? 2 : game.overlay ? game.overlay() : 0;
        if (metrics && measuredFrames == 0) {
            const char* launch = flags::read<flags::BenchLaunchMs>();
            if (launch) readyMs = std::chrono::duration<double, std::milli>(std::chrono::system_clock::now().time_since_epoch()).count() - std::strtod(launch, nullptr);
        }
        const double gameMs = metrics ? updateMs + elapsed(frameBegin) : 0;
        if (cpuFrameBegin >= 0) gameCpuMs = updateCpuMs + threadCpuMs() - cpuFrameBegin;
        if (spans) {
            gameSpan(kHostFrameSpan, 1);
            frameSpans = gameSpanTiming(gameMs);
        }
        // One frame in flight: the previous frame's present job ends before this frame touches the queue.
        // The JS above ran while it was still going.
        // With the render thread on, the render thread's job ends first: it posts the present.
        // A mouse move during the script reaches the page before that wait, not after it and this frame's render.
        if (presenter && game.uiDraw) offerInput();
        waitRenderThread(true);
        if (uiGuard) uiGuard->served();  // the page's picture went to the window there
        const auto renderBegin = metrics ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
        const double renderCpuBegin = metrics ? threadCpuMs() : -1;
        const double renderInstructionsBegin = metrics ? threadInstructions() : -1;
        std::array<double, 2> renderSplitMs{-1, -1};  // wall ms: {prepare, encode+submit}
        // The first frame, a resize and a surface-less run encode inline: they read the frame back at once.
        // A frame with an overlay too: the overlay composites over the world frame, so the world encodes first.
        const bool offThread = renderThread && presenter && !firstFrame && !resized && overlay == 0;
        if (renderThread && !offThread) ++renderFallbacks;
        encodeJobs.clear();
        database.encodeJobs = offThread ? &encodeJobs : nullptr;
        // ponytail: an overlay alone, or over a world frame the environment bake skipped, composites over the last
        // output frame, so a translucent one builds up; core holds an opaque cover there, a clear pass if one is not.
        if (overlay != 2) try {
            const uint64_t submission = database.render(*renderer, *scene, *camera,
                game.clear ? game.clear() : std::array<double, 4>{0.05, 0.06, 0.09, 1}, metrics ? &renderSplitMs : nullptr);
            pictureWhole |= submission != 0;
            if (submission != 0 && game.worldDrawn) game.worldDrawn(*renderer);
        } catch (...) {
            // A pass that planned before the failure still holds its frame: encode it, as the inline path would have.
            for (auto& job : encodeJobs) job();
            encodeJobs.clear();
            throw;
        }
        if (overlay != 0) {
            pictureWhole = false;
            game.drawOverlay(*renderer);
            pictureWhole = true;
        }
        if (renderThread && !offThread) renderer->collectFrame();
        if (offThread) touchedFrames = std::exchange(rendererTouched, false) ? kTouchMemory : std::max(0, touchedFrames - 1);
        const bool deferPresent = offThread && touchedFrames > 0;
        // The page's newest frame goes over the world in the blit (PRD-554), taken as late as the frame allows
        // (PRD-1034): after the render, or where a present that stays behind is posted, a whole script later.
        if (presenter && game.uiDraw && !deferPresent) drawUi();
        const double renderMs = metrics ? elapsed(renderBegin) : 0;
        const double renderCpuMs = renderCpuBegin >= 0 ? threadCpuMs() - renderCpuBegin : -1;
        const double renderInstructions = renderInstructionsBegin >= 0 ? threadInstructions() - renderInstructionsBegin : -1;
        for (const std::string& diagnostic : database.diagnostics())
            std::printf("[Playtest] %s\n", diagnostic.c_str());
        for (const std::string& diagnostic : renderer->diagnostics())
            if (renderNotes.insert(diagnostic).second) std::printf("[Playtest] %s\n", diagnostic.c_str());
        lastRenderedTick = tick();
        hasRendered = true;
        if (presenter) {
            Presenter::Frame target;
            if (firstFrame) startupStage("first-acquire-begin");
            const auto presentBegin = metrics ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point{};
            const auto format = static_cast<WGPUTextureFormat>(context->getPreferredFormat());
            const auto presentationEpoch = endpoint->liveClock() ? endpoint->presentationEpoch() : 0;
            if (offThread) {
                // Every pass's encode, then the present job for the GPU thread, in order on the render thread.
                // The jobs hold renderers, never scene data, and the game thread does not touch them until
                // its next waitRenderThread().
                renderJobPosted = true;
                renderThread->post([this, format, queue = context->getQueue(), presentationEpoch, deferPresent]() mutable {
                    const double begin = threadCpuMs();
                    try {
                        for (auto& job : encodeJobs) job();
                        auto present = [this, format, queue, presentationEpoch] {
                            auto plan = renderer->prepareBlit(format);
                            if (!plan) return;
                            gpuThread->post([plan = *plan, presenter = presenter.get(), queue,
                                             stats = &gpuJobCpuMs, vblank = &vblankNs, takenAt = &uiTakenAt, uiMs = &uiJobPresentMs, observation = endpoint.get(), presentationEpoch]() mutable {
                                const double gpuBegin = threadCpuMs();
                                Presenter::Frame frame;
                                WGPUCommandBuffer commands = presenter->begin(frame) ? Renderer::encodeBlit(plan, frame.color) : nullptr;
                                if (commands) {
                                    wgpuQueueSubmit(queue, 1, &commands);
                                    wgpuCommandBufferRelease(commands);
                                    const bool presented = presenter->present();
                                    if (const auto taken = std::exchange(*takenAt, {}); taken.time_since_epoch().count() != 0)
                                        *uiMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - taken).count();
                                    if (observation->liveClock()) observation->recordPresentation(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(), presentationEpoch, presented);
                                    // The next image now: a FIFO acquire waits for a vblank, and a picture taken before that
                                    // wait is a refresh old when it is drawn (PRD-1034). The next begin() returns this image.
                                    presenter->begin(frame);
                                    *vblank = std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
                                } else {
                                    wgpuBindGroupRelease(plan.group);
                                    if (plan.overGroup) wgpuBindGroupRelease(plan.overGroup);
                                }
                                *stats = threadCpuMs() - gpuBegin;
                            });
                        };
                        if (deferPresent)
                            pendingPresent = [this, present] {
                                if (game.uiDraw) {
                                    awaitUiState();
                                    drawUi();
                                }
                                present();
                            };
                        else
                            present();
                    } catch (...) {
                        renderError = std::current_exception();
                    }
                    renderJobCpuMs = threadCpuMs() - begin;
                });
            } else if (gpuThread && !firstFrame) {
                // Prepared here, recorded there: the job reads the plan and the presenter, never the renderer.
                if (auto plan = renderer->prepareBlit(format)) {
                    gpuThread->post([plan = *plan, presenter = presenter.get(), queue = context->getQueue(),
                                     stats = &gpuJobCpuMs, observation = endpoint.get(), presentationEpoch]() mutable {
                        const double begin = threadCpuMs();
                        Presenter::Frame frame;
                        WGPUCommandBuffer commands = presenter->begin(frame) ? Renderer::encodeBlit(plan, frame.color) : nullptr;
                        if (commands) {
                            wgpuQueueSubmit(queue, 1, &commands);
                            wgpuCommandBufferRelease(commands);
                            const bool presented = presenter->present();
                            if (observation->liveClock()) observation->recordPresentation(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(), presentationEpoch, presented);
                            presenter->begin(frame);  // the same early acquire
                        } else {
                            wgpuBindGroupRelease(plan.group);
                            if (plan.overGroup) wgpuBindGroupRelease(plan.overGroup);
                        }
                        *stats = threadCpuMs() - begin;  // read by the game thread after its next wait
                    });
                }
            } else if (presenter->begin(target)) {
                // The window carries the very frame the render database just built.
                renderer->blitTo(context->getQueue(), target.color, format);
                // blitTo's submit is posted to the GPU thread: it must reach the queue before the surface
                // texture is presented (and destroyed), or Dawn rejects a submit of a destroyed texture.
                if (gpuThread) gpuThread->wait();
                // The swap call alone, on the clock the legacy host uses around wgpuSurfacePresent.
                const double presentCpuBegin = metrics ? threadCpuMs() : -1;
                const double presentInstructionsBegin = metrics ? threadInstructions() : -1;
                const double presentCyclesBegin = metrics ? threadCycles() : -1;
                const bool presented = presenter->present();
                if (endpoint->liveClock()) endpoint->recordPresentation(std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(), presentationEpoch, presented);
                if (presentInstructionsBegin >= 0) presentInstructions = threadInstructions() - presentInstructionsBegin;
                if (presentCyclesBegin >= 0) presentCycles = threadCycles() - presentCyclesBegin;
                if (presentCpuBegin >= 0) { presentCpuEnd = threadCpuMs(); presentCpuMs = presentCpuEnd - presentCpuBegin; presentCpuStart = presentCpuBegin; presentTimed = true; }
#if defined(__ANDROID__)
                mystral::webgpu::paceToPresentationCap();
#endif
                if (firstFrame && presented) {
                    firstFrame = false;
                    startupStage("first-present-ready");
                    std::printf("TN_PLAYER_FIRST_PRESENT: runtime %s\n", game.gameRuntime.c_str());
                    std::fflush(stdout);
                }
                if (metrics && measuredFrames == 0) {
                    std::printf("TN_PLAYER_TIMING:%s\n", json::stringify(json::Value::makeObject({
                        {"readyMs", json::Value::makeNumber(readyMs)},
                        {"firstFrameMs", json::Value::makeNumber(elapsed(frameBegin))}})).c_str());
                }
            }
            if (metrics) presentMs = elapsed(presentBegin);
        }

        // A screenshot answer is a real frame of this loop, so it is read back from the renderer the
        // moment the mailbox asks for one. The readback lands a few frames later.
        if (mailbox->screenshotRequested() && !readbackInFlight) {
            waitRenderThread(true);  // the read-back takes this very frame, so its encode ends first
            // With a UI the answer is the presented frame, the page drawn over it, as a player sees it.
            const auto read = [this](ReadbackCallback done) {
                return game.uiDraw ? renderer->readPresented(std::move(done)) : renderer->readPixels(std::move(done));
            };
            readbackInFlight = read([this](GpuStatus status, std::vector<uint8_t> pixels) {
                readbackInFlight = false;
                if (status == GpuStatus::Ok) {
                    mailbox->answerScreenshot(pixels, renderer->width(), renderer->height());
                }
            }) == GpuStatus::Ok;
        }
        // Bounded by iteration count, never by a wait: a readback completes on a later drain of
        // the event queue (GpuResources::readTexture), and the swapchain's present paces the loop.
        // With a GPU thread the poll is one more posted job, after the present; what it delivers
        // drains on a later frame.
        for (int i = 0; !gpuThread && i < 100000 && (readbackInFlight || events.pending()); ++i) {
            renderer->poll();
            events.drain();
            if (!readbackInFlight && events.pending() == 0)
                break;
        }
        // Retirement callbacks also need a poll when no readback/event was queued at frame start.
        renderer->poll();
        events.drain();
        if (game.frameComplete)
            game.frameComplete(*renderer, database.diagnostics());
        if (metrics) {
            const double duration = updateMs + elapsed(frameBegin);
            auto sample = frameTiming(gameMs, renderMs, duration - presentMs, duration,
                                      (game.bridgeCalls ? game.bridgeCalls() : 0) - previousCrossings,
                                      tick(), updateTicks, gameCpuMs,
                                      cpuFrameBegin >= 0 ? updateCpuMs + threadCpuMs() - cpuFrameBegin - presentCpuMs : -1,
                                      presentTimed ? presentCpuMs : -1, renderCpuMs);
            if (presentTimed && renderCpuMs >= 0) {
                // The host segments outside the page's phases, so the bench's `other` splits on a clock (PRD-573 v1.11).
                using V = json::Value;
                auto members = sample.members();
                members.emplace_back("hostCpuMs", V::makeObject({
                    {"afterRender", V::makeNumber(cpuAfterRender - cpuFrameBegin)},
                    {"prePresent", V::makeNumber(presentCpuStart - (renderCpuBegin + renderCpuMs))},
                    {"postPresent", V::makeNumber(threadCpuMs() - presentCpuEnd)},
                    {"update", V::makeNumber(updateCpuMs)}}));
                sample = V::makeObject(std::move(members));
            }
            if (const auto compiles = CompileMeter::drain(); !compiles.empty()) {
                // [kind, source line, wall ms, CPU ms, on a worker]: what held this frame, and what ran beside it.
                using V = json::Value;
                std::vector<V> rows;
                for (const CompileSample& c : compiles) {
                    const std::string file = c.file;
                    rows.push_back(V::makeArray({V::makeString(c.kind),
                        V::makeString(file.substr(file.find_last_of("/\\") + 1) + ":" + std::to_string(c.line)),
                        V::makeNumber(c.wallMs), V::makeNumber(c.cpuMs), V::makeBool(c.worker)}));
                }
                auto members = sample.members();
                members.emplace_back("compiles", V::makeArray(std::move(rows)));
                sample = V::makeObject(std::move(members));
            }
            if (renderSplitMs[0] >= 0) {
                auto members = sample.members();
                members.emplace_back("renderPrepareMs", json::Value::makeNumber(renderSplitMs[0]));
                members.emplace_back("renderEncodeMs", json::Value::makeNumber(renderSplitMs[1]));
                if (database.profiling) {
                    static uint64_t lastGeometryBytes = 0, lastTextureBytes = 0;
                    const auto& split = database.lastPrepareMs();
                    const uint64_t geometryBytes = renderer->geometry().stats().bytesUploaded;
                    const uint64_t textureBytes = renderer->textureUploadBytes();
                    const auto [groups, batched] = database.lastBatches();
                    const auto& phases = database.lastRenderPhaseMs();
                    members.emplace_back("renderJointsMs", json::Value::makeNumber(phases[0]));
                    members.emplace_back("renderScenePrepareMs", json::Value::makeNumber(phases[1]));
                    members.emplace_back("renderReflectionsMs", json::Value::makeNumber(phases[2]));
                    members.emplace_back("reflectionPrepareMs", json::Value::makeNumber(database.lastReflectionMs()[0]));
                    members.emplace_back("reflectionEncodeMs", json::Value::makeNumber(database.lastReflectionMs()[1]));
                    members.emplace_back("reflectionItems", json::Value::makeNumber(double(database.lastReflectionItems())));
                    members.emplace_back("prepareMatrixMs", json::Value::makeNumber(split[0]));
                    members.emplace_back("prepareProjectMs", json::Value::makeNumber(split[1]));
                    members.emplace_back("prepareBatchMs", json::Value::makeNumber(split[2]));
                    members.emplace_back("prepareOtherMs", json::Value::makeNumber(split[3]));
                    members.emplace_back("drawItems", json::Value::makeNumber(double(database.drawn().size())));
                    const auto& frame = renderer->lastFrame();  // PRD-754: what the passes recorded or encoded directly
                    members.emplace_back("mainRecorded", json::Value::makeNumber(double(frame.mainRecorded)));
                    members.emplace_back("recordCause", json::Value::makeNumber(double(frame.recordCause)));
                    members.emplace_back("auxRecorded", json::Value::makeNumber(double(frame.auxRecorded)));
                    members.emplace_back("shadowDraws", json::Value::makeNumber(double(frame.shadowDraws)));
                    members.emplace_back("shadowRecorded", json::Value::makeNumber(double(frame.shadowRecorded)));
                    members.emplace_back("recordMs", json::Value::makeNumber(frame.recordMs));
                    members.emplace_back("shadowEncodeMs", json::Value::makeNumber(frame.shadowEncodeMs));
                    members.emplace_back("batchGroups", json::Value::makeNumber(double(groups)));
                    members.emplace_back("batchMembers", json::Value::makeNumber(double(batched)));
                    members.emplace_back("geometryUploadBytes", json::Value::makeNumber(double(geometryBytes - lastGeometryBytes)));
                    members.emplace_back("textureUploadBytes", json::Value::makeNumber(double(textureBytes - lastTextureBytes)));
                    const auto maps = renderer->textureResidencyInfo();
                    members.emplace_back("textureResidentBytes", json::Value::makeNumber(double(maps.resident)));
                    members.emplace_back("textureSavedBytes", json::Value::makeNumber(double(maps.saved)));
                    members.emplace_back("textureShrinks", json::Value::makeNumber(double(maps.shrinks)));
                    members.emplace_back("textureGrows", json::Value::makeNumber(double(maps.grows)));
                    lastGeometryBytes = geometryBytes;
                    lastTextureBytes = textureBytes;
                }
                sample = json::Value::makeObject(std::move(members));
            }
            if (gpuTiming) {
                // Resolved render-pass GPU time: excludes queue wait, final swapchain blit and present.
                const uint64_t samples = renderer->gpuSamples();
                const auto segments = renderer->lastGpuSegments();
                auto members = sample.members();
                members.emplace_back("gpuTiming", json::Value::makeObject({
                    {"enabled", json::Value::makeBool(true)},
                    {"supported", json::Value::makeBool(context->hasTimestampQuery())},
                    {"samples", json::Value::makeNumber(double(samples))},
                    {"fresh", json::Value::makeBool(samples > previousGpuSamples)},
                    {"elapsedMs", samples ? json::Value::makeNumber(renderer->lastGpuMs()) : json::Value::makeNull()},
                    {"segmentsMs", samples ? json::Value::makeArray({json::Value::makeNumber(segments[0]), json::Value::makeNumber(segments[1]),
                        json::Value::makeNumber(segments[2]), json::Value::makeNumber(segments[3]), json::Value::makeNumber(segments[4]),
                        json::Value::makeNumber(segments[5])}) : json::Value::makeNull()}}));
                previousGpuSamples = samples;
                sample = json::Value::makeObject(std::move(members));
            }
            if (instructionsFrameBegin >= 0) {
                // The span cpuFrameCpuMs covers (ticks and frame, the swap call left out), in thousands.
                auto members = sample.members();
                members.emplace_back("cpuFrameKInstructions", json::Value::makeNumber(std::round(
                    (updateInstructions + threadInstructions() - instructionsFrameBegin - presentInstructions) / 1e3)));
                sample = json::Value::makeObject(std::move(members));
            }
            if (renderInstructions >= 0) {  // the span renderCpuMs covers
                auto members = sample.members();
                members.emplace_back("renderKInstructions", json::Value::makeNumber(std::round(renderInstructions / 1e3)));
                sample = json::Value::makeObject(std::move(members));
            }
            if (cyclesFrameBegin >= 0) {
                auto members = sample.members();
                members.emplace_back("cpuFrameKCycles", json::Value::makeNumber(std::round(
                    (updateCycles + threadCycles() - cyclesFrameBegin - presentCycles) / 1e3)));
                sample = json::Value::makeObject(std::move(members));
            }
            if (renderThread) {
                auto members = sample.members();
                if (renderThreadCpuMs >= 0)  // the previous frame's encode and submit, now off the game thread
                    members.emplace_back("renderThreadCpuMs", json::Value::makeNumber(renderThreadCpuMs));
                members.emplace_back("renderThreadFallbacks", json::Value::makeNumber(double(renderFallbacks)));
                members.emplace_back("renderBarriers", json::Value::makeNumber(double(std::exchange(barriers, 0))));
                members.emplace_back("renderBarrierMs", json::Value::makeNumber(std::exchange(barrierMs, 0.0)));
                sample = json::Value::makeObject(std::move(members));
            }
            if (gpuThread && gpuThreadCpuMs >= 0) {
                // The previous frame's submit, acquire, blit and present, now off the game thread.
                auto members = sample.members();
                members.emplace_back("gpuThreadCpuMs", json::Value::makeNumber(gpuThreadCpuMs));
                if (uiPresentMs >= 0) members.emplace_back("uiPresentMs", json::Value::makeNumber(std::exchange(uiPresentMs, -1)));
                sample = json::Value::makeObject(std::move(members));
            }
            if (spans) {
                auto members = sample.members();
                members.emplace_back("gameSpans", std::move(*frameSpans));
                sample = json::Value::makeObject(std::move(members));
            }
            {
                auto members = sample.members();
                const auto& cull = ProjectedCull::cpuTiming;
                members.emplace_back("projectedCullCalls", json::Value::makeNumber(updateCullCalls + cull.calls - cullBegin.calls));
                members.emplace_back("projectedCullCpuMs", cpuFrameBegin >= 0 && cull.clock && cull.available
                    ? json::Value::makeNumber(updateCullCpuMs + cull.ms - cullBegin.ms) : json::Value::makeNull());
                sample = json::Value::makeObject(std::move(members));
            }
            {
                // Same tick+frame CPU window as cpuFrameCpuMs; event-listener callbacks are excluded.
                auto members = sample.members();
                const auto& mixer = animation::AnimationMixer::cpuTiming;
                members.emplace_back("animationMixerCalls", json::Value::makeNumber(updateMixerCalls + mixer.calls - mixerBegin.calls));
                members.emplace_back("animationMixerCpuMs", cpuFrameBegin >= 0 && mixer.clock && mixer.available
                    ? json::Value::makeNumber(updateMixerCpuMs + mixer.ms - mixerBegin.ms) : json::Value::makeNull());
                sample = json::Value::makeObject(std::move(members));
            }
            {
                const auto world = Object3D::matrixEvaluations();
                const auto joins = Object3D::joinDependencyVisits();
                const auto boundaries = Object3D::gpuBoundaryVisits();
                const auto projections = Object3D::gpuProjectionVisits_;
                const auto validations = Object3D::gpuValidationVisits_;
                const auto maintenance = Object3D::gpuMaintenanceVisits_;
                auto members = sample.members();
                members.emplace_back("worldVisitCounterVersion", json::Value::makeNumber(2));
                members.emplace_back("worldUpdateVisits", json::Value::makeNumber(double(world - lastWorldVisits)));
                members.emplace_back("joinDependencyVisits", json::Value::makeNumber(double(joins - lastJoinVisits)));
                members.emplace_back("gpuBoundaryVisits", json::Value::makeNumber(double(boundaries - lastBoundaryVisits)));
                members.emplace_back("gpuProjectionBoundaryVisits", json::Value::makeNumber(double(projections - lastProjectionVisits)));
                members.emplace_back("gpuPlanValidationVisits", json::Value::makeNumber(double(validations - lastValidationVisits)));
                members.emplace_back("gpuPlanMaintenanceVisits", json::Value::makeNumber(double(maintenance - lastMaintenanceVisits)));
                members.emplace_back("worldWorkVisitsTotal", json::Value::makeNumber(double(
                    world - lastWorldVisits + joins - lastJoinVisits + boundaries - lastBoundaryVisits +
                    projections - lastProjectionVisits + validations - lastValidationVisits + maintenance - lastMaintenanceVisits)));
                sample = json::Value::makeObject(std::move(members));
                lastWorldVisits = world; lastJoinVisits = joins; lastBoundaryVisits = boundaries;
                lastProjectionVisits = projections; lastValidationVisits = validations; lastMaintenanceVisits = maintenance;
            }
            ++measuredFrames;
            if (mainThreadCpuEnabled) {
                // Cumulative whole main-thread CPU at this completed render; UI/GPU helper threads are excluded.
                const double cpuMs = threadCpuMs();
                auto members = sample.members();
                members.emplace_back("mainThreadCpuMs", std::isfinite(cpuMs) && cpuMs > 0 ? json::Value::makeNumber(cpuMs) : json::Value::makeNull());
                members.emplace_back("measuredFrames", json::Value::makeNumber(double(measuredFrames)));
                sample = json::Value::makeObject(std::move(members));
            }
            std::printf(TN_MARKER_PLAYER_FRAME ":%s\n", json::stringify(sample).c_str());
            std::fflush(stdout);
            previousCrossings = (game.bridgeCalls ? game.bridgeCalls() : 0);
            updateMs = 0;
            updateCpuMs = 0;
            updateMixerCpuMs = 0;
            updateMixerCalls = 0;
            updateCullCpuMs = 0;
            updateCullCalls = 0;
            updateInstructions = 0;
            updateCycles = 0;
            updateTicks = 0;
        }
    };
    return 0;
}

int Session::step() {
    // PRD-986: the game's frame work (input, ticks, render callbacks, present) runs inside this call.
    struct FrameOpen {
        FrameOpen() { tn::engine::waste::counters().frameOpen.store(true, std::memory_order_relaxed); }
        ~FrameOpen() { tn::engine::waste::counters().frameOpen.store(false, std::memory_order_relaxed); }
    } frameOpen;
    if (!pumpEvents(window, game)) {
        // A close request exits 0; a game's process.exit(code) is the run's code (run() negates it back).
        const int requested = game.exitCode ? game.exitCode() : -1;
        return requested > 0 ? -requested : 0;
    }
    if (uiGuard) uiGuard->served();
    placement.sweepIfDue();

#if defined(__ANDROID__)
    const bool resumeSurface = window.resumeSurface;
    const bool lostSurface = context->takeSurfaceRebuildRequest();
    if (resumeSurface || lostSurface) {
        auto* native = static_cast<ANativeWindow*>(SDL_GetPointerProperty(
            SDL_GetWindowProperties(window.handle), SDL_PROP_WINDOW_ANDROID_WINDOW_POINTER, nullptr));
        if (!native || ANativeWindow_getWidth(native) <= 0 || ANativeWindow_getHeight(native) <= 0 ||
            !context->rebuildSurface(native, mystral::webgpu::Context::PLATFORM_ANDROID) ||
            !context->configureSurface(ANativeWindow_getWidth(native), ANativeWindow_getHeight(native), kSurfaceVsync)) {
            std::printf("TN_PLAYER_ANDROID_SURFACE_RECREATE_FAILED\n");
            return -2;
        }
        window.width = context->getSurfaceWidth();
        window.height = context->getSurfaceHeight();
        presenter = std::make_unique<Presenter>(*context);
        renderer->setSize(window.width, window.height);
        window.resumeSurface = false;
    }
#endif
    if (game.uiFrame) game.uiFrame();
    // An advance may render several streaming frames; each tick gets its own admission cap.
    mailbox->poll(*endpoint);
    if (endpoint->automaticRenderHeld() && !endpoint->liveClock()) return viewFailed ? -1 : 1;
    // A launched runner holds the game's boot until its first request, and that request races this
    // loop: the host reaches its first step in milliseconds, the runner polls every 40 ms. A frame
    // presented before the request is a loader frame, so how many there were, which settings the
    // first present carried and where the render samples began all depended on who won. Nothing is
    // drawn or ticked until the runner attaches (or the grace runs out), which makes the first
    // frame the first frame of the attached run. A run without a runner never takes this branch.
    if (runner && !mailbox->attached()) {
        const auto now = std::chrono::steady_clock::now();
        if (!attachWaitStart) attachWaitStart = now;
        if (std::chrono::duration<double, std::milli>(now - *attachWaitStart).count() < kRunnerAttachGraceMs) {
            SDL_Delay(1);  // a host-loop wait for the runner, not a GPU or async wait
            return 1;
        }
    }
    // Without a runner nothing drives host.step, and the game would re-render one frozen tick:
    // the clock follows real time instead, as the web loop follows requestAnimationFrame.
    if (!runner || endpoint->liveClock()) {
        nowMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - freeRunStart).count();
#if defined(TN_PS4)
        const auto jsBegin = std::chrono::steady_clock::now();
#endif
        for (uint32_t steps = clock.advance(nowMs); steps > 0 && game.update; --steps) {
            if (runner) ++drivenTicks;
            update(kTickStep);
        }
#if defined(TN_PS4)
        ps4JsMs += std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - jsBegin).count();
#endif
    }
    if (endpoint->automaticRenderHeld()) return viewFailed ? -1 : 1;
    if (!refreshView())
        return -1;
    // A window's swap/present paces this loop; headless there is no presentation, so draw once per
    // simulation tick instead of as fast as the CPU can submit. Unpaced headless frames pile up in
    // the queue ahead of the next render-target readback and make it wait behind all of them.
    // Counted replays draw in host.step, including untimed captures. While the runner reads
    // checkpoints, keep pumping the UI and GPU without advancing render callbacks on a frozen tick.
    const bool drivenOnly = countedReplay && runner && drivenTicks > 0 && !endpoint->liveClock();
    // One frame a tick is still too many for a GPU slower than the ticks: each readback then waited three times
    // as long as the one before it (0.7 s to 53 s in five readbacks). The web host's gate bounds that queue.
    const bool unpaced = !presenter && (!runner || endpoint->liveClock());
    if (unpaced && hasRendered && tick() != lastRenderedTick &&
        headlessGate.decline(renderer->gpu().completedSerial(), nowMs, renderer->lastGpuMs()))
        lastRenderedTick = tick();  // this tick goes without a picture, as a page skips a frame
    if ((presenter && (!drivenOnly || mailbox->screenshotRequested())) || !hasRendered || tick() != lastRenderedTick) {
        renderFrame();
        if (unpaced && lastRenderedTick == tick()) {
            GpuResources::flushSubmits();
            headlessGate.submitted(renderer->gpu().submittedSerial(), nowMs);
        }
#if defined(TN_PS4)
        if (++presentedFrames % 100 == 0) {
            // PRD-784 E5: the game's JS update time and the whole frame's wall time, each averaged
            // over the last 100 presented frames.
            const auto frameNow = std::chrono::steady_clock::now();
            const double wallMs = ps4WindowStart.time_since_epoch().count()
                ? std::chrono::duration<double, std::milli>(frameNow - ps4WindowStart).count() / 100.0 : 0.0;
            // The same window on libkernel's clock: steady_clock must agree with it, or every dt and
            // timer in the guest is off (a wrong clock id once made it read CPU time).
            const uint64_t kernelUs = sceKernelGetProcessTime();
            const double kernelMs = ps4WindowKernelUs ? static_cast<double>(kernelUs - ps4WindowKernelUs) / 100000.0 : 0.0;
            std::printf("TN_PLAYER_FRAMES %llu js_ms=%.3f frame_ms=%.3f kernel_frame_ms=%.3f\n",
                        static_cast<unsigned long long>(presentedFrames), ps4JsMs / 100.0, wallMs, kernelMs);
            ps4JsMs = 0.0;
            ps4WindowStart = frameNow;
            ps4WindowKernelUs = kernelUs;
            std::fflush(stdout);
        }
#endif
    } else {
        renderer->poll();
        events.drain();
        if (drivenOnly) SDL_Delay(1);
    }
    return viewFailed ? -1 : 1;
}

Session::~Session() {
    uiGuard.reset();
    animation::AnimationMixer::cpuTiming = {};
    ProjectedCull::cpuTiming = {};
#if defined(__APPLE__)
    if (window.metalView)
        SDL_Metal_DestroyView(window.metalView);
#endif
#if defined(__ANDROID__)
    if (watching) SDL_RemoveEventWatch(lifecycleWatch, &window);
    presenter.reset();
    if (context) context->releaseSurface();
#endif
    waitRenderThread(false);  // the frame in flight reads the renderer and the game's resources
    renderThread.reset();
    if (initialized && game.shutdown) game.shutdown();
    renderer.reset();
    presenter.reset();
    context.reset();
    if (gpuThread) gpuThread->wait();  // an overlay upload reads the UI frame that detaching frees
    if (game.uiDetach) game.uiDetach();
    if (window.handle)
        SDL_DestroyWindow(window.handle);
    SDL_QuitSubSystem(SDL_INIT_VIDEO);
}

Session* open(const Game& game, int& status) {
    auto session = std::make_unique<Session>(game);
    status = session->initialize();
    return status == 0 ? session.release() : nullptr;
}

int step(Session& session) { return session.step(); }
void close(Session* session) { delete session; }

int run(const Game& game) {
    int status = 0;
    std::unique_ptr<Session, decltype(&close)> session(open(game, status), close);
    if (!session) return status;
    while ((status = step(*session)) > 0) {}
    return -status;
}

}  // namespace tn::engine::player
