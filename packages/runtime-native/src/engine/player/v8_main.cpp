#include "engine/renderer/probes/capture.h"
#include "engine/foundation/flags.h"
// tn-native-engine-player-v8 (PRD-531 phase 3): the native-engine desktop player with a game on V8.
// It links the V8 adapter, so it is a JS artifact and never an engine target; the JS-free player
// stays tn-native-engine-player. The window, loop, mailbox, render and screenshot path are the same
// `player::run`, so both players differ only in what builds the scene.
//
//   tn-native-engine-player-v8 <game.js>
//
// The host object a game bundle talks to (the minimal shape; the adapter installs the engine's
// classes as globals, so `THREE` is just the global object):
//
//   const THREE = globalThis;              // new THREE.Scene() is new Scene()
//   const scene = new THREE.Scene();
//   const camera = new THREE.PerspectiveCamera(50, 1280 / 720, 0.1, 200);
//   const player = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), new THREE.MeshStandardMaterial());
//   player.name = "player"; scene.add(player);
//   THREE.tn.scene = scene;                // the world the renderer draws and the endpoint samples
//   THREE.tn.camera = camera;              // the camera it draws it with
//   THREE.tn.onUpdate((dt) => {            // once per fixed tick; dt is the step in seconds
//     if (THREE.tn.input.isDown("w")) player.position.z -= 6 * dt;
//   });
//
// `tn.input.isDown(key)` is true while `key` is held; `key` is a DOM key ("w", "ArrowLeft", ...),
// the names the endpoint's injected input carries.
#include <libplatform/libplatform.h>
#include "engine/abi/binding.h"
#include "engine/foundation/frame_work.h"
#include "engine/foundation/waste_counters.h"
#include "engine/scene/object3d.h"
#include "engine/renderer/render_target_pass.h"
#include "engine/renderer/post/traa.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <deque>
#include <fstream>
#include <cmath>
#include <map>
#include <optional>
#include <filesystem>
#include <cstdlib>
#include <memory>
#include <set>
#include <sstream>
#include <string>
#include <vector>
#if defined(__linux__) && !defined(__ANDROID__)
#include <unistd.h>
#endif

#include "adapters/v8/adapter.h"
#include "mystral/webgpu/context.h"
#include "engine/abi/abi_internal.h"
#include "engine/inspect/endpoint.h"
#include "engine/player/gamepads.h"
#include "engine/player/run.h"
#include "engine/player/replay_storage.h"
#include "storage/derived_asset_store.h"
#include "storage/local_storage.h"
#include "runtime_scripts.h"
#include "mystral/platform/input.h"
#include "mystral/platform/crash_policy.h"
#include "mystral/platform/ui_overlay.h"
#include <SDL3/SDL.h>
#include "engine/scene/camera.h"
#include "engine/scene/nodes.h"
#include "engine/scene/material.h"
#include "engine/scene/texture.h"
#include "engine/assets/package.h"
#include "engine/assets/gltf/loader.h"
#include "engine/assets/gltf/image_decode.h"
#include "engine/foundation/job_pool.h"
#include "engine/renderer/gpu_resources.h"
#include "engine/world/events/completion_queue.h"
#include "engine/renderer/renderer.h"
#include "engine/renderer/render_database.h"
#include "mystral/webgpu_compat.h"
#include "adapters/v8/tsl.h"
#include "engine/shader/graph/serialized.h"
#include "mystral/audio/audio_bindings.h"
#include "mystral/js/engine.h"
#include "mystral/physics/native_bindings.h"

namespace mystral::js { std::unique_ptr<Engine> createV8Engine(); }
#if !defined(TN_PS4)
namespace mystral::platform {
bool readDesktopTelemetryEnvironment(const char*& telemetry, const char*& doNotTrack);
void postDesktopTelemetry(std::string body);
}
#endif
#if TN_PLAYER_CANVAS2D
#include "mystral/canvas/canvas2d.h"
namespace mystral::canvas {
js::JSValueHandle createCanvas2DContext(js::Engine* engine, int width, int height,
                                        std::vector<std::unique_ptr<Canvas2DContext>>& ownedContexts);
}
#endif

using namespace tn::engine;

namespace {

void printDatabaseDiagnostics(const RenderDatabase& database) {
    for (const std::string& diagnostic : database.diagnostics()) {
        auto* stream = diagnostic.starts_with("TN_NATIVE_MATERIAL_APPROXIMATED ") ? stdout : stderr;
        std::fprintf(stream, "%s\n", diagnostic.c_str());
    }
}

v8::Local<v8::String> v8str(v8::Isolate* isolate, const std::string& s) {
    return v8::String::NewFromUtf8(isolate, s.c_str(), v8::NewStringType::kNormal, static_cast<int>(s.size()))
        .ToLocalChecked();
}

// The shim manifest's pure-JS globals (URL, URLSearchParams, AbortController, TextEncoder/Decoder, Blob,
// Headers, streams, the Event classes), from the same embedded scripts the legacy host evaluates. Without
// them a game that reads `location.search` or aborts a request died at startup on the player (PRD-784
// sweep: skinned-crowd, procedural-animals). The storage script reaches the file through the functions that
// installLocalStorage() adds. Scripts that need host natives the player lacks stay out: image-bitmap and
// scheduler-yield. tests/player-host-globals.test.mjs runs this list.
constexpr const char* kPlayerRuntimeScripts[] = {"fetch-polyfill", "streams-polyfill", "url-worker-polyfill", "event-constructors-setup", "storage-polyfill"};
// Keep the shim's local blob/data handling for the packaged fetch facade. Do not install its
// network fetch as the default: the player has no __httpRequestAsync binding.
constexpr const char* kPlayerRuntimeTail = R"JS(
globalThis.__tnFetchEmbedded = globalThis.fetch;
globalThis.fetch = undefined;
globalThis.self = globalThis;
)JS";

// The host object, defined before the bundle so the bundle imports nothing. `isDown` reads the
// held-key set; `onUpdate`, `scene` and `camera` are plain JS properties the host reads.
constexpr const char* kPrelude = R"JS(
globalThis.tn = {
  __update: null,
  onUpdate(fn) { globalThis.tn.__update = fn; },
  // Called once per presented frame with the frame clock in ms (requestAnimationFrame's timestamp).
  __frame: null,
  onFrame(fn) { globalThis.tn.__frame = fn; },
  input: { isDown(key) { return __tnIsDown(String(key)); } },
};
)JS";

// `__tnHeldCodes()`: every held key by code, so the host shim raises keydown/keyup for any key a game
// binds (Midway's KeyW throttle), not only the arrows.
void heldCodesCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto* codes = static_cast<std::set<std::string>*>(info.Data().As<v8::External>()->Value());
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Array> list = v8::Array::New(isolate, int(codes->size()));
    uint32_t index = 0;
    for (const std::string& code : *codes)
        list->Set(isolate->GetCurrentContext(), index++, v8str(isolate, code)).Check();
    info.GetReturnValue().Set(list);
}

void isDownCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto* held = static_cast<std::set<std::string>*>(info.Data().As<v8::External>()->Value());
    v8::String::Utf8Value key(info.GetIsolate(), info[0]);
    const std::string name = *key ? *key : "";
    info.GetReturnValue().Set(held->count(name) != 0);
}

// Core's ui-bridge on native (PRD-554), as the legacy host installs it (runtime.cpp setupUiBridge):
// `__tnUiPost(frame)` sends a frame to the page, `__tnUiOverlayAttached()` says whether one listens.
void uiPostCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    if (info.Length() < 1) return info.GetReturnValue().Set(false);
    v8::String::Utf8Value frame(info.GetIsolate(), info[0]);
    info.GetReturnValue().Set(mystral::platform::postUiMessage(*frame ? *frame : ""));
}

void uiAttachedCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    info.GetReturnValue().Set(mystral::platform::uiOverlayAttached());
}

// `__tnPointerCapture(on)`: pointer lock as the legacy host gives it (runtime.cpp requestPointerLock),
// SDL relative mouse mode on the player's window; a refusal throws by name, as a browser's would.
void pointerCaptureCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const bool on = info.Length() > 0 && info[0]->BooleanValue(info.GetIsolate());
    int count = 0;
    SDL_Window** windows = SDL_GetWindows(&count);
    SDL_Window* window = windows != nullptr && count > 0 ? windows[0] : nullptr;
    SDL_free(windows);
    if (window == nullptr || !SDL_SetWindowRelativeMouseMode(window, on)) {
        const std::string message = std::string(on ? "Pointer capture failed" : "Pointer capture release failed") +
                                    (window == nullptr ? ": the player has no window" : std::string(": ") + SDL_GetError());
        info.GetIsolate()->ThrowException(v8::Exception::Error(v8str(info.GetIsolate(), message)));
    }
}

// The UI composite's cost for the frame budget's `ui` phase; 0 until the player composites (PRD-554 phase 2).
void uiCompositeMsCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    info.GetReturnValue().Set(0.0);
}

// `navigator.getGamepads()`: the browser call core's input samples controllers through
// (packages/core/src/input.ts browserGamepads), in the shape the legacy host gives it
// (src/runtime.cpp setupDomEvents) and the W3C Gamepad API spells out. Pads come from the platform
// (gamepads.cpp: the DS4's Orbis pad on PS4, SDL3 elsewhere).
void getGamepadsCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    v8::Isolate* isolate = info.GetIsolate();
    v8::Local<v8::Context> ctx = isolate->GetCurrentContext();
    mystral::platform::GamepadState pads[4];  // the standard's four slots
    const int count = player::tnPollGamepads(pads, 4);
    // A browser's timestamp counts ms from the page's start; this host's counts from its first poll.
    static const auto epoch = std::chrono::steady_clock::now();
    const double timestamp =
        std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - epoch).count();
    v8::Local<v8::Array> gamepads = v8::Array::New(isolate, count);
    for (int index = 0; index < count; ++index) {
        const mystral::platform::GamepadState& state = pads[index];
        v8::Local<v8::Object> gamepad = v8::Object::New(isolate);
        gamepad->Set(ctx, v8str(isolate, "index"), v8::Number::New(isolate, state.index)).Check();
        gamepad->Set(ctx, v8str(isolate, "id"), v8str(isolate, state.id)).Check();
        gamepad->Set(ctx, v8str(isolate, "connected"), v8::True(isolate)).Check();
        gamepad->Set(ctx, v8str(isolate, "mapping"), v8str(isolate, "standard")).Check();
        gamepad->Set(ctx, v8str(isolate, "timestamp"), v8::Number::New(isolate, timestamp)).Check();
        v8::Local<v8::Array> axes = v8::Array::New(isolate, state.numAxes);
        for (int axis = 0; axis < state.numAxes; ++axis)
            axes->Set(ctx, axis, v8::Number::New(isolate, state.axes[axis])).Check();
        gamepad->Set(ctx, v8str(isolate, "axes"), axes).Check();
        v8::Local<v8::Array> buttons = v8::Array::New(isolate, state.numButtons);
        for (int button = 0; button < state.numButtons; ++button) {
            // `touched` is the contact a pad reports separately; neither platform API tells a
            // resting finger from a pressed switch, so it follows `pressed`.
            const bool pressed = state.buttons[button];
            v8::Local<v8::Object> entry = v8::Object::New(isolate);
            entry->Set(ctx, v8str(isolate, "pressed"), v8::Boolean::New(isolate, pressed)).Check();
            entry->Set(ctx, v8str(isolate, "touched"), v8::Boolean::New(isolate, pressed)).Check();
            entry->Set(ctx, v8str(isolate, "value"),
                       v8::Number::New(isolate, state.buttonValues[button])).Check();
            buttons->Set(ctx, button, entry).Check();
        }
        gamepad->Set(ctx, v8str(isolate, "buttons"), buttons).Check();
        gamepads->Set(ctx, index, gamepad).Check();
    }
    info.GetReturnValue().Set(gamepads);
}

void logCallback(const v8::FunctionCallbackInfo<v8::Value>& info) {
    for (int i = 0; i < info.Length(); ++i) {
        v8::String::Utf8Value message(info.GetIsolate(), info[i]);
        std::printf("%s%s", i == 0 ? "" : " ", *message ? *message : "?");
    }
    std::printf("\n");
}

/** A game bundle on V8: the isolate, the adapter, the `tn` host object and the native world it built. */
class V8Game {
  public:
    explicit V8Game(bool hasGpu = true) : hasGpu_(hasGpu) {}
    bool start(const std::string& path, std::string& error);
    ~V8Game();

    void attach(inspect::Endpoint& endpoint) { endpoint_ = &endpoint; }
    void tick(double dt);
    void safePoint();
    void initialize(Renderer& renderer);
    bool observe(const std::string& method, const json::Value* argument, json::Value& result, std::string& error);
    json::Value resource(const std::string& id, uint64_t tick) const;

    /** Binds the scene and camera the game last published (`tn.scene`/`tn.camera`): 1 bound, 0 not
     *  published yet (an async boot still loading), -1 a startup error or a value of the wrong kind. */
    int view(std::string& error);
    Object3D* scene() const { return scene_; }
    Camera* camera() const { return camera_; }
    bool shadowMapEnabled() const { return shadowMap_; }
    int shadowMapType() const { return shadowMapType_; }
    /** The renderer's clear colour and alpha (setClearColor), each frame's and each render target's. */
    std::array<double, 4> clearColor() const { return clear_; }
    /** Wrappers the adapter's safe points have looked at, and how many are alive (TN_PLAYER_CROSSINGS reports both). */
    uint64_t collectVisits() const { return adapter_ ? adapter_->collectVisits() : 0; }
    uint64_t liveWrappers() const { return adapter_ ? adapter_->liveWrappers() : 0; }
    uint64_t liveHandles() const { return services_ ? services_->outstandingHandleCount() : 0; }
    /** Tells the game's page whether its window is hidden, as a browser sets `document.hidden` (PRD-906). */
    void setVisibility(bool hidden);
    void losePointer() { tell("__tnPointerLost", false); }
    /** The code a game passed to `process.exit`, or -1 while it asked for none. */
    int quitCode() const { return quitCode_; }

