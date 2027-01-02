export * from "./core-three.mjs";
// three/webgpu's `TSL` is the three/tsl namespace, as upstream exports it.
// biome-ignore lint/style/useNamingConvention: three's export name.
export * as TSL from "./core-tsl.mjs";
export { ShadowBaseNode } from "../../../../three-native/src/shadow-node.ts";
import { detachVirtualShadow, shadowFilterOptions, virtualShadowOptions, syncVirtualShadowLods } from "../../../../three-native/src/shadow-node.ts";
// Native VSM configuration crosses the same LightShadow registry setter as the Wasm facade.
for (const name of ["DirectionalLightShadow", "PointLightShadow", "SpotLightShadow"]) {
  const prototype = globalThis[name]?.prototype;
  for (const [property, translate] of [["shadowNode", virtualShadowOptions], ["filterNode", shadowFilterOptions]]) {
    const set = prototype && Object.getOwnPropertyDescriptor(prototype, property)?.set;
    if (!set) continue;
    const nodes = new WeakMap();
    Object.defineProperty(prototype, property, {
      configurable: true,
      get() { return nodes.get(this) ?? null; },
      set(value) { if (property === "shadowNode" && nodes.get(this) === value) return; set.call(this, translate(value, (command) => set.call(this, command))); if (nodes.get(this) !== value) detachVirtualShadow(nodes.get(this)); nodes.set(this, value); },
    });
  }
}
import { BufferAttribute, Color, DataTexture, Material, NormalBlending } from "./core-three.mjs";
import { unsupportedExport } from "../../../../three-native/src/refused.ts";
import { IndirectStorageBufferAttribute, PassNode, StorageBufferAttribute, StorageInstancedBufferAttribute, syncUniforms, updateSecondaryPasses } from "./core-tsl.mjs";
import { readStorageBytes } from "../../../../three-native/src/storage.ts";
import { GAME_SPANS } from "../../../../core/src/profiling/Spans.ts";
import { defineToneMappingLibrary } from "../../../../three-native/src/tone-mapping.ts";
import { ShadowMap } from "../../../../three-native/src/shadow-map.ts";
import { defineSphereReflectionCapture } from "../../../../three-native/src/sphere-reflection-capture.ts";
import { defineRenderTargets, textureCopyArguments } from "../../../../three-native/src/render-target.ts";
import { defineQuadMesh } from "../../../../three-native/src/quad-mesh.ts";
import { defineTempNode } from "../../../../three-native/src/temp-node.ts";
import { defineRendererUtils } from "../../../../three-native/src/renderer-utils.ts";
import { GPU_STAGES, SHADOW_STAGE } from "../../../../three-native/src/gpu-stages.ts";

export const { StorageTexture, Storage3DTexture, MeshBasicNodeMaterial, MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial, SpriteNodeMaterial } = globalThis;
Object.setPrototypeOf(StorageTexture.prototype, globalThis.Texture.prototype);
Object.setPrototypeOf(Storage3DTexture.prototype, globalThis.Texture.prototype);
Object.setPrototypeOf(MeshBasicNodeMaterial.prototype, globalThis.MeshBasicMaterial.prototype);
Object.setPrototypeOf(MeshStandardNodeMaterial.prototype, globalThis.MeshStandardMaterial.prototype);
Object.setPrototypeOf(MeshPhysicalNodeMaterial.prototype, globalThis.MeshPhysicalMaterial.prototype);
Object.setPrototypeOf(SpriteNodeMaterial.prototype, globalThis.SpriteMaterial.prototype);
for (const material of [MeshBasicNodeMaterial, MeshLambertNodeMaterial, MeshPhongNodeMaterial, MeshStandardNodeMaterial, MeshPhysicalNodeMaterial, SpriteNodeMaterial]) {
  material.prototype.isNodeMaterial = true;
  material.prototype[`is${material.name}`] = true;
}

