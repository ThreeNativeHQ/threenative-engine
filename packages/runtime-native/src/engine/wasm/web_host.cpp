// PRD-540: the product browser host. `WebGPURenderer` on the Wasm engine
// (packages/three-native/src/browser-renderer.ts) drives it: init on the game's canvas, resize, and
// one presented frame per render() call. Rendering is the same RenderDatabase and Renderer as
// desktop; this file owns only device bring-up and the canvas surface. The test host
// (tests/native-engine/wasm/browser.cpp) keeps its fixed-canvas bench and package proofs.
#include "engine/abi/abi_internal.h"
#include "engine/foundation/frame_work.h"
#include "engine/foundation/waste_counters.h"
#include "engine/foundation/job_pool.h"
#include "engine/renderer/render_database.h"
#include "engine/renderer/frame_gate.h"
#include "engine/abi/binding.h"
#include "engine/renderer/render_target_pass.h"
#include "engine/renderer/post/traa.h"
#include "engine/renderer/probes/capture.h"
#include "engine/renderer/compute.h"
#include "engine/scene/geometry.h"
#include "engine/shader/graph/graph.h"
#include "engine/wasm/web_frame_fields.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
#include <iterator>
#include <deque>
#include <utility>
#include <thread>
#include <span>
#include <mutex>
#include <condition_variable>  // TN_WORKER_ONLY: the glTF loader thread parks on it
#include <atomic>
#include <vector>
#include <map>
#include <set>
#if TN_WEB_GLTF
#include "engine/assets/gltf/loader.h"
#include "engine/foundation/job_pool.h"
#endif

#include <emscripten/emscripten.h>
#include <emscripten/console.h>

#ifdef __EMSCRIPTEN_PTHREADS__
#include <emscripten/threading.h>

// A thread that grows the heap refreshes only its own JS views. The loader thread grows it while the
// main thread draws, and the facade reads the main thread's HEAPU8, so the main thread refreshes its
// views when a load ends and once per frame; one length compare when nothing grew.
EM_JS(void, tn_web_refresh_views, (), {
    if (HEAPU8.length !== wasmMemory.buffer.byteLength) updateMemoryViews();
});
#else
[[maybe_unused]] static void tn_web_refresh_views() {}
#endif

#include <map>
#include <memory>
#include <optional>
#include <string>

using namespace tn::engine;

// The browser copies a decoded ImageBitmap to the GPU itself. The read back into this heap (canvas, getImageData, a copy,
// writeTexture) took 20 to 32 ms of the main thread for one 2048 x 2048 picture; this copy takes 2.
EM_JS_DEPS(tn_web_images, "$WebGPU");
EM_JS(int, tn_web_copy_image, (WGPUQueue queue, WGPUTexture texture, uint32_t id, int flipY, int premultiplyAlpha, uint32_t firstRow, uint32_t rows), {
    const source = Module["tnImages"]?.get(id);
    if (!source || !source.width) return 0;  // a closed bitmap has no size
    // The origin counts from the top of the source, also for a flipped copy.
    WebGPU.getJsObject(queue).copyExternalImageToTexture(
        {source, origin : [ 0, flipY ? source.height - firstRow - rows : firstRow ], flipY : !!flipY},
        {texture : WebGPU.getJsObject(texture), origin : [ 0, firstRow ], premultipliedAlpha : !!premultiplyAlpha}, [ source.width, rows ]);
    return 1;
});

namespace {
// The tnw_* contract with the facade (browser-renderer.ts `WEB_HOST_ABI`). Bump both on every tnw_*
// signature change: web-host-abi.spec.ts pins the signatures per number, and a mismatch fails init.
// 2 = tnw_web_render's overlay argument (39295d1f3).
// 3 = startup compilation. 4 = compilation plus temporal input scale in renderer state.
// 5 = tnw_web_threads (PRD-752). 6 = timestamp sampling in renderer state.
// 7 = tnw_web_prepare_environment: the startup bake presents no surface frame.
// 8 = tnw_web_set_presentation_hold, and the startup's world submission and shadow inputs as frame fields 71, 72.
// 9 = tnw_web_clear_target, and tnw_web_render_target flags (bit 2: autoClear false).
// 10 = tnw_web_init_texture and tnw_web_copy_texture (PRD-762); the 6 the terrain work first took is 8's.
// 11 = tnw_web_read_mrt (a PassNode's custom MRT attachment) and tnw_web_device_limit.
// 12 = tnw_web_load_gltf_begin/done/finish (PRD-860, the loader thread).
// 13 = the merged host: the Strata lane's 12 and 13 (tnw_web_load_gltf returns every scene, tnw_web_device_feature)
// over PRD-860's 12, with tnw_web_load_gltf_finish returning the scenes too.
// 16 = tnw_web_texture_image and tnw_web_gltf_image (a decoded ImageBitmap goes to the GPU without a read back).
// 17 = tnw_web_set_page_in_use: compilations go in parts while a person uses the page.
// 18 = tnw_web_renderer_state takes the texture detail of the player's settings.
// 19 = tnw_web_frame_work: what the engine sent and built, for the freeze report (PRD-459).
constexpr uint32_t kWebHostAbi = 19;

enum WebState : int { Pending = 0, Ready = 1, Failed = 2 };

WebState state = Pending;
bool started = false;
std::string failure;
std::string adapterFacts[3];  // vendor, architecture, description
uint32_t width = 1, height = 1;
WGPUInstance instance = nullptr;
WGPUDevice device = nullptr;
WGPUQueue queue = nullptr;
WGPUSurface surface = nullptr;
WGPUTextureFormat surfaceFormat = WGPUTextureFormat_Undefined;
EventQueue events;
std::unique_ptr<Renderer> renderer;
// PRD-840: the web host's render choices, the ones the web engine drew with before they were values (render_features.h).
RenderDatabase database{RenderFeatures::web()};
RenderDatabase overlayDatabase{RenderFeatures::web()};  // three's overlay render (core's canvas layer), drawn by renderer->overlayRenderer()
// The startup environment bake's own records: preparation runs beside the frame loop and must not overwrite the
// draws the frame database keeps for the frame it plans next.
RenderDatabase environmentDatabase;
Renderer* lastDrawn = nullptr;  // the renderer of the last tnw_web_render: its draws are that call's renderer.info
tn::engine::shader::graph::Node customToneMapping;
tn::engine::shader::graph::Node pendingPost;  // a RenderPipeline set before the device was ready
ComputeQueue computeQueue;  // PRD-620: renderer.compute kernels and storage reads, run in call order
// three's renderer settings the game last set (WebGPURenderer's defaults until it does), applied
// before the next frame, as the V8 player's setRendererState does.
OutputState output{std::nullopt, 1, true};
bool outputChanged = true;
bool postChanged = false;
bool shadowMap = false;
bool timestampTracking = true;
int shadowMapType = 1;  // PCFShadowMap
float renderScale = 1;
double textureDetail = 1;
uint32_t sampleCount = 1;  // three's samples: 1 or 4x MSAA
// The drawn frames whose GPU work is unfinished. Chromium queues submitted frames without bound, so a page
// whose rAF outruns the GPU blocks until the GPU drains and the GPU process is killed (the device is lost:
// "A valid external Instance reference no longer exists"); the gate declines a frame once the GPU is
// really behind (tnw_web_frame field 11, rule in frame_gate.h).
tn::engine::FrameGate frameGate;
// Startup's first real frame (ABI 8). While the facade holds presentation every ordinary render still draws its
// scene, shadow, post and temporal passes but takes no canvas texture, so a startup frame whose inputs are not
// ready yet never reaches the display. `worldSubmissions` is field 71, `shadowInputsReady` field 72 (its shadow atlases
// walked and no pipeline still compiling, so no draw was skipped), and 72 is
// recomputed only while the hold is up: it walks every active atlas, and nothing reads it once the cover is gone.
bool presentationHeld = false;
// A person uses a menu over the world: compilations and their geometry go in parts.
bool pageInUse = false;
uint64_t worldSubmissions = 0;
bool shadowInputsReady = false;
// Field 86: the GPU serial the first world frame that took a canvas texture was submitted under, 0 until one is. The
// frame is on the display once the queue's completed serial reaches it, which a draw the gate accepted does not say.
uint64_t firstPresentedSerial = 0;

std::string text(WGPUStringView value) {
    if (value.data == nullptr) return {};
    return value.length == WGPU_STRLEN ? std::string(value.data) : std::string(value.data, value.length);
}

int fail(const std::string& message) {
    if (state != Failed) failure = message;
    state = Failed;
    return 1;
}

/**
 * A refusal that fails one call and leaves the host running (a render target's draw): tnw_web_error names it, once,
 * and tnw_web_poll still answers Ready, so the renderer keeps drawing. A Failed host keeps its first message.
 */
int refuse(const std::string& message) {
    if (state != Failed) failure = message;
    // Once per distinct refusal, on the console as a frame's refused program is: the throw each call raises
    // reaches the page's caller, which may catch it.
    static std::set<std::string> reported;
    if (reported.insert(message).second) {
        if (message.starts_with("TN_NATIVE_MATERIAL_APPROXIMATED "))
            emscripten_console_warn(("TN_RENDERER: " + message).c_str());
        else
            std::fprintf(stderr, "TN_RENDERER: %s\n", message.c_str());
    }
    return 1;
}

/**
 * PRD-771: running wall ms of the main view's tnw_web_render, the queued kernels' flush inside it, and the batched queue
 * submit that ends it (tnw_web_frame 75 to 77). The page differences two reads per frame; with the renderer's CPU meters
 * off (Renderer::setCpuMeters) a scope reads no clock and adds nothing.
 */
double hostRenderMs = 0, hostComputeMs = 0, hostSubmitMs = 0, hostPollMs = 0, hostTailMs = 0, hostDatabaseMs = 0, hostTargetMs = 0;
/**
 * The page reads the stage totals in place instead of by ten host calls a frame (the renderer's ABI census is pinned):
 * tnw_web_frame 78 answers this array's address, and every main-view render ends by writing the totals into it, in
 * the order of three-native's CPU_STAGE_FIELDS, then three work counts (dirty transforms, moving casters, queue bytes).
 */
double stageTotals[18] = {};
/**
 * PRD-878: every field of tnw_web_frame by its id, copied by field 89 in one call, so the page reads a frame's numbers
 * in place instead of by one host call each. A field that acts (the meter and timestamp switches, the frame gate and
 * the presented-frame answer, which poll the GPU) is NaN here: the page still asks it on its own.
 */
double frameBlock[256] = {};
void publishStageTotals() {
    if (!renderer) return;
    const Renderer::CpuStage stages[] = {Renderer::CpuVirtualPages, Renderer::CpuPlan, Renderer::CpuShadowBuild,
                                         Renderer::CpuPrepare, Renderer::CpuEncode, Renderer::CpuPost};
    for (size_t i = 0; i < 6; ++i) stageTotals[i] = renderer->cpuStageMs(stages[i]);
    stageTotals[6] = database.sceneMs();
    stageTotals[7] = hostRenderMs;
    stageTotals[8] = hostComputeMs;
    stageTotals[9] = hostSubmitMs;
    stageTotals[10] = hostPollMs;
    stageTotals[11] = hostTailMs;
    // The work counts beside the times (PRD-771): transforms moved, casters judged moving, bytes the queue took.
    stageTotals[12] = database.rendererMs();
    stageTotals[13] = hostDatabaseMs;
    stageTotals[14] = hostTargetMs;
    stageTotals[15] = double(waste::counters().dirtyTransforms.load(std::memory_order_relaxed));
    stageTotals[16] = double(waste::counters().castersMoving.load(std::memory_order_relaxed));
    stageTotals[17] = double(renderer->gpu().queueWriteBytes());
}
struct HostMeter {
    double& total;
    double started = -1;
    HostMeter(double& total, bool counted) : total(total) {
        if (counted && Renderer::cpuMeters()) started = emscripten_get_now();
    }
    ~HostMeter() {
        if (started >= 0) total += emscripten_get_now() - started;
    }
};

/** Writes the totals into `stageTotals` when it goes out of scope; declare it before the HostMeter it follows. */
struct StagePublisher {
    bool counted;
    ~StagePublisher() {
        if (counted && Renderer::cpuMeters()) publishStageTotals();
    }
};

/** Runs the queued kernels and readbacks ahead of whatever draws or reads next; a refusal prints by name. */
void flushCompute() {
    if (state != Ready || !renderer || computeQueue.empty()) return;
    renderer->flushTargetEncoder();
    computeQueue.flush(*renderer, [](const std::string& reason) { std::fprintf(stderr, "%s\n", reason.c_str()); });
}

void configureWebSurface() {
    WGPUSurfaceConfiguration config = {};
    config.device = device;
    config.format = surfaceFormat;
    config.usage = WGPUTextureUsage_RenderAttachment;
    config.width = width;
    config.height = height;
    config.presentMode = WGPUPresentMode_Fifo;
    config.alphaMode = WGPUCompositeAlphaMode_Opaque;
    wgpuSurfaceConfigure(surface, &config);
    renderer->setSize(width, height);
}

void onDevice(WGPURequestDeviceStatus status, WGPUDevice result, WGPUStringView message, void*, void*) {
    if (status != WGPURequestDeviceStatus_Success) return static_cast<void>(fail("TN_WASM_DEVICE: " + text(message)));
    device = result;
    queue = wgpuDeviceGetQueue(device);
    setenv("TN_GPU_PASSES", EM_ASM_INT({ return globalThis.TN_GPU_PASSES === true; }) ? "1" : "0", 1);
    renderer = std::make_unique<Renderer>(instance, device, queue, events, RenderFeatures::web());
    renderer->setGpuTimer(timestampTracking);
    renderer->setExternalImageCopy([](uint32_t image, WGPUTexture texture, bool flipY, bool premultiplyAlpha, uint32_t firstRow, uint32_t rows) {
        return tn_web_copy_image(queue, texture, image, flipY, premultiplyAlpha, firstRow, rows) != 0;
    });
    if (presentationHeld) renderer->deferUncompiledDraws(true);
    renderer->setPresentationRevealed(!presentationHeld);
    renderer->paceGeometry(!presentationHeld || pageInUse);
    configureWebSurface();
    renderer->drawsCanvas();
    renderer->setOutput(output);
    outputChanged = false;
    if (pendingPost) renderer->setPostGraph(pendingPost);
    state = Ready;
}

void onAdapter(WGPURequestAdapterStatus status, WGPUAdapter adapter, WGPUStringView message, void*, void*) {
    if (status != WGPURequestAdapterStatus_Success) return static_cast<void>(fail("TN_WASM_ADAPTER: " + text(message)));
    WGPUAdapterInfo info = {};
    wgpuAdapterGetInfo(adapter, &info);
    adapterFacts[0] = text(info.vendor);
    adapterFacts[1] = text(info.architecture);
    adapterFacts[2] = text(info.description);
    wgpuAdapterInfoFreeMembers(info);
    WGPUSurfaceCapabilities caps = {};
    if (wgpuSurfaceGetCapabilities(surface, adapter, &caps) != WGPUStatus_Success || caps.formatCount == 0) {
        wgpuAdapterRelease(adapter);
        return static_cast<void>(fail("TN_WASM_SURFACE: no supported format"));
    }
    surfaceFormat = caps.formats[0];
    wgpuSurfaceCapabilitiesFreeMembers(caps);
    WGPURequestDeviceCallbackInfo callback = {};
    callback.mode = WGPUCallbackMode_AllowProcessEvents;
    callback.callback = onDevice;
    // The features the desktop host asks for (webgpu/context.cpp buildRequiredFeatures), each when
    // the adapter has it: without float32-filterable a linear-filtered FloatType texture is refused.
    // indirect-first-instance is what core's GPU world scene gates on (world-gpu-scene.ts), PRD-857.
    std::vector<WGPUFeatureName> features;
    for (WGPUFeatureName feature : {WGPUFeatureName_TimestampQuery, WGPUFeatureName_Float32Filterable, WGPUFeatureName_Float32Blendable,
                                    WGPUFeatureName_RG11B10UfloatRenderable, WGPUFeatureName_TextureCompressionBC,
                                    WGPUFeatureName_TextureCompressionETC2, WGPUFeatureName_TextureCompressionASTC,
                                    WGPUFeatureName_IndirectFirstInstance, WGPUFeatureName_ClipDistances})
        if (wgpuAdapterHasFeature(adapter, feature)) features.push_back(feature);
    WGPUDeviceDescriptor desc = {};
    desc.requiredFeatureCount = features.size();
    desc.requiredFeatures = features.data();
    // The limits the desktop host asks for (webgpu/context.cpp): the adapter's own, not the defaults. A default
    // device caps a fragment stage at 16 sampled textures; a terrain splat material reads more.
    WGPULimits limits = {};
    if (wgpuAdapterGetLimits(adapter, &limits) == WGPUStatus_Success) {
        if (limits.maxColorAttachmentBytesPerSample >= 64) limits.maxColorAttachmentBytesPerSample = 64;
        desc.requiredLimits = &limits;
    }
    desc.uncapturedErrorCallbackInfo.callback = [](WGPUDevice const*, WGPUErrorType, WGPUStringView message, void*, void*) {
        events.post([message = text(message)] { fail("TN_WASM_DEVICE_ERROR: " + message); });
    };
    desc.deviceLostCallbackInfo.mode = WGPUCallbackMode_AllowProcessEvents;
    desc.deviceLostCallbackInfo.callback = [](WGPUDevice const*, WGPUDeviceLostReason reason, WGPUStringView message, void*, void*) {
        // The page's own pagehide destroys the device (browser-renderer.ts): that is not a loss, as the
        // desktop host already rules (webgpu/context.cpp). Any other reason still fails the host (PRD-966).
        if (reason == WGPUDeviceLostReason_Destroyed) return;
        events.post([message = text(message)] { fail("TN_WASM_DEVICE_LOST: " + message); });
    };
    wgpuAdapterRequestDevice(adapter, &desc, callback);
    wgpuAdapterRelease(adapter);
}

bool validSize(uint32_t w, uint32_t h) { return w >= 1 && h >= 1 && w <= 8192 && h <= 8192; }

template <class T>
T* objectAs(const tn_handle_t* handle, const char* cls) {
    auto* object = handle == nullptr ? nullptr : tn::abi::objectOf(*handle);
    if (object == nullptr || object->cls != cls) return nullptr;
    return static_cast<T*>(object->ptr.get());
}

/** three renders any Object3D as the root (a QuadMesh is a Mesh), not only a Scene. */
Object3D* rootOf(const tn_handle_t* handle) {
    auto* object = handle == nullptr ? nullptr : tn::abi::objectOf(*handle);
    if (object == nullptr || !tn::binding::isObject3DClass(object->cls)) return nullptr;
    return static_cast<Object3D*>(object->ptr.get());
}

Camera* cameraOf(const tn_handle_t* handle) {
    if (auto* camera = objectAs<PerspectiveCamera>(handle, "PerspectiveCamera")) return camera;
    return objectAs<OrthographicCamera>(handle, "OrthographicCamera");
}
} // namespace