  private:
    void tell(const char* name, bool value);
#if TN_PLAYER_CANVAS2D
    // Declared before services_ so the contexts outlive the JS objects that point at them.
    std::vector<std::unique_ptr<mystral::canvas::Canvas2DContext>> canvases_;
#endif
    std::unique_ptr<mystral::js::Engine> services_;
    v8::Isolate* isolate_ = nullptr;
    tn_context_t* context_ = nullptr;  // the engine's context (engine objects), not the JS one
    std::unique_ptr<tn::adapters::v8adapter::Adapter> adapter_;
    v8::Global<v8::Context> js_;
    v8::Global<v8::Function> update_;
    // A bridge answer that was a pending promise, and the request it answers: checked again on the
    // next poll instead of calling the bridge twice (describe() releases a held start once).
    v8::Global<v8::Promise> settling_;
    std::string settlingKey_;
    int quitCode_ = -1;  // `process.exit`'s code, until the game asks for one
    Object3D* scene_ = nullptr;
    Camera* camera_ = nullptr;
    // The host co-owns the world: the JS `tn.scene`/`tn.camera` is garbage after start(), and a
    // collected wrapper releases its handle, which must not free the scene under the frame loop.
    std::shared_ptr<void> sceneHold_, cameraHold_;
    std::set<std::string> held_;  // keys the game sees as held, by DOM key and by code, filled each tick
    std::set<std::string> heldCodes_;  // the same keys by code alone (`KeyW`), for the keydown events core reads
    /** A person's input from the window (platform/input.cpp's DOM-shaped events), queued until the tick that delivers it. */
    struct WindowInput {
        std::string type, code, key, pointerType;
        double x = 0, y = 0, movementX = 0, movementY = 0, deltaX = 0, deltaY = 0;
        int button = 0, buttons = 0, pointerId = 1;
        bool pointer = false;
    };
    std::deque<WindowInput> windowInput_;
    double pointerX_ = 0, pointerY_ = 0;  // the playtest mouse's last position, for movementX/Y
    bool pointerSeen_ = false;
    int pointerButtons_ = 0;
    void installWindowInput();
    void deliverWindowInput(v8::Local<v8::Context> ctx);
    inspect::Endpoint* endpoint_ = nullptr;
    std::string assetPath_;
    std::unique_ptr<mystral::storage::DerivedAssetStore> derivedAssets_;
    mystral::storage::LocalStorage localStorage_;
    assets::PackageFile assets_;
    shader::graph::Node post_;
    Renderer* renderer_ = nullptr;
    bool hasGpu_;
    v8::Global<v8::Promise::Resolver> rendererReady_;
    // three's renderer settings the game last set (WebGPURenderer's defaults until it does).
    OutputState output_{std::nullopt, 1, true};
    float renderScale_ = 1;
    double textureDetail_ = 1;
    // The GPU adapter's `info` fields, read before the bundle boots; empty without a GPU (a check).
    std::vector<std::pair<std::string, std::string>> adapterInfo_;
    // The last frame the player drew: three's `renderer.info.render` draw calls and triangles.
    uint32_t drawCalls_ = 0;
    uint64_t triangles_ = 0;
    uint32_t shadowDraws_ = 0;
    uint64_t shadowTriangles_ = 0;
    bool hasFrameStats_ = false;
    bool presentationHeld_ = false;
    // The held startup's world frames, as web_host.cpp counts them for frame fields 71 and 72.
    uint64_t worldSubmissions_ = 0;
    bool shadowInputsReady_ = false;
    uint64_t pipelineCompiles_ = 0;  // pipelines the renderer has compiled so far, cumulative
    // The newest resolved GPU time, as the Wasm engine reports it (tnw_web_frame 7..9, 19..23). Timing is off until a
    // reader asks (`tn.setGpuTimer`), since a timed frame resolves and reads back a query set every frame.
    bool gpuTimerWanted_ = false, gpuTimerRuns_ = false;
    uint64_t gpuSamples_ = 0, gpuSource_ = 0;
    uint64_t sourceFrame_ = 0;  // the game's `info.frame` at its last render(): the id the next drawn frame's GPU time reports
    double gpuMs_ = -1;
    std::array<double, kGpuSegments> gpuSegments_{};
    bool shadowMap_ = false;  // three's WebGPURenderer defaults: shadowMap off, PCFShadowMap
    int shadowMapType_ = 1;
    uint32_t samples_ = 1;
    std::array<double, 4> clear_{0, 0, 0, 1};  // three's WebGPURenderer clear colour: black, opaque
    bool outputChanged_ = true;
    static void loadAsset(const v8::FunctionCallbackInfo<v8::Value>& info);
#if TN_PLAYER_NATIVE_GLTF
    static void loadGltf(const v8::FunctionCallbackInfo<v8::Value>& info);
    v8::MaybeLocal<v8::Object> shareGltf(const gltf::LoadResult& loaded);
    /** Empty when the model reads more than `limit` bytes: then it made nothing. */
    using ModelDecode = std::function<std::optional<gltf::LoadResult>(uint64_t limit)>;
    /** The promise's value, from the wrapped model and its decode time. */
    using ModelAnswer = std::function<v8::Local<v8::Value>(v8::Local<v8::Object> model, double decodeMs)>;
    /**
     * The promise of a model that `decode` makes on the loader thread, where no V8 call is allowed. The
     * game thread wraps the finished objects at its next tick or frame, so a load does not stop a frame.
     * A small model is made at once: 30 of them awaited one by one took 2.8 s of ticks, not 0.03 s.
     */
    v8::Local<v8::Promise> loadModel(ModelDecode decode, ModelAnswer answer);
    // Geometry decodes at about 3 ms a megabyte (measured), so this much data is well under a frame.
    static constexpr uint64_t kModelAtOnceBytes = 256 * 1024;
    world::CompletionQueue models_;
    std::atomic<bool> closing_{false};
    std::unique_ptr<GpuThread> loader_;  // one thread, so models are made in the order the game asked for them
#endif
    static void waitForRenderer(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void setRendererState(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void requestAdapter(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void stagedDrawFrame(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void renderInfo(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void renderPassInfo(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void setGpuTimer(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void setPresentationHeld(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void startupFrames(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void pipelineCounts(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void surfaceSize(const v8::FunctionCallbackInfo<v8::Value>& info);
    /** PRD-993: the app-private memo store bridge behind core's ctx.assets.memo. */
    static void assetMemoRead(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void assetMemoWrite(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void assetMemoDelete(const v8::FunctionCallbackInfo<v8::Value>& info);
    void installLocalStorage(v8::Local<v8::Context> ctx, const std::string& gamePath);
    v8::Local<v8::Value> adapterValue();
  public:
    void setAdapter(std::vector<std::pair<std::string, std::string>> info) { adapterInfo_ = std::move(info); }
    unsigned pendingStorage = 0;
    void worldDrawn(Renderer& renderer) {
        ++worldSubmissions_;
        // A frame planned while a pipeline compiled skipped the draws that need it: not the first image.
        shadowInputsReady_ = renderer.virtualShadowsInitialized() && renderer.pipelinesCompiling() == 0;
    }
    void frameDrawn(Renderer& renderer) {
        player::drainReplayStorage(renderer, pendingStorage);
        // three's renderer.info.render counts every pass of a render(): the shadow pass's draws and
        // triangles are in it, so a scene is counted the same on both backends.
        const auto& stats = renderer.lastFrame();
        shadowDraws_ = stats.shadowDraws;
        shadowTriangles_ = stats.shadowTriangles;
        drawCalls_ = stats.draws + shadowDraws_;
        triangles_ = stats.triangles + shadowTriangles_;
        hasFrameStats_ = true;
        pipelineCompiles_ = renderer.pipelines().compiles();
        gpuTimerRuns_ = renderer.gpuTimerEnabled();
        gpuSamples_ = renderer.gpuSamples();
        gpuSource_ = renderer.gpuSourceFrame();
        gpuMs_ = renderer.lastGpuMs();
        gpuSegments_ = renderer.lastGpuSegments();
        frameClockMs_ += std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - frameStartedAt_).count();
        profileFrame();
    }
    /** The page's queued frames, on the thread that owns JavaScript (legacy runtime.cpp drainUiMessages):
     *  hit regions stay with the host, everything else goes to core's `__tnUiGameReceive`. */
    void uiFrame();
    /** Any thread: `serve` runs on the game thread at the script's next safe point. */
    void interrupt(std::function<void()>* serve) {
        isolate_->RequestInterrupt([](v8::Isolate*, void* call) { (*static_cast<std::function<void()>*>(call))(); }, serve);
    }
    std::string scriptPlace() {
        v8::HandleScope scope(isolate_);
        std::string place;
        const auto stack = v8::StackTrace::CurrentStackTrace(isolate_, 6);
        for (int i = 0; i < stack->GetFrameCount(); ++i) {
            const auto frame = stack->GetFrame(isolate_, i);
            v8::String::Utf8Value name(isolate_, frame->GetFunctionName());
            place += (i ? " < " : "") + std::string(*name ? *name : "") + "@" + std::to_string(frame->GetLineNumber()) + ":" + std::to_string(frame->GetColumn());
        }
        return place;
    }
    /** A frame with nothing to draw yet: the game's frame callbacks still run (run.h frameWithoutView). */
    void frameWithoutView() { presentFrame(); flushCompute(); profileFrame(false); }
    /** PRD-613: the loop's wait for the frame its render thread has in flight; absent without that thread. */
    void setRenderBarrier(std::function<void(bool)> barrier) { renderBarrier_ = std::move(barrier); }
    void beforeRender(Renderer& renderer, RenderDatabase& database) {
        presentFrame();  // the game's frame callbacks may change the renderer state applied below
        idleRenderer(false);  // the settings below are the renderer's own, so the frame in flight ends first
        flushCompute();  // PRD-620: kernels queued this frame run ahead of its passes
        if (outputChanged_) renderer.setOutput(output_);
        outputChanged_ = false;
        renderer.setSampleCount(samples_);
        renderer.setRenderScale(renderScale_);
        renderer.setTextureDetail(textureDetail_);
        renderer.setGpuTimerSourceFrame(sourceFrame_);
        database.shadowMapEnabled = shadowMap_;
        database.shadowMapType = shadowMapType_;
    }
    /** run.h overlay: 0 for no overlay this frame, 1 over the world frame, 2 alone (a held loader frame, or a held picture). */
    int overlay() const { return pictureHeld_ || (overlaySceneHold_ && overlayAlone_) ? 2 : overlaySceneHold_ ? 1 : 0; }
    /** run.h drawOverlay: this frame's overlay over the renderer's output frame, as web_host.cpp draws it over the canvas. */
    void drawOverlay(Renderer& renderer) {
        const auto scene = std::exchange(overlaySceneHold_, nullptr);
        const auto camera = std::exchange(overlayCameraHold_, nullptr);
        if (!scene || !renderer.outputColorView()) return;
        Renderer& target = renderer.overlayRenderer();
        Renderer::PresentScope present(target, renderer.outputColorView(), WGPUTextureFormat_RGBA8Unorm);
        overlayDatabase_.render(target, *static_cast<Object3D*>(scene.get()), *static_cast<Camera*>(camera.get()), {0, 0, 0, 0});
        for (const std::string& diagnostic : overlayDatabase_.diagnostics()) std::printf("[Playtest] %s\n", diagnostic.c_str());
    }
  private:
    // three's overlay render of this frame (tn.renderOverlay), drawn by the loop after the world frame.
    std::shared_ptr<void> overlaySceneHold_, overlayCameraHold_;
    bool overlayAlone_ = false;
    bool pictureHeld_ = false;  // tn.holdPicture: a static screen stands over the world, and the last picture stays
    RenderDatabase overlayDatabase_;
    static void renderOverlay(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void holdPicture(const v8::FunctionCallbackInfo<v8::Value>& info) {
        static_cast<V8Game*>(info.Data().As<v8::External>()->Value())->pictureHeld_ = info.Length() > 0 && info[0]->IsTrue();
    }
    // Everything this game does to the renderer outside the loop's own handoff calls this first.
    /** `touch` false: the end of the frame's script, not a mid-frame renderer touch the next present must wait for. */
    void idleRenderer(bool touch = true) { if (renderBarrier_) renderBarrier_(touch); }
    std::function<void(bool)> renderBarrier_;
    /** Decodes that finished on another thread settle their promises here, on the game thread. */
    void settleLoads() {
        mystral::audio::processAudioEvents();
#if TN_PLAYER_NATIVE_GLTF
        models_.drain();
#endif
    }
    void presentFrame();
    void profileFrame(bool drawn = true);
#if TN_JS_PROFILE || TN_ANDROID_JS_PROFILE
    uint64_t profileFrames_ = 0;
#endif
    // The frame clock tn.onFrame reads: it moves only by each presented frame's own duration, from
    // the game's frame callbacks through present (the TN_FRAME_BUDGET quantity, owner 2026-10-08),
    // so a runner's tick batches and idle waits between frames are never counted as frame time.
    std::chrono::steady_clock::time_point frameStartedAt_ = std::chrono::steady_clock::now();
    double frameClockMs_ = 0;
    static void setPost(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void renderTarget(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void clearTarget(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void initTexture(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void copyTexture(const v8::FunctionCallbackInfo<v8::Value>& info);
    /** Runs a texture op now, or queues it until the renderer opens (a game's startup runs before it). */
    void textureOp(std::function<void(Renderer&)> op);
    std::vector<std::function<void(Renderer&)>> pendingTextureOps_;
    /** Any texture class, as tnw_web_copy_texture reads it: a material map, or the array or volume a copy writes into. */
    std::shared_ptr<Texture> textureArgument(v8::Local<v8::Value> value);
    static void hasRenderer(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void captureFace(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void readTarget(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void readFrame(const v8::FunctionCallbackInfo<v8::Value>& info);
    /** PRD-620: `tn.compute(node | [node])`, `tn.readStorage(attribute)` and `tn.deleteStorage(attribute)`. */
    static void compute(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void readStorage(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void deleteStorage(const v8::FunctionCallbackInfo<v8::Value>& info);
    /** Submits the queued kernels and readbacks in call order; the frame in flight ends first. */
    void flushCompute();
    ComputeQueue computeQueue_;
    /** Settles a read promise from the GPU event drain: bytes as a Uint8Array (an ArrayBuffer for a storage read), or a rejection. */
    void settleRead(v8::Global<v8::Promise::Resolver>& pending, GpuStatus status, const std::vector<uint8_t>& bytes, bool asBuffer = false);
    static void compileAsync(const v8::FunctionCallbackInfo<v8::Value>& info);
    static void prepareEnvironment(const v8::FunctionCallbackInfo<v8::Value>& info);
    struct Compilation {
        std::shared_ptr<void> root, camera, scene;
        OutputState output;
        bool shadows;
        int shadowType;
        uint32_t samples;
        v8::Global<v8::Promise::Resolver> resolver;
        std::optional<std::vector<std::shared_ptr<PipelineCompilation>>> pipelines;
    };
    std::vector<Compilation> compilations_;
    void pollCompilations();
    /** The engine object a JS wrapper stands for, when it is one of `cls` (or any Object3D for "Object3D"). */
    tn::binding::Object* engineObject(v8::Local<v8::Value> value, std::string_view cls);
    static void decodeImage(const v8::FunctionCallbackInfo<v8::Value>& info);
    void installDocument(v8::Local<v8::Context> ctx);
};

// `document.createElement("canvas")` for a game's procedural textures, over the legacy host's Skia 2D
// context. The element's size is read when getContext("2d") runs, as a game sets width and height first.
// A build without Skia answers getContext with null and says so once, never a context that draws nothing.
constexpr const char* kDocumentShim = R"JS(
(() => {
  const create2d = globalThis.__tnCreateCanvas2D;
  let warned = false;
  const canvas = () => {
    const el = { tagName: "CANVAS", width: 300, height: 150, style: {}, __ctx: null, __size: "" };
    el.getContext = (type) => {
      if (type !== "2d") return null;
      if (!create2d) {
        if (!warned) {
          warned = true;
          console.warn("TN_PLAYER_CANVAS2D_UNAVAILABLE: this player build has no 2D canvas; canvas.getContext('2d') answers null");
        }
        return null;
      }
      const size = el.width + "x" + el.height;
      if (el.__ctx === null || el.__size !== size) {
        el.__ctx = create2d(el.width, el.height);
        el.__ctx.canvas = el;
        el.__size = size;
      }
      return el.__ctx;
    };
    // ctx.drawImage(otherCanvas, ...) finds the source's context here, as the legacy host's elements expose it.
    Object.defineProperty(el, "_context2d", { get: () => el.getContext("2d") });
    el.toDataURL = () => { throw new Error("TN_PLAYER_CANVAS_TODATAURL: canvas.toDataURL is not available in the engine player"); };
    return el;
  };
  // A page's document is an event target, so a game's own listeners hear what the host dispatches
  // (PRD-906). A listener that throws is reported and the rest still run, as a browser's do.
  const listeners = new Map();
  const page = {
    createElement: (tag) => {
      if (String(tag).toLowerCase() === "canvas") return canvas();
      throw new Error("TN_PLAYER_DOCUMENT: document.createElement('" + tag + "') is not available in the engine player");
    },
    // The player has no page: no element has an id. null is the answer the legacy host gives for a non-canvas id,
    // so a game's `document.getElementById("app") ?? undefined` mount lookup reads "none" (vfx-gallery).
    getElementById: () => null,
    visibilityState: "visible",
    hidden: false,
    addEventListener(type, listener) {
      if (typeof listener !== "function") return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(listener);
    },
    removeEventListener(type, listener) { listeners.get(type)?.delete(listener); },
    // Core's releaseMouse asks an event-target document for this, as a browser's document has it
    // (and the legacy host's): the lock is the canvas's, which core-host.mjs installs.
    exitPointerLock: () => globalThis.canvas?.exitPointerLock?.(),
    dispatchEvent(event) {
      // A copy: a listener that removes another must not skip it, as a browser's dispatch does not.
      for (const listener of [...(listeners.get(event.type) ?? [])]) {
        try {
          listener.call(page, event);
        } catch (error) {
          console.error("TN_PLAYER_DOCUMENT_LISTENER: a '" + event.type + "' listener threw: " + error);
        }
      }
      return true;
    },
  };
  page.createElementNS = (_ns, tag) => page.createElement(tag);
  if (typeof globalThis.document === "undefined") globalThis.document = page;

  // A player has no page to send it, so the host says when its window hid or showed, in the state a
  // browser would set and with the event a game listens for.
  globalThis.__tnSetVisibility = (hidden) => {
    const current = globalThis.document;
    if (current === undefined || Boolean(hidden) === Boolean(current.hidden)) return;
    current.hidden = Boolean(hidden);
    current.visibilityState = current.hidden ? "hidden" : "visible";
    if (typeof current.dispatchEvent === "function") current.dispatchEvent({ type: "visibilitychange" });
    console.log("TN_VISIBILITY:" + JSON.stringify({ state: current.visibilityState }));
  };

  // The quit a game already knows how to ask for (core's `ctx.quit()` calls it): the player ends the
  // run with that code. A host that already has one keeps its own.
  if (typeof globalThis.process === "undefined") {
    globalThis.process = { exit: (code) => globalThis.__tnPlayerQuit(code ?? 0) };
  }
})();
)JS";

void V8Game::installDocument(v8::Local<v8::Context> ctx) {
#if TN_PLAYER_CANVAS2D
    mystral::js::Engine* engine = services_.get();
    engine->setGlobalProperty("__tnCreateCanvas2D",
        engine->newFunction("__tnCreateCanvas2D", [this, engine](void*, const std::vector<mystral::js::JSValueHandle>& args) {
            const int width = args.size() > 0 ? static_cast<int>(engine->toNumber(args[0])) : 300;
            const int height = args.size() > 1 ? static_cast<int>(engine->toNumber(args[1])) : 150;
            if (width <= 0 || height <= 0 || width > 16384 || height > 16384) {
                engine->throwException("TN_PLAYER_CANVAS2D_SIZE: canvas size must be 1..16384 pixels");
                return engine->newUndefined();
            }
            return mystral::canvas::createCanvas2DContext(engine, width, height, canvases_);
        }));
#endif
    // The host side of the shim's `process.exit(code)` (PRD-906): the loop reads the code back next pump.
    ctx->Global()->Set(ctx, v8str(isolate_, "__tnPlayerQuit"), v8::Function::New(ctx,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) {
            auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
            // A process status is 0..255: a code outside it is clamped, and one that is not a number reads as 0.
            const double code = info.Length() > 0 && info[0]->IsNumber() ? info[0].As<v8::Number>()->Value() : 0;
            game.quitCode_ = code > 0 ? int(code < 255 ? code : 255) : 0;
            info.GetReturnValue().SetUndefined();
        }, v8::External::New(isolate_, this)).ToLocalChecked()).Check();
    v8::Local<v8::Script> shim;
    v8::Local<v8::Value> ignored;
    if (!v8::Script::Compile(ctx, v8str(isolate_, kDocumentShim)).ToLocal(&shim) || !shim->Run(ctx).ToLocal(&ignored))
        std::cerr << "TN_PLAYER_DOCUMENT: the document shim failed to install\n";
}

#if TN_PLAYER_NATIVE_GLTF
v8::MaybeLocal<v8::Object> V8Game::shareGltf(const gltf::LoadResult& loaded) {
    const auto ctx = isolate_->GetCurrentContext();
    const auto refuse = [&](const std::string& reason) -> v8::MaybeLocal<v8::Object> {
        isolate_->ThrowException(v8::Exception::Error(v8str(isolate_, reason)));
        return {};
    };
    if (!loaded.error.empty()) return refuse(loaded.error);
    if (!loaded.scene) return refuse("TN_NATIVE_GLTF: the file has no scene");
    bool undecoded = false;
    loaded.scene->traverse([](Object3D& object, void* result) {
        auto* mesh = dynamic_cast<Mesh*>(&object);
        if (!mesh || !mesh->material) return;
        for (const auto& [slot, map] : mesh->material->maps)
            if (map && !map->hasImage()) *static_cast<bool*>(result) = true;
    }, &undecoded);
    if (undecoded) return refuse("TN_NATIVE_GLTF_IMAGE_UNSUPPORTED: the model has undecoded images");
    const auto wrap = [this](const char* name, const auto& object) {
        return adapter_->wrap(tn::abi::shareObject(context_, name, object));
    };
    auto scenes = v8::Array::New(isolate_, static_cast<int>(loaded.scenes.size()));
    v8::Local<v8::Value> scene;
    for (uint32_t i = 0; i < loaded.scenes.size(); ++i) {
        auto object = wrap("Group", loaded.scenes[i]);
        scenes->Set(ctx, i, object).Check();
        if (loaded.scenes[i] == loaded.scene) scene = object;
    }
    if (scene.IsEmpty()) scene = wrap("Group", loaded.scene);
    auto clips = v8::Array::New(isolate_, static_cast<int>(loaded.animations.size()));
    for (uint32_t i = 0; i < loaded.animations.size(); ++i)
        clips->Set(ctx, i, wrap("AnimationClip", loaded.animations[i])).Check();
    auto model = v8::Object::New(isolate_);
    model->Set(ctx, v8str(isolate_, "scene"), scene).Check();
    model->Set(ctx, v8str(isolate_, "scenes"), scenes).Check();
    model->Set(ctx, v8str(isolate_, "animations"), clips).Check();
    for (const auto& [object, json] : loaded.extras) {
        const auto target = wrap(std::string(object->type()).c_str(), object).template As<v8::Object>();
        v8::Local<v8::Value> held, extras;
        if (!target->Get(ctx, v8str(isolate_, "userData")).ToLocal(&held) || !held->IsObject() ||
            !v8::JSON::Parse(ctx, v8str(isolate_, json)).ToLocal(&extras) || !extras->IsObject()) return {};
        const auto from = extras.As<v8::Object>();
        const auto keys = from->GetOwnPropertyNames(ctx).ToLocalChecked();
        for (uint32_t i = 0; i < keys->Length(); ++i) {
            const auto key = keys->Get(ctx, i).ToLocalChecked();
            held.As<v8::Object>()->Set(ctx, key, from->Get(ctx, key).ToLocalChecked()).Check();
        }
    }
    if (loaded.lods.empty()) return model;
    // The baked detail chains, for core-assets.mjs to hand to core's DiscreteLodPlugin.
    auto lods = v8::Array::New(isolate_, static_cast<int>(loaded.lods.size()));
    for (uint32_t i = 0; i < loaded.lods.size(); ++i) {
        const auto& lod = loaded.lods[i];
        auto entry = v8::Object::New(isolate_);
        entry->Set(ctx, v8str(isolate_, "mesh"), wrap(std::string(lod.mesh->type()).c_str(), lod.mesh)).Check();
        entry->Set(ctx, v8str(isolate_, "def"), v8str(isolate_, lod.def)).Check();
        lods->Set(ctx, i, entry).Check();
    }
    auto indices = v8::Map::New(isolate_);
    for (const auto& [index, attribute] : loaded.lodIndices) {
        const uint64_t count = attribute->count();
        auto buffer = v8::ArrayBuffer::New(isolate_, count * sizeof(uint32_t));
        auto* values = static_cast<uint32_t*>(buffer->Data());
        for (uint64_t i = 0; i < count; ++i) values[i] = static_cast<uint32_t>(attribute->getX(i));
        indices->Set(ctx, v8::Number::New(isolate_, double(index)), v8::Uint32Array::New(buffer, 0, count)).ToLocalChecked();
    }
    model->Set(ctx, v8str(isolate_, "lods"), lods).Check();
    model->Set(ctx, v8str(isolate_, "lodIndices"), indices).Check();
    return model;
}

void V8Game::loadGltf(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    const auto ctx = isolate->GetCurrentContext();
    const auto refuse = [&] {
        isolate->ThrowException(v8::Exception::TypeError(v8str(isolate,
            "TN_NATIVE_GLTF: expected non-shared Uint8Array bytes and a Map of URI strings to non-shared Uint8Array files")));
    };
    const auto isLocalBytes = [](v8::Local<v8::Value> value) {
        return value->IsUint8Array() && !value.As<v8::Uint8Array>()->Buffer()->GetBackingStore()->IsShared();
    };
    if (info.Length() != 2 || !isLocalBytes(info[0]) || !info[1]->IsMap()) return refuse();
    // Hold the backing stores through the decode, including views with a nonzero offset.
    struct Bytes {
        std::shared_ptr<v8::BackingStore> backing;
        std::span<const uint8_t> view;
        std::vector<uint8_t> copy;
        void own() {
            copy.assign(view.begin(), view.end());
            view = copy;
            backing.reset();
        }
    };
    const auto read = [](v8::Local<v8::Value> value) -> Bytes {
        const auto array = value.As<v8::Uint8Array>();
        auto backing = array->Buffer()->GetBackingStore();
        if (!array->ByteLength()) return {std::move(backing), {}, {}};
        return {backing, {static_cast<const uint8_t*>(backing->Data()) + array->ByteOffset(), array->ByteLength()}, {}};
    };
    std::map<std::string, Bytes> files;
    const auto entries = info[1].As<v8::Map>()->AsArray();
    for (uint32_t i = 0; i < entries->Length(); i += 2) {
        const auto name = entries->Get(ctx, i).ToLocalChecked();
        const auto value = entries->Get(ctx, i + 1).ToLocalChecked();
        if (!name->IsString() || !isLocalBytes(value)) return refuse();
        v8::String::Utf8Value uri(isolate, name);
        files.emplace(std::string(*uri, uri.length()), read(value));
    }
    info.GetReturnValue().Set(game.loadModel([bytes = read(info[0]), files = std::move(files)](uint64_t limit) mutable
                                                 -> std::optional<gltf::LoadResult> {
        uint64_t size = bytes.view.size();
        for (const auto& [uri, file] : files) size += file.view.size();
        if (size > limit) {
            // The loader thread decodes this one, and the game may use its arrays again before that.
            bytes.own();
            for (auto& [uri, file] : files) file.own();
            return {};
        }
        gltf::LoadOptions options;
        options.readUri = [&](const std::string& uri) -> std::span<const uint8_t> {
            const auto found = files.find(uri);
            return found == files.end() ? std::span<const uint8_t>{} : found->second.view;
        };
        return gltf::load(bytes.view, options);
    }, [](v8::Local<v8::Object> model, double) { return model; }));
}

v8::Local<v8::Promise> V8Game::loadModel(ModelDecode decode, ModelAnswer answer) {
    struct Load {
        v8::Global<v8::Promise::Resolver> resolver;
        ModelDecode decode;
        ModelAnswer answer;
        gltf::LoadResult result;
        double ms = 0;
        bool run(uint64_t limit) {
            const auto begin = std::chrono::steady_clock::now();
            try {
                auto made = decode(limit);
                if (!made) return false;
                result = std::move(*made);
            } catch (const std::exception& error) {
                result.error = error.what();
            }
            ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - begin).count();
            return true;
        }
    };
    const auto settle = [this](Load& load) {
        const auto ctx = isolate_->GetCurrentContext();
        const auto resolver = load.resolver.Get(isolate_);
        v8::TryCatch caught(isolate_);
        v8::Local<v8::Object> model;
        if (shareGltf(load.result).ToLocal(&model)) resolver->Resolve(ctx, load.answer(model, load.ms)).Check();
        else resolver->Reject(ctx, caught.HasCaught() ? caught.Exception()
            : v8::Exception::Error(v8str(isolate_, "TN_NATIVE_GLTF: the extras of an object are not a JSON object"))).Check();
    };
    const auto resolver = v8::Promise::Resolver::New(isolate_->GetCurrentContext()).ToLocalChecked();
    auto load = std::make_shared<Load>();
    load->resolver.Reset(isolate_, resolver);
    load->decode = std::move(decode);
    load->answer = std::move(answer);
    if (load->run(kModelAtOnceBytes)) {
        settle(*load);
        return resolver->GetPromise();
    }
    if (!loader_) {
        (void)JobPool::shared();  // started by its owner, before the loader thread can ask for it
        loader_ = std::make_unique<GpuThread>();
    }
    // The loader hands its reference over: V8 handles and scene objects are released on the game thread only.
    loader_->post([this, settle, load = std::move(load)]() mutable {
        if (!closing_) load->run(UINT64_MAX);
        models_.poster().post([settle, load = std::move(load)] { settle(*load); });
    });
    return resolver->GetPromise();
}
#endif

void V8Game::loadAsset(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    const auto refuse = [&](const std::string& reason) {
        isolate->ThrowException(v8::Exception::Error(v8str(isolate, reason)));
    };
    if (info.Length() != 2 || !info[0]->IsString() || !info[1]->IsString())
        return refuse("TN_NATIVE_ASSET_INVALID: expected kind and logical path strings");
    v8::String::Utf8Value kindValue(isolate, info[0]), pathValue(isolate, info[1]);
    const std::string kind(*kindValue, kindValue.length()), path(*pathValue, pathValue.length());
    if (kind != "model" && kind != "texture" && kind != "audio" && kind != "buffer")
        return refuse("TN_NATIVE_ASSET_KIND_UNSUPPORTED: " + kind);
    assets::PackageError error;
    if (!game.assets_.isOpen() && !game.assets_.open(game.assetPath_, assets::targetDecoders(), error))
        return refuse(error.code + ": " + error.detail);
    const assets::PackageEntry* entry = game.assets_.find(path);
    // As on the web, a relative path the cook does not name is a web-root URL: the package names
    // hand-placed web-root files `/` plus their path there (packages/assets nativePackageEntries).
    if (!entry && !path.empty() && path[0] != '/') entry = game.assets_.find("/" + path);
    if (!entry) return refuse("TN_NATIVE_ASSET_MISSING: " + path + " in " + game.assetPath_);
    const auto answer = [&game, isolate, path, size = entry->size](v8::Local<v8::Value> value) {
        const auto ctx = isolate->GetCurrentContext();
        auto record = v8::Object::New(isolate);
        record->Set(ctx, v8str(isolate, "value"), value).Check();
        record->Set(ctx, v8str(isolate, "bytes"), v8::Number::New(isolate, static_cast<double>(size))).Check();
        record->Set(ctx, v8str(isolate, "url"), v8str(isolate, game.assetPath_ + "#" + path)).Check();
        return record;
    };
    if (kind == "model") {
#if TN_PLAYER_NATIVE_GLTF
        if (entry->kind != static_cast<uint16_t>(assets::EntryKind::Scene))
            return refuse("TN_NATIVE_ASSET_KIND_MISMATCH: model requires a Scene entry: " + path);
        info.GetReturnValue().Set(game.loadModel([&package = game.assets_, entry](uint64_t limit) -> std::optional<gltf::LoadResult> {
            uint64_t size = entry->size;
            if (size > limit) return {};
            // Resolve resources beside the model, including the cook's ../shared image links, inside TNPK.
            const std::string modelName = entry->name.starts_with('/') ? entry->name.substr(1) : entry->name;
            const auto separator = modelName.find_last_of('/');
            const std::string directory = separator == std::string::npos ? std::string{} : modelName.substr(0, separator + 1);
            assets::PackageError error;
            gltf::LoadOptions options;
            options.readUri = [&](const std::string& uri) -> std::span<const uint8_t> {
                if (uri.empty() || uri.starts_with("//") || uri.find("://") != std::string::npos ||
                    uri.find('\\') != std::string::npos) return {};
                const std::string joined = uri.starts_with('/') ? uri.substr(1) : directory + uri;
                const auto relative = std::filesystem::path(std::u8string(joined.begin(), joined.end())).lexically_normal();
                if (relative.empty() || relative.has_root_path() || *relative.begin() == "..") return {};
                const auto utf8 = relative.generic_u8string();
                const std::string key(utf8.begin(), utf8.end());
                const auto* file = package.find(key);
                if (!file) file = package.find("/" + key);
                std::span<const uint8_t> bytes;
                // Past the limit every file reads as missing, so the load ends early and is dropped.
                if (file && (size += file->size) > limit) return bytes;
                // A damaged file reads as missing here. `error` then refuses the model by the file's name.
                if (file) package.data(*file, bytes, error);
                return bytes;
            };
            gltf::LoadResult loaded;
            if (std::span<const uint8_t> data; package.data(*entry, data, error)) loaded = gltf::load(data, options);
            if (size > limit) return {};
            if (!error.code.empty()) loaded.error = error.code + ": " + error.detail;
            return loaded;
        }, [answer, isolate](v8::Local<v8::Object> model, double decodeMs) -> v8::Local<v8::Value> {
            const auto record = answer(model);
            record->Set(isolate->GetCurrentContext(), v8str(isolate, "modelDecodeMs"), v8::Number::New(isolate, decodeMs)).Check();
            return record;
        }));
        return;
#else
        return refuse("TN_NATIVE_GLTF_UNAVAILABLE: this player was built without cgltf");
#endif
    }
    std::span<const uint8_t> data;
    if (!game.assets_.data(*entry, data, error)) return refuse(error.code + ": " + error.detail);
    v8::Local<v8::Value> value;
    if (kind == "audio") {
        // The cooked package carries audio as its encoded bytes; WebAudio's decodeAudioData decodes them.
        if (entry->kind != static_cast<uint16_t>(assets::EntryKind::Buffer))
            return refuse("TN_NATIVE_ASSET_KIND_MISMATCH: audio requires a Buffer entry: " + path);
        auto bytes = v8::ArrayBuffer::New(isolate, data.size());
        std::copy(data.begin(), data.end(), static_cast<uint8_t*>(bytes->Data()));
        value = bytes;
    } else if (kind == "buffer") {
        // Raw bytes a JS decoder parses (an HDRLoader's .hdr), copied out of the package. A Scene entry
        // is the model file itself, so a game's own GLTFLoader reads it here as it does over HTTP.
        if (entry->kind != static_cast<uint16_t>(assets::EntryKind::Buffer) &&
            entry->kind != static_cast<uint16_t>(assets::EntryKind::Scene))
            return refuse("TN_NATIVE_ASSET_KIND_MISMATCH: buffer requires a Buffer or Scene entry: " + path);
        auto buffer = v8::ArrayBuffer::New(isolate, data.size());
        if (!data.empty()) std::memcpy(buffer->Data(), data.data(), data.size());
        value = buffer;
    } else {
        if (entry->kind != static_cast<uint16_t>(assets::EntryKind::Texture) || data.size() < 12)
            return refuse("TN_NATIVE_ASSET_KIND_MISMATCH: texture requires an RGBA8 Texture entry: " + path);
        const auto u32 = [&](size_t at) { return uint32_t(data[at]) | (uint32_t(data[at+1]) << 8) |
            (uint32_t(data[at+2]) << 16) | (uint32_t(data[at+3]) << 24); };
        const uint32_t width = u32(0), height = u32(4), format = u32(8);
        if (!width || !height || uint64_t(width) * height > (data.size() - 12) / 4 ||
            uint64_t(width) * height * 4 != data.size() - 12 ||
            (format != 18 && format != 19 && format != 22 && format != 23))
            return refuse("TN_NATIVE_ASSET_TEXTURE_INVALID: " + path);
        auto texture = std::make_shared<Texture>();
        texture->name = path;
        texture->width() = width; texture->height() = height;
        texture->colorSpace = format == 19 || format == 23 ? TextureColorSpace::SRGB : TextureColorSpace::None;
        texture->data().assign(data.begin() + 12, data.end());
        texture->needsUpdate();
        value = game.adapter_->wrap(tn::abi::shareObject(game.context_, "Texture", texture));
    }
    info.GetReturnValue().Set(answer(value));
}

void V8Game::assetMemoRead(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto result = v8::Object::New(isolate);
    const auto answer = [&](const char* status, const std::string& reason) {
        result->Set(ctx, v8str(isolate, "status"), v8str(isolate, status)).Check();
        if (!reason.empty())
            result->Set(ctx, v8str(isolate, "reason"), v8str(isolate, reason)).Check();
        info.GetReturnValue().Set(result);
    };
    if (info.Length() != 1 || !info[0]->IsString()) return answer("unavailable", "invalid-key");
    if (!game.derivedAssets_) return answer("unavailable", "store-unavailable");
    v8::String::Utf8Value keyValue(isolate, info[0]);
    auto read = game.derivedAssets_->read(std::string(*keyValue, keyValue.length()));
    switch (read.status) {
        case mystral::storage::DerivedAssetReadResult::Status::Hit: {
            auto buffer = v8::ArrayBuffer::New(isolate, read.bytes.size());
            if (!read.bytes.empty()) std::memcpy(buffer->Data(), read.bytes.data(), read.bytes.size());
            result->Set(ctx, v8str(isolate, "status"), v8str(isolate, "hit")).Check();
            result->Set(ctx, v8str(isolate, "bytes"), buffer).Check();
            break;
        }
        case mystral::storage::DerivedAssetReadResult::Status::Miss:
            answer("miss", read.reason);
            break;
        case mystral::storage::DerivedAssetReadResult::Status::Rejected:
            answer("rejected", read.reason);
            break;
        case mystral::storage::DerivedAssetReadResult::Status::Unavailable:
            answer("unavailable", read.reason);
            break;
    }
    info.GetReturnValue().Set(result);
}

void V8Game::assetMemoWrite(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto result = v8::Object::New(isolate);
    const auto answer = [&](const char* status, const std::string& reason, size_t bytes, size_t evicted) {
        result->Set(ctx, v8str(isolate, "status"), v8str(isolate, status)).Check();
        result->Set(ctx, v8str(isolate, "bytes"), v8::Number::New(isolate, static_cast<double>(bytes))).Check();
        result->Set(ctx, v8str(isolate, "evicted"), v8::Number::New(isolate, static_cast<double>(evicted))).Check();
        if (!reason.empty())
            result->Set(ctx, v8str(isolate, "reason"), v8str(isolate, reason)).Check();
        info.GetReturnValue().Set(result);
    };
    if (info.Length() != 2 || !info[0]->IsString()) return answer("unavailable", "invalid-args", 0, 0);
    if (!game.derivedAssets_) return answer("unavailable", "store-unavailable", 0, 0);
    v8::String::Utf8Value keyValue(isolate, info[0]);
    const std::string key(*keyValue, keyValue.length());
    const void* data = nullptr;
    size_t size = 0;
    if (info[1]->IsArrayBuffer()) {
        auto buffer = info[1].As<v8::ArrayBuffer>();
        data = buffer->Data();
        size = buffer->ByteLength();
    } else if (info[1]->IsArrayBufferView()) {
        auto view = info[1].As<v8::ArrayBufferView>();
        data = static_cast<const uint8_t*>(view->Buffer()->Data()) + view->ByteOffset();
        size = view->ByteLength();
    } else {
        return answer("unavailable", "invalid-bytes", 0, 0);
    }
    auto write = game.derivedAssets_->write(key, data, size);
    switch (write.status) {
        case mystral::storage::DerivedAssetWriteResult::Status::Stored:
            answer("stored", "", write.bytes, write.evicted);
            break;
        case mystral::storage::DerivedAssetWriteResult::Status::OverBudget:
            answer("over-budget", write.reason, write.bytes, write.evicted);
            break;
        case mystral::storage::DerivedAssetWriteResult::Status::Unavailable:
            answer("unavailable", write.reason, write.bytes, write.evicted);
            break;
    }
}

void V8Game::assetMemoDelete(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    bool removed = false;
    if (info.Length() == 1 && info[0]->IsString() && game.derivedAssets_) {
        v8::String::Utf8Value keyValue(isolate, info[0]);
        removed = game.derivedAssets_->remove(std::string(*keyValue, keyValue.length()));
    }
    info.GetReturnValue().Set(v8::Boolean::New(isolate, removed));
}

// The file behind the game's localStorage: the legacy host's store, file name and functions (runtime.cpp
// setupStorage), so a game keeps its save on either host. A check has no player, so it stays in memory.
void V8Game::installLocalStorage(v8::Local<v8::Context> ctx, const std::string& gamePath) {
    using mystral::storage::LocalStorage;
    if (hasGpu_) {
        std::error_code noFolder;
        localStorage_.init(LocalStorage::prepareStorageFile(LocalStorage::getStorageDirectory(), gamePath,
                                                            std::filesystem::current_path(noFolder).string()));
    }
    const auto install = [&](const char* name, v8::FunctionCallback call) {
        ctx->Global()
            ->Set(ctx, v8str(isolate_, name),
                  v8::Function::New(ctx, call, v8::External::New(isolate_, &localStorage_)).ToLocalChecked())
            .Check();
    };
    using Info = v8::FunctionCallbackInfo<v8::Value>;
    static const auto store = [](const Info& info) -> LocalStorage& {
        return *static_cast<LocalStorage*>(info.Data().As<v8::External>()->Value());
    };
    static const auto text = [](const Info& info, int index) {
        v8::String::Utf8Value value(info.GetIsolate(), info[index]);
        return *value ? std::string(*value, value.length()) : std::string();
    };
    install("__storageGetItem", [](const Info& info) {
        const std::string key = text(info, 0);
        if (store(info).has(key)) info.GetReturnValue().Set(v8str(info.GetIsolate(), store(info).getItem(key)));
        else info.GetReturnValue().SetNull();
    });
    install("__storageSetItem", [](const Info& info) { store(info).setItem(text(info, 0), text(info, 1)); });
    install("__storageRemoveItem", [](const Info& info) { store(info).removeItem(text(info, 0)); });
    install("__storageClear", [](const Info& info) { store(info).clear(); });
    install("__storageKey", [](const Info& info) {
        const int index = info[0]->Int32Value(info.GetIsolate()->GetCurrentContext()).FromMaybe(-1);
        if (index >= 0 && index < store(info).length())
            info.GetReturnValue().Set(v8str(info.GetIsolate(), store(info).key(index)));
        else info.GetReturnValue().SetNull();
    });
    install("__storageLength", [](const Info& info) { info.GetReturnValue().Set(store(info).length()); });
}

void V8Game::waitForRenderer(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    if (game.renderer_ || !game.hasGpu_) return;
    auto* isolate = info.GetIsolate();
    if (game.rendererReady_.IsEmpty())
        game.rendererReady_.Reset(isolate, v8::Promise::Resolver::New(isolate->GetCurrentContext()).ToLocalChecked());
    info.GetReturnValue().Set(game.rendererReady_.Get(isolate)->GetPromise());
}

// `tn.setRendererState({toneMapping, toneMappingExposure, outputColorSpace, shadowMap: {enabled, type}})`:
// the facade's WebGPURenderer settings, applied before the next frame. A value the native renderer
// does not implement is refused by name, never mapped to a neighbour.
void V8Game::setRendererState(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    const auto ctx = isolate->GetCurrentContext();
    const auto refuse = [&](const std::string& reason) {
        isolate->ThrowException(v8::Exception::TypeError(v8str(isolate, "TN_NATIVE_RENDERER_STATE: " + reason)));
    };
    if (info.Length() != 1 || !info[0]->IsObject()) return refuse("expected one settings object");
    const auto settings = info[0].As<v8::Object>();
    v8::Local<v8::Value> renderScale;
    if (settings->Get(ctx, v8str(isolate, "renderScale")).ToLocal(&renderScale) && !renderScale->IsUndefined()) {
        if (!renderScale->IsNumber() || !std::isfinite(renderScale.As<v8::Number>()->Value()) ||
            renderScale.As<v8::Number>()->Value() < .25 || renderScale.As<v8::Number>()->Value() > 1)
            return refuse("renderScale must be between 0.25 and 1");
        game.renderScale_ = static_cast<float>(renderScale.As<v8::Number>()->Value());
    }
    v8::Local<v8::Value> textureDetail;
    if (settings->Get(ctx, v8str(isolate, "textureDetail")).ToLocal(&textureDetail) && !textureDetail->IsUndefined()) {
        const double detail = textureDetail->IsNumber() ? textureDetail.As<v8::Number>()->Value() : 0;
        if (!(detail >= .125 && detail <= 1)) return refuse("textureDetail must be between 0.125 and 1");
        game.textureDetail_ = detail;
    }
    v8::Local<v8::Value> mapping, exposure, colorSpace, shadowMap, enabled, type;
    if (!settings->Get(ctx, v8str(isolate, "toneMapping")).ToLocal(&mapping) ||
        !settings->Get(ctx, v8str(isolate, "toneMappingExposure")).ToLocal(&exposure) ||
        !settings->Get(ctx, v8str(isolate, "outputColorSpace")).ToLocal(&colorSpace) ||
        !settings->Get(ctx, v8str(isolate, "shadowMap")).ToLocal(&shadowMap))
        return;
    if (!mapping->IsNumber() || !exposure->IsNumber() || !std::isfinite(exposure.As<v8::Number>()->Value()) ||
        !colorSpace->IsString() || !shadowMap->IsObject())
        return refuse("toneMapping, toneMappingExposure, outputColorSpace and shadowMap are required");
    if (!shadowMap.As<v8::Object>()->Get(ctx, v8str(isolate, "enabled")).ToLocal(&enabled) ||
        !shadowMap.As<v8::Object>()->Get(ctx, v8str(isolate, "type")).ToLocal(&type))
        return;
    v8::String::Utf8Value space(isolate, colorSpace);
    std::string refusal;
    shader::graph::Node custom;
    v8::Local<v8::Value> customValue;
    if (!settings->Get(ctx, v8str(isolate, "__customToneMapping")).ToLocal(&customValue)) return;
    if (!customValue->IsNullOrUndefined() && !game.adapter_->tsl().unwrap(customValue, custom))
        return refuse("TN_NATIVE_CUSTOM_TONEMAPPING_TYPE: expected a TSL node");
    const auto state = outputStateOf(mapping.As<v8::Number>()->Value(), exposure.As<v8::Number>()->Value(),
                                     std::string(*space, space.length()), refusal, custom);
    if (!state) return refuse(refusal);
    // PCFShadowMap and PCFSoftShadowMap are the filters the engine draws (PCFShadowFilter, PCFSoftShadowFilter).
    if (!enabled->IsBoolean() || !type->IsNumber() || (type.As<v8::Number>()->Value() != 1 && type.As<v8::Number>()->Value() != 2))
        return refuse("shadowMap.enabled must be a boolean and shadowMap.type PCFShadowMap or PCFSoftShadowMap");
    const OutputState output = *state;
    if (output.toneMapping != game.output_.toneMapping || output.toneMappingExposure != game.output_.toneMappingExposure ||
        output.srgb != game.output_.srgb || output.customToneMapping != game.output_.customToneMapping) {
        game.output_ = output;
        game.outputChanged_ = true;
    }
    game.shadowMap_ = enabled->IsTrue();
    game.shadowMapType_ = static_cast<int>(type.As<v8::Number>()->Value());
    v8::Local<v8::Value> samples;
    if (settings->Get(ctx, v8str(isolate, "samples")).ToLocal(&samples) && samples->IsNumber()) {
        const double s = samples.As<v8::Number>()->Value();
        game.samples_ = s == 4 ? 4 : 1;
    }
    // The frame id core counts presented frames with (`info.frame`), so a GPU time says which frame it belongs to.
    v8::Local<v8::Value> frameInfo, frameId;
    if (settings->Get(ctx, v8str(isolate, "info")).ToLocal(&frameInfo) && frameInfo->IsObject() &&
        frameInfo.As<v8::Object>()->Get(ctx, v8str(isolate, "frame")).ToLocal(&frameId) && frameId->IsNumber() &&
        frameId.As<v8::Number>()->Value() >= 0)
        game.sourceFrame_ = static_cast<uint64_t>(frameId.As<v8::Number>()->Value());
    // The facade's clear colour and alpha (setClearColor), linear, as `__clearColor: [r, g, b, a]`.
    v8::Local<v8::Value> clear;
    if (settings->Get(ctx, v8str(isolate, "__clearColor")).ToLocal(&clear) && clear->IsArray()) {
        const auto lanes = clear.As<v8::Array>();
        std::array<double, 4> value{};
        for (uint32_t i = 0; i < 4; ++i) {
            v8::Local<v8::Value> lane;
            if (!lanes->Get(ctx, i).ToLocal(&lane) || !lane->IsNumber() || !std::isfinite(lane.As<v8::Number>()->Value()))
                return refuse("__clearColor must be four finite numbers");
            value[i] = lane.As<v8::Number>()->Value();
        }
        game.clear_ = value;
    }
}

// three's `adapter` as the facade backend hands it out: `{ info: { architecture, ... }, limits: {} }`,
// or null when this run has no GPU.
v8::Local<v8::Value> V8Game::adapterValue() {
    if (adapterInfo_.empty()) return v8::Null(isolate_);
    auto ctx = isolate_->GetCurrentContext();
    auto info = v8::Object::New(isolate_);
    for (const auto& [name, value] : adapterInfo_) info->Set(ctx, v8str(isolate_, name), v8str(isolate_, value)).Check();
    auto adapter = v8::Object::New(isolate_);
    adapter->Set(ctx, v8str(isolate_, "info"), info).Check();
    adapter->Set(ctx, v8str(isolate_, "limits"), v8::Object::New(isolate_)).Check();
    return adapter;
}

void V8Game::stagedDrawFrame(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    const auto id = [&](int i) { return info[i]->IsNumber() ? info[i].As<v8::Number>()->Value() : -1; };
    info.GetReturnValue().Set(game.renderer_ ? double(game.renderer_->stagedDrawFrame(id(0), id(1), id(2))) : 0);
}

// `tn.renderInfo()`: { drawCalls, triangles } of the last frame the player drew, and the renderer's
// cumulative pipelineCompiles (a window's compiles are the difference between two reads), the samples the scene draws
// with, and the temporal pass as the last planned frame left it: { active, frame, historyValid, jitter: [x, y], rejected,
// clamped, pixels, countedFrame } (the last four are the newest counted frame, one in 16).
// `gpuTiming` is the newest resolved GPU time once `tn.setGpuTimer(true)` asked for it: { enabled, samples, source, ms, segments }
// (segments: shadow, scene, other, output passes, then the stages a post pass is labelled with, frame_gpu_timer.h).
void V8Game::renderInfo(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto record = v8::Object::New(isolate);
    record->Set(ctx, v8str(isolate, "drawCalls"), v8::Number::New(isolate, game.drawCalls_)).Check();
    record->Set(ctx, v8str(isolate, "triangles"), v8::Number::New(isolate, static_cast<double>(game.triangles_))).Check();
    record->Set(ctx, v8str(isolate, "pipelineCompiles"), v8::Number::New(isolate, static_cast<double>(game.pipelineCompiles_))).Check();
    record->Set(ctx, v8str(isolate, "gpuDeviceErrors"), v8::Number::New(isolate, double(mystral::webgpu::Context::uncapturedErrorCount()))).Check();
    if (game.renderer_ && game.hasFrameStats_) {
        record->Set(ctx, v8str(isolate, "uploadQueueDepth"), v8::Number::New(isolate, double(game.renderer_->uploadQueueDepth()))).Check();
        record->Set(ctx, v8str(isolate, "uploadBytesPerFrame"), v8::Number::New(isolate, double(game.renderer_->uploadBytesPerFrame()))).Check();
    }
    const Renderer::TemporalStatus temporal = game.renderer_ ? game.renderer_->temporalStatus() : Renderer::TemporalStatus{};
    record->Set(ctx, v8str(isolate, "samples"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->sampleCount() : 1)).Check();
    auto status = v8::Object::New(isolate);
    status->Set(ctx, v8str(isolate, "active"), v8::Boolean::New(isolate, temporal.active)).Check();
    status->Set(ctx, v8str(isolate, "frame"), v8::Number::New(isolate, static_cast<double>(temporal.frame))).Check();
    status->Set(ctx, v8str(isolate, "historyValid"), v8::Boolean::New(isolate, temporal.historyValid)).Check();
    status->Set(ctx, v8str(isolate, "rejected"), v8::Number::New(isolate, temporal.rejected)).Check();
    status->Set(ctx, v8str(isolate, "clamped"), v8::Number::New(isolate, temporal.clamped)).Check();
    status->Set(ctx, v8str(isolate, "pixels"), v8::Number::New(isolate, temporal.pixels)).Check();
    status->Set(ctx, v8str(isolate, "countedFrame"), v8::Number::New(isolate, static_cast<double>(temporal.countedFrame))).Check();
    v8::Local<v8::Value> jitter[] = {v8::Number::New(isolate, temporal.jitterX), v8::Number::New(isolate, temporal.jitterY)};
    status->Set(ctx, v8str(isolate, "jitter"), v8::Array::New(isolate, jitter, 2)).Check();
    status->Set(ctx, v8str(isolate, "inputWidth"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->inputWidth() : 0)).Check();
    status->Set(ctx, v8str(isolate, "inputHeight"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->inputHeight() : 0)).Check();
    status->Set(ctx, v8str(isolate, "outputWidth"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->width() : 0)).Check();
    status->Set(ctx, v8str(isolate, "outputHeight"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->height() : 0)).Check();
    status->Set(ctx, v8str(isolate, "jitterLength"), v8::Number::New(isolate, game.renderer_ && game.renderer_->traaDebugPass() ? game.renderer_->traaDebugPass()->status().jitterLength : 0)).Check();
    record->Set(ctx, v8str(isolate, "temporal"), status).Check();
    record->Set(ctx, v8str(isolate, "temporalUpscale"), v8::Boolean::New(isolate, game.renderer_ && game.renderer_->temporalUpscale())).Check();
    record->Set(ctx, v8str(isolate, "inputWidth"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->inputWidth() : 0)).Check();
    record->Set(ctx, v8str(isolate, "inputHeight"), v8::Number::New(isolate, game.renderer_ ? game.renderer_->inputHeight() : 0)).Check();
    auto timing = v8::Object::New(isolate);
    timing->Set(ctx, v8str(isolate, "enabled"), v8::Boolean::New(isolate, game.gpuTimerRuns_)).Check();
    timing->Set(ctx, v8str(isolate, "samples"), v8::Number::New(isolate, static_cast<double>(game.gpuSamples_))).Check();
    timing->Set(ctx, v8str(isolate, "source"), v8::Number::New(isolate, static_cast<double>(game.gpuSource_))).Check();
    timing->Set(ctx, v8str(isolate, "ms"), v8::Number::New(isolate, game.gpuMs_)).Check();
    v8::Local<v8::Value> segments[kGpuSegments];
    for (size_t i = 0; i < kGpuSegments; ++i) segments[i] = v8::Number::New(isolate, game.gpuSegments_[i]);
    timing->Set(ctx, v8str(isolate, "segments"), v8::Array::New(isolate, segments, kGpuSegments)).Check();
    record->Set(ctx, v8str(isolate, "gpuTiming"), timing).Check();
    info.GetReturnValue().Set(record);
}

// The frame budget reads the last completed pass counts without building the full renderer report.
void V8Game::renderPassInfo(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    if (!game.hasFrameStats_) return;
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto split = v8::Object::New(isolate);
    split->Set(ctx, v8str(isolate, "mainDraws"), v8::Number::New(isolate, game.drawCalls_ - game.shadowDraws_)).Check();
    split->Set(ctx, v8str(isolate, "mainTriangles"), v8::Number::New(isolate, static_cast<double>(game.triangles_ - game.shadowTriangles_))).Check();
    split->Set(ctx, v8str(isolate, "shadowDraws"), v8::Number::New(isolate, game.shadowDraws_)).Check();
    split->Set(ctx, v8str(isolate, "shadowTriangles"), v8::Number::New(isolate, static_cast<double>(game.shadowTriangles_))).Check();
    info.GetReturnValue().Set(split);
}

// `tn.setGpuTimer(on)`: the first reader of GPU times turns frame timing on; a game that never reads them pays nothing.
void V8Game::setGpuTimer(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    game.gpuTimerWanted_ = info.Length() > 0 && info[0]->BooleanValue(info.GetIsolate());
    if (game.renderer_) game.renderer_->setGpuTimer(game.gpuTimerWanted_);
}

void V8Game::setPresentationHeld(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    game.presentationHeld_ = info.Length() > 0 && info[0]->IsTrue();
    if (!game.renderer_) return;
    // From the first hold on, as web_host.cpp: a draw waits for its pipeline instead of holding the frame for the driver.
    if (game.presentationHeld_) game.renderer_->deferUncompiledDraws(true);
    game.renderer_->setPresentationRevealed(!game.presentationHeld_);
}

// `tn.startupFrames()`: { worldSubmissions, shadowInputsReady }, what core's loading cover waits for.
void V8Game::startupFrames(const v8::FunctionCallbackInfo<v8::Value>& info) {
    const auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto record = v8::Object::New(isolate);
    record->Set(ctx, v8str(isolate, "worldSubmissions"), v8::Number::New(isolate, double(game.worldSubmissions_))).Check();
    record->Set(ctx, v8str(isolate, "shadowInputsReady"), v8::Boolean::New(isolate, game.shadowInputsReady_)).Check();
    info.GetReturnValue().Set(record);
}

// `tn.pipelineCounts()`: the engine's own pipeline cache now, for core's warm-up report. renderInfo has the last
// drawn frame's count, and a warm-up runs while no frame is drawn.
void V8Game::pipelineCounts(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    if (!game.renderer_) return;
    game.idleRenderer();
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto record = v8::Object::New(isolate);
    const auto put = [&](const char* name, double value) {
        record->Set(ctx, v8str(isolate, name), v8::Number::New(isolate, value)).Check();
    };
    put("pending", double(game.renderer_->pipelinesCompiling()));
    put("creations", double(game.renderer_->pipelines().compiles()));
    put("failures", double(game.renderer_->pipelines().refused()));
    put("uniquePrograms", double(game.renderer_->programCount()));
    info.GetReturnValue().Set(record);
}

// `tn.surfaceSize()`: { width, height } of the drawing buffer. The player owns the window, so a game's
// setSize cannot change it; the facade's getDrawingBufferSize reports this rather than the size it was asked for.
void V8Game::surfaceSize(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    const player::SurfaceSize size = game.renderer_ ? player::SurfaceSize{game.renderer_->width(), game.renderer_->height()}
                                                    : player::configuredSurface();
    auto record = v8::Object::New(isolate);
    record->Set(ctx, v8str(isolate, "width"), v8::Number::New(isolate, size.width)).Check();
    record->Set(ctx, v8str(isolate, "height"), v8::Number::New(isolate, size.height)).Check();
    info.GetReturnValue().Set(record);
}

void V8Game::requestAdapter(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto ctx = info.GetIsolate()->GetCurrentContext();
    auto resolver = v8::Promise::Resolver::New(ctx).ToLocalChecked();
    resolver->Resolve(ctx, game.adapterValue()).Check();
    info.GetReturnValue().Set(resolver->GetPromise());
}

// createImageBitmap's decode: PNG or JPEG bytes through the engine's image decoder (PRD-515) into
// an RGBA8 Texture, rows as stored. `{ texture, width, height }`, or a TN_NATIVE_IMAGE_DECODE refusal.
void V8Game::decodeImage(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    std::vector<uint8_t> bytes;
    if (info.Length() == 1 && info[0]->IsArrayBufferView()) {
        auto view = info[0].As<v8::ArrayBufferView>();
        bytes.resize(view->ByteLength());
        view->CopyContents(bytes.data(), bytes.size());
    } else if (info.Length() == 1 && info[0]->IsArrayBuffer()) {
        auto buffer = info[0].As<v8::ArrayBuffer>();
        const auto* data = static_cast<const uint8_t*>(buffer->Data());
        bytes.assign(data, data + buffer->ByteLength());
    } else {
        isolate->ThrowException(v8::Exception::TypeError(v8str(isolate,
            "TN_NATIVE_IMAGE_DECODE: expected the encoded image as an ArrayBuffer or typed array")));
        return;
    }
#if TN_PLAYER_NATIVE_GLTF
    auto texture = std::make_shared<Texture>();
    if (gltf::imageFormat(bytes.data(), bytes.size()) == gltf::ImageFormat::Unknown ||
        !gltf::decodeImage(bytes.data(), bytes.size(), texture->width(), texture->height(), texture->data())) {
        isolate->ThrowException(v8::Exception::Error(v8str(isolate,
            "TN_NATIVE_IMAGE_DECODE: the bytes are not a PNG, JPEG or WebP this decoder reads, or the image is damaged or larger than 8192")));
        return;
    }
    texture->needsUpdate();
    const uint32_t width = texture->width(), height = texture->height();
    auto record = v8::Object::New(isolate);
    record->Set(ctx, v8str(isolate, "texture"), game.adapter_->wrap(
        tn::abi::shareObject(game.context_, "Texture", std::move(texture)))).Check();
    record->Set(ctx, v8str(isolate, "width"), v8::Number::New(isolate, width)).Check();
    record->Set(ctx, v8str(isolate, "height"), v8::Number::New(isolate, height)).Check();
    info.GetReturnValue().Set(record);
#else
    (void)game; (void)ctx;
    isolate->ThrowException(v8::Exception::Error(v8str(isolate,
        "TN_NATIVE_IMAGE_DECODE: this player was built without the engine image decoder")));
#endif
}

tn::binding::Object* V8Game::engineObject(v8::Local<v8::Value> value, std::string_view cls) {
    tn_handle_t handle{};
    if (!adapter_->unwrap(value, handle)) return nullptr;
    auto* object = tn::abi::objectOf(handle);
    if (object == nullptr) return nullptr;
    // StorageBufferAttribute and StorageInstancedBufferAttribute wrap these two engine classes.
    const bool matches = cls == "BufferAttribute" ? object->cls == "BufferAttribute" || object->cls == "InstancedBufferAttribute"
                         : cls == "Object3D" ? tn::binding::isObject3DClass(object->cls)
                         : cls == "Camera" ? object->cls == "PerspectiveCamera" || object->cls == "OrthographicCamera"
                                           : object->cls == cls;
    return matches ? object : nullptr;
}

// `tn.renderTarget(target, root, camera)`: three's render() while a render target is set (PRD-551),
// drawn at the call (the next statement may sample the target), into the target's own renderer.
void V8Game::renderTarget(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    const auto refuse = [&](const std::string& reason) {
        isolate->ThrowException(v8::Exception::Error(v8str(isolate, reason)));
    };
    if (game.renderer_ == nullptr) return refuse("TN_NATIVE_RENDER_TARGET: the player has no renderer before its first frame");
    // The optional fourth argument defers the draw to the frame that samples the target (an offscreen PassNode); the
    // optional fifth is three's autoClear (false draws over the target's contents); the optional sixth is the layer
    // of an array target the draw writes (three's setRenderTarget(target, layer)).
    const bool shaped = info.Length() == 3 || (info.Length() == 4 && info[3]->IsBoolean()) ||
                        (info.Length() == 5 && info[3]->IsBoolean() && info[4]->IsBoolean()) ||
                        (info.Length() == 6 && info[3]->IsBoolean() && info[4]->IsBoolean() && info[5]->IsUint32());
    auto* target = shaped ? game.engineObject(info[0], "RenderTarget") : nullptr;
    auto* root = shaped ? game.engineObject(info[1], "Object3D") : nullptr;
    auto* camera = shaped ? game.engineObject(info[2], "Camera") : nullptr;
    if (target == nullptr || root == nullptr || camera == nullptr)
        return refuse("TN_NATIVE_RENDER_TARGET: expected a RenderTarget, an Object3D and a camera");
    game.idleRenderer();
    game.flushCompute();  // a material in the target may read what a queued kernel writes
    // three's WebGPURenderer clears a target to its clear colour (setClearColor), black and opaque by default.
    const auto refused = renderToTarget(*game.renderer_, *static_cast<RenderTarget*>(target->ptr.get()),
                                        *static_cast<Object3D*>(root->ptr.get()), *static_cast<Camera*>(camera->ptr.get()),
                                        game.clear_, game.shadowMap_, info.Length() >= 4 && info[3]->BooleanValue(isolate),
                                        true, info.Length() < 5 || info[4]->BooleanValue(isolate),
                                        info.Length() == 6 ? info[5].As<v8::Uint32>()->Value() : 0u);
    if (!refused.empty()) refuse(refused.front());
}

// `tn.clearTarget(target, color, depth)`: three's renderer.clear() while a render target is set, to the clear colour.
void V8Game::clearTarget(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    if (game.renderer_ == nullptr) return;  // nothing drew into any target before the first frame
    auto* target = info.Length() == 3 && info[1]->IsBoolean() && info[2]->IsBoolean()
                       ? game.engineObject(info[0], "RenderTarget") : nullptr;
    if (target == nullptr) {
        isolate->ThrowException(v8::Exception::Error(v8str(isolate, "TN_NATIVE_CLEAR_TARGET: expected a RenderTarget and two booleans")));
        return;
    }
    game.idleRenderer();
    clearRenderTarget(*game.renderer_, *static_cast<RenderTarget*>(target->ptr.get()), game.clear_,
                      info[1]->BooleanValue(isolate), info[2]->BooleanValue(isolate));
}

void V8Game::textureOp(std::function<void(Renderer&)> op) {
    if (renderer_ == nullptr) return pendingTextureOps_.push_back(std::move(op));
    idleRenderer();
    flushCompute();  // a copy may read what a queued kernel writes
    try {
        op(*renderer_);
    } catch (const std::exception& error) {
        // A queued op has no caller left to throw to: it names itself here, and the game draws on.
        std::fprintf(stderr, "TN_NATIVE_TEXTURE_COPY: %s\n", error.what());
    }
}

// `tn.initTexture(texture, texelsOnGpu)`: three's renderer.initTexture (as tnw_web_init_texture). `texelsOnGpu` is three's
// `source.dataReady = false`: nothing is uploaded and the CPU texels are dropped, because copyTextureToTexture writes them.
void V8Game::initTexture(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    const auto texture = info.Length() == 2 && info[1]->IsBoolean() ? game.textureArgument(info[0]) : nullptr;
    if (texture == nullptr) {
        isolate->ThrowException(v8::Exception::TypeError(v8str(isolate, "TN_NATIVE_INIT_TEXTURE: expected a texture and a boolean")));
        return;
    }
    const bool texelsOnGpu = info[1]->BooleanValue(isolate);
    texture->dataReady() = !texelsOnGpu;
    game.textureOp([texture, texelsOnGpu](Renderer& renderer) {
        renderer.initTexture(*texture);
        if (texelsOnGpu) std::vector<uint8_t>().swap(texture->data());
    });
}

// `tn.copyTexture(source, destination, sx, sy, sz, w, h, d, dx, dy, dz, srcLevel, dstLevel)`: three's
// renderer.copyTextureToTexture (as tnw_web_copy_texture); a negative `w` takes the source's image size.
void V8Game::copyTexture(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    const auto refuse = [&](const char* reason) { isolate->ThrowException(v8::Exception::TypeError(v8str(isolate, reason))); };
    const auto source = info.Length() == 13 ? game.textureArgument(info[0]) : nullptr;
    const auto destination = info.Length() == 13 ? game.textureArgument(info[1]) : nullptr;
    if (source == nullptr || destination == nullptr) return refuse("TN_NATIVE_COPY_TEXTURE: expected two textures and 11 numbers");
    std::array<int32_t, 11> n{};
    for (int i = 0; i < 11; ++i) {
        if (!info[i + 2]->IsNumber()) return refuse("TN_NATIVE_COPY_TEXTURE: expected two textures and 11 numbers");
        n[i] = info[i + 2]->Int32Value(isolate->GetCurrentContext()).FromMaybe(0);
    }
    const auto [sx, sy, sz, w, h, d, dx, dy, dz, srcLevel, dstLevel] = n;
    if (std::min({sx, sy, sz, dx, dy, dz, srcLevel, dstLevel, d}) < 0 || (w >= 0 && h < 0))
        return refuse("TN_NATIVE_COPY_TEXTURE: negative origin, level or extent");
    Renderer::TextureCopy copy;
    copy.srcX = uint32_t(sx); copy.srcY = uint32_t(sy); copy.srcZ = uint32_t(sz);
    copy.width = w < 0 ? 0 : uint32_t(w); copy.height = w < 0 ? 0 : uint32_t(h); copy.depth = uint32_t(d);
    copy.dstX = uint32_t(dx); copy.dstY = uint32_t(dy); copy.dstZ = uint32_t(dz);
    copy.srcLevel = uint32_t(srcLevel); copy.dstLevel = uint32_t(dstLevel);
    game.textureOp([source, destination, copy](Renderer& renderer) { renderer.copyTextureToTexture(*source, *destination, copy); });
}

std::shared_ptr<Texture> V8Game::textureArgument(v8::Local<v8::Value> value) {
    tn_handle_t handle{};
    auto* object = adapter_->unwrap(value, handle) ? tn::abi::objectOf(handle) : nullptr;
    if (object == nullptr || !tn::binding::isGpuTextureClass(object->cls))
        return nullptr;
    return std::static_pointer_cast<Texture>(object->ptr);
}

// `tn.hasRenderer()`: whether the player has opened its renderer. The game's startup runs before it,
// so a render() then only publishes the scene, and a draw into a render target has nothing to draw with.
void V8Game::hasRenderer(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    info.GetReturnValue().Set(game.renderer_ != nullptr);
}

void V8Game::settleRead(v8::Global<v8::Promise::Resolver>& pending, GpuStatus status, const std::vector<uint8_t>& bytes, bool asBuffer) {
    // The GPU event drain calls this outside every frame callback, and settling the promise runs
    // the game's continuation: with the isolate not entered, a hot loop there crashes V8 on a
    // null current isolate the first time it asks for on-stack replacement.
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    auto context = js_.Get(isolate_);
    v8::Context::Scope contextScope(context);
    auto settle = pending.Get(isolate_);
    if (status != GpuStatus::Ok) {
        settle->Reject(context, v8::Exception::Error(v8str(isolate_, asBuffer ? "TN_NATIVE_READ_STORAGE: the read failed"
                                                                              : "TN_NATIVE_READ_TARGET: the read failed"))).Check();
        return;
    }
    auto buffer = v8::ArrayBuffer::New(isolate_, bytes.size());
    std::memcpy(buffer->Data(), bytes.data(), bytes.size());
    if (asBuffer) settle->Resolve(context, buffer).Check();
    else settle->Resolve(context, v8::Uint8Array::New(buffer, 0, bytes.size())).Check();
}

void V8Game::flushCompute() {
    if (computeQueue_.empty() || renderer_ == nullptr) return;
    idleRenderer(false);  // each mid-frame caller has already reached the barrier as a touch
    computeQueue_.flush(*renderer_, [](const std::string& reason) { std::fprintf(stderr, "%s\n", reason.c_str()); });
}

// `tn.compute(node)` / `tn.compute([node, ...])`: three's renderer.compute, queued in call order and
// run before the frame's passes. A node the engine cannot lower refuses here, by name.
void V8Game::compute(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    try {
        std::vector<shader::graph::Node> nodes;
        const auto add = [&](v8::Local<v8::Value> value) {
            shader::graph::Node node;
            if (!game.adapter_->tsl().unwrap(value, node))
                throw std::runtime_error("TN_COMPUTE_NODE: renderer.compute takes the node Fn(() => { ... })().compute(count) makes");
            nodes.push_back(std::move(node));
        };
        if (info.Length() == 1 && info[0]->IsArray()) {
            auto list = info[0].As<v8::Array>();
            for (uint32_t i = 0; i < list->Length(); ++i) add(list->Get(ctx, i).ToLocalChecked());
        } else if (info.Length() == 1) {
            add(info[0]);
        } else {
            throw std::runtime_error("TN_COMPUTE_NODE: renderer.compute takes one compute node or an array of them");
        }
        for (const auto& node : nodes) game.computeQueue_.dispatch(node);
    } catch (const std::exception& error) {
        isolate->ThrowException(v8::Exception::Error(v8str(isolate, error.what())));
    }
}

// `tn.readStorage(attribute)`: a Promise of the attribute's GPU buffer as an ArrayBuffer, copied after
// every kernel queued before this call.
void V8Game::readStorage(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto resolver = v8::Promise::Resolver::New(ctx).ToLocalChecked();
    info.GetReturnValue().Set(resolver->GetPromise());
    auto* attribute = info.Length() == 1 ? game.engineObject(info[0], "BufferAttribute") : nullptr;
    if (attribute == nullptr) {
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, "TN_NATIVE_READ_STORAGE: expected the BufferAttribute of a storage buffer"))).Check();
        return;
    }
    auto pending = std::make_shared<v8::Global<v8::Promise::Resolver>>(isolate, resolver);
    ++game.pendingStorage;
    game.computeQueue_.readback(std::static_pointer_cast<BufferAttribute>(attribute->ptr),
        [&game, pending](GpuStatus status, std::vector<uint8_t> bytes) { --game.pendingStorage; game.settleRead(*pending, status, bytes, true); });
}

// `tn.deleteStorage(attribute)`: drops the attribute's GPU copy once the kernels queued so far have run.
void V8Game::deleteStorage(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* attribute = info.Length() == 1 ? game.engineObject(info[0], "BufferAttribute") : nullptr;
    if (attribute == nullptr) {
        info.GetIsolate()->ThrowException(v8::Exception::TypeError(v8str(info.GetIsolate(),
            "TN_NATIVE_DELETE_ATTRIBUTE: expected a BufferAttribute")));
        return;
    }
    game.computeQueue_.release(std::static_pointer_cast<BufferAttribute>(attribute->ptr));
}

// `tn.readFrame()`: a Promise of the last frame the player drew, RGBA8 rows (top row first) as a Uint8Array,
// post chain included. three has no such call: its render() into a render target carries a pipeline's output
// there, which this player's post pass does not, so a probe of a post frame reads the frame itself.
void V8Game::readFrame(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto resolver = v8::Promise::Resolver::New(ctx).ToLocalChecked();
    info.GetReturnValue().Set(resolver->GetPromise());
    if (game.renderer_ == nullptr) {
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, "TN_NATIVE_READ_FRAME: the player has no renderer before its first frame"))).Check();
        return;
    }
    auto pending = std::make_shared<v8::Global<v8::Promise::Resolver>>(isolate, resolver);
    game.idleRenderer();
    const GpuStatus started = game.renderer_->readPixels([&game, pending](GpuStatus status, std::vector<uint8_t> bytes) {
        game.settleRead(*pending, status, bytes);
    });
    if (started != GpuStatus::Ok)
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, "TN_NATIVE_READ_FRAME: no frame has been drawn yet"))).Check();
}

// `tn.readTarget(target, x, y, width, height)`: a Promise of the region's RGBA16Float rows (top row
// first) as a Uint8Array, resolved from the player's poll once the GPU copy lands.
void V8Game::readTarget(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto resolver = v8::Promise::Resolver::New(ctx).ToLocalChecked();
    info.GetReturnValue().Set(resolver->GetPromise());
    const auto reject = [&](const std::string& reason) {
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, reason))).Check();
    };
    auto* target = info.Length() == 5 ? game.engineObject(info[0], "RenderTarget") : nullptr;
    if (target == nullptr) return reject("TN_NATIVE_READ_TARGET: expected a RenderTarget and a region");
    uint32_t region[4];
    for (int i = 0; i < 4; ++i) {
        const double value = info[i + 1]->IsNumber() ? info[i + 1].As<v8::Number>()->Value() : -1;
        if (!(value >= 0) || value > 16384) return reject("TN_NATIVE_READ_TARGET: the region must be whole pixels");
        region[i] = static_cast<uint32_t>(value);
    }
    auto pending = std::make_shared<v8::Global<v8::Promise::Resolver>>(isolate, resolver);
    game.idleRenderer();
    game.flushCompute();
    const GpuStatus started = readRenderTarget(*static_cast<RenderTarget*>(target->ptr.get()), region[0], region[1],
        region[2], region[3], [&game, pending](GpuStatus status, std::vector<uint8_t> bytes) {
            game.settleRead(*pending, status, bytes);
        });
    if (started == GpuStatus::InvalidHandle) reject("TN_NATIVE_READ_TARGET: the target never rendered");
    else if (started != GpuStatus::Ok) reject("TN_NATIVE_READ_TARGET: region outside the target");
}

// One real-scene HDR reflection face, using the probe renderer on the player's device.
void V8Game::captureFace(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto resolver = v8::Promise::Resolver::New(ctx).ToLocalChecked();
    info.GetReturnValue().Set(resolver->GetPromise());
    const auto reject = [&](const std::string& message) {
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, message))).Check();
    };
    auto* root = info.Length() == 6 ? game.engineObject(info[0], "Object3D") : nullptr;
    if (!root || !game.renderer_) return reject("TN_REFLECTION_CAPTURE_SCENE");
    double values[5];
    for (int i = 0; i < 5; ++i) {
        if (!info[i + 1]->IsNumber()) return reject("TN_REFLECTION_CAPTURE_INPUT");
        values[i] = info[i + 1].As<v8::Number>()->Value();
        if (!std::isfinite(values[i])) return reject("TN_REFLECTION_CAPTURE_INPUT");
    }
    if (values[3] < 1 || values[3] > 1024 || std::floor(values[3]) != values[3] ||
        values[4] < 0 || values[4] >= 6 || std::floor(values[4]) != values[4])
        return reject("TN_REFLECTION_CAPTURE_INPUT");
    auto pending = std::make_shared<v8::Global<v8::Promise::Resolver>>(isolate, resolver);
    game.idleRenderer();
    game.flushCompute();
    try {
        const auto started = probes::captureFace(*game.renderer_, *static_cast<Object3D*>(root->ptr.get()),
            Vector3{values[0], values[1], values[2]}, uint32_t(values[3]), uint32_t(values[4]), 0.01, 2000,
            [&game, pending](GpuStatus status, std::vector<float> rgb) {
                std::vector<uint8_t> bytes(rgb.size() * sizeof(float));
                std::memcpy(bytes.data(), rgb.data(), bytes.size());
                game.settleRead(*pending, status, bytes);
            });
        if (started == GpuStatus::Pending) resolver->Resolve(ctx, v8::Null(isolate)).Check();
        else if (started != GpuStatus::Ok) reject("TN_REFLECTION_CAPTURE_FACE");
    } catch (const std::exception& error) { reject(error.what()); }
}

// The scene walk stays on the isolate's thread; only owned pipeline descriptors reach workers.
void V8Game::compileAsync(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto ctx = isolate->GetCurrentContext();
    auto resolver = v8::Promise::Resolver::New(ctx).ToLocalChecked();
    info.GetReturnValue().Set(resolver->GetPromise());
    if (!game.hasGpu_) {
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, "TN_NATIVE_COMPILE: --check-game has no GPU; pipeline compilation requires a renderer"))).Check();
        return;
    }
    auto* root = info.Length() > 0 ? game.engineObject(info[0], "Object3D") : nullptr;
    const bool hasCamera = info.Length() > 1 && !info[1]->IsUndefined();
    const bool hasScene = info.Length() > 2 && !info[2]->IsNullOrUndefined();
    auto* camera = hasCamera ? game.engineObject(info[1], "Camera") : nullptr;
    auto* scene = hasScene ? game.engineObject(info[2], "Object3D") : nullptr;
    if (!root || (hasCamera && !camera) || (hasScene && !scene)) {
        resolver->Reject(ctx, v8::Exception::Error(v8str(isolate, "TN_NATIVE_COMPILE: root, camera or target scene invalid"))).Check();
        return;
    }
    game.compilations_.push_back({root->ptr, camera ? camera->ptr : std::make_shared<Camera>(),
        scene ? scene->ptr : nullptr, game.output_, game.shadowMap_, game.shadowMapType_, game.samples_,
        v8::Global<v8::Promise::Resolver>(isolate, resolver), std::nullopt});
    game.pollCompilations();
}