// Core still owns createRenderer/wrapRenderer; the player owns the GPU and draws these handles.
// The facade's backend answers three's adapter request with the player's GPU adapter, so core reads
// the same `adapter.info` identity (and software-adapter verdict) it reads in a browser.
class NativeBackend {
  gpu = { requestAdapter: () => globalThis.tn.requestAdapter() };
  // Pipelines the player's renderer has compiled so far (three counts createRenderPipeline calls on its
  // backend; the engine counts its own pipeline cache). A window's compiles are the difference of two reads.
  pipelineCompiles = () => globalThis.tn.renderInfo().pipelineCompiles;
  // The same cache read now, for core's warm-up report: the engine makes its pipelines in C++, so no hook sees them.
  pipelineCounts = () => globalThis.tn.pipelineCounts?.();
  // The frame the newest resolved GPU time belongs to, as the Wasm backend reports it (core's `stageGpuReading` reads it).
  // The first reader turns the player's frame timing on: an unread timer costs a query resolve and readback per frame.
  #timing = false;
  getTimestampFrames(type) {
    if (type !== "render") return [];
    if (!this.#timing) {
      this.#timing = true;
      globalThis.tn.setGpuTimer(true);
    }
    const { samples, source } = globalThis.tn.renderInfo().gpuTiming;
    return samples > 0 ? [source] : [];
  }
}

// What a uniform hook sees of a render, as the Wasm back end passes it. `hookFrame` gates the FRAME hooks to one run in a
// frame, and moves on once the main scene is published.
let hookFrame = 0;
let published;  // the main render whose draw still waits for the end of the frame callback
let main;
const currentHookFrame = () => published?.frameId ?? hookFrame;
const syncFor = (renderer, scene, camera) => syncUniforms({ renderer, scene, camera, frameId: currentHookFrame() });
const publish = (renderer, scene, camera) => {
  const frame = { renderer, scene, camera, frameId: hookFrame };
  syncUniforms(frame);
  main = published = frame;
  hookFrame += 1;
  Promise.resolve().then(() => { if (published === frame) published = undefined; });  // the callback has returned
};

function drawTarget(renderer, target, root, camera, deferred, layer = 0) {
  syncFor(renderer, root, camera);
  renderer.library.apply(renderer.toneMapping);
  globalThis.tn.setRendererState(renderer);  // the target clears to the renderer's current clear colour
  globalThis.tn.renderTarget(target, root, camera, deferred === true, renderer.autoClear !== false, layer);
  // The main scene draws after this one: give its hooks' values back.
  if (published !== undefined) syncUniforms(published);
}

/** The game's RenderPipeline leaves its installer here, so a warm-up compiles the passes that pipeline draws. */
const PIPELINE_POST = Symbol("tn.pipelinePost");

// Every offscreen PassNode plans its draw into its own target; the player records it in this frame, after the post
// render-to-texture passes when the post graph samples the target, else ahead of the scene pass.
function drawSecondaryPasses(renderer) {
  syncVirtualShadowLods();
  updateSecondaryPasses(() => globalThis.tn.surfaceSize(), (target, root, camera) => drawTarget(renderer, target, root, camera, true));
}