/** The web host ABI this module speaks; the facade refuses a module whose number differs. */
extern "C" uint32_t tnw_web_host_abi() { return kWebHostAbi; }

/** The job pool's workers (PRD-752 phase 4), started on the first job: 0 in the single-thread build. */
extern "C" uint32_t tnw_web_threads() { return tn::engine::JobPool::defaultWorkers(); }

/**
 * Starts adapter and device requests on the canvas `selector` names; poll until Ready or Failed.
 * `facadeAbi` is the facade's WEB_HOST_ABI: a facade older than the number passes none (0), and
 * would otherwise call every later export with the arguments of another ABI.
 */
extern "C" int tnw_web_init(const char* selector, uint32_t w, uint32_t h, uint32_t facadeAbi) {
    if (facadeAbi != kWebHostAbi)
        return fail("TN_WASM_ABI_MISMATCH: the facade speaks web host ABI " + std::to_string(facadeAbi) +
                    ", this engine " + std::to_string(kWebHostAbi) +
                    ": install create-threenative and @threenative/runtime-native from one build");
    if (started) return fail("TN_WASM_INIT: already initialized");
    started = true;
    // A fresh page presents from its first ready frame; only a startup's own hold may defer that.
    presentationHeld = false;
    worldSubmissions = 0;
    shadowInputsReady = false;
    firstPresentedSerial = 0;
    if (selector == nullptr || !validSize(w, h)) return fail("TN_WASM_INIT: canvas selector or size invalid");
    width = w;
    height = h;
    // The realm that renders starts the job pool's workers now, not on the first job: a web worker needs the
    // main thread for each step of its start, so a pool first asked for by the asset load (the glTF
    // loader decodes a model's images across it) came up only after the load's long tasks, 5 s late, and
    // the forest's 52 atlases decoded on one thread. The page that only hosts the game's worker never
    // initializes a renderer, so it still starts none. The single-thread build has no workers to start.
    try {
        tn::engine::JobPool::shared();
    } catch (const std::exception& error) {
        return fail(error.what());
    }
    instance = wgpuCreateInstance(nullptr);
    if (instance == nullptr) return fail("TN_WASM_INIT: no WebGPU instance");
    WGPUEmscriptenSurfaceSourceCanvasHTMLSelector canvas = {};
    canvas.chain.sType = WGPUSType_EmscriptenSurfaceSourceCanvasHTMLSelector;
    canvas.selector = {selector, WGPU_STRLEN};
    WGPUSurfaceDescriptor desc = {};
    desc.nextInChain = &canvas.chain;
    surface = wgpuInstanceCreateSurface(instance, &desc);
    if (surface == nullptr) return fail("TN_WASM_SURFACE: canvas missing");
    WGPURequestAdapterOptions options = {};
    options.compatibleSurface = surface;
    WGPURequestAdapterCallbackInfo callback = {};
    callback.mode = WGPUCallbackMode_AllowProcessEvents;
    callback.callback = onAdapter;
    wgpuInstanceRequestAdapter(instance, &options, callback);
    return 0;
}

/** Delivers pending WebGPU callbacks at this boundary; returns Pending, Ready or Failed. */
extern "C" int tnw_web_poll() {
    if (renderer) renderer->poll();
    else if (instance) wgpuInstanceProcessEvents(instance);
    events.drain();
    return state;
}

extern "C" const char* tnw_web_error() { return failure.c_str(); }

/** The uploads and builds that ended in the last `ms`, one line each (FrameWork::report). Core asks after a freeze. */
extern "C" const char* tnw_web_frame_work(double ms) {
    static std::string text;
    text = tn::engine::frameWork().report(ms);
    return text.c_str();
}

extern "C" const char* tnw_web_adapter(int field) {
    return field >= 0 && field < 3 ? adapterFacts[field].c_str() : "";
}

extern "C" int tnw_web_resize(uint32_t w, uint32_t h) {
    if (!validSize(w, h)) return fail("TN_WASM_RESIZE: size invalid");
    width = w;
    height = h;
    if (renderer) configureWebSurface();
    return 0;
}

/**
 * Holds the canvas at its current picture while a startup's first world frame is still cold (ABI 8): every ordinary
 * render keeps drawing, but takes no surface texture, so the frame lands in the renderer's own output target and the
 * player keeps seeing the cover. An overlay still presents over what is already on the canvas. Core releases the hold
 * on the first frame whose inputs are ready (frame fields 71 and 72) and the next world frame is presented.
 */