// `tn.prepareEnvironment(scene, camera)`: one step of the PMREM bake that render() gates every frame
// on, drawn or not, so startup warm-up can wait for it as three's PMREM preparer does on the web.
// True once every environment the scene samples is baked; false while it bakes or before the renderer opens.
void V8Game::prepareEnvironment(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    if (!game.hasGpu_) { info.GetReturnValue().Set(true); return; }  // --check-game: nothing will be drawn
    if (!game.renderer_) { info.GetReturnValue().Set(false); return; }
    auto* scene = info.Length() > 0 ? game.engineObject(info[0], "Object3D") : nullptr;
    auto* camera = info.Length() > 1 ? game.engineObject(info[1], "Camera") : nullptr;
    if (!scene || !camera) {
        isolate->ThrowException(v8::Exception::TypeError(v8str(isolate, "TN_NATIVE_ENVIRONMENT: scene or camera invalid")));
        return;
    }
    try {
        game.idleRenderer();
        game.renderer_->poll();  // the bake advances only after its previous submission completes
        RenderDatabase database;
        database.shadowMapEnabled = game.shadowMap_;
        database.shadowMapType = game.shadowMapType_;
        info.GetReturnValue().Set(database.prepareEnvironments(*game.renderer_, *static_cast<Object3D*>(scene->ptr.get()),
            *static_cast<Camera*>(camera->ptr.get())));
        // The bake skips or approximates what it cannot draw: named, never dropped.
        printDatabaseDiagnostics(database);
    } catch (const std::exception& error) {
        isolate->ThrowException(v8::Exception::Error(v8str(isolate, error.what())));
    }
}