export class WebGPURenderer {
  setPresentationHeld(held) { globalThis.tn.setPresentationHeld?.(held); }
  // The native scene pass draws to the player-owned surface, not a retained frame target.
  supportsRetainedTargetSubrect = false;
  renderScale = 1;
  textureDetail = 1;
  // three's autoClear: false draws into a render target over its contents (the player's own frame always clears).
  autoClear = true;
  get temporalUpscale() { return globalThis.tn.renderInfo().temporalUpscale === true; }
  setRenderScale(scale) {
    if (!Number.isFinite(scale) || scale < 0.25 || scale > 1)
      throw new Error("renderScale must be finite and between 0.25 and 1.");
    this.renderScale = scale;
  }
  constructor({ canvas, antialias = false } = {}) {
    this.domElement = canvas;
    this.samples = antialias ? 4 : 0;
  }
  backend = new NativeBackend();
  // three's `renderer.info`, read from the last frame the player drew (one frame behind the
  // simulation, as a GPU-timed reading is). `reset` has nothing to clear: the player counts per frame.
  info = {
    render: {
      get drawCalls() { return globalThis.tn.renderInfo().drawCalls; },
      get calls() { return globalThis.tn.renderInfo().drawCalls; },
      // The newest resolved GPU time of the whole frame in ms, 0 before one has (the timer starts at the first `getTimestampFrames`).
      get timestamp() { return Math.max(0, globalThis.tn.renderInfo().gpuTiming.ms); },
      get triangles() { return globalThis.tn.renderInfo().triangles; },
    },
    compute: {},
    // What the owned engine adds to three's info, as the Wasm engine does: the samples the scene draws with (1 while the
    // temporal pass replaces multisampling) and that pass's live frame, history and jitter.
    engine: {
      get samples() { return globalThis.tn.renderInfo().samples; },
      get temporal() { return globalThis.tn.renderInfo().temporal; },
      // What core's loading cover waits for, as the Wasm engine reports it.
      get startup() { return globalThis.tn.startupFrames(); },
      get frameSplit() { return globalThis.tn.renderPassInfo?.(); },
      get textureUploads() {
        const { uploadQueueDepth, uploadBytesPerFrame } = globalThis.tn.renderInfo();
        return uploadQueueDepth === undefined ? undefined : { uploadQueueDepth, uploadBytesPerFrame };
      },
      // The GPU ms by named stage (gpu-stages.ts) of that sample; a stage that drew no pass is absent. Segments 0..3 are
      // the shadow, scene, other and output passes, so the named stages follow them in `GPU_STAGES` order.
      get gpuStages() {
        const { segments } = globalThis.tn.renderInfo().gpuTiming;
        const stages = {};
        GPU_STAGES.forEach((name, index) => { if (segments[4 + index] > 0) stages[name] = segments[4 + index]; });
        if (segments[0] > 0) stages[SHADOW_STAGE] = segments[0];
        return stages;
      },
      // The same sample split by pass, as the Wasm engine publishes it (PRD-871): the scene pass, every shadow map (sun
      // and lamps), and the rest (other passes, output, gather). Core's `gpuFrameSample` hands it to TN_FRAME_BUDGET.
      get gpuSplit() {
        const { samples, source, segments } = globalThis.tn.renderInfo().gpuTiming;
        if (!(samples > 0)) return undefined;
        return { frame: source, main: segments[1], shadow: segments[0] + segments[5], other: segments[2] + segments[3] + segments[4] };
      },
    },
    frame: 0,
    reset() {},
  };
  // WebGPURenderer's defaults; the player applies them before each frame it draws.
  shadowMap = new ShadowMap();
  __customToneMapping = null;
  library = defineToneMappingLibrary(
    () => [globalThis.tsl.toneMappingColor(), globalThis.tsl.uniform(1).setName("toneMappingExposure")],
    (node) => { this.__customToneMapping = node; },
  );
  toneMapping = 0;
  toneMappingExposure = 1;
  outputColorSpace = "srgb";
  // three's clear colour and alpha (linear), black and opaque by default; the player clears each frame
  // and each render target to them (`__clearColor`, read by tn.setRendererState).
  __clearColor = [0, 0, 0, 1];
  setClearColor(color, alpha = 1) {
    const value = typeof color === "object" && color !== null ? color : new Color(color);
    this.__clearColor = [value.r, value.g, value.b, alpha];
  }
  getClearColor(target) { return target.setRGB(this.__clearColor[0], this.__clearColor[1], this.__clearColor[2]); }
  getClearAlpha() { return this.__clearColor[3]; }
  setClearAlpha(alpha) { this.__clearColor[3] = alpha; }
  setPixelRatio() {}
  // The player draws at the surface it opened, so the drawing buffer is the CSS size.
  getPixelRatio() { return 1; }
  // The startup script can run before the player opens its window or renderer.
  async init() {
    await globalThis.tn.waitForRenderer();
    return this;
  }
  // WebGPUCapabilities.getMaxAnisotropy: WebGPU samplers clamp maxAnisotropy to 16.
  getMaxAnisotropy() { return 16; }
  setSize(width, height) {
    this.domElement.width = width;
    this.domElement.height = height;
  }
  // The player owns the window, so setSize cannot resize it: the drawing buffer is the surface the player opened.
  getDrawingBufferSize(target) {
    const { width, height } = globalThis.tn.surfaceSize();
    return target.set(width, height);
  }
  // render() publishes the frame, and the player draws it after the frame callback: the engine runs
  // onBeforeRender then, so core's geometry capture keeps its hooks until the next frame.
  drawsAfterFrame = true;
  // core's `ctx.cover`: a static screen stands over the world, so the player's loop draws no world until the next render().
  holdPicture() {
    if (this.__held) return;
    this.__held = true;
    globalThis.tn.holdPicture(true);
  }
  // Every way to draw the world calls this first (render() here and RenderPipeline.render()): it ends a held
  // picture, and an overlay of this frame then lies over the world.
  __drawsWorld() {
    this.__worldFrame = this.info.frame;
    if (!this.__held) return;
    this.__held = false;
    globalThis.tn.holdPicture(false);
  }
  render(scene, camera) {
    this.__drawsWorld();
    updateTempNodes(this, scene, camera);
    drawSecondaryPasses(this);
    globalThis.__tnGameSpan?.(GAME_SPANS.transport, 0);
    try { publish(this, scene, camera); } finally { globalThis.__tnGameSpan?.(GAME_SPANS.transport, 1); }
    globalThis.__tnGameSpan?.(GAME_SPANS.publish, 0);
    try {
      globalThis.tn.scene = scene;
      globalThis.tn.camera = camera;
      this.library.apply(this.toneMapping);
      globalThis.tn.setRendererState(this);
    } finally { globalThis.__tnGameSpan?.(GAME_SPANS.publish, 1); }
  }
  // core's canvas layer (a loading screen, a canvas HUD), drawn over this frame's world with no post and no temporal
  // step (Renderer::overlayRenderer), and never published as tn.scene: as the world, it moved the world's temporal
  // history and metered exposure. A frame core draws no world in (a held loader frame) draws the overlay alone;
  // core advances info.frame once per frame.
  renderOverlay(scene, camera) {
    syncUniforms(main ?? { renderer: this, frameId: hookFrame });  // not the overlay's camera: the main scene draws after this call
    globalThis.tn.renderOverlay(scene, camera, this.__worldFrame === this.info.frame);
  }
  stagedDrawFrame(scene, camera, mesh) {
    return globalThis.tn.stagedDrawFrame(scene?.id ?? -1, camera?.id ?? -1, mesh?.id ?? -1);
  }