extern "C" void tnw_web_set_presentation_hold(int held) {
    // From the hold on, a draw whose pipeline is missing compiles off the queue and waits, as Unreal's
    // DelayUntilPSOPrecached default does. A synchronous compile held Chrome's GPU queue 200 ms after the reveal, and
    // while the cover held, the forest's frame before the reveal compiled them in a row: 1368 ms of plan, then 2.5 s of
    // GPU wait. Async compiles run in parallel in Chrome's GPU process; field 72 keeps the cover up until they land.
    if ((held || presentationHeld) && renderer) renderer->deferUncompiledDraws(true);
    if (presentationHeld != (held != 0)) firstPresentedSerial = 0;
    if (renderer) renderer->setPresentationRevealed(held == 0);
    if (renderer) renderer->paceGeometry(held == 0 || pageInUse);
    presentationHeld = held != 0;
}

/**
 * A person uses the page while the world loads (core's `ctx.cover`): from now on a compilation runs in parts, from
 * tnw_web_compile_status, with a turn for the page between two of them. Off, the next status finishes it in one go.
 */
extern "C" void tnw_web_set_page_in_use(int inUse) {
    pageInUse = inUse != 0;
    if (renderer) renderer->paceGeometry(!presentationHeld || pageInUse);
}

/**
 * Draws `scene` from `camera` into the canvas; the browser presents it at its animation boundary. A nonzero `overlay`
 * is three's overlay render (core's canvas layer): drawn over the frame already on the canvas, with no post and no
 * temporal step (Renderer::overlayRenderer). The canvas texture is taken only by a frame that draws: a frame the
 * renderer skips while an environment bakes leaves the last presented frame on screen.
 */
extern "C" int tnw_web_render(const tn_handle_t* sceneHandle, const tn_handle_t* cameraHandle, double r, double g,
                              double b, double a, int overlay, uint32_t sourceFrame) {
    const StagePublisher publisher{!overlay};  // declared first, so it runs after the meter below has closed
    const HostMeter renderMeter(hostRenderMs, !overlay);
#if TN_WEB_GLTF
    tn_web_refresh_views();
#endif
    {
        const HostMeter pollMeter(hostPollMs, !overlay);  // delivers the queue's callbacks: readbacks, work-done
        tnw_web_poll();
    }
    if (state != Ready) return fail(state == Pending ? "TN_WASM_RENDER: device not ready" : failure);
    auto* scene = rootOf(sceneHandle);
    auto* camera = cameraOf(cameraHandle);
    if (scene == nullptr || camera == nullptr) return fail("TN_WASM_RENDER: scene or camera handle invalid");
    WGPUSurfaceTexture frame = {};
    WGPUTextureView view = nullptr;
    const auto acquire = [&]() -> WGPUTextureView {
        wgpuSurfaceGetCurrentTexture(surface, &frame);
        if (!wgpuSurfaceTextureStatusIsSuccess(frame.status)) {
            if (frame.texture) wgpuTextureRelease(frame.texture);
            frame.texture = nullptr;
            if (wgpuSurfaceTextureStatusNeedsReconfigure(frame.status) ||
                frame.status == WGPUSurfaceGetCurrentTextureStatus_Lost) {
                configureWebSurface();
                return nullptr;
            }
            if (frame.status == WGPUSurfaceGetCurrentTextureStatus_Timeout) return nullptr;
            throw std::runtime_error("TN_WASM_SURFACE: canvas acquisition failed (status " +
                                     std::to_string(frame.status) + ")");
        }
        if (frame.texture == nullptr) throw std::runtime_error("TN_WASM_SURFACE: no canvas texture");
        view = wgpuTextureCreateView(frame.texture, nullptr);
        if (view == nullptr) throw std::runtime_error("TN_WASM_SURFACE: no canvas texture view");
        return view;
    };
    {
        const HostMeter computeMeter(hostComputeMs, !overlay);
        flushCompute();
    }
    if (outputChanged) renderer->setOutput(output);
    outputChanged = false;
    // RenderPipeline installs its graph before the facade submits renderer settings. Compile only
    // now, when an explicit renderOutput(..., 5) can see the registered curve on its first frame.
    // A refusal the renderer throws (an unported feature, a refused binding, a post graph it cannot build) is this
    // frame's named failure, never a bare WebAssembly.Exception in the page.
    std::string refused;
    bool presentedWorld = false;
    try {
        if (postChanged) renderer->setPostGraph(pendingPost);
    } catch (const std::exception& error) {
        refused = error.what();
    }
    postChanged = false;
    database.shadowMapEnabled = shadowMap;
    database.shadowMapType = shadowMapType;
    try {
        if (!refused.empty()) throw std::runtime_error(refused);
        if (overlay) {
            Renderer& target = renderer->overlayRenderer();
            lastDrawn = &target;
            Renderer::PresentScope present(target, acquire, surfaceFormat);
            overlayDatabase.render(target, *scene, *camera, {0, 0, 0, 0});
        } else {
            lastDrawn = renderer.get();
            // PRD-888's masked depth prepass defaults on; `?tnPrepass=0` opts out and `?tnPrepass=split` times
            // the depth pass separately. `globalThis.__tnPrepass` flips live per frame; renderer reads TN_PREPASS.
            const int prepassMode = EM_ASM_INT({
                if (globalThis.__tnPrepass === undefined) {
                    const asked = new URLSearchParams(globalThis.location ? globalThis.location.search : "").get("tnPrepass");
                    globalThis.__tnPrepass = asked === "split" ? "split" : asked !== "0";
                }
                return globalThis.__tnPrepass === "split" ? 2 : globalThis.__tnPrepass ? 1 : 0;
            });
            setenv("TN_PREPASS", prepassMode == 2 ? "split" : prepassMode == 1 ? "1" : "0", 1);
            // Far and hidden maps give memory back by default; `?tnTextureResidency=0` keeps every map at its full size, and
            // `globalThis.__tnTextureResidency` flips it live, to compare pictures and memory.
            renderer->setTextureResidency(EM_ASM_INT({
                return (globalThis.__tnTextureResidency ??=
                    new URLSearchParams(globalThis.location ? globalThis.location.search : "").get("tnTextureResidency") !== "0") ? 1 : 0;
            }) != 0);
            renderer->setSampleCount(sampleCount);
            renderer->setRenderScale(renderScale);
            renderer->setTextureDetail(textureDetail);
            renderer->setGpuTimerSourceFrame(sourceFrame);  // the sample resolves under the caller's frame id, not the readback's
            // Held, a startup frame draws its scene, shadow, post and temporal passes into the renderer's own output
            // target and takes no canvas texture, so nothing whose inputs are still cold is presented. It is the same
            // frame either way: the acquire is only left unasked, and the submission and the frame gate are unchanged.
            // The view is asked for by the encode, never here: a frame that draws nothing (an environment still
            // baking) or throws after the hold released took no canvas texture, and presented nothing over the last
            // real picture. `renderPrepared` draws into the renderer's own output for a null view.
            Renderer::PresentScope present(
                *renderer, [&]() -> WGPUTextureView { return presentationHeld ? nullptr : acquire(); },
                surfaceFormat);
            uint64_t submission;
            {
                const HostMeter databaseMeter(hostDatabaseMs, true);
                submission = database.render(*renderer, *scene, *camera, {r, g, b, a});
            }
            // A frame the environment bake gated (0) drew nothing, so it is not one of the startup's world submissions.
            if (submission != 0) {
                ++worldSubmissions;
                presentedWorld = !presentationHeld;
                // After startup the next exposure pass must also skip an incomplete tier switch.
                // A held frame planned while a pipeline compiled skipped the draws that need it: not the first image.
                if (presentationHeld)
                    shadowInputsReady = renderer->virtualShadowsInitialized() && renderer->pipelinesCompiling() == 0;
                else
                    shadowInputsReady = renderer->postInputsReady();
            }
        }
    } catch (const std::exception& error) {
        refused = error.what();
    }
    {
        const HostMeter tailMeter(hostTailMs, !overlay);
        if (view) wgpuTextureViewRelease(view);
        if (frame.texture) wgpuTextureRelease(frame.texture);
    }
    // A render target draw batches its submit until the next one that does not batch, so a target drawn last would
    // leave the frame's serial off the queue: no work-done ever arrives, the gate declines every later frame, and
    // nothing submits again (a timestamp readback each frame used to flush it). The frame's work goes now.
    {
        const HostMeter submitMeter(hostSubmitMs, !overlay);
        GpuResources::flushSubmits();
    }
    const HostMeter diagnosticsMeter(hostTailMs, !overlay);  // the gate's note and the diagnostics below, to the return
    frameGate.submitted(renderer->gpu().submittedSerial(), emscripten_get_now());
    if (presentedWorld && view && firstPresentedSerial == 0) firstPresentedSerial = renderer->gpu().submittedSerial();
    // A refused program or skipped draw, as the V8 player prints it: once each, as a console error,
    // so a page that draws less than its scene says why. TN_POST_NORMAL_SKIPPED is a note, not a fault (the
    // post pass reads a depth-derived normal there), and so is TN_TRAA_VELOCITY_SKIPPED (the draw moves with
    // the camera) and TN_TRAA_MSAA_OFF (the temporal pass replaces the multisampling), so they go to the console log, which a
    // playtest's no-console-errors policy does not fail on.
    static std::set<std::string> reported;
    for (const std::string& diagnostic : (lastDrawn ? *lastDrawn : *renderer).diagnostics())
        if (reported.insert(diagnostic).second) {
            const bool note = diagnostic.rfind("TN_POST_NORMAL_SKIPPED", 0) == 0 || diagnostic.rfind("TN_TRAA_VELOCITY_SKIPPED", 0) == 0 ||
                              diagnostic.rfind("TN_TRAA_MSAA_OFF", 0) == 0;
            // A scene the engine draws correctly but slowly is a warning, which names what to change.
            if (diagnostic.rfind("TN_SHADOW_UNBOUNDED_CASTER", 0) == 0)
                emscripten_console_warn(("TN_RENDERER: " + diagnostic).c_str());
            else std::fprintf(note ? stdout : stderr, "TN_RENDERER: %s\n", diagnostic.c_str());
        }
    // A surface that gave no texture is the device's fault and fails the host. A draw the renderer refused is the
    // game's: it fails this frame only, so the fixed frame and the page's next start answer for themselves (PRD-894).
    if (!refused.empty()) return refused.rfind("TN_WASM_SURFACE", 0) == 0 ? fail(refused) : refuse(refused);
    // A frame that skipped a mesh it refuses by name (TN_NATIVE_MATERIAL_UNSUPPORTED) drew everything else: it names
    // the refusal once, as refuse() does, and answers 0, so the page counts the frame and its bake check runs. Answering
    // 1 threw from every frame the mesh stayed in, and a warm-up waiting on the bake waited out its timeout (PRD-895).
    const RenderDatabase& drawn = overlay ? overlayDatabase : database;
    // Every one is named: a later refusal (a failed onBeforeRender behind a refused mesh) stayed silent behind the first.
    for (const std::string& diagnostic : drawn.diagnostics()) refuse(diagnostic);
    return 0;
}

/**
 * Startup warm-up's environment bake, three's PMREM preparer (core's prepareSceneEnvironment): prepares the scene's
 * environment inputs and advances the retained bake, with no surface frame, no shadow pass, no post and no temporal
 * step. 1 once every environment the scene samples is baked, 0 while it still bakes, -1 when refused (tnw_web_error
 * names it). The bake used to draw through tnw_web_render, so its last draw presented an unfinished world (bright,
 * without cast shadows) as the page's first picture until the next frame replaced it.
 */