// `tn.renderOverlay(scene, camera, worldDrawn)`: three's overlay render (core's canvas layer: a loading screen, a
// canvas HUD) for this frame. The loop draws it over the world frame with Renderer::overlayRenderer, with no post and
// no temporal step: published as tn.scene, it replaced the world frame and moved the world's temporal history and
// metered exposure. `worldDrawn` false is a held loader frame: the overlay is drawn alone, over no new world frame.
void V8Game::renderOverlay(const v8::FunctionCallbackInfo<v8::Value>& info) {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    auto* isolate = info.GetIsolate();
    auto* scene = info.Length() > 0 ? game.engineObject(info[0], "Object3D") : nullptr;
    auto* camera = info.Length() > 1 ? game.engineObject(info[1], "Camera") : nullptr;
    if (!scene || !camera) {
        isolate->ThrowException(v8::Exception::TypeError(v8str(isolate, "TN_NATIVE_OVERLAY: scene or camera invalid")));
        return;
    }
    game.overlaySceneHold_ = scene->ptr;
    game.overlayCameraHold_ = camera->ptr;
    game.overlayAlone_ = info.Length() > 2 && info[2]->IsFalse();
}

void V8Game::pollCompilations() {
    if (!renderer_ || compilations_.empty()) return;  // boot can call before the device is initialized
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    auto ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    // Promises settle after the list is final: V8 runs a continuation as the resolving call returns, and a
    // continuation that calls compileAsync again grows (and moves) the list under a live iterator.
    struct Settled {
        v8::Global<v8::Promise::Resolver> resolver;
        std::optional<std::string> error;
    };
    std::vector<Settled> settled;
    for (auto it = compilations_.begin(); it != compilations_.end();) {
        std::optional<std::string> error;
        try {
            if (!it->pipelines) {
                idleRenderer();  // this step alone uses the renderer, the later polls ask each pipeline
                renderer_->setOutput(it->output);
                renderer_->setSampleCount(it->samples);
                outputChanged_ = true;  // the next frame reapplies the game's current settings
                RenderDatabase database;
                database.shadowMapEnabled = it->shadows;
                database.shadowMapType = it->shadowType;
                it->pipelines = database.compileAsync(*renderer_, *static_cast<Object3D*>(it->root.get()),
                    *static_cast<Camera*>(it->camera.get()), static_cast<Object3D*>(it->scene.get()));
                printDatabaseDiagnostics(database);
            }
            bool pending = false;
            for (const auto& pipeline : *it->pipelines) {
                if (!pipeline->ready()) pending = true;
                else if (!pipeline->get()) throw std::runtime_error("TN_NATIVE_PIPELINE_REFUSED: async creation returned null");
            }
            if (pending) { ++it; continue; }
        } catch (const std::exception& failure) {
            error = failure.what();
        }
        settled.push_back({std::move(it->resolver), std::move(error)});
        it = compilations_.erase(it);
    }
    for (Settled& done : settled) {
        const auto resolver = done.resolver.Get(isolate_);
        if (done.error) resolver->Reject(ctx, v8::Exception::Error(v8str(isolate_, *done.error))).Check();
        else resolver->Resolve(ctx, v8::Undefined(isolate_)).Check();
    }
}