  compileAsync(root, camera, scene) {
    syncFor(this, scene ?? root, camera);
    this.library.apply(this.toneMapping);
    globalThis.tn.setRendererState(this);
    this[PIPELINE_POST]?.();
    return globalThis.tn.compileAsync(root, camera, scene);
  }
  // Core warm-up's PMREM preparer (warmup.ts nativeEnvironmentPreparer): the player skips every frame
  // whose environment is not baked yet, so startup waits for the bake instead of counting empty frames.
  // True once baked; false at `deadlineMs` (a performance.now() time).
  async prepareEnvironmentAsync(scene, camera, deadlineMs = Number.POSITIVE_INFINITY) {
    syncFor(this, scene, camera);
    this.library.apply(this.toneMapping);
    globalThis.tn.setRendererState(this);
    this[PIPELINE_POST]?.();
    while (performance.now() < deadlineMs) {
      if (globalThis.tn.prepareEnvironment(scene, camera)) return true;
      // A macrotask: the GPU completion that advances the bake lands between tasks.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return false;
  }
  // PRD-620: three's compute(node | node[]) queues kernels in call order; the player runs them before the
  // frame's passes (and before a render target or a read of one). A dispatch size override has no native form.
  compute(computeNodes, dispatchSize = null) {
    if (dispatchSize !== null) throw new Error("TN_COMPUTE_DISPATCH_SIZE: renderer.compute(nodes, dispatchSize) is not available on the native engine; give the node its count.");
    syncUniforms({ ...main, renderer: this, frameId: currentHookFrame() });
    globalThis.tn.compute(computeNodes);
  }
  async computeAsync(computeNodes, dispatchSize = null) { this.compute(computeNodes, dispatchSize); }
  // The buffer's bytes after every kernel queued before this call.
  getArrayBufferAsync(attribute, target = null, offset = 0, count = -1) {
    return readStorageBytes((a) => globalThis.tn.readStorage(a), attribute, target, offset, count);
  }
  // Drops the attribute's GPU copy; the next use uploads its CPU contents again.
  deleteAttribute(attribute) { globalThis.tn.deleteStorage(attribute); return this; }
  // three's initTexture and copyTextureToTexture (as the Wasm back end's): `source.dataReady = false` uploads nothing,
  // because the copies write the texels. A call before the player opens its renderer runs when it opens.
  initTexture(texture) { globalThis.tn.initTexture(texture, texture?.source?.dataReady === false); }
  copyTextureToTexture(source, destination, srcRegion = null, dstPosition = null, srcLevel = 0, dstLevel = 0) {
    globalThis.tn.copyTexture(source, destination, ...textureCopyArguments(srcRegion, dstPosition, srcLevel, dstLevel));
  }
  dispose() {}
}

// three's render targets (shared with the Wasm back end): render() while a target is set draws into
// it at the call, and readRenderTargetPixelsAsync reads it back once the GPU copy lands.
defineRenderTargets(WebGPURenderer.prototype, (renderer) => ({
  draw: (target, root, camera, layer) => drawTarget(renderer, target, root, camera, false, layer),
  clear: (target, color, depth) => {
    globalThis.tn.setRendererState(renderer);  // the clear colour
    globalThis.tn.clearTarget(target, color, depth);
  },
  read: (target, x, y, width, height) => globalThis.tn.readTarget(target, x, y, width, height),
}));
// three's QuadMesh over the engine Mesh (shared with the Wasm back end).
export const QuadMesh = defineQuadMesh(globalThis);

// three's node base (shared with the Wasm back end): the V8 TSL adapter reads a game node's engine node
// under `threenative.tslNode`, and each top-level render runs the FRAME nodes' updateBefore first. The
// engine's nodes share one prototype of methods; the adapter calls them on the receiver's engine node. `Node` is
// r187's name for it and `TempNode` the deprecated alias (r187 src/nodes/core/TempNode.js:39).
const tslNode = Symbol.for("threenative.tslNode");
const nodeMethods = Object.getPrototypeOf(globalThis.tsl.float(0));
const tempNodes = defineTempNode(nodeMethods, tslNode, (output) => (tslNode in output ? output[tslNode] : output));
export const { Node, TempNode } = tempNodes;
// The game's startup render() runs before the player opens its renderer and draws no frame, so its nodes
// update on the first render() of a drawn frame.
let tempFrame = 0;
const updateTempNodes = (renderer, scene, camera) => {
  if (globalThis.tn.hasRenderer()) tempNodes.update({ renderer, scene, camera, frameId: ++tempFrame });
};

// three's RenderPipeline(renderer, outputNode): the player installs the node graph as its post pass
// (once per graph) and draws it with the renderer's settings.
export class RenderPipeline {
  context = {};
  outputColorTransform = true;
  _source = null;
  _graph = null;
  constructor(renderer, outputNode = null) {
    this.renderer = renderer;
    this.outputNode = outputNode;
    // The post graph sets the main pass's colour targets and sample count, so a warm-up that compiles before the
    // first render() installs it too (as three-native's browser-entry.ts), or every pipeline it builds is one the
    // game never draws, and the first frame compiles them all again on the game thread.
    renderer[PIPELINE_POST] = this._install;
  }
  _install = () => {
    if (this._source !== this.outputNode) {
      this._source = this.outputNode;
      this._graph = null;
    }
    if (!this.outputColorTransform && this.outputNode !== null)
      this._graph ??= globalThis.tsl.pipelineOutput(this.outputNode, 0);
    globalThis.tn.setPostGraph(this.outputColorTransform ? this.outputNode : this._graph);
  };
  render() {
    this.renderer.__drawsWorld();
    this.context.onBeforeRenderPipeline?.();
    try {
    updateTempNodes(this.renderer, globalThis.tn.scene, globalThis.tn.camera);
    drawSecondaryPasses(this.renderer);
    publish(this.renderer, globalThis.tn.scene, globalThis.tn.camera);
    this.renderer.library.apply(this.renderer.toneMapping);
    globalThis.tn.setRendererState(this.renderer);
    this._install();
    } finally { this.context.onAfterRenderPipeline?.(); }
  }
  dispose() {
    if (this.renderer[PIPELINE_POST] === this._install) delete this.renderer[PIPELINE_POST];
    globalThis.tn.setPostGraph(null);
  }
}
// three's PassNode: pass() is the frame's pass; `new PassNode(PassNode.COLOR, scene, camera)` is an offscreen one (pass-node.ts).
export { PassNode };
// three's NodeUpdateType, the constants a node's update schedule names.
export const NodeUpdateType = Object.freeze({ NONE: "none", FRAME: "frame", RENDER: "render", OBJECT: "object" });
// three's StorageBufferAttribute, StorageInstancedBufferAttribute and IndirectStorageBufferAttribute: BufferAttributes
// that TSL storage() binds as storage buffers, and that a geometry's setIndirect() takes (defined with the storage
// nodes, in core-tsl.mjs).
export { StorageBufferAttribute, StorageInstancedBufferAttribute, IndirectStorageBufferAttribute };
export const MeshMatcapNodeMaterial = unsupportedExport("MeshMatcapNodeMaterial");
export const MeshNormalNodeMaterial = unsupportedExport("MeshNormalNodeMaterial");
export const MeshToonNodeMaterial = unsupportedExport("MeshToonNodeMaterial");

// three's BlendMode (renderers/common/BlendMode.js): the blend state an MRT output names through
// `mrt.setBlendMode(name, mode)`. The factor and equation values are three's own constants.
export class BlendMode {
  constructor(blending = NormalBlending) {
    this.blending = blending;
    this.blendSrc = 204; // SrcAlphaFactor
    this.blendDst = 205; // OneMinusSrcAlphaFactor
    this.blendEquation = 100; // AddEquation
    this.blendSrcAlpha = null;
    this.blendDstAlpha = null;
    this.blendEquationAlpha = null;
    this.premultiplyAlpha = false;
  }
  copy(source) { return Object.assign(this, source); }
  clone() { return new this.constructor().copy(this); }
}

// three's ReadbackBuffer (shared with the Wasm back end).
export { ReadbackBuffer } from "../../../../three-native/src/storage.ts";

export const NodeMaterial = globalThis.NodeMaterial;
Object.setPrototypeOf(NodeMaterial.prototype, Material.prototype);
NodeMaterial.prototype.isNodeMaterial = true;
for (const Type of [MeshLambertNodeMaterial, MeshPhongNodeMaterial]) {
  Object.setPrototypeOf(Type.prototype, NodeMaterial.prototype);
  Type.prototype["is" + Type.name.replace("Node", "")] = true;
}
// three's RendererUtils state save/restore (shared with the Wasm back end).
export const RendererUtils = defineRendererUtils(Color);
// Refused at use: only VirtualShadowNode.setup builds one, and the engine draws that map in C++.
export const AssignNode = unsupportedExport("AssignNode");
export const ProjectorLight = globalThis.ProjectorLight ?? unsupportedExport("ProjectorLight");
export const IESSpotLight = globalThis.IESSpotLight ?? unsupportedExport("IESSpotLight");
export const ClippingGroup = globalThis.ClippingGroup ?? unsupportedExport("ClippingGroup");
export const BundleGroup = globalThis.BundleGroup ?? unsupportedExport("BundleGroup");
export const EventNode = unsupportedExport("EventNode");

WebGPURenderer.prototype.SphereReflectionCapture = defineSphereReflectionCapture(
  async (scene, x, y, z, size, face, renderer) => {
    // A face is a render of `scene` (three's CubeCamera.update): its FRAME nodes update first, once per frame, so a
    // sky node's look-up tables are drawn before a face reads them (the Wasm back end does the same).
    if (globalThis.tn.hasRenderer()) tempNodes.update({ renderer, scene, frameId: tempFrame });
    syncFor(renderer, scene);
    const captured = globalThis.tn.captureFace(scene, x, y, z, size, face);
    if (published !== undefined) syncUniforms(published);
    const bytes = await captured;
    return bytes === null ? null : new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  }, DataTexture,
);