extern "C" int tnw_web_prepare_environment(const tn_handle_t* sceneHandle, const tn_handle_t* cameraHandle) {
    tnw_web_poll();
    if (state != Ready) {
        fail(state == Pending ? "TN_WASM_PREPARE: device not ready" : failure);
        return -1;
    }
    auto* scene = rootOf(sceneHandle);
    auto* camera = cameraOf(cameraHandle);
    if (scene == nullptr || camera == nullptr) {
        fail("TN_WASM_PREPARE: scene or camera handle invalid");
        return -1;
    }
    flushCompute();  // an environment source a queued kernel writes must exist before it is baked
    try {
        environmentDatabase.shadowMapEnabled = shadowMap;
        environmentDatabase.shadowMapType = shadowMapType;
        const bool ready = environmentDatabase.prepareEnvironments(*renderer, *scene, *camera);
        renderer->flushTargetEncoder();
        // A batched target draw would leave the bake's submission waiting: its work-done never arrives and no later
        // step can observe the packet completing.
        GpuResources::flushSubmits();
        // The bake skipped what it refuses by name: each named once, as a frame names it, and the bake goes on.
        for (const std::string& diagnostic : environmentDatabase.diagnostics()) refuse(diagnostic);
        return ready ? 1 : 0;
    } catch (const std::exception& error) {
        // A content refusal (a background this engine cannot draw, a material it refuses) fails this call and keeps
        // the host running: the game fixes its scene and the next prepare, and the page's next start, answer for
        // themselves instead of repeating a message no later call can clear (PRD-894).
        refuse(std::string("TN_WASM_PREPARE: ") + error.what());
        return -1;  // refuse() answers 1, which is this call's "baked"
    }
}

namespace {
// three's compileAsync, by the id tnw_web_compile_async returned: the pipelines still compiling.
struct Compilation {
    std::vector<std::shared_ptr<PipelineCompilation>> pipelines;
    uint64_t geometry = 0;  // renderer->geometryQueued() at its end
    // Set until the last part: the page can drop its objects before that, so this holds them.
    struct Rest {
        CompileParts parts;
        std::shared_ptr<void> root, camera, scene;
    };
    std::unique_ptr<Rest> rest;
};
/** One part, and the pause after it, in which the browser paints and answers. */
constexpr double kPartMs = 8;
double partEnded = -kPartMs;

void applyOutput() {
    if (outputChanged) renderer->setOutput(output);
    outputChanged = false;
    if (postChanged) renderer->setPostGraph(pendingPost);
    postChanged = false;
    renderer->setSampleCount(sampleCount);
}

/** The next part of `compilation`, if its turn has come. All compilations share the turns. */
void compilePart(Compilation& compilation) {
    if (pageInUse && emscripten_get_now() - partEnded < kPartMs) return;
    const bool newPost = postChanged;
    applyOutput();
    if (pageInUse && newPost) {  // a new post graph took 0.25 s on a slow PC: that is a part of its own
        partEnded = emscripten_get_now();
        return;
    }
    auto& [parts, root, camera, scene] = *compilation.rest;
    const bool last = parts.step(*renderer, *static_cast<Object3D*>(root.get()), *static_cast<Camera*>(camera.get()),
                                 static_cast<Object3D*>(scene.get()), surfaceFormat,
                                 pageInUse ? kPartMs : std::numeric_limits<double>::infinity(), compilation.pipelines);
    partEnded = emscripten_get_now();
    for (const std::string& diagnostic : parts.diagnostics) refuse(diagnostic);
    parts.diagnostics.clear();
    if (!last) return;
    compilation.geometry = renderer->geometryQueued();
    compilation.rest.reset();
}
std::map<uint32_t, Compilation> compilations;
uint32_t nextCompilation = 1;
} // namespace

/**
 * three's compileAsync(root, camera, targetScene), as the V8 player's: builds every pipeline the first draw of `root`
 * will take, with the renderer settings that draw will use, through createRenderPipelineAsync, so the browser compiles
 * them off the queue instead of stalling the first frames behind each one. Returns the id tnw_web_compile_status
 * polls, or 0 when it refused (tnw_web_error names it; the host keeps drawing, and the first draw compiles instead).
 */
extern "C" uint32_t tnw_web_compile_async(const tn_handle_t* rootHandle, const tn_handle_t* cameraHandle,
                                          const tn_handle_t* sceneHandle) {
    tnw_web_poll();
    if (state != Ready) {
        if (state == Pending) refuse("TN_WASM_COMPILE: device not ready");  // a Failed host keeps its message
        return 0;
    }
    auto* root = rootOf(rootHandle);
    auto* camera = cameraOf(cameraHandle);
    auto* scene = sceneHandle ? rootOf(sceneHandle) : nullptr;
    if (!root || !camera || (sceneHandle && !scene)) {
        refuse("TN_WASM_COMPILE: root, camera or target scene invalid");
        return 0;
    }
    if (pageInUse) {
        auto rest = std::make_unique<Compilation::Rest>();
        rest->root = tn::abi::objectOf(*rootHandle)->ptr;
        rest->camera = tn::abi::objectOf(*cameraHandle)->ptr;
        if (scene) rest->scene = tn::abi::objectOf(*sceneHandle)->ptr;
        rest->parts.database.shadowMapEnabled = shadowMap;
        rest->parts.database.shadowMapType = shadowMapType;
        compilations[nextCompilation].rest = std::move(rest);
        return nextCompilation++;
    }
    try {
        applyOutput();
        RenderDatabase compiling;  // the frame's own database keeps its records for the draws
        compiling.shadowMapEnabled = shadowMap;
        compiling.shadowMapType = shadowMapType;
        auto pipelines = compiling.compileAsync(*renderer, *root, *camera, scene, surfaceFormat);
        compilations[nextCompilation] = {std::move(pipelines), renderer->geometryQueued(), nullptr};
        for (const std::string& diagnostic : compiling.diagnostics()) refuse(diagnostic);
    } catch (const std::exception& error) {
        refuse(std::string("TN_WASM_COMPILE: ") + error.what());
        return 0;
    }
    return nextCompilation++;
}

/** 0 while a pipeline of compilation `id` still compiles or its geometry is on the way, 1 once all of it is ready to draw, -1 when one was refused (named by tnw_web_error). */
extern "C" int tnw_web_compile_status(uint32_t id) {
    tnw_web_poll();
    const auto found = compilations.find(id);
    if (state == Failed && found != compilations.end()) {
        compilations.erase(found);  // a lost device may never complete the pipelines; its failure names why
        return -1;
    }
    if (found == compilations.end()) {
        refuse("TN_WASM_COMPILE: no compilation " + std::to_string(id));
        return -1;
    }
    if (found->second.rest) {
        try {
            compilePart(found->second);
        } catch (const std::exception& error) {
            compilations.erase(found);
            refuse(std::string("TN_WASM_COMPILE: ") + error.what());
            return -1;
        }
        return 0;
    }
    if (renderer->geometrySettled() < found->second.geometry) {
        renderer->sendQueuedGeometry(emscripten_get_now());
        if (renderer->geometrySettled() < found->second.geometry) return 0;
    }
    for (const auto& pipeline : found->second.pipelines)
        if (!pipeline->ready()) return 0;
    std::string refused;
    for (const auto& pipeline : found->second.pipelines) {
        try { pipeline->get(); } catch (const std::exception& error) { refused = error.what(); break; }
    }
    compilations.erase(found);
    if (!refused.empty()) {
        refuse("TN_WASM_PIPELINE_REFUSED: " + refused);
        return -1;
    }
    return 1;
}

/**
 * three's render() while a render target is set (PRD-551): draws `root` through `camera` into the
 * target, the linear scene colour, as r185 writes a target. Fails, naming the first refusal, when the
 * target's render refused or skipped anything. `flags` bit 1 plans the draw now and records it in the frame that
 * samples the target (Renderer::deferTarget); bit 2 is three's autoClear false (draw over the target's contents).
 * Bits 8 and up name the layer of an array target the draw writes (three's setRenderTarget(target, layer)).
 */
extern "C" int tnw_web_render_target(const tn_handle_t* targetHandle, const tn_handle_t* rootHandle,
                                     const tn_handle_t* cameraHandle, double r, double g, double b, double a,
                                     int flags) {
    // A render target's draw is renderer work inside the page's render() call too (a post graph's offscreen passes), so it
    // counts toward the same host total; the totals publish when it ends so a draw after the main view is not left behind.
    const StagePublisher publisher{true};
    const HostMeter renderMeter(hostRenderMs, true);
    if (state != Ready) tnw_web_poll();
    if (state != Ready) return fail(state == Pending ? "TN_WASM_RENDER: device not ready" : failure);
    auto* target = objectAs<RenderTarget>(targetHandle, "RenderTarget");
    auto* root = rootOf(rootHandle);
    auto* camera = cameraOf(cameraHandle);
    if (target == nullptr || root == nullptr || camera == nullptr)
        return fail("TN_WASM_RENDER_TARGET: target, root or camera handle invalid");
    flushCompute();  // a material in the target may read what a queued kernel writes
    try {
        std::vector<std::string> refused;
        {
            const HostMeter targetMeter(hostTargetMs, true);
            refused = renderToTarget(*renderer, *target, *root, *camera, {r, g, b, a}, shadowMap, (flags & 1) != 0, true,
                                     (flags & 2) == 0, uint32_t(flags) >> 8);
        }
        if (!refused.empty()) return refuse(refused.front());
        return 0;
    } catch (const std::exception& error) {
        return refuse(error.what());  // preserve backgroundNode's named compile refusal across the Wasm boundary
    }
}

/** three's renderer.clear(color, depth) while a target is set: `flags` bit 1 clears the colour to (r, g, b, a), bit 2 the depth. */
extern "C" int tnw_web_clear_target(const tn_handle_t* targetHandle, double r, double g, double b, double a, int flags) {
    if (state != Ready) tnw_web_poll();
    if (state != Ready) return fail(state == Pending ? "TN_WASM_RENDER: device not ready" : failure);
    auto* target = objectAs<RenderTarget>(targetHandle, "RenderTarget");
    if (target == nullptr) return fail("TN_WASM_CLEAR_TARGET: not a RenderTarget");
    try {
        clearRenderTarget(*renderer, *target, {r, g, b, a}, (flags & 1) != 0, (flags & 2) != 0);
        return 0;
    } catch (const std::exception& error) {
        return refuse(error.what());
    }
}

namespace {
struct PendingRead {
    int status = 0;  // 0 pending, 1 delivered, -1 failed, -2 map aborted (targets only)
    std::vector<uint8_t> bytes;
};

/** readRenderTargetPixelsAsync's pending reads by id: RGBA16Float rows once delivered. */
struct TargetRead : PendingRead {
    std::string error;
    std::shared_ptr<void> gpu;
};
std::map<uint32_t, TargetRead> targetReads;
uint32_t nextTargetRead = 0;

const char* gpuStatusName(GpuStatus status) {
    switch (status) {
        case GpuStatus::Ok: return "Ok";
        case GpuStatus::InvalidHandle: return "InvalidHandle";
        case GpuStatus::StaleGeneration: return "StaleGeneration";
        case GpuStatus::WrongType: return "WrongType";
        case GpuStatus::OutOfRange: return "OutOfRange";
        case GpuStatus::DeviceError: return "DeviceError";
        case GpuStatus::Pending: return "Pending";
    }
    return "Unknown";
}

std::string targetReadError(GpuReadStatus status) {
    std::string reason = std::string("TN_WASM_READ_TARGET: GpuStatus::") + gpuStatusName(status);
    switch (status.map) {
        case WGPUMapAsyncStatus_Success: break;
        case WGPUMapAsyncStatus_CallbackCancelled: reason += ": WGPUMapAsyncStatus_CallbackCancelled"; break;
        case WGPUMapAsyncStatus_Error: reason += ": WGPUMapAsyncStatus_Error"; break;
        case WGPUMapAsyncStatus_Aborted: reason += ": WGPUMapAsyncStatus_Aborted"; break;
        default: reason += ": WGPUMapAsyncStatus(" + std::to_string(status.map) + ")"; break;
    }
    if (!status.message.empty()) reason += ": " + status.message;
    return reason;
}

void finishTargetRead(uint32_t id, GpuReadStatus status, std::vector<uint8_t> bytes) {
    auto found = targetReads.find(id);
    if (found == targetReads.end()) return;
    auto& read = found->second;
    if (status == GpuStatus::Ok) {
        read.status = 1;
        read.bytes = std::move(bytes);
    } else {
        read.status = status.map == WGPUMapAsyncStatus_Aborted ? -2 : -1;
        read.error = targetReadError(std::move(status));
    }
}
}  // namespace