void V8Game::setPost(const v8::FunctionCallbackInfo<v8::Value>& info) {
    try {
    auto& game = *static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
    shader::graph::Node graph;
    const auto apply = [&](shader::graph::Node value) {
        if (value == game.post_) return;  // RenderPipeline.render() hands the same graph every frame
        game.idleRenderer();
        if (game.renderer_) {
            if (game.outputChanged_) game.renderer_->setOutput(game.output_);
            game.outputChanged_ = false;
            game.renderer_->setPostGraph(value);
        }
        game.post_ = std::move(value);
    };
    if (info.Length() == 1 && info[0]->IsNull()) { apply({}); return; }
    if (info.Length() == 1 && game.adapter_->tsl().unwrap(info[0], graph)) { apply(graph); return; }
    if (info.Length() == 1 && info[0]->IsString()) {
        v8::String::Utf8Value source(info.GetIsolate(), info[0]);
        std::vector<std::string> errors;
        auto imported = shader::graph::importSerialized(std::string_view(*source, source.length()), errors);
        if (errors.empty() && imported) { apply(imported); return; }
        std::string reason = "TN_NATIVE_POST_INVALID";
        for (const auto& error : errors) reason += ": " + error;
        info.GetIsolate()->ThrowException(v8::Exception::Error(v8str(info.GetIsolate(), reason)));
        return;
    }
    info.GetIsolate()->ThrowException(v8::Exception::TypeError(v8str(info.GetIsolate(),
        "TN_NATIVE_POST_INVALID: expected a native TSL node or exported post graph")));
    } catch (const std::exception& error) {
        info.GetIsolate()->ThrowException(v8::Exception::Error(v8str(info.GetIsolate(),
            std::string("TN_NATIVE_POST_REFUSED: ") + error.what())));
    }
}

void V8Game::initialize(Renderer& renderer) {
    renderer_ = &renderer;
    if (presentationHeld_) renderer.deferUncompiledDraws(true);
    renderer.setPresentationRevealed(!presentationHeld_);
    if (gpuTimerWanted_) renderer.setGpuTimer(true);
    renderer.drawsCanvas();
    renderer.setOutput(output_);
    outputChanged_ = false;
    if (post_) renderer.setPostGraph(post_);
    pollCompilations();
    // Texture copies the game's startup queued (prd493's terrain splat stacks its layers in load()).
    for (auto& op : std::exchange(pendingTextureOps_, {})) textureOp(std::move(op));
    if (!rendererReady_.IsEmpty()) {
        v8::Isolate::Scope isolateScope(isolate_);
        v8::HandleScope scope(isolate_);
        auto context = js_.Get(isolate_);
        v8::Context::Scope contextScope(context);
        auto ready = rendererReady_.Get(isolate_);
        rendererReady_.Reset();
        ready->Resolve(context, v8::Undefined(isolate_)).Check();
        isolate_->PerformMicrotaskCheckpoint();
    }
}