/** Starts reading [x, y, w, h] of the target's last render; returns its id, or 0 (tnw_web_error says why). */
extern "C" uint32_t tnw_web_read_target(const tn_handle_t* targetHandle, uint32_t x, uint32_t y, uint32_t w, uint32_t h) {
    if (state != Ready || !renderer) return refuse("TN_WASM_READ_TARGET: device not ready"), 0;
    auto* target = objectAs<RenderTarget>(targetHandle, "RenderTarget");
    if (target == nullptr) return refuse("TN_WASM_READ_TARGET: not a RenderTarget"), 0;
    flushCompute();
    const uint32_t id = ++nextTargetRead;
    // Keep the target's GPU table alive while this read is pending, even when disposal replaces it.
    targetReads[id].gpu = target->gpu;
    const GpuStatus started = readRenderTarget(*target, x, y, w, h,
        [id](GpuReadStatus status, std::vector<uint8_t> bytes) {
            finishTargetRead(id, std::move(status), std::move(bytes));
        });
    if (started != GpuStatus::Ok) {
        targetReads.erase(id);
        return refuse(targetReadError(started)), 0;
    }
    return id;
}

namespace {
/** The facade's bitmap `id` as an engine image; the facade's hold ends with its last owner. */
std::shared_ptr<const ExternalImage> hostImage(uint32_t id, uint32_t w, uint32_t h) {
    return std::make_shared<const ExternalImage>(id, w, h, [](uint32_t released) {
        // The last owner can end on a pool worker, whose Module is another object.
        MAIN_THREAD_ASYNC_EM_ASM({ Module["tnImages"]?.delete($0); }, released);
    });
}

/** Any texture class, as the renderer reads it: the cast every material map takes (abi/bindings_material.cpp). */
Texture* textureOf(const tn_handle_t* handle) {
    auto* object = handle == nullptr ? nullptr : tn::abi::objectOf(*handle);
    // The array, volume and cube classes are no material map (isTextureClass), but a texture copy writes into them.
    if (object == nullptr || !tn::binding::isGpuTextureClass(object->cls))
        return nullptr;
    return static_cast<Texture*>(object->ptr.get());
}
}  // namespace

/**
 * three's renderer.initTexture: builds the texture's GPU copy now. A nonzero `texelsOnGpu` is three's
 * `source.dataReady = false`: nothing is uploaded and the CPU texels are dropped, because copyTextureToTexture writes them.
 */
extern "C" int tnw_web_init_texture(const tn_handle_t* textureHandle, int texelsOnGpu) {
    tnw_web_poll();
    if (state != Ready) return fail(state == Pending ? "TN_WASM_RENDER: device not ready" : failure);
    auto* texture = textureOf(textureHandle);
    if (texture == nullptr) return refuse("TN_WASM_INIT_TEXTURE: not a texture");
    try {
        texture->dataReady() = texelsOnGpu == 0;
        renderer->initTexture(*texture);
        if (texelsOnGpu != 0) std::vector<uint8_t>().swap(texture->data());
        return 0;
    } catch (const std::exception& error) {
        return refuse(error.what());
    }
}

/**
 * `texture.image` is the ImageBitmap the facade holds as `id` in the module's `tnImages`: the texture keeps no bytes, and
 * the renderer copies the picture at the upload. The facade's hold ends with the last texture that shares the image.
 */
extern "C" int tnw_web_texture_image(const tn_handle_t* textureHandle, uint32_t id, uint32_t w, uint32_t h) {
    auto* texture = textureOf(textureHandle);
    if (texture == nullptr || texture->volume || texture->array || texture->cube || w == 0 || h == 0)
        return refuse("TN_WASM_TEXTURE_IMAGE: an ImageBitmap with a size goes into a 2D texture only");
    std::vector<uint8_t>().swap(texture->data());
    texture->width() = w;
    texture->height() = h;
    texture->external() = hostImage(id, w, h);
    return 0;
}

/**
 * three's renderer.copyTextureToTexture(source, destination, region, position, srcLevel, dstLevel): a region of
 * `source` (a negative `w` takes its image size) into `destination` at (dx, dy, dz), where z is the array layer.
 */
extern "C" int tnw_web_copy_texture(const tn_handle_t* sourceHandle, const tn_handle_t* destinationHandle, int32_t sx,
                                    int32_t sy, int32_t sz, int32_t w, int32_t h, int32_t d, int32_t dx, int32_t dy,
                                    int32_t dz, int32_t srcLevel, int32_t dstLevel) {
    tnw_web_poll();
    if (state != Ready) return fail(state == Pending ? "TN_WASM_RENDER: device not ready" : failure);
    auto* source = textureOf(sourceHandle);
    auto* destination = textureOf(destinationHandle);
    if (source == nullptr || destination == nullptr) return refuse("TN_WASM_COPY_TEXTURE: not a texture");
    if (std::min({sx, sy, sz, dx, dy, dz, srcLevel, dstLevel, d}) < 0 || (w >= 0 && h < 0))
        return refuse("TN_WASM_COPY_TEXTURE: negative origin, level or extent");
    flushCompute();
    try {
        Renderer::TextureCopy copy;
        copy.srcX = uint32_t(sx); copy.srcY = uint32_t(sy); copy.srcZ = uint32_t(sz);
        copy.width = w < 0 ? 0 : uint32_t(w); copy.height = w < 0 ? 0 : uint32_t(h); copy.depth = uint32_t(d);
        copy.dstX = uint32_t(dx); copy.dstY = uint32_t(dy); copy.dstZ = uint32_t(dz);
        copy.srcLevel = uint32_t(srcLevel); copy.dstLevel = uint32_t(dstLevel);
        renderer->copyTextureToTexture(*source, *destination, copy);
        return 0;
    } catch (const std::exception& error) {
        return refuse(error.what());
    }
}

/**
 * Starts reading [x, y, w, h] of the frame pass's custom MRT slot `name` (three's PassNode.getTexture(slot)):
 * the attachment the aux pass wrote there last frame. Returns the read id, or 0 (tnw_web_error says why).
 */
extern "C" uint32_t tnw_web_read_mrt(const char* name, uint32_t x, uint32_t y, uint32_t w, uint32_t h) {
    if (state != Ready || !renderer) return fail("TN_WASM_READ_TARGET: device not ready"), 0;
    flushCompute();
    const uint32_t id = ++nextTargetRead;
    targetReads[id] = {};
    const GpuStatus started = renderer->readMrtPixels(name ? name : "", x, y, w, h,
        [id](GpuReadStatus status, std::vector<uint8_t> bytes) {
            finishTargetRead(id, std::move(status), std::move(bytes));
        });
    if (started != GpuStatus::Ok) {
        targetReads.erase(id);
        // A slot name the frame pass does not write is a page's own mistake: it fails this read and the
        // host keeps drawing, as a refused program does. fail() here would stop every later tnw_web_poll.
        return refuse(started == GpuStatus::InvalidHandle
                          ? std::string("TN_WASM_READ_TARGET: the frame pass writes no '") + (name ? name : "") + "' colour attachment"
                          : "TN_WASM_READ_TARGET: region outside the attachment"), 0;
    }
    return id;
}

/** The device's limits a facade publishes (three's GPUDevice.limits): the requested pair, 0 when no device. */
extern "C" double tnw_web_device_limit(int field) {
    if (!renderer) return 0;
    const WGPULimits& limits = renderer->deviceLimits();
    switch (field) {
        case 0: return double(limits.maxColorAttachments);
        case 1: return double(limits.maxColorAttachmentBytesPerSample);
        default: return 0;
    }
}

/**
 * A device feature three reads by name (`renderer.backend.hasFeature`): 1 when the device has it, else 0.
 * 1 = `indirect-first-instance`, asked of the device. The host requests it from the adapter (onAdapter),
 * so a device that reports it is one an indirect record's non-zero firstInstance may be read from.
 * 0 = `core-features-and-limits`, which three reads as `compatibilityMode = !device.features.has(...)`; a
 * false answer silently costs MSAA and switches three's depth-texture, MRT-blending and texture paths.
 * Answer about the device, not about the header: compatibility mode is a level a caller opts into, this
 * host never requests one, so every device it creates is a core device (webgpu/bindings.cpp answers the
 * native shim the same way). 2 = `texture-compression-etc2`, answered for what the engine uploads rather
 * than for the device: 1 only when its block target is ETC2 RGBA (no BC on the device, as on an ARM GPU), so
 * KTX2Loader transcodes to blocks the engine takes (three's RGB_ETC2 for an opaque file, uploaded in its own
 * 8-byte blocks, or RGBA_ETC2_EAC), and a BC device keeps BC7. Any other number names no
 * feature and answers 0.
 */
extern "C" int tnw_web_device_feature(int which) {
    if (!renderer) return 0;
    switch (which) {
        case 0: return 1;
        case 1: return renderer->deviceHasFeature(WGPUFeatureName_IndirectFirstInstance) ? 1 : 0;
        case 2: return compressedTextureTarget().load() == kTextureETC2RGBAFormat ? 1 : 0;
        default: return 0;
    }
}

/** Starts one HDR cube face. -2 means environment pending, -1 refusal, otherwise a read id. */
extern "C" int32_t tnw_web_capture_face(const tn_handle_t* rootHandle, double x, double y, double z,
                                        uint32_t size, uint32_t face) {
    tnw_web_poll();
    auto* root = rootOf(rootHandle);
    if (state != Ready || !root) return refuse("TN_REFLECTION_CAPTURE_SCENE"), -1;
    flushCompute();
    const uint32_t id = ++nextTargetRead;
    targetReads[id] = {};
    try {
        const auto started = probes::captureFace(*renderer, *root, Vector3{x, y, z}, size, face, 0.01, 2000,
            [id](GpuStatus status, std::vector<float> rgb) {
                auto& read = targetReads.at(id);
                read.status = status == GpuStatus::Ok ? 1 : -1;
                read.bytes.resize(rgb.size() * sizeof(float));
                std::memcpy(read.bytes.data(), rgb.data(), read.bytes.size());
            });
        if (started == GpuStatus::Ok) return int32_t(id);
        targetReads.erase(id);
        if (started == GpuStatus::Pending) return -2;
        return refuse("TN_REFLECTION_CAPTURE_FACE"), -1;
    } catch (const std::exception& error) {
        targetReads.erase(id);
        return refuse(error.what()), -1;
    }
}

/** Read state (0 pending, 1 delivered, -1 failed, -2 map aborted); tnw_web_error names the failed read. */
extern "C" int tnw_web_read_target_take(uint32_t id, uint8_t* out, uint32_t capacity) {
    auto found = targetReads.find(id);
    if (found == targetReads.end()) {
        if (state != Failed) failure = "TN_WASM_READ_TARGET: unknown read id";
        return -1;
    }
    auto& read = found->second;
    if (read.status == 0) {
        if (state != Failed) return 0;
        targetReads.erase(found);
        return -1;
    }
    const int status = read.status;
    if (status == 1 && (out == nullptr || capacity < read.bytes.size())) {
        if (state != Failed) failure = "TN_WASM_READ_TARGET: output buffer is too small";
        return -1;
    }
    if (status == 1) std::memcpy(out, read.bytes.data(), read.bytes.size());
    if (status < 0 && state != Failed) {
        // Publish the reason at take, so an intervening frame or another read cannot replace it.
        failure = read.error.empty() ? "TN_WASM_READ_TARGET: the read failed" : std::move(read.error);
    }
    targetReads.erase(found);
    return status;
}

/**
 * PRD-620, three's renderer.compute(node): queues the kernel with its uniform values as of now. A kernel the
 * engine cannot hold refuses here, by name, and leaves the renderer running (tnw_web_error says why).
 */
extern "C" int tnw_web_compute(tn_context_t* context, const uint64_t* node) {
    auto graph = node == nullptr ? shader::graph::Node{} : tn::abi::tslNode(context, *node);
    try {
        if (!graph) throw std::runtime_error("TN_COMPUTE_NODE: renderer.compute takes the node Fn(() => { ... })().compute(count) makes");
        computeQueue.dispatch(graph);
    } catch (const std::exception& error) {
        failure = error.what();
        return 1;
    }
    return 0;
}

/** Runs everything queued so far; a read waits for it. */
extern "C" void tnw_web_compute_flush() {
    tnw_web_poll();
    flushCompute();
}

namespace {
/** getArrayBufferAsync's pending reads by id: the storage buffer's bytes once delivered. */
std::map<uint32_t, PendingRead> storageReads;
uint32_t nextStorageRead = 0;

std::shared_ptr<BufferAttribute> attributeOf(const tn_handle_t* handle) {
    auto* object = handle == nullptr ? nullptr : tn::abi::objectOf(*handle);
    if (!object || (object->cls != "BufferAttribute" && object->cls != "InstancedBufferAttribute")) return nullptr;
    return std::static_pointer_cast<BufferAttribute>(object->ptr);
}
}  // namespace

/** Queues a copy of the attribute's GPU buffer after every kernel queued before; returns its id, or 0. */
extern "C" uint32_t tnw_web_read_storage(const tn_handle_t* attributeHandle) {
    const auto attribute = attributeOf(attributeHandle);
    if (!attribute) {
        failure = "TN_NATIVE_READ_STORAGE: expected the BufferAttribute of a storage buffer";
        return 0;
    }
    const uint32_t id = ++nextStorageRead;
    storageReads[id] = {};
    computeQueue.readback(attribute, [id](GpuStatus status, std::vector<uint8_t> bytes) {
        auto found = storageReads.find(id);
        if (found == storageReads.end()) return;
        found->second.status = status == GpuStatus::Ok ? 1 : -1;
        found->second.bytes = std::move(bytes);
    });
    return id;
}

/** The delivered read's byte length, or 0 while it is pending or failed. */
extern "C" uint32_t tnw_web_read_storage_size(uint32_t id) {
    const auto found = storageReads.find(id);
    return found == storageReads.end() || found->second.status != 1 ? 0 : static_cast<uint32_t>(found->second.bytes.size());
}

/** The read's state (0 pending, 1 delivered, -1 failed); delivered bytes are copied to `out` and the read ends. */
extern "C" int tnw_web_read_storage_take(uint32_t id, uint8_t* out, uint32_t capacity) {
    auto found = storageReads.find(id);
    if (found == storageReads.end()) return -1;
    const int status = found->second.status;
    if (status == 1 && (out == nullptr || capacity < found->second.bytes.size())) return -1;
    if (status == 1) std::memcpy(out, found->second.bytes.data(), found->second.bytes.size());
    if (status != 0) storageReads.erase(found);
    return status;
}

/** three's renderer.deleteAttribute: drops the attribute's GPU copy once the kernels queued so far have run. */
extern "C" int tnw_web_delete_storage(const tn_handle_t* attributeHandle) {
    const auto attribute = attributeOf(attributeHandle);
    if (!attribute) {
        failure = "TN_NATIVE_DELETE_ATTRIBUTE: expected a BufferAttribute";
        return 1;
    }
    computeQueue.release(attribute);
    return 0;
}

/**
 * three's `toneMapping`, `toneMappingExposure`, `outputColorSpace` and `shadowMap.{enabled,type}`,
 * applied before the next frame. A value the engine does not implement is refused by name; a refusal
 * leaves the renderer running.
 */
extern "C" int tnw_web_renderer_state(double toneMapping, double exposure, const char* colorSpace, int shadowEnabled,
                                      double shadowType, double samples, double scale, double detail, int trackTimestamp) {
    std::string refusal;
    const auto next = outputStateOf(toneMapping, exposure, colorSpace, refusal, customToneMapping);
    // PCFShadowMap and PCFSoftShadowMap are the filters the engine draws (PCFShadowFilter, PCFSoftShadowFilter).
    if (next && shadowType != 1 && shadowType != 2) refusal = "shadowMap.type must be PCFShadowMap or PCFSoftShadowMap";
    if (samples != 1 && samples != 4) refusal = "samples must be 1 or 4";
    if (!std::isfinite(scale) || scale < 0.25 || scale > 1) refusal = "renderScale must be between 0.25 and 1";
    if (!std::isfinite(detail) || detail < 0.125 || detail > 1) refusal = "textureDetail must be between 0.125 and 1";
    if (!refusal.empty()) {
        if (state != Failed) failure = "TN_NATIVE_RENDERER_STATE: " + refusal;
        return 1;
    }
    if (next->toneMapping != output.toneMapping || next->toneMappingExposure != output.toneMappingExposure ||
        next->srgb != output.srgb || next->customToneMapping != output.customToneMapping) {
        output = *next;
        outputChanged = true;
    }
    shadowMap = shadowEnabled != 0;
    shadowMapType = static_cast<int>(shadowType);
    sampleCount = static_cast<uint32_t>(samples);
    renderScale = static_cast<float>(scale);
    textureDetail = detail;
    timestampTracking = trackTimestamp != 0;
    if (renderer) renderer->setGpuTimer(timestampTracking);
    return 0;
}

/**
 * three's RenderPipeline: the TSL graph between the scene and the output, by its tn_tsl_* id in
 * `context`, or none (null). The same graph again is a no-op, as RenderPipeline.render() hands it
 * every frame (PRD-540; the V8 player's setPostGraph).
 */
extern "C" int tnw_web_set_post(tn_context_t* context, const uint64_t* node, int toneMapping) {
    static shader::graph::Node current;
    shader::graph::Node graph;
    if (node != nullptr) {
        graph = tn::abi::tslNode(context, *node);
        if (!graph) return fail("TN_WASM_POST: not a TSL node of this context");
    }
    if (toneMapping) { customToneMapping = graph; return 0; }
    if (graph == current) return 0;
    current = graph;
    pendingPost = graph;
    postChanged = true;
    return 0;
}

namespace {
std::string loadFailure;  // why the last tnw_web_load_gltf refused; never fails the host itself
// The files a model names by relative uri (shared images the cook writes beside it), put there by the
// page before the load, since the host reads no files of its own.
struct GltfFile {
    std::vector<uint8_t> bytes;
    std::shared_ptr<TextureSource> resident;
    bool immutable = false;
};
using GltfFiles = std::map<std::string, GltfFile>;
GltfFiles modelFiles;
// The pictures inside the next model that the browser decoded, by glTF image index.
using GltfImages = std::map<std::size_t, std::shared_ptr<const ExternalImage>>;
GltfImages modelImages;

#if TN_WEB_GLTF
gltf::LoadResult loadModel(std::span<const uint8_t> bytes, const GltfFiles& files, const GltfImages& images) {
    gltf::LoadOptions options;
    if (!images.empty()) options.externalImage = [&images](std::size_t index) -> std::shared_ptr<const ExternalImage> {
        const auto found = images.find(index);
        return found == images.end() ? nullptr : found->second;
    };
    options.readUri = [&files](const std::string& uri) -> std::span<const uint8_t> {
        const auto found = files.find(uri);
        return found == files.end() ? std::span<const uint8_t>{} : std::span<const uint8_t>(found->second.bytes);
    };
    options.immutableUri = [&files](const std::string& uri) {
        const auto found = files.find(uri);
        return found != files.end() && found->second.immutable;
    };
    try {
        return gltf::load(bytes, options);
    } catch (const std::exception& error) {
        // A decode that ran the heap out (std::bad_alloc on a job pool worker) is named, not an opaque Wasm throw.
        gltf::LoadResult failed;
        failed.error = std::string("TN_WASM_GLTF_LOAD_FAILED: ") + error.what();
        return failed;
    }
}

/**
 * A loaded model into `context`: the default scene, each clip, then every scene in file order; the default
 * scene is the same handle as its entry in the list. 0, or 1 with loadFailure set.
 */
int shareModel(tn_context_t* context, const gltf::LoadResult& loaded, tn_handle_t* out, uint32_t capacity,
               uint32_t* count, uint32_t* scenes) {
    if (!loaded.error.empty()) return loadFailure = loaded.error, 1;
    if (!loaded.scene) return loadFailure = "TN_WASM_GLTF: the file has no scene", 1;
    bool undecoded = false;
    loaded.scene->traverse([](Object3D& object, void* result) {
        auto* mesh = dynamic_cast<Mesh*>(&object);
        if (!mesh || !mesh->material) return;
        for (const auto& [slot, map] : mesh->material->maps)
            if (map && !map->hasImage()) *static_cast<bool*>(result) = true;
    }, &undecoded);
    if (undecoded) return loadFailure = "TN_NATIVE_GLTF_IMAGE_UNSUPPORTED: the model has undecoded images", 1;
    const auto clips = static_cast<uint32_t>(loaded.animations.size());
    *scenes = static_cast<uint32_t>(loaded.scenes.size());
    *count = 1 + clips + *scenes;
    if (!out || capacity < *count) return loadFailure = "TN_WASM_GLTF_CAPACITY", 1;
    for (uint32_t i = 0; i < clips; ++i)
        out[1 + i] = tn::abi::shareObject(context, "AnimationClip", loaded.animations[i]);
    bool shared = false;
    for (uint32_t i = 0; i < *scenes; ++i) {
        if (loaded.scenes[i]) {
            loaded.scenes[i]->traverse([](Object3D& node, void*) { node.enableTrackedTransform(); }, nullptr);
        }
        out[1 + clips + i] = tn::abi::shareObject(context, "Group", loaded.scenes[i]);
        if (loaded.scenes[i] == loaded.scene) out[0] = out[1 + clips + i], shared = true;
    }
    if (!shared) {
        loaded.scene->traverse([](Object3D& node, void*) { node.enableTrackedTransform(); }, nullptr);
        out[0] = tn::abi::shareObject(context, "Group", loaded.scene);
    }
    return 0;
}

/**
 * One model loading off the main thread (PRD-860): Midway's late fleet spent 2.4 s of play in
 * tnw_web_load_gltf, one synchronous 100-500 ms task per hull. The loader thread owns `bytes` and
 * `files` until `done`; then the main thread owns `result`.
 */
struct GltfJob {
    std::vector<uint8_t> bytes;
    GltfFiles files;
    GltfImages images;
    gltf::LoadResult result;
    std::atomic<uint32_t> done{0};
};
std::map<uint32_t, std::shared_ptr<GltfJob>> gltfJobs;  // main thread only
uint32_t lastGltfJob = 0;

void runGltfJob(GltfJob& job) {
    job.result = loadModel(job.bytes, job.files, job.images);
    job.bytes = {};
    job.files = {};
    job.images = {};
    job.done.store(1, std::memory_order_release);
#ifdef __EMSCRIPTEN_PTHREADS__
    emscripten_futex_wake(&job.done, 1);
#endif
}

#ifdef __EMSCRIPTEN_PTHREADS__
// Bounded model jobs. A model can use the shared fork-join pool; another caller runs its items inline.
struct GltfLoaderPool {
    std::mutex mutex_;
    std::condition_variable work_;  // TN_WORKER_ONLY: the loader parks here; the main thread only notifies
    std::deque<std::shared_ptr<GltfJob>> pending_;
    unsigned workers_ = 0;