bool V8Game::observe(const std::string& method, const json::Value* argument, json::Value& result, std::string& error) {
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    auto ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    v8::TryCatch caught(isolate_);
    const auto fail = [&](const std::string& reason) { error = "TN_INSPECT_GAME_BRIDGE: " + reason; return false; };
    v8::Local<v8::Value> bridge;
    if (!ctx->Global()->Get(ctx, v8str(isolate_, "__THREENATIVE_PLAYTEST_BRIDGE__")).ToLocal(&bridge))
        return fail("cannot read installed bridge");
    if (bridge->IsUndefined()) return false;
    if (!bridge->IsObject()) return fail("installed bridge must be an object");
    v8::Local<v8::Value> fn, input, output;
    const std::string key = method + "\n" + (argument ? json::stringify(*argument) : "");
    if (!settling_.IsEmpty()) {
        if (key != settlingKey_) return fail(method + " asked while " + settlingKey_.substr(0, settlingKey_.find('\n')) + " is settling");
        output = settling_.Get(isolate_);
        settling_.Reset();
        settlingKey_.clear();
    } else {
        if (!bridge.As<v8::Object>()->Get(ctx, v8str(isolate_, method)).ToLocal(&fn) || !fn->IsFunction())
            return fail("missing method " + method);
        if (!v8::JSON::Parse(ctx, v8str(isolate_, argument ? json::stringify(*argument) : method == "sample" ? "{}" : "null")).ToLocal(&input))
            return fail("invalid request argument");
        if (!fn.As<v8::Function>()->Call(ctx, bridge, argument || method == "sample" ? 1 : 0, &input).ToLocal(&output)) {
            v8::String::Utf8Value message(isolate_, caught.Exception());
            return fail(*message ? *message : "bridge call failed");
        }
    }
    isolate_->PerformMicrotaskCheckpoint();
    if (output->IsPromise()) {
        auto promise = output.As<v8::Promise>();
        // Settles on a later frame (describe() waits for the scene the game enters): ask again then.
        if (promise->State() == v8::Promise::kPending) {
            settling_.Reset(isolate_, promise);
            settlingKey_ = key;
            error = inspect::kStillSettling;
            return false;
        }
        if (promise->State() == v8::Promise::kRejected) {
            v8::String::Utf8Value reason(isolate_, promise->Result());
            return fail(*reason ? *reason : "observation rejected");
        }
        output = promise->Result();
    }
    // A bridge method that answers nothing (applySetup may) reads in a page as no result: null here.
    if (output->IsUndefined()) output = v8::Null(isolate_);
    v8::Local<v8::String> encoded;
    if (!v8::JSON::Stringify(ctx, output).ToLocal(&encoded)) return fail("observation is not JSON");
    v8::String::Utf8Value text(isolate_, encoded);
    json::Error parseError;
    if (!json::parse(std::string_view(*text, text.length()), result, parseError))
        return fail("invalid JSON observation from " + method + ": " + parseError.code + " at byte " +
                    std::to_string(parseError.offset) + " (" + parseError.detail + "): " +
                    std::string(*text, std::min<std::size_t>(text.length(), 120)));
    return true;
}

bool V8Game::start(const std::string& path, std::string& error) {
    const char* configuredAssets = flags::read<flags::NativeAssetPackage>();
    assetPath_ = configuredAssets ? configuredAssets :
        (std::filesystem::path(path).parent_path() / "native/assets.tnpk").string();
    services_ = mystral::js::createV8Engine();
    if (!services_) return error = "TN_PLAYER_V8_SERVICES: no V8 engine", false;
#if TN_JS_PROFILE || TN_ANDROID_JS_PROFILE
    // The desktop runner terminates the player with SIGTERM; V8 must flush on its owning thread.
    if (mystral::js::g_startCpuProfile)
        std::signal(SIGTERM, [](int) { mystral::js::g_cpuProfileStopRequested = 1; });
#endif
    isolate_ = static_cast<v8::Isolate*>(services_->getRawContext());

    const tn_version_info_t own = tn_engine_version();
    tn_diagnostic_t diagnostic{nullptr, 0};
    if (tn_context_create(&context_, &own, &diagnostic) != TN_OK)
        return error = "no engine context", false;

    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    adapter_ = std::make_unique<tn::adapters::v8adapter::Adapter>(isolate_, context_);
    // three's own math as JS (PRD-573 v1.11 step 4a); TN_NATIVE_JS_MATH=0 is the A/B arm with native math.
    if (const char* mathMode = flags::read<flags::NativeJsMath>(); mathMode == nullptr || std::string(mathMode) != "0")
        adapter_->setJsMath(true);
    mystral::js::JSValueGuard global(*services_, services_->getGlobal());
    auto object = static_cast<v8::Persistent<v8::Value>*>(global.get().ptr)->Get(isolate_).As<v8::Object>();
    v8::Local<v8::Context> ctx = object->GetCreationContext().ToLocalChecked();
    js_.Reset(isolate_, ctx);
    v8::Context::Scope contextScope(ctx);
    adapter_->install(ctx, ctx->Global());
    // WebAudio is the legacy host's (SDL output, worker decode); the three audio classes sit on it.
    mystral::audio::initializeAudioBindings(services_.get());
    installDocument(ctx);
    {
        // navigator, created when missing: this player installs no other navigator member, and a game
        // reads pads only through it.
        v8::Local<v8::Object> global = ctx->Global();
        v8::Local<v8::Value> existing;
        v8::Local<v8::Object> navigator;
        if (global->Get(ctx, v8str(isolate_, "navigator")).ToLocal(&existing) && existing->IsObject())
            navigator = existing.As<v8::Object>();
        else
            navigator = v8::Object::New(isolate_);
        navigator->Set(ctx, v8str(isolate_, "getGamepads"),
                       v8::Function::New(ctx, &getGamepadsCallback).ToLocalChecked()).Check();
        // A string, as the legacy host gives (webgpu/bindings.cpp): core's playtest replay record names the
        // runtime by navigator.userAgent, and `undefined` there failed the bridge's JSON check (vfx-gallery).
        navigator->Set(ctx, v8str(isolate_, "userAgent"), v8str(isolate_, "ThreeNative engine player (V8)")).Check();
        global->Set(ctx, v8str(isolate_, "navigator"), navigator).Check();
    }
#if TN_PLAYER_NATIVE_PHYSICS
    if (!mystral::physics::initializeNativePhysicsBindings(services_.get()))
        return error = "TN_NATIVE_PHYSICS_MISSING: resident installation failed", false;
#endif

    installWindowInput();
    v8::Local<v8::External> held = v8::External::New(isolate_, &held_);
    ctx->Global()
        ->Set(ctx, v8str(isolate_, "__tnHeldCodes"),
              v8::Function::New(ctx, &heldCodesCallback, v8::External::New(isolate_, &heldCodes_)).ToLocalChecked())
        .Check();
    ctx->Global()
        ->Set(ctx, v8str(isolate_, "__tnIsDown"), v8::Function::New(ctx, &isDownCallback, held).ToLocalChecked())
        .Check();
    for (const auto& [name, callback] : {std::pair{"__tnUiPost", &uiPostCallback},
                                         std::pair{"__tnUiOverlayAttached", &uiAttachedCallback},
                                         std::pair{"__tnUiCompositeMs", &uiCompositeMsCallback},
                                         std::pair{"__tnPointerCapture", &pointerCaptureCallback}})
        ctx->Global()->Set(ctx, v8str(isolate_, name), v8::Function::New(ctx, callback).ToLocalChecked()).Check();

    ctx->Global()->Set(ctx, v8str(isolate_, "__tnWallMs"), v8::Function::New(ctx,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) { info.GetReturnValue().Set(player::wallMs()); }).ToLocalChecked()).Check();
    // The bench's phase clock: thread CPU ms, the clock presentCpuMs uses; the legacy host installs the same name.
    ctx->Global()->Set(ctx, v8str(isolate_, "__tnThreadCpuMs"), v8::Function::New(ctx,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) { info.GetReturnValue().Set(player::threadCpuMs()); }).ToLocalChecked()).Check();
    if (const char* debug = flags::read<flags::Debug>();
        tn::engine::waste::debugFlagEnabled(debug)) {
        tn::engine::waste::setDebugEnabled(true);
        adapter_->enableGcTelemetry();
        ctx->Global()->Set(ctx, v8str(isolate_, "__THREENATIVE_DEBUG__"), v8::True(isolate_)).Check();
    }
    ctx->Global()->Set(ctx, v8str(isolate_, "__tnFrameWork"), v8::Function::New(ctx,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) {
            const double ms = info.Length() > 0 && info[0]->IsNumber() ? info[0].As<v8::Number>()->Value() : 0;
            info.GetReturnValue().Set(v8str(info.GetIsolate(), tn::engine::frameWork().report(ms)));
        }).ToLocalChecked()).Check();
    ctx->Global()->Set(ctx, v8str(isolate_, "__tnEngineCounters"), v8::Function::New(ctx,
        [](const v8::FunctionCallbackInfo<v8::Value>& info) {
            auto* isolate = info.GetIsolate();
            auto context = isolate->GetCurrentContext();
            auto result = v8::Object::New(isolate);
            auto& w = tn::engine::waste::counters();
            const auto put = [&](const char* name, const std::atomic<uint64_t>& value) {
                result->Set(context, v8str(isolate, name), v8::Number::New(isolate, double(value.load(std::memory_order_relaxed)))).Check();
            };
            put("contentClassOf", w.contentClassCalls);
            put("contentVersionKeys", w.contentVersionKeys);
            put("classify", w.classifies);
            put("share", w.shareCalls);
            put("shareHits", w.shareHits);
            put("shareMints", w.shareMints);
            put("buffers", w.bufferAllocs);
            put("textures", w.textureAllocs);
            result->Set(context, v8str(isolate, "matrixEvaluations"), v8::Number::New(isolate, double(tn::engine::Object3D::matrixEvaluations()))).Check();
#define TN_COUNTER_VALUE(name) { std::string key = #name; if (key.ends_with("Micros")) { key.replace(key.size() - 6, 6, "Ms"); result->Set(context, v8str(isolate, key), v8::Number::New(isolate, double(w.name.load(std::memory_order_relaxed)) / 1000)).Check(); } else put(#name, w.name); }
            TN_DEBUG_COUNTERS(TN_COUNTER_VALUE)
#undef TN_COUNTER_VALUE
            if (tn::engine::waste::debugEnabled().load(std::memory_order_relaxed)) {
                auto* game = static_cast<V8Game*>(info.Data().As<v8::External>()->Value());
                if (game->adapter_) game->adapter_->enableGcTelemetry();
                put("gcPauses", w.gcPauses);
                put("gcMajorPauses", w.gcMajorPauses);
                put("gcInFramePauses", w.gcInFramePauses);
                put("gcMajorInFramePauses", w.gcMajorInFramePauses);
                result->Set(context, v8str(isolate, "gcPauseMs"),
                    v8::Number::New(isolate, double(w.gcPauseMicros.load(std::memory_order_relaxed)) / 1000)).Check();
            }
            info.GetReturnValue().Set(result);
        }, v8::External::New(isolate_, this)).ToLocalChecked()).Check();
    // TN_PLAYER_CROSSINGS=1: the live per-name crossing counts as JSON, so the bench can diff them per rung.
    // On from here, so a game that never runs a frame (--check-game) and the bundle's own evaluation are counted.
    if (flags::read<flags::PlayerCrossings>() != nullptr) {
        tn::abi::crossingHistogramEnable(true);
        ctx->Global()->Set(ctx, v8str(isolate_, "__tnCrossingHistogram"), v8::Function::New(ctx,
            [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                std::vector<std::pair<std::string, json::Value>> names;
                for (const auto& [name, count] : tn::abi::crossingHistogram()) names.emplace_back(name, json::Value::makeNumber(double(count)));
                info.GetReturnValue().Set(v8str(info.GetIsolate(), json::stringify(json::Value::makeObject(std::move(names)))));
            }).ToLocalChecked()).Check();
    }
    // Core reads TN_FRAME_SPANS from process.env (Perry has one); this host has none, so it sets the
    // flag core's spansRequested() also accepts and both arms emit the same render-window spans.
    if (const char* frameSpans = flags::read<flags::FrameSpans>();
        frameSpans != nullptr && frameSpans[0] != '\0' && std::strcmp(frameSpans, "0") != 0 &&
        std::strcmp(frameSpans, "false") != 0)
        ctx->Global()->Set(ctx, v8str(isolate_, "__tnFrameSpans"), v8::True(isolate_)).Check();
    // TN_ASSET_TRACE=1: core's opt-in per-asset startup trace (PRD-991), the browser's __TN_ASSET_TRACE__.
    if (const char* assetTrace = flags::read<flags::AssetTrace>(); assetTrace != nullptr && std::strcmp(assetTrace, "1") == 0)
        ctx->Global()->Set(ctx, v8str(isolate_, "__TN_ASSET_TRACE__"), v8::True(isolate_)).Check();
    // TN_ENGINE_COST=1 (the desktop playtest driver sets it): core's engine work counters are on for the run, as the
    // browser runner's __THREENATIVE_ENGINE_COST__ turns them on, so an engineCost bound reads the same counters here.
    if (const char* cost = flags::read<flags::EngineCost>(); cost != nullptr && std::strcmp(cost, "1") == 0)
        ctx->Global()->Set(ctx, v8str(isolate_, "__THREENATIVE_ENGINE_COST__"), v8::True(isolate_)).Check();
    if (player::gameSpan(-1, 0) == 1) {
        ctx->Global()->Set(ctx, v8str(isolate_, "__tnGameSpan"), v8::Function::New(ctx,
            [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                auto* isolate = info.GetIsolate();
                if (info.Length() != 2 || !info[0]->IsInt32() || !info[1]->IsInt32()) {
                    isolate->ThrowException(v8::Exception::TypeError(v8str(isolate, "TN_GAME_SPANS_ARGUMENT")));
                    return;
                }
                const double value = player::gameSpan(info[0].As<v8::Int32>()->Value(), info[1].As<v8::Int32>()->Value());
                if (value < 0) isolate->ThrowException(v8::Exception::Error(v8str(isolate, "TN_GAME_SPANS_INVALID")));
                else info.GetReturnValue().Set(value);
            }).ToLocalChecked()).Check();
    }

    std::ifstream file(path);
    if (!file)
        return error = "cannot read " + path, false;
    std::stringstream source;
    source << file.rdbuf();
    const std::string bundleSource = std::move(source).str();

#if !defined(TN_PS4)
    const std::unique_ptr<char, decltype(&SDL_free)> crashDirectory(
        SDL_GetPrefPath("ThreeNative", "CrashBreadcrumbs"), SDL_free);
    const std::string previousCrash = mystral::platform::prepareCrashBreadcrumb(crashDirectory.get(), path);
    mystral::platform::installCrashHandlers();

    constexpr std::string_view productionMarker = "globalThis.__TN_BUILD_ID__ = \"desktop\";";
    const char* telemetry = nullptr;
    const char* doNotTrack = nullptr;
    if (!bundleSource.starts_with(productionMarker) &&
        mystral::platform::readDesktopTelemetryEnvironment(telemetry, doNotTrack)) {
        const auto global = ctx->Global();
        if (!previousCrash.empty())
            global->Set(ctx, v8str(isolate_, "__tnPreviousCrash"), v8str(isolate_, previousCrash)).Check();
        const auto env = v8::Object::New(isolate_);
        env->Set(ctx, v8str(isolate_, "DEV_MODE"), v8str(isolate_, "true")).Check();
        if (telemetry && telemetry[0])
            env->Set(ctx, v8str(isolate_, "TN_TELEMETRY"), v8str(isolate_, telemetry)).Check();
        if (doNotTrack && doNotTrack[0])
            env->Set(ctx, v8str(isolate_, "DO_NOT_TRACK"), v8str(isolate_, doNotTrack)).Check();
        const auto process = global->Get(ctx, v8str(isolate_, "process")).ToLocalChecked().As<v8::Object>();
        process->Set(ctx, v8str(isolate_, "env"), env).Check();
        global->Set(ctx, v8str(isolate_, "__tnPostTelemetry"), v8::Function::New(ctx,
            [](const v8::FunctionCallbackInfo<v8::Value>& info) {
                if (info.Length() != 1 || !info[0]->IsString()) return;
                const auto value = info[0].As<v8::String>();
                if (value->Utf8Length(info.GetIsolate()) > 2048) return;
                const v8::String::Utf8Value body(info.GetIsolate(), value);
                if (!*body || !body.length()) return;
                try { mystral::platform::postDesktopTelemetry(std::string(*body, body.length())); }
                catch (const std::exception&) { /* Delivery is best effort. */ }
            }).ToLocalChecked()).Check();
    }
#endif
    v8::TryCatch tryCatch(isolate_);
    v8::Local<v8::Script> prelude;
    v8::Local<v8::Value> ignored;
    if (!v8::Script::Compile(ctx, v8str(isolate_, kPrelude)).ToLocal(&prelude) || !prelude->Run(ctx).ToLocal(&ignored))
        return error = "host prelude failed", false;
    for (const char* name : kPlayerRuntimeScripts) {
        const auto script = mystral::runtime_scripts::find(name);
        v8::Local<v8::Script> compiled;
        if (script.data == nullptr ||
            !v8::Script::Compile(ctx, v8str(isolate_, std::string(script.data, script.size))).ToLocal(&compiled) ||
            !compiled->Run(ctx).ToLocal(&ignored))
            return error = std::string("host runtime script failed: ") + name, false;
    }
    if (!v8::Script::Compile(ctx, v8str(isolate_, kPlayerRuntimeTail)).ToLocal(&prelude) || !prelude->Run(ctx).ToLocal(&ignored))
        return error = "host runtime tail failed", false;
#if defined(__linux__) && !defined(__ANDROID__)
    // Forward every TN_DEBUG_* switch to core.debugFlag without leaking arbitrary host env vars.
    const auto process = ctx->Global()->Get(ctx, v8str(isolate_, "process")).ToLocalChecked().As<v8::Object>();
    const auto key = v8str(isolate_, "env");
    const auto previous = process->Get(ctx, key).ToLocalChecked();
    const auto env = previous->IsObject() ? previous.As<v8::Object>() : v8::Object::New(isolate_);
    bool anyDebug = false;
    for (char** entry = environ; entry != nullptr && *entry != nullptr; ++entry) {
        if (std::strncmp(*entry, "TN_DEBUG_", 9) != 0) continue;
        const char* eq = std::strchr(*entry, '=');
        if (eq == nullptr) continue;
        const std::string name(*entry, static_cast<size_t>(eq - *entry));
        const char* value = eq + 1;
        if (name == flags::DebugStress.name) value = flags::read<flags::DebugStress>();
        else if (name == flags::DebugMax.name) value = flags::read<flags::DebugMax>();
        if (value != nullptr) env->Set(ctx, v8str(isolate_, name), v8str(isolate_, value)).Check();
        anyDebug = true;
    }
    if (anyDebug && !previous->IsObject()) process->Set(ctx, key, env).Check();
#endif
    // A playtest runner announces itself as on the legacy desktop host, so core's playtest plugin
    // collects the per-frame render samples the runner's performance assertions read.
    if (const char* root = flags::read<flags::PlaytestMailboxRoot>(); root != nullptr && root[0] != '\0')
        ctx->Global()->Set(ctx, v8str(isolate_, "TN_PLAYTEST_ENDPOINT"), v8str(isolate_, "native://desktop-mailbox")).Check();
    const auto host = ctx->Global()->Get(ctx, v8str(isolate_, "tn")).ToLocalChecked().As<v8::Object>();
    auto platform = v8::Object::New(isolate_);
    platform->Set(ctx, v8str(isolate_, "runtime"), v8str(isolate_, "native")).Check();
    // A PS4 is a console: core's isConsole() and isPs4() read these two, so a game swaps keyboard
    // prompts for DualShock ones. The PS4 build is clang on a FreeBSD triple, so it is tested first.
#if defined(TN_PS4)
    const char* os = "ps4";
    const char* formFactor = "console";
#elif defined(_WIN32)
    const char* os = "windows";
    const char* formFactor = "desktop";
#elif defined(__APPLE__)
    const char* os = "macos";
    const char* formFactor = "desktop";
#else
    const char* os = "linux";
    const char* formFactor = "desktop";
#endif
    platform->Set(ctx, v8str(isolate_, "os"), v8str(isolate_, os)).Check();
    platform->Set(ctx, v8str(isolate_, "formFactor"), v8str(isolate_, formFactor)).Check();
    platform->Set(ctx, v8str(isolate_, "maxTouchPoints"), v8::Integer::New(isolate_, 0)).Check();
    host->Set(ctx, v8str(isolate_, "platform"), platform).Check();
    host->Set(ctx, v8str(isolate_, "log"), v8::Function::New(ctx, &logCallback).ToLocalChecked()).Check();
    auto self = v8::External::New(isolate_, this);
    host->Set(ctx, v8str(isolate_, "loadAsset"), v8::Function::New(ctx, &loadAsset, self).ToLocalChecked()).Check();
    // BufferGeometry::changes in place: core-three.mjs keeps `geometry.attributes.x` until any geometry changes.
    static_assert(sizeof(BufferGeometry::changes) == sizeof(uint32_t));
    host->Set(ctx, v8str(isolate_, "geometryChanges"), v8::Uint32Array::New(v8::ArrayBuffer::New(isolate_,
        v8::ArrayBuffer::NewBackingStore(&BufferGeometry::changes, sizeof(uint32_t), [](void*, size_t, void*) {}, nullptr)), 0, 1)).Check();