    void run() {
        for (;;) {
            std::shared_ptr<GltfJob> next;
            {
                std::unique_lock lock(mutex_);
                work_.wait(lock, [this] { return !pending_.empty(); });  // TN_WORKER_ONLY: a loader thread entry; begin only notifies.
                next = std::move(pending_.front());
                pending_.pop_front();
            }
            runGltfJob(*next);
        }
    }
};

void queueGltfJob(std::shared_ptr<GltfJob> job) {
    static GltfLoaderPool* const loader = [] {
        // Initialize the shared pool on its owner before model threads can ask for it concurrently.
        (void)JobPool::shared();
        auto* pool = new GltfLoaderPool();
        const unsigned count = std::clamp(std::thread::hardware_concurrency() / 2, 1u, 4u);
        for (unsigned i = 0; i < count; ++i) {
            try {
                std::thread([pool] { pool->run(); }).detach();
                ++pool->workers_;
            } catch (const std::system_error&) {
                break;
            }
        }
        return pool;
    }();
    if (loader->workers_ == 0) {
        runGltfJob(*job);
        return;
    }
    {
        std::lock_guard lock(loader->mutex_);
        loader->pending_.push_back(std::move(job));
    }
    loader->work_.notify_one();
}
#else
// No threads in this build (no cross-origin isolation): the load runs at begin, as tnw_web_load_gltf does.
void queueGltfJob(std::shared_ptr<GltfJob> job) { runGltfJob(*job); }
#endif
#endif
}

/** Keeps one file for the next tnw_web_load_gltf calls, by the uri the model names it with. */
extern "C" int tnw_web_gltf_file(const char* uri, const uint8_t* bytes, uint32_t size, uint32_t immutable) {
    if (!uri || (!bytes && size)) return 1;
    GltfFile file;
    file.immutable = immutable != 0;
    if (size != 0) file.bytes.assign(bytes, bytes + size);
#if TN_WEB_GLTF
    if (size == 0 && file.immutable) {
        file.resident = gltf::findCookedImage(uri);
        if (!file.resident) return 2;
    }
#endif
    modelFiles[uri] = std::move(file);
    return 0;
}

extern "C" int tnw_web_has_decoded_image(const char* uri) {
#if TN_WEB_GLTF
    return uri && gltf::findCookedImage(uri) ? 1 : 0;
#else
    (void)uri;
    return 0;
#endif
}

/** Image `index` of the next model is the bitmap the facade holds as `id`: the loader decodes and keeps no bytes of it. */
extern "C" int tnw_web_gltf_image(uint32_t index, uint32_t id, uint32_t w, uint32_t h) {
    if (w == 0 || h == 0) return 1;
    modelImages[index] = hostImage(id, w, h);
    return 0;
}

/** Drops every file and picture kept for the next model. */
extern "C" void tnw_web_gltf_files_clear() {
    modelFiles.clear();
    modelImages.clear();
}

/** Why the last tnw_web_load_gltf call refused, or empty. */
extern "C" const char* tnw_web_load_error() { return loadFailure.c_str(); }

/**
 * A GLB through the engine's own glTF loader (PRD-540), the same C++ the V8 player's loadAsset runs:
 * the default scene, then each animation clip, then every scene in file order, as handles in
 * `context`. `out` holds `capacity` handles; `count` answers how many there are (scene + clips +
 * scenes), so a short buffer can be retried, and `scenes` how many of them are scenes. The default
 * scene is the same handle as its entry in the scene list, as GLTFLoader's `scene` is one of its
 * `scenes`: a model that keeps each LOD level as a named scene (`fir_lod1`) finds every level.
 * Returns 0, or 1 with tnw_web_load_error set. A model whose images did not decode is refused by
 * name, as on V8, rather than drawn without its textures.
 */
extern "C" int tnw_web_load_gltf(tn_context_t* context, const uint8_t* bytes, uint32_t size, tn_handle_t* out,
                                 uint32_t capacity, uint32_t* count, uint32_t* scenes) {
    loadFailure.clear();
#if TN_WEB_GLTF
    if (!context || !bytes || !size || !count || !scenes) return loadFailure = "TN_WASM_GLTF: invalid arguments", 1;
    return shareModel(context, loadModel(std::span<const uint8_t>(bytes, size), modelFiles, modelImages), out, capacity, count, scenes);
#else
    (void)context; (void)bytes; (void)size; (void)out; (void)capacity; (void)count; (void)scenes;
    loadFailure = "TN_WASM_GLTF_UNAVAILABLE: this web engine was built without cgltf";
    return 1;
#endif
}

/// The last id that arrived without a manifest entry, so the report prints once per id, not per frame.
static int unknownFrameField = 0;

/**
 * tnw_web_load_gltf off the main thread: copies `bytes`, takes every file tnw_web_gltf_file kept, and
 * returns a ticket (0 on bad arguments or a build without cgltf). Wait for its completion word, then
 * tnw_web_load_gltf_finish shares the model into a context.
 */
extern "C" uint32_t tnw_web_load_gltf_begin(const uint8_t* bytes, uint32_t size) {
#if TN_WEB_GLTF
    if (!bytes || !size) return 0;
    auto job = std::make_shared<GltfJob>();
    job->bytes.assign(bytes, bytes + size);
    job->files = std::exchange(modelFiles, {});
    job->images = std::exchange(modelImages, {});
    gltfJobs[++lastGltfJob] = job;
    queueGltfJob(std::move(job));
    return lastGltfJob;
#else
    (void)bytes; (void)size;
    return 0;
#endif
}

/** The facade waits on this word with Atomics.waitAsync. It stays live until finish takes the ticket. */
extern "C" uint32_t* tnw_web_load_gltf_completion(uint32_t ticket) {
#if TN_WEB_GLTF
    static_assert(sizeof(std::atomic<uint32_t>) == sizeof(uint32_t));
    const auto found = gltfJobs.find(ticket);
    return found == gltfJobs.end() ? nullptr : reinterpret_cast<uint32_t*>(&found->second->done);
#else
    (void)ticket;
    return nullptr;
#endif
}

/** 1 once the ticket's load ended (or the ticket is unknown, so finish answers why), else 0. */
extern "C" int tnw_web_load_gltf_done(uint32_t ticket) {
#if TN_WEB_GLTF
    const auto found = gltfJobs.find(ticket);
    const bool ended = found == gltfJobs.end() || found->second->done.load(std::memory_order_acquire);
    if (ended) tn_web_refresh_views();
    return ended ? 1 : 0;
#else
    (void)ticket;
    return 1;
#endif
}

/**
 * tnw_web_load_gltf's answer for a finished ticket: 0 with the handles in `out`, or 1 with
 * tnw_web_load_error set. A short `out` (TN_WASM_GLTF_CAPACITY) keeps the ticket for a retry.
 */
extern "C" int tnw_web_load_gltf_finish(tn_context_t* context, uint32_t ticket, tn_handle_t* out, uint32_t capacity,
                                        uint32_t* count, uint32_t* scenes) {
    loadFailure.clear();
#if TN_WEB_GLTF
    const auto found = gltfJobs.find(ticket);
    if (!context || !count || !scenes || found == gltfJobs.end() || !found->second->done.load(std::memory_order_acquire))
        return loadFailure = "TN_WASM_GLTF: no finished load for this ticket", 1;
    const int status = shareModel(context, found->second->result, out, capacity, count, scenes);
    if (status == 0 || loadFailure != "TN_WASM_GLTF_CAPACITY") gltfJobs.erase(found);
    return status;
#else
    (void)context; (void)ticket; (void)out; (void)capacity; (void)count; (void)scenes;
    loadFailure = "TN_WASM_GLTF_UNAVAILABLE: this web engine was built without cgltf";
    return 1;
#endif
}

extern "C" double tnw_web_staged_draw_frame(double scene, double camera, double object) {
    return renderer ? double(renderer->stagedDrawFrame(scene, camera, object)) : 0;
}

/**
 * One number of the last frame's telemetry, by the field names in
 * `packages/three-native/api/web-frame-fields.json`: draws and triangles, the setup work a steady
 * frame must not add to, the GPU sample and its segments, the temporal pass, the shadow maps and the
 * CPU stage meters. Generation writes the names here (`web_frame_fields.h`) and in the facade
 * (`src/generated/web-frame-fields.ts`) from that one file.
 *
 * An id the manifest does not declare is refused: it prints `TN_WEB_FRAME_UNKNOWN_FIELD` once and
 * answers NaN, because a zero would read as a real measurement from a table that never had it.
 */