#if TN_PLAYER_NATIVE_GLTF
    // Only a player with the decoder answers createImageBitmap; without it the facade installs none.
    host->Set(ctx, v8str(isolate_, "decodeImage"), v8::Function::New(ctx, &decodeImage, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "loadGltf"), v8::Function::New(ctx, &loadGltf, self).ToLocalChecked()).Check();
#endif
    host->Set(ctx, v8str(isolate_, "setPostGraph"), v8::Function::New(ctx, &setPost, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "renderTarget"), v8::Function::New(ctx, &renderTarget, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "hasRenderer"), v8::Function::New(ctx, &hasRenderer, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "compileAsync"), v8::Function::New(ctx, &compileAsync, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "prepareEnvironment"), v8::Function::New(ctx, &prepareEnvironment, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "holdPicture"), v8::Function::New(ctx, &holdPicture, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "renderOverlay"), v8::Function::New(ctx, &renderOverlay, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "captureFace"), v8::Function::New(ctx, &captureFace, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "readTarget"), v8::Function::New(ctx, &readTarget, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "clearTarget"), v8::Function::New(ctx, &clearTarget, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "initTexture"), v8::Function::New(ctx, &initTexture, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "copyTexture"), v8::Function::New(ctx, &copyTexture, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "readFrame"), v8::Function::New(ctx, &readFrame, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "compute"), v8::Function::New(ctx, &compute, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "readStorage"), v8::Function::New(ctx, &readStorage, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "deleteStorage"), v8::Function::New(ctx, &deleteStorage, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "waitForRenderer"), v8::Function::New(ctx, &waitForRenderer, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "setRendererState"), v8::Function::New(ctx, &setRendererState, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "requestAdapter"), v8::Function::New(ctx, &requestAdapter, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "stagedDrawFrame"), v8::Function::New(ctx, &stagedDrawFrame, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "renderInfo"), v8::Function::New(ctx, &renderInfo, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "renderPassInfo"), v8::Function::New(ctx, &renderPassInfo, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "setGpuTimer"), v8::Function::New(ctx, &setGpuTimer, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "pipelineCounts"), v8::Function::New(ctx, &pipelineCounts, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "startupFrames"), v8::Function::New(ctx, &startupFrames, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "setPresentationHeld"),
              v8::Function::New(ctx, &setPresentationHeld, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "surfaceSize"), v8::Function::New(ctx, &surfaceSize, self).ToLocalChecked()).Check();
    host->Set(ctx, v8str(isolate_, "presentMode"), v8str(isolate_, player::presentModeName())).Check();
    {
        // PRD-993: the app-private derived-asset store under the platform storage directory, keyed
        // by the game bundle's canonical path; the build identity is the bundle's content hash, so a
        // new bundle never reads an old bundle's generated arrays.
        std::error_code pathError;
        const std::string canonical =
            std::filesystem::weakly_canonical(path, pathError).string();
        derivedAssets_ = std::make_unique<mystral::storage::DerivedAssetStore>(
            mystral::storage::DerivedAssetStore::storageRoot(mystral::storage::LocalStorage::getStorageDirectory(),
                                                    pathError ? path : canonical));
        const std::string buildDigest = mystral::storage::DerivedAssetStore::digestHex(
            mystral::storage::DerivedAssetStore::digest64(
                reinterpret_cast<const uint8_t*>(bundleSource.data()), bundleSource.size()));
        ctx->Global()
            ->Set(ctx, v8str(isolate_, "__TN_ASSET_BUILD_ID__"),
                  v8str(isolate_, "native-" + buildDigest))
            .Check();
        if (const char* memoSetting = flags::read<flags::AssetMemo>();
            memoSetting != nullptr && std::string(memoSetting) == "0")
            ctx->Global()
                ->Set(ctx, v8str(isolate_, "__TN_ASSET_MEMO_BYPASS__"), v8::True(isolate_))
                .Check();
        for (const auto& [name, callback] : {std::pair{"__tnAssetMemoRead", &assetMemoRead},
                                             std::pair{"__tnAssetMemoWrite", &assetMemoWrite},
                                             std::pair{"__tnAssetMemoDelete", &assetMemoDelete}})
            ctx->Global()
                ->Set(ctx, v8str(isolate_, name),
                      v8::Function::New(ctx, callback, self).ToLocalChecked())
                .Check();
    }
    installLocalStorage(ctx, path);
    v8::Local<v8::Script> script;
    v8::ScriptOrigin origin(
#if V8_MAJOR_VERSION < 12
        isolate_,
#endif
        v8str(isolate_, path));
    if (!v8::Script::Compile(ctx, v8str(isolate_, bundleSource), &origin).ToLocal(&script) || !script->Run(ctx).ToLocal(&ignored)) {
        v8::String::Utf8Value message(isolate_, tryCatch.Exception());
        v8::Local<v8::Value> stackValue;
        v8::String::Utf8Value stack(isolate_, tryCatch.StackTrace(ctx).ToLocal(&stackValue) ? stackValue : v8::Local<v8::Value>());
        return error = std::string("the game bundle failed: ") + (*message ? *message : "?") +
                       (*stack && std::string_view(*stack) != std::string_view(*message ? *message : "") ? std::string("\n") + *stack : std::string()),
               false;
    }
    isolate_->PerformMicrotaskCheckpoint();
    const auto failed = [&] {
        v8::Local<v8::Value> startupError;
        if (!host->Get(ctx, v8str(isolate_, "__startupError")).ToLocal(&startupError) || startupError->IsUndefined())
            return false;
        v8::String::Utf8Value message(isolate_, startupError);
        error = std::string("core startup failed: ") + (*message ? *message : "?");
        return true;
    };
    if (failed()) return false;

    v8::Local<v8::Value> tnValue;
    if (!ctx->Global()->Get(ctx, v8str(isolate_, "tn")).ToLocal(&tnValue) || !tnValue->IsObject())
        return error = "the game bundle left no `tn` host object", false;
    v8::Local<v8::Object> tn = tnValue.As<v8::Object>();
    v8::Local<v8::Value> update;
    if (!tn->Get(ctx, v8str(isolate_, "__update")).ToLocal(&update) || !update->IsFunction())
        return error = "the game bundle registered no tn.onUpdate(fn)", false;
    update_.Reset(isolate_, update.As<v8::Function>());
    return view(error) >= 0;
}

int V8Game::view(std::string& error) {
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    v8::Local<v8::Context> ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    v8::Local<v8::Value> tnValue, startupError, sceneValue, cameraValue;
    if (!ctx->Global()->Get(ctx, v8str(isolate_, "tn")).ToLocal(&tnValue) || !tnValue->IsObject())
        return error = "the game bundle left no `tn` host object", -1;
    v8::Local<v8::Object> tn = tnValue.As<v8::Object>();
    // An async boot that fails after start() returned reports through the same field.
    if (tn->Get(ctx, v8str(isolate_, "__startupError")).ToLocal(&startupError) && !startupError->IsUndefined()) {
        v8::String::Utf8Value message(isolate_, startupError);
        return error = std::string("core startup failed: ") + (*message ? *message : "?"), -1;
    }
    if (!tn->Get(ctx, v8str(isolate_, "scene")).ToLocal(&sceneValue) ||
        !tn->Get(ctx, v8str(isolate_, "camera")).ToLocal(&cameraValue))
        return error = "tn.scene or tn.camera could not be read", -1;
    // The bundle's boot holds `__booting` until start() settles: a pass node publishes the scene
    // while start() is still loading, and only a settled start is a booted game.
    v8::Local<v8::Value> booting;
    if (sceneValue->IsNullOrUndefined() || cameraValue->IsNullOrUndefined() ||
        (tn->Get(ctx, v8str(isolate_, "__booting")).ToLocal(&booting) && booting->IsTrue()))
        return 0;
    tn_handle_t handle{};
    tn::binding::Object* scene = adapter_->unwrap(sceneValue, handle) ? tn::abi::objectOf(handle) : nullptr;
    if (scene == nullptr || scene->cls != "Scene")
        return error = "tn.scene is not a Scene", -1;
    tn::binding::Object* camera = adapter_->unwrap(cameraValue, handle) ? tn::abi::objectOf(handle) : nullptr;
    if (camera == nullptr || (camera->cls != "PerspectiveCamera" && camera->cls != "OrthographicCamera"))
        return error = "tn.camera is not a camera", -1;
    sceneHold_ = scene->ptr;
    cameraHold_ = camera->ptr;
    scene_ = static_cast<Scene*>(scene->ptr.get());
    camera_ = camera->cls == "PerspectiveCamera"
                  ? static_cast<Camera*>(static_cast<PerspectiveCamera*>(camera->ptr.get()))
                  : static_cast<Camera*>(static_cast<OrthographicCamera*>(camera->ptr.get()));
    return 1;
}

V8Game::~V8Game() {
    mystral::platform::setKeyboardCallback({});
    mystral::platform::setMouseCallback({});
    mystral::platform::setPointerCallback({});
    mystral::platform::setWheelCallback({});
    if (isolate_ == nullptr)
        return;
#if TN_PLAYER_NATIVE_GLTF
    closing_ = true;  // models still queued are dropped, the one in decode is waited for
    loader_.reset();
#endif
#if TN_JS_PROFILE || TN_ANDROID_JS_PROFILE
    if (mystral::js::g_dumpCpuProfile) mystral::js::g_dumpCpuProfile();
#endif
    {
        v8::Isolate::Scope isolateScope(isolate_);
        v8::HandleScope scope(isolate_);
        // The adapter and the module-level globals die with the isolate; the engine context keeps
        // its own objects until it is released below.
        compilations_.clear();
#if TN_PLAYER_NATIVE_GLTF
        models_.destroy();
#endif
        rendererReady_.Reset();
        update_.Reset();
        js_.Reset();
        mystral::audio::cleanupAudioBindings();
        adapter_.reset();
    }
    if (context_ != nullptr) {
        tn_diagnostic_t diagnostic{nullptr, 0};
        tn_context_destroy(context_, &diagnostic);
        tn_diagnostic_release(&diagnostic);
    }
    services_.reset();
}

// The legacy host's translation puts SDL's keys, mouse and wheel in DOM shape; this queues them for the
// next tick, where core's canvas listeners see them as a page's would. Auto-repeat is dropped: a held
// key is already down.
void V8Game::installWindowInput() {
    using namespace mystral::platform;
    setKeyboardCallback([this](const KeyboardEventData& e) {
        if (e.repeat) return;
        windowInput_.push_back({.type = e.type, .code = e.code, .key = e.key});
    });
    setMouseCallback([this](const MouseEventData& e) {
        windowInput_.push_back({.type = e.type, .x = e.clientX, .y = e.clientY, .movementX = e.movementX,
                                .movementY = e.movementY, .button = e.button, .buttons = e.buttons});
    });
    setPointerCallback([this](const PointerEventData& e) {
        windowInput_.push_back({.type = e.type, .pointerType = e.pointerType, .x = e.clientX, .y = e.clientY,
                                .movementX = e.movementX, .movementY = e.movementY, .button = e.button,
                                .buttons = e.buttons, .pointerId = e.pointerId, .pointer = true});
    });
    setWheelCallback([this](const WheelEventData& e) {
        windowInput_.push_back({.type = e.type, .x = e.clientX, .y = e.clientY, .deltaX = e.deltaX, .deltaY = e.deltaY});
    });
}

void V8Game::deliverWindowInput(v8::Local<v8::Context> ctx) {
    if (windowInput_.empty()) return;
    v8::Local<v8::Value> dispatch;
    const bool ready = ctx->Global()->Get(ctx, v8str(isolate_, "__tnDispatchInput")).ToLocal(&dispatch) && dispatch->IsFunction();
    for (const WindowInput& input : windowInput_) {
        if (input.type == "keydown") {
            held_.insert(input.key);
            held_.insert(input.code);
            heldCodes_.insert(input.code);
        } else if (input.type == "keyup") {
            held_.erase(input.key);
            held_.erase(input.code);
            heldCodes_.erase(input.code);
        }
        if (!ready) continue;
        v8::Local<v8::Object> event = v8::Object::New(isolate_);
        const auto number = [&](const char* name, double value) {
            event->Set(ctx, v8str(isolate_, name), v8::Number::New(isolate_, value)).Check();
        };
        event->Set(ctx, v8str(isolate_, "type"), v8str(isolate_, input.type)).Check();
        if (!input.code.empty()) {
            event->Set(ctx, v8str(isolate_, "code"), v8str(isolate_, input.code)).Check();
            event->Set(ctx, v8str(isolate_, "key"), v8str(isolate_, input.key)).Check();
        }
        number("clientX", input.x);
        number("clientY", input.y);
        number("movementX", input.movementX);
        number("movementY", input.movementY);
        number("deltaX", input.deltaX);
        number("deltaY", input.deltaY);
        number("deltaMode", 0);
        number("button", input.button);
        number("buttons", input.buttons);
        if (input.pointer) {
            number("pointerId", input.pointerId);
            event->Set(ctx, v8str(isolate_, "pointerType"), v8str(isolate_, input.pointerType)).Check();
        }
        v8::TryCatch tryCatch(isolate_);
        v8::Local<v8::Value> argument = event, ignored;
        if (!dispatch.As<v8::Function>()->Call(ctx, ctx->Global(), 1, &argument).ToLocal(&ignored)) {
            v8::String::Utf8Value message(isolate_, tryCatch.Exception());
            std::printf("[Playtest] TN_V8_INPUT_FAILED: %s\n", *message ? *message : "an input listener threw");
        }
    }
    windowInput_.clear();
}

void V8Game::tick(double dt) {
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    v8::Local<v8::Context> ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    if (endpoint_ != nullptr) {
        // The tick boundary: input queued since the last tick is applied to the key set before the
        // game's update reads it, so input injected for tick N is seen by tick N.
        for (const inspect::InputEvent& event : endpoint_->takeInput()) {
            if (event.type == "keydown") {
                held_.insert(event.key);
                held_.insert(event.code);
                heldCodes_.insert(event.code);
            } else if (event.type == "keyup") {
                held_.erase(event.key);
                held_.erase(event.code);
                heldCodes_.erase(event.code);
            }
            // A pointer goes to the UI first, through the legacy host's hit test and gesture latch
            // (PRD-554): a press on a published UI island is the page's, any other is the game's.
            // The runner sends viewport pixels, which are the drawing buffer's; the hit test takes 0..1.
            else if (event.type.rfind("pointer", 0) == 0 || event.type == "wheel") {
                const bool mouse = event.pointerType == "mouse";
                int button = 0;
                if (mouse && event.type != "wheel") {
                    // A DOM button names the changed bit, including the bit removed on release.
                    switch (pointerButtons_ ^ int(event.buttons)) {
                        case 1: button = 0; break;
                        case 2: button = 2; break;
                        case 4: button = 1; break;
                        case 8: button = 3; break;
                        case 16: button = 4; break;
                        default: button = -1; break;
                    }
                    pointerButtons_ = int(event.buttons);
                }
                const bool sized = renderer_ && renderer_->width() > 0 && renderer_->height() > 0;
                if (sized && mystral::platform::uiOverlayAttached()) {
                    const float nx = float(event.x / renderer_->width()), ny = float(event.y / renderer_->height());
                    const bool page = event.type == "wheel"
                        ? mystral::platform::uiOverlayRouteWheel(nx, ny, float(event.deltaX), float(event.deltaY))
                        : mystral::platform::uiOverlayRoutePointer(event.type.c_str(), nx, ny, int(event.buttons),
                                                                   event.pointerId);
                    if (page) continue;
                }
                // Not the page's: the game gets it as a window's pointer does, so a scenario's click, aim
                // and look reach its canvas listeners.
                if (event.type == "wheel") {
                    windowInput_.push_back({.type = "wheel", .x = event.x, .y = event.y,
                                            .deltaX = event.deltaX, .deltaY = event.deltaY});
                    continue;
                }
                const double moveX = mouse && pointerSeen_ ? event.x - pointerX_ : 0;
                const double moveY = mouse && pointerSeen_ ? event.y - pointerY_ : 0;
                if (mouse && event.type != "pointerup" && event.type != "pointercancel") {
                    pointerX_ = event.x;
                    pointerY_ = event.y;
                    pointerSeen_ = true;
                }
                if (event.type == "pointermove" && mouse)
                    windowInput_.push_back({.type = "mousemove", .x = event.x, .y = event.y, .movementX = moveX,
                                            .movementY = moveY, .buttons = int(event.buttons)});
                windowInput_.push_back({.type = event.type, .pointerType = event.pointerType, .x = event.x,
                                        .y = event.y, .movementX = moveX, .movementY = moveY, .button = button,
                                        .buttons = int(event.buttons), .pointerId = event.pointerId, .pointer = true});
            }
        }
    }
    deliverWindowInput(ctx);
    // Finished decodes settle and ended sources fire `onended` before the game's update reads them.
    settleLoads();
    v8::TryCatch tryCatch(isolate_);
    v8::Local<v8::Value> argument = v8::Number::New(isolate_, dt);
    v8::Local<v8::Value> ignored;
    if (!update_.Get(isolate_)->Call(ctx, ctx->Global(), 1, &argument).ToLocal(&ignored)) {
        // The stack (message first) names the game call that threw, not only what it threw.
        v8::Local<v8::Value> stack;
        const bool traced = tryCatch.StackTrace(ctx).ToLocal(&stack) && stack->IsString();
        v8::String::Utf8Value message(isolate_, traced ? stack : tryCatch.Exception());
        std::printf("[Playtest] TN_V8_UPDATE_FAILED: %s\n", *message ? *message : "the update threw");
    }
}

// `tn.onFrame(fn)`: fn(ms) once per presented frame with the frame clock, so the step between two
// frame callbacks is the wall-clock duration of a real frame (CPU frame plus present), not ticks.
void V8Game::presentFrame() {
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    v8::Local<v8::Context> ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    v8::Local<v8::Value> host, frame;
    if (!ctx->Global()->Get(ctx, v8str(isolate_, "tn")).ToLocal(&host) || !host->IsObject() ||
        !host.As<v8::Object>()->Get(ctx, v8str(isolate_, "__frame")).ToLocal(&frame) || !frame->IsFunction())
        return;
    v8::TryCatch tryCatch(isolate_);
    // Decodes settle on the page's event loop, not on simulation ticks: a game held by a runner
    // (no ticks yet) still finishes loading its audio, as Midway's boot does before describe().
    settleLoads();
    // A frame between two ticks gets the input too, as a page's does before each requestAnimationFrame.
    deliverWindowInput(ctx);
    frameStartedAt_ = std::chrono::steady_clock::now();
    v8::Local<v8::Value> argument = v8::Number::New(isolate_, frameClockMs_);
    v8::Local<v8::Value> ignored;
    if (!frame.As<v8::Function>()->Call(ctx, ctx->Global(), 1, &argument).ToLocal(&ignored)) {
        v8::String::Utf8Value message(isolate_, tryCatch.Exception());
        std::printf("[Playtest] TN_V8_FRAME_FAILED: %s\n", *message ? *message : "the frame callback threw");
    }
}

void V8Game::uiFrame() {
    mystral::platform::pumpUiOverlay();
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    v8::Local<v8::Context> ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    std::string frame;
    while (mystral::platform::takeUiMessage(frame)) {
        if (mystral::platform::applyUiHitRegionsFrame(frame) || mystral::platform::applyUiFullscreenFrame(frame)) continue;
        v8::Local<v8::Value> receive;
        if (!ctx->Global()->Get(ctx, v8str(isolate_, "__tnUiGameReceive")).ToLocal(&receive) || !receive->IsFunction()) {
            // Not connected yet: dropping is right and must be visible, or an intent looks like a dead button.
            std::printf("TN_UI_BRIDGE:{\"dropped\":\"no __tnUiGameReceive\"}\n");
            continue;
        }
        v8::TryCatch tryCatch(isolate_);
        v8::Local<v8::Value> argument = v8str(isolate_, frame);
        v8::Local<v8::Value> ignored;
        if (!receive.As<v8::Function>()->Call(ctx, ctx->Global(), 1, &argument).ToLocal(&ignored)) {
            v8::String::Utf8Value message(isolate_, tryCatch.Exception());
            std::printf("[Playtest] TN_UI_RECEIVE_FAILED: %s\n", *message ? *message : "the receiver threw");
        }
    }
}