extern "C" double tnw_web_frame(int field) {
    // An id the manifest does not declare is a facade built against another field table. Refused
    // before anything else, because a renderer that does not exist yet would answer a silent zero.
    if (!tn_is_web_frame_field(field)) {
        if (unknownFrameField != field) {
            unknownFrameField = field;
            std::fprintf(stderr, "TN_WEB_FRAME_UNKNOWN_FIELD %d\n", field);
        }
        return std::numeric_limits<double>::quiet_NaN();
    }
    // The CPU stage meters on and off (PRD-771); a static switch, so it answers before the renderer
    // exists. On until a page asks otherwise.
    if (field == TN_WEB_FRAME_CPU_METERS_ON || field == TN_WEB_FRAME_CPU_METERS_OFF) {
        Renderer::setCpuMeters(field == TN_WEB_FRAME_CPU_METERS_ON);
        return 0;
    }
    if (field == TN_WEB_FRAME_FRAME_SNAPSHOT) {
        for (int id = 0; id < int(std::size(frameBlock)); ++id) {
            const bool acts = id == TN_WEB_FRAME_GPU_BUSY || id == TN_WEB_FRAME_FIRST_WORLD_FRAME_DRAWN ||
                              id == TN_WEB_FRAME_FRAME_SNAPSHOT || !tn_is_web_frame_field(id);
            frameBlock[id] = acts ? std::numeric_limits<double>::quiet_NaN() : tnw_web_frame(id);
        }
        return double(reinterpret_cast<uintptr_t>(frameBlock));
    }
    if (!renderer) return 0;
    if (!lastDrawn) lastDrawn = renderer.get();
    switch (field) {
        case TN_WEB_FRAME_DEBUG_TIMESTAMP_ON: renderer->setDebugTimestampRequested(true); return 0;
        case TN_WEB_FRAME_DEBUG_TIMESTAMP_OFF: renderer->setDebugTimestampRequested(false); return 0;
        // three's renderer.info.render counts every pass of a render(), the shadow pass's included, as the
        // V8 player's frameDrawn does: one scene is counted the same on every backend.
        case TN_WEB_FRAME_DRAWS: return double(lastDrawn->lastFrame().draws + lastDrawn->lastFrame().shadowDraws);
        case TN_WEB_FRAME_TRIANGLES: return double(lastDrawn->lastFrame().triangles + lastDrawn->lastFrame().shadowTriangles);
        case TN_WEB_FRAME_PIPELINE_COMPILES: return double(renderer->pipelines().compiles());
        case TN_WEB_FRAME_PIPELINE_LOOKUPS: return double(renderer->pipelines().textLookups());
        case TN_WEB_FRAME_BIND_GROUPS_CREATED: return double(bindGroupsCreated());
        case TN_WEB_FRAME_GRAPH_KEY_BUILDS: return double(shader::graph::keyBuilds());
        case TN_WEB_FRAME_PROGRAMS: return double(renderer->programCount());
        case TN_WEB_FRAME_GPU_MS: return renderer->lastGpuMs();
        case TN_WEB_FRAME_GPU_SAMPLES: return double(renderer->gpuSamples());
        case TN_WEB_FRAME_GPU_SOURCE_FRAME: return double(renderer->gpuSourceFrame());
        case TN_WEB_FRAME_GPU_TIMER_AVAILABLE: return renderer->gpuTimerAvailable() ? 1 : 0;
        case TN_WEB_FRAME_UPLOAD_QUEUE_DEPTH: return double(renderer->uploadQueueDepth());
        case TN_WEB_FRAME_UPLOAD_BYTES_PER_FRAME: return double(renderer->uploadBytesPerFrame());
        // PRD-867: the renderer's device takes BC7 (texture-compression-bc), so a KTX2 transcodes to it.
        case TN_WEB_FRAME_TEXTURE_COMPRESSION_BC: return compressedTextureTarget().load() == kTextureBC7Format ? 1 : 0;
        case TN_WEB_FRAME_GPU_BUSY:
            tnw_web_poll();  // delivers the work-done callbacks that advance completedSerial
            return frameGate.decline(renderer->gpu().completedSerial(), emscripten_get_now(), renderer->lastGpuMs()) ? 1 : 0;
        case TN_WEB_FRAME_ENVIRONMENT_PENDING: return renderer->environmentPending() ? 1 : 0;
        case TN_WEB_FRAME_TEMPORAL_ACTIVE: return renderer->temporalStatus().active ? 1 : 0;
        case TN_WEB_FRAME_TEMPORAL_FRAME: return double(renderer->temporalStatus().frame);
        case TN_WEB_FRAME_TEMPORAL_HISTORY_VALID: return renderer->temporalStatus().historyValid ? 1 : 0;
        case TN_WEB_FRAME_TEMPORAL_JITTER_X: return renderer->temporalStatus().jitterX;
        case TN_WEB_FRAME_TEMPORAL_JITTER_Y: return renderer->temporalStatus().jitterY;
        case TN_WEB_FRAME_SAMPLE_COUNT: return double(renderer->sampleCount());
        // The sample field 7 reports, by what drew it: 19 shadow passes, 20 the scene pass, 21 other passes, 22 the
        // output pass, 23 the screen-space gather (frame_gpu_timer.h). They sum to field 7.
        case TN_WEB_FRAME_GPU_SEGMENT_SHADOW: case TN_WEB_FRAME_GPU_SEGMENT_SCENE: case TN_WEB_FRAME_GPU_SEGMENT_OTHER: case TN_WEB_FRAME_GPU_SEGMENT_OUTPUT: case TN_WEB_FRAME_GPU_SEGMENT_GATHER: return renderer->lastGpuSegments()[size_t(field - TN_WEB_FRAME_GPU_SEGMENT_SHADOW)];
        // PRD-650: the lamp maps apart from the sun's. 24 their GPU time (a part of field 7, beside 19), 25 the
        // lamp maps the last frame redrew, 26 their draws, and 27 every shadow draw, so 27 - 26 is the sun's.
        case TN_WEB_FRAME_GPU_SEGMENT_LAMP_SHADOW: return renderer->lastGpuSegments()[kGpuLampShadowSegment];
        case TN_WEB_FRAME_LAMP_REDRAWS: return double(renderer->lastFrame().lampRedraws);
        case TN_WEB_FRAME_LAMP_SHADOW_DRAWS: return double(renderer->lastFrame().lampShadowDraws);
        case TN_WEB_FRAME_SHADOW_DRAWS: return double(renderer->lastFrame().shadowDraws);
        // 28 and 29: the smallest and largest edge of the lamp maps the footprint sized (0 without one).
        case TN_WEB_FRAME_LAMP_MAP_MIN: return double(renderer->lampShadowExtent()[0]);
        case TN_WEB_FRAME_LAMP_MAP_MAX: return double(renderer->lampShadowExtent()[1]);
        // 30 to 33: the temporal resolve's newest counted frame (one in 16): the pixels whose history it discarded, the
        // pixels whose history it pulled into the colour neighbourhood, the pixel count of that frame and its frame number.
        case TN_WEB_FRAME_TEMPORAL_REJECTED: return double(renderer->temporalStatus().rejected);
        case TN_WEB_FRAME_TEMPORAL_CLAMPED: return double(renderer->temporalStatus().clamped);
        case TN_WEB_FRAME_TEMPORAL_PIXELS: return double(renderer->temporalStatus().pixels);
        case TN_WEB_FRAME_TEMPORAL_COUNTED_FRAME: return double(renderer->temporalStatus().countedFrame);
        case TN_WEB_FRAME_TEMPORAL_UPSCALE: return renderer->temporalUpscale() ? 1 : 0;
        case TN_WEB_FRAME_INPUT_WIDTH: return renderer->inputWidth();
        case TN_WEB_FRAME_INPUT_HEIGHT: return renderer->inputHeight();
        case TN_WEB_FRAME_TEMPORAL_JITTER_LENGTH: return renderer->traaDebugPass() ? renderer->traaDebugPass()->status().jitterLength : 0;
        case TN_WEB_FRAME_WIDTH: return renderer->width();
        case TN_WEB_FRAME_HEIGHT: return renderer->height();
        // PRD-754, 60 to 65: the draws the main pass recorded into its bundle,
        // why its key moved (Renderer::RecordCause), the draws the aux and velocity passes recorded, the ms spent
        // recording bundles, and the ms spent encoding the shadow passes directly. Zero while every bundle holds.
        case TN_WEB_FRAME_MAIN_RECORDED: return double(renderer->lastFrame().mainRecorded);
        case TN_WEB_FRAME_RECORD_CAUSE: return double(renderer->lastFrame().recordCause);
        case TN_WEB_FRAME_AUX_RECORDED: return double(renderer->lastFrame().auxRecorded);
        case TN_WEB_FRAME_RECORD_MS: return renderer->lastFrame().recordMs;
        case TN_WEB_FRAME_SHADOW_ENCODE_MS: return renderer->lastFrame().shadowEncodeMs;
        case TN_WEB_FRAME_SHADOW_RECORDED: return double(renderer->lastFrame().shadowRecorded);  // the shadow passes' draws recorded into bundles
        // 66 to 70: running CPU ms of the renderer's costly stages, every render summed (Renderer::CpuStage): the virtual
        // shadow pages and caster bounds, the draw plan, the shadow passes' draw lists, the whole prepare half, the encode half.
        case TN_WEB_FRAME_CPU_VIRTUAL_PAGES_MS: case TN_WEB_FRAME_CPU_PLAN_MS: case TN_WEB_FRAME_CPU_SHADOW_BUILD_MS: case TN_WEB_FRAME_CPU_PREPARE_MS: case TN_WEB_FRAME_CPU_ENCODE_MS: return renderer->cpuStageMs(Renderer::CpuStage(field - TN_WEB_FRAME_CPU_VIRTUAL_PAGES_MS));
        // 71 and 72: the startup's first real frame (ABI 8). 71 counts the ordinary world submissions that encoded since
        // the page started drawing: a bake step, a compile, an overlay, a declined frame or a failed one never advances it,
        // and core compares it with the generation it saw when it engaged the hold. 72 is 1 once the shadow inputs those
        // frames sample exist: every active virtual shadow has mapped its clip levels, and a scene with none, or with only
        // the ordinary maps a successful encode already drew, is ready. A shadow draw count is not this answer, and only a
        // held frame recomputes it.
        case TN_WEB_FRAME_WORLD_SUBMISSIONS: return double(worldSubmissions);
        case TN_WEB_FRAME_SHADOW_INPUTS_READY: return shadowInputsReady ? 1 : 0;
        // 86: 1 once the first world frame drawn after the hold came off has finished on the GPU, so the display shows
        // it. A draw the gate accepted only says it was queued: a software rasteriser takes tens of seconds to finish it.
        case TN_WEB_FRAME_FIRST_WORLD_FRAME_DRAWN:
            tnw_web_poll();  // delivers the work-done callbacks that advance completedSerial
            return firstPresentedSerial != 0 && renderer->gpu().completedSerial() >= firstPresentedSerial ? 1 : 0;
        // 40: the shadow maps the last frame kept because nothing they draw changed (sun or lamp, not virtual);
        // 41: the bytes of per-draw uniforms it uploaded.
        // 85 (PRD-770): the shadow passes' triangles, which field 1 adds in. With 27 (every shadow draw) it splits fields
        // 0 and 1 into the main pass and the shadow passes, as three counts a nested shadow render apart from the main one.
        case TN_WEB_FRAME_SHADOW_TRIANGLES: return double(lastDrawn->lastFrame().shadowTriangles);
        case TN_WEB_FRAME_PREPASS_DRAWS: return double(lastDrawn->lastFrame().prepassDraws);
        case TN_WEB_FRAME_KEPT_SHADOW_MAPS: return double(renderer->lastFrame().keptShadowMaps);
        case TN_WEB_FRAME_UNIFORM_BYTES: return double(renderer->lastFrame().uniformBytes);
        // PRD-771, 73 to 77: running ms, every render summed, like 66 to 70. 73 the post effects' and output pass's share of
        // the encode half (inside 70); 74 the scene half of RenderDatabase::render (joints, scene walk, shadow sync);
        // 75 the whole main-view tnw_web_render, of which 76 is the queued kernels' flush and 77 the batched queue submit.
        case TN_WEB_FRAME_CPU_POST_MS: return renderer->cpuStageMs(Renderer::CpuPost);
        case TN_WEB_FRAME_SCENE_MS: return database.sceneMs();
        case TN_WEB_FRAME_HOST_RENDER_MS: return hostRenderMs;
        case TN_WEB_FRAME_HOST_COMPUTE_MS: return hostComputeMs;
        case TN_WEB_FRAME_HOST_SUBMIT_MS: return hostSubmitMs;
        // 79 and 80: the tnw_web_poll that opens a render, and the render's tail (surface texture release, frame gate, diagnostics).
        case TN_WEB_FRAME_HOST_POLL_MS: return hostPollMs;
        case TN_WEB_FRAME_HOST_TAIL_MS: return hostTailMs;
        case TN_WEB_FRAME_RENDERER_MS: return database.rendererMs();
        case TN_WEB_FRAME_HOST_DATABASE_MS: return hostDatabaseMs;
        case TN_WEB_FRAME_HOST_TARGET_MS: return hostTargetMs;
        // PRD-762: the levels the virtual shadows still owe a render after the last one, -1 with none. Core's
        // VirtualShadowNode reads it as `deferred`, so a game waiting for its shadow to cover new terrain sees it settle.
        case TN_WEB_FRAME_VIRTUAL_SHADOW_PENDING_LEVELS: return double(renderer->virtualShadowPendingLevels());
        case TN_WEB_FRAME_VIRTUAL_SHADOW_RENDERED_LEVELS: return double(renderer->lastFrame().virtualShadowRenderedLevels);
        case TN_WEB_FRAME_CPU_METERS_ACTIVE: return Renderer::cpuMeters() ? 1 : 0;  // the stage meters on (the page lists the totals only while they run)
        // 78: the address of the array above, as a number; the page reads 18 doubles from it after each render.
        case TN_WEB_FRAME_STAGE_TOTALS_ADDRESS: return double(reinterpret_cast<uintptr_t>(stageTotals));
        default:
            // An id the manifest does not declare: a facade built against another field table.
            // Say which one once, and answer NaN so the caller sees a broken number rather than a
            // zero it would read as a real measurement.
            if (unknownFrameField != field) {
                unknownFrameField = field;
                std::fprintf(stderr, "TN_WEB_FRAME_UNKNOWN_FIELD %d\n", field);
            }
            return std::numeric_limits<double>::quiet_NaN();
    }
}