void V8Game::profileFrame(bool drawn) {
#if TN_JS_PROFILE || TN_ANDROID_JS_PROFILE
    if (!mystral::js::g_startCpuProfile) return;
    static const uint32_t startFrame = [] {
        const char* value = flags::once<flags::JsCpuProfileStartFrame>();
        return value != nullptr ? static_cast<uint32_t>(std::strtoul(value, nullptr, 10)) : 226u;
    }();
    if (drawn && ++profileFrames_ == startFrame) {
        mystral::js::g_startCpuProfile();
        std::printf("TN_PLAYER_CPU_PROFILE_START_FRAME:%llu\n", static_cast<unsigned long long>(profileFrames_));
    }
    if (mystral::js::g_cpuProfileStopRequested && mystral::js::g_dumpCpuProfile) {
        mystral::js::g_dumpCpuProfile();
        std::fflush(stdout);
        std::_Exit(mystral::js::g_cpuProfileFailed ? 1 : 0);
    }
#endif
}

void V8Game::safePoint() {
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    pollCompilations();
    // PRD-986: run V8's foreground tasks (the scavenge job, incremental marking steps and finalization) here,
    // between frames, then the microtasks. Unpumped, V8 collects only when an allocation fails: inside a frame.
    services_->processMicrotasks();
    // The host bindings (physics, audio, canvas) make handles that live until the frame ends: end it here. Kept,
    // each one is a GC root: StressLab held 1.3 million after 100 frames. The pair leaves V8 marked busy.
    services_->clearFrameHandles();
    services_->beginFrame();
    adapter_->collect();
    // Here and not at exit only: a player that is killed keeps what its last frame saved.
    localStorage_.flushIfDirty();
}

json::Value V8Game::resource(const std::string& id, uint64_t tick) const {
    if (id == "state" && scene_ != nullptr) {
        const Object3D* player = scene_->getObjectByName("player");
        if (player != nullptr) {
            const Vector3 at = player->position;
            return json::Value::makeObject({{"playerX", json::Value::makeNumber(at.x)},
                                            {"playerY", json::Value::makeNumber(at.y)},
                                            {"playerZ", json::Value::makeNumber(at.z)},
                                            {"tick", json::Value::makeNumber(double(tick))}});
        }
    }
    return json::Value::makeNull();
}

void V8Game::setVisibility(bool hidden) { tell("__tnSetVisibility", hidden); }

/** Call a global that the host's script installed for a window event; one that is absent is skipped. */
void V8Game::tell(const char* name, bool value) {
    if (isolate_ == nullptr || js_.IsEmpty()) return;
    v8::Isolate::Scope isolateScope(isolate_);
    v8::HandleScope scope(isolate_);
    v8::Local<v8::Context> ctx = js_.Get(isolate_);
    v8::Context::Scope contextScope(ctx);
    v8::Local<v8::Value> set;
    if (!ctx->Global()->Get(ctx, v8str(isolate_, name)).ToLocal(&set) || !set->IsFunction()) return;
    // The shim reports a listener that throws itself; this catches a shim that is missing or broken,
    // which would otherwise drop the window's event without a word.
    v8::TryCatch tryCatch(isolate_);
    v8::Local<v8::Value> argument = v8::Boolean::New(isolate_, value);
    (void)set.As<v8::Function>()->Call(ctx, ctx->Global(), 1, &argument);
    if (tryCatch.HasCaught()) std::cerr << "TN_PLAYER_WINDOW_EVENT: " << name << " threw\n";
}

}  // namespace


int main(int argc, char** argv) {
    // The game's log is a stream tools read live; a pipe would otherwise hold it until exit, and a
    // killed player would lose it. MSVC has no line buffering (`_IOLBF` is full buffering) and
    // rejects a size below 2 with a fail-fast 0xC0000409 before any output (#614), so Windows
    // writes unbuffered.
#if defined(_WIN32)
    std::setvbuf(stdout, nullptr, _IONBF, 0);
#else
    std::setvbuf(stdout, nullptr, _IOLBF, 0);
#endif
    std::string gamePath;
    std::string checkRequest;
    std::string cpuProfilePath;
    bool checkGame = false;
    for (int i = 1; i < argc; ++i) {
        const std::string argument = argv[i];
        if ((argument == "--game" || argument == "--bundle") && i + 1 < argc)
            gamePath = argv[++i];
        else if (argument == "--check-game")
            checkGame = true;
        // The playtest runner sizes the window with the legacy host's flags. The player reads its surface
        // from TN_PLAYER_WIDTH and TN_PLAYER_HEIGHT (run.cpp validates them), and TN_PLAYER_FULLSCREEN (set by --fullscreen or --windowed) picks borderless fullscreen; unset opens windowed.
        else if ((argument == "--width" || argument == "--height") && i + 1 < argc) {
            const char* name = argument == "--width" ? "TN_PLAYER_WIDTH" : "TN_PLAYER_HEIGHT";
#if defined(_WIN32)
            _putenv_s(name, argv[++i]);
#else
            setenv(name, argv[++i], 1);
#endif
        }
        else if (argument == "--fullscreen" || argument == "--windowed") {
            const char* value = argument == "--fullscreen" ? "1" : "0";
#if defined(_WIN32)
            _putenv_s("TN_PLAYER_FULLSCREEN", value);
#else
            setenv("TN_PLAYER_FULLSCREEN", value, 1);
#endif
        }
        else if (argument == "--check-request" && i + 1 < argc)
            checkRequest = argv[++i];
        else if (argument == "--cpu-prof" || argument.rfind("--cpu-prof=", 0) == 0) {
            if (argument == "--cpu-prof") {
                if (i + 1 >= argc)
                    return std::fprintf(stderr, "TN_PLAYER_V8_ARGS: --cpu-prof requires a nonempty file path\n"), 2;
                cpuProfilePath = argv[++i];
            } else {
                cpuProfilePath = argument.substr(std::string("--cpu-prof=").size());
            }
            if (cpuProfilePath.empty() || cpuProfilePath.rfind("--", 0) == 0)
                return std::fprintf(stderr, "TN_PLAYER_V8_ARGS: --cpu-prof requires a nonempty file path\n"), 2;
        }
        else if (argument.rfind("--", 0) != 0)
            gamePath = argument;
        else
            return std::fprintf(stderr, "TN_PLAYER_V8_ARGS: unknown argument %s\n", argument.c_str()), 2;
    }
    // No game named: the packaged one beside the executable (package-engine-desktop.mjs stages `game.js`
    // there), so double-clicking the player starts the game as its launch script would.
    // Not on PS4: SDL_GetBasePath links SDL's sysctl() query, which the OpenOrbis libc lacks
    // (scripts/ps4/shim/sys/sysctl.h), and a console launch always names its game.
#if !defined(TN_PS4)
    if (gamePath.empty()) {
        // SDL answers in UTF-8; a narrow path would read it in the Windows ANSI code page.
        if (const char* base = SDL_GetBasePath()) {
            try {
                const std::filesystem::path beside =
                    std::filesystem::path(reinterpret_cast<const char8_t*>(base)) / "game.js";
                std::error_code error;
                if (std::filesystem::exists(beside, error)) gamePath = beside.string();
            } catch (const std::exception&) {
                // A folder name the narrow path cannot spell: no default, the error below says so.
            }
        }
    }
#endif
    if (gamePath.empty())
        return std::fprintf(stderr, "TN_PLAYER_V8_ARGS: a game bundle path is required\n"), 2;
    // The packaged game's window and priority (`launch.cfg` beside `game.js`, package-engine-desktop.mjs):
    // read here, so a launcher that starts the player directly (the store's) applies the game's config
    // too. Only the window keys, and only where the environment or an argument above set nothing.
    if (std::ifstream settings(std::filesystem::path(gamePath).parent_path() / "launch.cfg"); settings) {
        for (std::string line; std::getline(settings, line);) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            const auto equals = line.find('=');
            if (equals == std::string::npos) continue;
            const std::string key = line.substr(0, equals), value = line.substr(equals + 1);
            struct LaunchKey { const char* name; const char* (*read)(); };
            static constexpr LaunchKey kLaunchKeys[] = {
                {flags::PlayerWidth.name, &flags::read<flags::PlayerWidth>},
                {flags::PlayerHeight.name, &flags::read<flags::PlayerHeight>},
                {flags::PlayerTitle.name, &flags::read<flags::PlayerTitle>},
                {flags::PlayerPriority.name, &flags::read<flags::PlayerPriority>},
                {flags::PlayerGpu.name, &flags::read<flags::PlayerGpu>},
                {flags::PlayerFullscreen.name, &flags::read<flags::PlayerFullscreen>},
                {flags::PlayerMaximized.name, &flags::read<flags::PlayerMaximized>},
                {flags::PlayerResizable.name, &flags::read<flags::PlayerResizable>},
            };
            const auto found = std::find_if(std::begin(kLaunchKeys), std::end(kLaunchKeys),
                                            [&](const LaunchKey& known) { return key == known.name; });
            if (found == std::end(kLaunchKeys)) continue;
            if (const char* set = found->read(); set != nullptr && set[0] != '\0') continue;
#if defined(_WIN32)
            _putenv_s(key.c_str(), value.c_str());
#else
            setenv(key.c_str(), value.c_str(), 1);
#endif
        }
    }
#if defined(__linux__) && !defined(__ANDROID__)
    // A package can carry the GStreamer plugins its page's film and sound need, for a system that has
    // none, in `gstreamer-1.0/` beside `game.js`. The web view's process inherits the path.
    if (const auto plugins = std::filesystem::absolute(std::filesystem::path(gamePath)).parent_path() / "gstreamer-1.0";
        std::filesystem::is_directory(plugins)) {
        tn::engine::flags::addSearchPath("GST_PLUGIN_PATH_1_0", plugins.string(), true);
        // The libraries a system may not have under the same name (libvpx) travel with them.
        tn::engine::flags::addSearchPath("LD_LIBRARY_PATH", plugins.string(), false);
    }
#endif
    if (!checkRequest.empty() && !checkGame)
        return std::fprintf(stderr, "TN_PLAYER_V8_ARGS: --check-request requires --check-game\n"), 2;

#if TN_JS_PROFILE || TN_ANDROID_JS_PROFILE
    mystral::js::g_cpuProfilePath = cpuProfilePath;
#else
    if (!cpuProfilePath.empty())
        return std::fprintf(stderr, "TN_PLAYER_V8_ARGS: --cpu-prof requires a build compiled with TN_JS_PROFILE=ON. Rebuild with -DTN_JS_PROFILE=ON.\n"), 2;
#endif
    const auto finish = [&cpuProfilePath](int status) {
#if TN_JS_PROFILE || TN_ANDROID_JS_PROFILE
        if (!cpuProfilePath.empty() && mystral::js::g_dumpCpuProfile) mystral::js::g_dumpCpuProfile();
        return mystral::js::g_cpuProfileFailed ? 1 : status;
#else
        return status;
#endif
    };

    V8Game game(!checkGame);
    // The adapter's identity, read the way core reads it (a request of its own beside the renderer's):
    // what the game's `adapter.info` and the playtest's adapter class come from. A check has no GPU.
    if (!checkGame) game.setAdapter(player::adapterIdentity());
    std::string error;
    const std::filesystem::path uiRoot = std::filesystem::path(gamePath).parent_path() / "ui";
    std::error_code noUi;
    const bool hasUi = std::filesystem::is_regular_file(uiRoot / "index.html", noUi);
#if defined(TN_PS4)
    // The guest has no environment to set, and the CSS backend is the only UI it links (PRD-784).
    const bool cssUi = true;
#else
    const char* uiRenderer = flags::read<flags::UiRenderer>();
    const bool cssUi = uiRenderer != nullptr && std::string(uiRenderer) == "native-css";
#endif
    // `createCssUiRoot().render(...)` commits while the bundle boots, before the window the CSS UI
    // attaches to exists; held, those first frames reach the document instead of vanishing.
    if (hasUi && cssUi && !checkGame) mystral::platform::holdUiPostsUntilCssAttach();
    if (!game.start(gamePath, error))
        return std::fprintf(stderr, "TN_PLAYER_V8_GAME: %s\n", error.c_str()), 1;

    // Boot the real bundle and validate its native handles without opening a GPU/window.
    // This establishes startup only; a desktop playtest still proves the journey and rendering.
    if (checkGame) {
        // An async boot (audio decodes, timers) publishes its scene ticks later. A check has no frame
        // loop, so it turns fixed ticks in real time itself, for at most two minutes.
        // ponytail: spins between ticks; the engine thread never sleeps (native_engine_no_blocking_waits).
        const auto begin = std::chrono::steady_clock::now();
        int bound = game.scene() != nullptr ? 1 : 0;
        for (uint64_t ticks = 0; bound == 0; bound = game.view(error)) {
            const double elapsed = std::chrono::duration<double>(std::chrono::steady_clock::now() - begin).count();
            if (elapsed > 120) {
                error = "the game published no scene within 120 s";
                bound = -1;
                break;
            }
            if (elapsed * 60 >= double(ticks + 1)) {
                game.tick(1.0 / 60.0);
                ++ticks;
            }
        }
        if (bound < 0)
            return std::fprintf(stderr, "TN_PLAYER_V8_GAME: %s\n", error.c_str()), 1;
        if (!checkRequest.empty()) {
            inspect::Host host;
            host.scene = game.scene(); host.gameRuntime = "v8";
            host.observe = [&game](const std::string& method, const json::Value* argument,
                                  json::Value& result, std::string& error) {
                return game.observe(method, argument, result, error);
            };
            inspect::Endpoint endpoint(host);
            const std::string response = endpoint.handle(checkRequest);
            std::printf("TN_PLAYER_V8_INSPECT_CHECK: %s\n", response.c_str());
            json::Value parsed; json::Error error;
            if (!json::parse(response, parsed, error) || parsed.find("error")) return 1;
        }
        const int status = finish(0);
        if (status != 0) return status;
        return std::printf("TN_PLAYER_V8_GAME_CHECK: engine=native gameRuntime=v8 startup=passed shadowMap=%s:%d\n",
                           game.shadowMapEnabled() ? "on" : "off", game.shadowMapType()), 0;
    }

    player::Game configured;
    configured.name = "game-v8-demo";
    configured.scene = game.scene();
    configured.camera = game.camera();
    configured.gameRuntime = "v8";
    configured.update = [&game](double dt) { game.tick(dt); };
    configured.initialize = [&game](Renderer& renderer) { game.initialize(renderer); };
    configured.beforeRender = [&game](Renderer& renderer, RenderDatabase& database) { game.beforeRender(renderer, database); };
    configured.clear = [&game] { return game.clearColor(); };
    configured.bridgeCalls = [] { return tn::abi::crossings(); };
    configured.worldDrawn = [&game](Renderer& renderer) { game.worldDrawn(renderer); };
    configured.frameComplete = [&game](Renderer& renderer, const std::vector<std::string>&) { game.frameDrawn(renderer); };
    configured.frameWithoutView = [&game] { game.frameWithoutView(); };
    // PRD-906: the window the person hid is the page's visibility, and a game's process.exit ends the run.
    configured.visibility = [&game](bool hidden) { game.setVisibility(hidden); };
    configured.pointerLost = [&game] { game.losePointer(); };
    configured.exitCode = [&game] { return game.quitCode(); };
    configured.overlay = [&game] { return game.overlay(); };
    configured.drawOverlay = [&game](Renderer& renderer) { game.drawOverlay(renderer); };
    configured.setRenderBarrier = [&game](std::function<void(bool)> barrier) { game.setRenderBarrier(std::move(barrier)); };
    // PRD-554: a built UI beside the game bundle (`ui/index.html`, where the packager stages it beside
    // the executable for the legacy host), through the legacy host's overlay seam; TN_UI_RENDERER=
    // native-css picks the CSS backend. The loop reaches it only through these hooks.
    if (hasUi) {
#if defined(__linux__) && !defined(__ANDROID__)
        if (!cssUi) {
            // As the legacy host does (cli/main.cpp): the web view attaches to an X11 surface, so GTK
            // and SDL both take X11 before either starts, even inside a Wayland session.
            SDL_SetHintWithPriority(SDL_HINT_VIDEO_DRIVER, "x11", SDL_HINT_OVERRIDE);
            setenv("GDK_BACKEND", "x11", 1);
            // WebKit's GL video sink shows a solid green film with the NVIDIA driver. The page's process inherits this,
            // and a value of the user stays. Here, because a later setenv would race with other threads.
            if (std::filesystem::exists("/sys/module/nvidia")) setenv("WEBKIT_GST_DISABLE_GL_SINK", "1", 0);
            // 0 keeps WebKit's sandbox on. The page's thread changes the value where the sandbox cannot start.
            setenv("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS", "0", 0);
            // The helper programs of the WPE WebKit that a package carries.
            if (const auto helpers = std::filesystem::absolute(uiRoot).parent_path() / "wpe/libexec"; std::filesystem::is_directory(helpers))
                setenv("WEBKIT_EXEC_PATH", helpers.c_str(), 1);
        }
#endif
        configured.uiAttach = [root = uiRoot.string(), cssUi](SDL_Window* window, const std::vector<uint64_t>& layouts,
                                                                 std::pair<uint32_t, uint32_t> card) {
            mystral::platform::setUiOverlayWindow(window);
            const bool attached = cssUi ? mystral::platform::attachDesktopCssUi(root)
                                        : mystral::platform::attachDesktopUiOverlay(root, layouts, card);
            if (!attached)
                std::printf("TN_UI_LOAD_FAILED: the %s UI in %s could not attach\n", cssUi ? "native-css" : "web",
                            root.c_str());
            return attached;
        };
        configured.uiFrame = [&game] { game.uiFrame(); };
        configured.uiAwait = mystral::platform::awaitUiState;
        configured.uiDraw = [](Renderer& renderer) {
            if (mystral::platform::UiSharedFrame shared; mystral::platform::uiOverlaySharedFrame(shared)) {
                renderer.setSharedOverlay({shared.buffer, shared.memory, shared.modifier, shared.width, shared.height, shared.stride,
                                           shared.offset, shared.fd, shared.fence}, mystral::platform::uiOverlaySharedDone);
                return;
            }
            mystral::platform::UiOverlayFrame ui;
            if (!mystral::platform::uiOverlayFrame(ui)) return;
            std::vector<GpuResources::TextureRect> dirty;
            for (size_t i = 0; i < ui.dirtyCount; ++i)
                dirty.push_back({ui.dirty[i].x, ui.dirty[i].y, ui.dirty[i].width, ui.dirty[i].height});
            renderer.setOverlay(ui.pixels, ui.width, ui.height, ui.counter, ui.stride, !ui.isRgba, std::move(dirty), ui.base);
        };
        configured.uiPointer = [](const char* type, float x, float y, int buttons) {
            // A long turn of the script takes presses but not the page's frames: get its newest hit regions first.
            if (std::strcmp(type, "pointerdown") == 0) mystral::platform::pumpUiOverlay();
            return mystral::platform::uiOverlayAttached() && !mystral::platform::uiOverlayTakesOsPointer() &&
                   mystral::platform::uiOverlayRoutePointer(type, x, y, buttons, 1);
        };
        configured.uiResize = [](int width, int height) { mystral::platform::uiOverlaySetSize(width, height); };
        configured.interruptScript = [&game](std::function<void()>* serve) { game.interrupt(serve); };
        configured.scriptPlace = [&game] { return game.scriptPlace(); };
        configured.uiDetach = [] {
            mystral::platform::detachDesktopUiOverlay();
            mystral::platform::setUiOverlayWindow(nullptr);
        };
    }
    configured.observe = [&game](const std::string& method, const json::Value* argument,
                                 json::Value& result, std::string& error) {
        return game.observe(method, argument, result, error);
    };
    configured.resource = [&game](const std::string& id, uint64_t tick) { return game.resource(id, tick); };
    configured.afterRender = [&game] { game.safePoint(); };
    configured.attach = [&game](inspect::Endpoint& endpoint) { game.attach(endpoint); };
    configured.view = [&game](Object3D*& scene, Camera*& camera, std::string& error) {
        const int bound = game.view(error);
        if (bound > 0) { scene = game.scene(); camera = game.camera(); }
        return bound;
    };
    // TN_PLAYER_CROSSINGS=1: after the run, the bridge crossings by name, most crossed first (the names sum to
    // the total), for finding which names a frame spends them on.
    const bool histogram = flags::read<flags::PlayerCrossings>() != nullptr;
    const int status = player::run(configured);
    if (histogram) {
        std::vector<std::pair<std::string, json::Value>> names;
        for (const auto& [name, count] : tn::abi::crossingHistogram()) names.emplace_back(name, json::Value::makeNumber(double(count)));
        std::printf("TN_PLAYER_CROSSINGS:%s\n", json::stringify(json::Value::makeObject({
            {"total", json::Value::makeNumber(double(tn::abi::crossings()))},
            {"collectVisits", json::Value::makeNumber(double(game.collectVisits()))},
            {"liveWrappers", json::Value::makeNumber(double(game.liveWrappers()))},
            {"liveHandles", json::Value::makeNumber(double(game.liveHandles()))},
            {"names", json::Value::makeObject(std::move(names))}})).c_str());
        std::fflush(stdout);
    }
    return finish(status);
}
