/**
 * What a web game's `three`, `three/webgpu` and `three/tsl` imports become under
 * `engine: "threenative"` (PRD-540): every upstream export name, bound to the Wasm engine or refused.
 *
 * Registry classes come from the browser-JS back end and catalog constants keep their values. Every
 * other name is a stub that throws its catalog diagnostic the moment it is called, constructed or
 * read through, so a game bundles and an unbound symbol fails loudly. Nothing here imports upstream
 * three, so no name can fall back to it.
 */
import catalogJson from "../api/catalog.json" with { type: "json" };
import registry from "../api/native-registry.json" with { type: "json" };
import { DataUtils } from "./addons/data-utils.js";
import { AnimationUtils, defineCreateInterpolant } from "./animation-utils.js";
import { type IAudioEngine, defineAudioClasses } from "./audio.js";
import { BlendMode } from "./blend-mode.js";
import { defineBox2 } from "./box2.js";
import { HalfArray } from "./browser-attribute-sync.js";
import {
  type IBrowserRuntime,
  type IRegistryDump,
  TSL_NODE,
  type TnAbiModule,
  createWasmRuntime,
  defineBrowserClasses,
  engineRef,
} from "./browser-backend.js";
import { LOADERS } from "./browser-loaders.js";
import { ColorManagement } from "./browser-math.js";
import {
  PIPELINE_POST,
  RENDER_AGAIN,
  type WebHostModule,
  defineWebRenderer,
  isWebHostModule,
} from "./browser-renderer.js";
import { type ITslRuntime, defineTsl, isTslNode } from "./browser-tsl.js";
import {
  defineFloat16BufferAttribute,
  defineTypedBufferAttribute,
  defineUploadCallbacks,
} from "./buffer-attributes.js";
import type { CatalogEntry, ICatalog } from "./catalog.js";
import { defineEdgesGeometry } from "./edges-geometry.js";
import { WEB_FRAME_FIELD } from "./generated/web-frame-fields.js";
import { CPU_STAGE_FIELDS } from "./gpu-stages.js";
import { defineGridHelper } from "./grid-helper.js";
import { withMathUtilsExtras } from "./math-utils.js";
import {
  Material,
  defineClassStatics,
  defineObjectDispose,
  defineObjectSurface,
  defineStorageImages,
  defineTypeFlags,
} from "./object-surface.js";
import { type PassDraw, definePass } from "./pass-node.js";
import { definePropertyBinding } from "./property-binding.js";
import { defineQuadMesh } from "./quad-mesh.js";
import { defineReflector } from "./reflector.js";
import { defineLayeredTargets } from "./render-target.js";
import { defineRendererUtils } from "./renderer-utils.js";
import { ShadowBaseNode } from "./shadow-node.js";
import { ReadbackBuffer } from "./storage.js";
import { defineTextureSources } from "./texture-sources.js";
import { UNSUPPORTED_FIELDS } from "./unsupported-field-table.js";
import { defineUnsupportedFieldWarnings } from "./unsupported-fields.js";

// quality-allow: the JSON import is typed by its literal values, which ICatalog does not accept.
const engineCatalog = catalogJson as unknown as ICatalog;

type PassUpdate = (surface: () => { width: number; height: number }, draw: PassDraw) => void;

const UPSTREAM_SOURCES = new Set(["three", "three/webgpu", "three/tsl"]);

/**
 * A value that throws `diagnostic` on any call, construction or property access. Its `prototype`
 * alone reads, so a module may declare a subclass (core's `VirtualShadowNode extends ShadowBaseNode`)
 * and fail only when it constructs one. `Symbol.hasInstance` reads as absent, so `x instanceof Sub`
 * is the ordinary prototype check (always false here) instead of a throw on every caller.
 */
function refused(name: string, diagnostic: string): unknown {
  const fail = (): never => {
    throw new Error(`${diagnostic}: ${name} is not available on the Wasm engine.`);
  };
  return new Proxy(function refusedExport() {}, {
    apply: fail,
    construct: fail,
    get: (target, key) =>
      key === "prototype" ? target.prototype : key === Symbol.hasInstance ? undefined : fail(),
    set: fail,
    has: fail,
    ownKeys: fail,
    getPrototypeOf: fail,
    defineProperty: fail,
    deleteProperty: fail,
    getOwnPropertyDescriptor: fail,
  });
}

function constantValue(entry: CatalogEntry): unknown {
  if (entry.kind !== "constant" || entry.status.kind === "unsupported") return undefined;
  return typeof entry.value === "string" ? JSON.parse(entry.value) : entry.value;
}

const NAMESPACES = new Set(["MathUtils", "SkeletonUtils"]);

/** Binds each upstream export name to an engine class, a catalog constant, or a refusal. */
export function bindUpstreamExports(
  names: readonly string[],
  catalog: Pick<ICatalog, "entries">,
  classes: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const entries = new Map(
    catalog.entries
      .filter((entry) => UPSTREAM_SOURCES.has(entry.source))
      .map((entry) => [entry.name, entry]),
  );
  const bound: Record<string, unknown> = {};
  for (const name of names) {
    const entry = entries.get(name);
    // three's MathUtils and SkeletonUtils are namespace objects: the engine binds each as a class,
    // exported as its one instance (as the V8 player's core-three.mjs does).
    if (Object.hasOwn(classes, name))
      bound[name] = NAMESPACES.has(name)
        ? new (classes[name] as new () => object)()
        : classes[name];
    else if (entry !== undefined && constantValue(entry) !== undefined)
      bound[name] = constantValue(entry);
    else
      bound[name] = refused(
        name,
        entry?.status.kind === "unsupported"
          ? entry.status.diagnostic
          : `TN_NATIVE_${entry === undefined ? "UNCATALOGUED" : "UNBOUND"}_${name.toUpperCase()}`,
      );
  }
  return bound;
}

/** Boots the Wasm module and returns every upstream export name bound over it. */
/**
 * PRD-752 phase 4: `on (N)` names the job pool's workers; `off (<reason>)` says why it has none. The
 * threaded engine runs on shared memory, which only a cross-origin-isolated page has.
 */
export function webThreadsReport(module: object, isolated: boolean): string {
  const memory = (module as { wasmMemory?: WebAssembly.Memory }).wasmMemory;
  if (typeof SharedArrayBuffer === "undefined" || !(memory?.buffer instanceof SharedArrayBuffer))
    return `off (${isolated ? "single-thread engine build" : "not cross-origin isolated"})`;
  const workers = (module as Partial<WebHostModule>)._tnw_web_threads?.() ?? 0;
  return workers > 0 ? `on (${workers})` : "off (no spare hardware thread)";
}

export async function bindWebEngine(
  createModule: (options?: {
    print: (line: string) => void;
    printErr: (line: string) => void;
  }) => Promise<TnAbiModule>,
  names: readonly string[],
): Promise<Record<string, unknown>> {
  // Emscripten binds `console.log` once, at load; these read the console per line, so the quiet-marker
  // routing core installs at `start()` also reaches the engine's own TN_RENDERER notes.
  const module = await createModule({
    print: (line) => console.log(line),
    printErr: (line) => console.error(line),
  });
  // The engine's linear memory, for a bench page's memory report (`memory.buffer` survives growth).
  const memory = (module as { wasmMemory?: WebAssembly.Memory }).wasmMemory;
  if (memory !== undefined)
    (globalThis as { __tnWasmMemoryBytes?: () => number }).__tnWasmMemoryBytes = () =>
      memory.buffer.byteLength;
  // Core's TN_FRAME_BUDGET carries the verdict.
  (globalThis as { __tnWebThreads?: string }).__tnWebThreads = webThreadsReport(
    module,
    globalThis.crossOriginIsolated === true,
  );
  // The page may already show a menu, and binding in one task held it for 0.7 s on a slow PC.
  const pageTurn = () => new Promise((resolve) => setTimeout(resolve, 0));
  await pageTurn();
  const runtime = createWasmRuntime(module);
  const { classes, wrap, collect, flush, crossings, counters } = defineBrowserClasses(
    registry as IRegistryDump,
    runtime,
    engineCatalog,
  );
  // Engine crossings so far, for a bench page's per-frame bridgeCalls (the pair's crossing budget).
  (globalThis as { __tnCrossingCount?: () => number }).__tnCrossingCount = crossings;
  // The engine's running work totals by name, which core puts per frame into TN_FRAME_BUDGET.counters.engine.
  // The renderer's CPU stage totals ride beside them, so a slow frame names its costly stage.
  (globalThis as { __tnEngineCounters?: () => Record<string, number> }).__tnEngineCounters =
    isWebHostModule(module)
      ? () => {
          const totals = counters();
          // Off, the engine reads no clock and the totals stand at their last value: listing them would report a stale cost.
          if (module._tnw_web_frame(WEB_FRAME_FIELD.cpuMetersActive) !== 0)
            for (const [name, field] of Object.entries(CPU_STAGE_FIELDS))
              totals[name] = module._tnw_web_frame(field);
          return totals;
        }
      : counters;
  await pageTurn();
  // The uploads and shader builds of the last milliseconds, which core reads once after a freeze.
  if (isWebHostModule(module))
    (globalThis as { __tnFrameWork?: (ms: number) => string }).__tnFrameWork = (ms) =>
      module.UTF8ToString(module._tnw_web_frame_work(ms));
  defineTypeFlags(classes);
  defineStorageImages(classes);
  defineObjectDispose(classes);
  // attributes/groups, shape.holes and the abstract Material, as on the V8 player (object-surface.ts).
  const entries = engineCatalog.entries;
  const extending = (base: string) =>
    entries
      .filter(
        (entry) =>
          entry.kind === "class" && entry.extends === base && classes[entry.name] !== undefined,
      )
      .map((entry) => classes[entry.name] as new (...args: never[]) => object);
  const attribute = classes.BufferAttribute as Parameters<typeof defineTypedBufferAttribute>[0];
  const index16 = defineTypedBufferAttribute(attribute, Uint16Array);
  const index32 = defineTypedBufferAttribute(attribute, Uint32Array);
  if (classes.BufferGeometry !== undefined)
    defineObjectSurface({
      bufferGeometry: classes.BufferGeometry,
      sprite: classes.Sprite,
      meshes: Object.values(classes).filter((cls) =>
        Object.hasOwn(cls.prototype, "morphTargetDictionary"),
      ),
      curves: Object.values(classes).filter((cls) => Object.hasOwn(cls.prototype, "getLengths")),
      indexClasses: { 16: index16, 32: index32 },
      // Every geometry class that binds its own setAttribute, not only BufferGeometry's children.
      geometries: Object.values(classes).filter(
        (cls) => cls !== classes.BufferGeometry && Object.hasOwn(cls.prototype, "setAttribute"),
      ) as (new (
        ...args: never[]
      ) => object)[],
      ...(classes.ClippingGroup === undefined ? {} : { clippingGroup: classes.ClippingGroup }),
      ...(classes.LOD === undefined ? {} : { lod: classes.LOD }),
      ...(classes.Shape === undefined ? {} : { shape: classes.Shape }),
      ...(classes.Raycaster === undefined ? {} : { raycaster: classes.Raycaster }),
      ...(classes.BufferAttribute === undefined
        ? {}
        : { bufferAttribute: classes.BufferAttribute as never }),
      cameras: extending("Camera"),
      ...(classes.Skeleton === undefined ? {} : { skeleton: classes.Skeleton }),
      materials: extending("Material"),
    });
  for (const Type of [classes.MeshLambertNodeMaterial, classes.MeshPhongNodeMaterial]) {
    if (Type && classes.NodeMaterial)
      Object.setPrototypeOf(Type.prototype, classes.NodeMaterial.prototype);
  }
  // TSL through the engine's shared name table (tn_tsl_call), when the module carries it.
  const tsl = runtime.tsl ? defineTsl(runtime.tsl, classes as never) : undefined;
  const bound: Record<string, unknown> = {
    ...withTextureSources(classes, runtime),
    ...tsl?.exports,
  };
  defineClassStatics(bound);
  bound.RendererUtils = defineRendererUtils(classes.Color as never);
  bound.Material = Material;
  bound.ShadowBaseNode = ShadowBaseNode;
  bound.ReadbackBuffer = ReadbackBuffer;
  await pageTurn();
  // three's PropertyBinding statics and console function over the engine class (shared with V8).
  if (classes.PropertyBinding !== undefined)
    Object.assign(bound, definePropertyBinding(classes.PropertyBinding as never));
  // three's audio classes over the engine Object3D and the page's WebAudio; the renderer pushes
  // world poses to WebAudio each frame, where three's own render calls updateMatrixWorld.
  const audio = defineAudioClasses({
    // quality-allow: the registry classes are read as the audio engine surface, which declares only the classes it uses.
    ...(classes as unknown as Omit<IAudioEngine, "read">),
    read: async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`TN_AUDIO_FETCH: ${String(response.status)} ${url}`);
      return response.arrayBuffer();
    },
  });
  const { AudioContext, AudioListener, Audio, PositionalAudio, AudioLoader } = audio;
  Object.assign(bound, { AudioContext, AudioListener, Audio, PositionalAudio, AudioLoader });
  // three's QuadMesh over the engine Mesh (quad-mesh.ts), shared with the V8 player.
  bound.QuadMesh = defineQuadMesh(classes as never);
  // three's GridHelper over the engine LineSegments (grid-helper.ts), shared with the V8 player.
  bound.GridHelper = defineGridHelper(classes as never);
  // three's CubeRenderTarget, RenderTarget3D and CubeCamera (render-target.ts), shared with the V8 player.
  Object.assign(
    bound,
    defineLayeredTargets(classes as never, (texture, pass) => {
      // Ask soleHolders about this nested constructor option at the next safe point.
      const ref = engineRef(texture);
      if (ref) ref.taker = new WeakRef(pass);
    }),
  );
  // three's EdgesGeometry, Box2, typed BufferAttributes and AnimationUtils: JS ports shared with V8.
  bound.EdgesGeometry = defineEdgesGeometry(classes as never);
  bound.Box2 = defineBox2(classes as never);
  defineUploadCallbacks([
    classes.BufferAttribute,
    classes.Float32BufferAttribute,
    classes.InstancedBufferAttribute,
  ]);
  bound.Int8BufferAttribute = defineTypedBufferAttribute(attribute, Int8Array);
  bound.Uint8BufferAttribute = defineTypedBufferAttribute(attribute, Uint8Array);
  bound.Uint8ClampedBufferAttribute = defineTypedBufferAttribute(attribute, Uint8ClampedArray);
  bound.Int16BufferAttribute = defineTypedBufferAttribute(attribute, Int16Array);
  bound.Uint16BufferAttribute = index16;
  bound.Int32BufferAttribute = defineTypedBufferAttribute(attribute, Int32Array);
  bound.Uint32BufferAttribute = index32;
  // Keep the public half-precision view where available. The ABI receives its numeric values.
  bound.Float16BufferAttribute = defineFloat16BufferAttribute(attribute, HalfArray);
  bound.AnimationUtils = AnimationUtils;
  // three's track.createInterpolant over the engine tracks, shared with V8 (PRD-854).
  defineCreateInterpolant(classes);
  // three's viewportCoordinate is screenCoordinate minus viewport.xy, which is (0, 0) on a full-target pass.
  if (bound.screenCoordinate !== undefined) bound.viewportCoordinate = bound.screenCoordinate;
  // three/webgpu's BlendMode, the record mrt().setBlendMode takes (data only, as on the engine's scene pass).
  bound.BlendMode = BlendMode;
  // The engine's four MathUtils functions, with the rest of three's number-only ones beside them.
  bound.MathUtils = withMathUtilsExtras(bound.MathUtils as new () => object);
  // Offscreen PassNodes (pass-node.ts) draw into their targets at the top of each frame; the TSL block below binds it.
  let drawSecondaryPasses: PassUpdate = () => {};
  // A frame PassNode's updateBefore runs once a frame, as three's node update system runs it.
  let updatePasses: (frame?: { frameId?: number }) => void = () => {};
  // The product host draws; a module without it (the ABI-only test module) keeps the refusal.
  // Before each frame: edited Color/VectorN uniform values reach the engine, world poses WebAudio,
  // and the wrapper safe point runs (collect: held while the engine references them).
  // The safe point and the audio pose run once per renderer frame: collect asks a sixty-fourth of the
  // settled wrappers per call, sized for one call a frame, and a post chain renders about ten passes.
  let updating = false;
  let collectedFrame: number | undefined;
  if (isWebHostModule(module))
    bound.WebGPURenderer = defineWebRenderer(
      module,
      classes.Color as never,
      (frame, kernels) => {
        // Each renderer render runs the live frame passes' updateBefore, as three's node update does;
        // a render that advances no frame (a standing frame the runner asks for) still hears them.
        updatePasses(frame);
        // A compute dispatch passes no frame: it belongs to the frame already collected.
        const frameId = frame?.frameId ?? collectedFrame;
        if (updating || (frameId !== undefined && frameId === collectedFrame)) {
          // A dispatch's sync carries that frame, so the frame hooks that already ran do not run again for it,
          // and its kernels, so it runs only the hooks they read (PRD-878).
          tsl?.sync(frame ?? (frameId === undefined ? undefined : { frameId, kernels }));
          return;
        }
        collectedFrame = frameId;
        updating = true;
        try {
          collect();
          // A dispatch before the first render has no frame yet: it too runs only the hooks its kernels read, since a
          // sky's hook reads the renderer and camera of a render (r188's SkyMesh).
          tsl?.sync(frame ?? { kernels });
          audio.updateAudio();
        } finally {
          updating = false;
        }
      },
      runtime.tsl,
      (surface, draw) => drawSecondaryPasses(surface, draw),
      bound.DataTexture as never,
      flush,
    );
  // A GLB through the engine's own glTF loader, for the web GLTFLoader (addons/gltf-loader-web.ts).
  // Off the main thread when the engine has a loader thread (PRD-860), else in the call.
  const { loadGltf, loadGltfAsync, hasDecodedImage } = runtime;
  bound.__tnHasDecodedImage = hasDecodedImage;
  if (loadGltf !== undefined)
    bound.__tnLoadGltf = async (
      bytes: Uint8Array,
      files?: ReadonlyMap<string, Uint8Array>,
      immutableFiles?: ReadonlySet<string>,
    ) => {
      const loaded = await (loadGltfAsync !== undefined
        ? loadGltfAsync.call(runtime, bytes, files, immutableFiles)
        : loadGltf.call(runtime, bytes, files, immutableFiles));
      return {
        scene: wrap(loaded.scene),
        scenes: loaded.scenes.map(wrap),
        animations: loaded.animations.map(wrap),
      };
    };
  if (tsl !== undefined && runtime.tsl !== undefined) {
    const native = tsl.exports.reflector as (...args: unknown[]) => object;
    bound.reflector = defineReflector(native, classes as never);
    // The engine's TSL functions three does not export by name (ao, bloom, ...), for the shared post
    // effects (addons/post-effects-web.ts), and three's RenderPipeline over the web host.
    bound.__tnTsl = tsl.exports;
    // three's pass() and mrt() over the engine's scene pass, as on the V8 player: RenderPipeline
    // draws the scene and camera the pass points at.
    const target: { scene?: unknown; camera?: unknown } = {};
    bound.RenderPipeline = defineRenderPipeline(runtime.tsl, target);
    // The frame counters a host module answers (0 from a module without one, before it draws).
    const hostFrame = (module as Partial<WebHostModule>)._tnw_web_frame;
    const passes = definePass(
      tsl.exports as never,
      (scene, camera) => {
        target.scene = scene;
        target.camera = camera;
      },
      classes.RenderTarget === undefined
        ? undefined
        : {
            // quality-allow: three's class name, so a back end passes its class map.
            // biome-ignore lint/style/useNamingConvention: three's class name, so a back end passes its class map.
            RenderTarget: classes.RenderTarget as never,
            // The frame pass draws at the engine's input size, at the frame's sample count (tnw_web_frame's
            // 35, 36 and 18), so a game reads the size and MSAA the engine actually drew.
            surface: () => ({
              width: hostFrame?.call(module, WEB_FRAME_FIELD.inputWidth) ?? 0,
              height: hostFrame?.call(module, WEB_FRAME_FIELD.inputHeight) ?? 0,
            }),
            samples: () => hostFrame?.call(module, WEB_FRAME_FIELD.sampleCount) ?? 0,
          },
    );
    drawSecondaryPasses = passes.updateSecondaryPasses;
    updatePasses = passes.updateFramePasses;
    Object.assign(bound, passes);
  }
  // After every class is bound, the JS-side render targets included.
  defineUnsupportedFieldWarnings(UNSUPPORTED_FIELDS, bound);
  const exported = bindUpstreamExports(names, engineCatalog, bound);
  // three/webgpu's `TSL` is the three/tsl namespace (`export * as TSL`); here one namespace serves
  // all three modules, so it already holds every TSL name.
  exported.TSL = exported;
  return exported;
}

/**
 * The engine classes plus what plain JS adds over them: three's texture sources (typed array,
 * canvas, image, ImageBitmapLoader), three's loader base classes, `DataUtils`, and the `ColorManagement` singleton.
 */
export function withTextureSources(
  classes: Readonly<Record<string, unknown>>,
  runtime: IBrowserRuntime,
): Record<string, unknown> {
  return {
    ...classes,
    ...defineTextureSources(classes, runtime),
    ...LOADERS,
    DataUtils,
    ColorManagement,
  };
}

interface IPipelineRenderer {
  [RENDER_AGAIN]?: () => void;
  [PIPELINE_POST]?: () => void;
  render?(scene: unknown, camera: unknown): void;
}

/**
 * three's RenderPipeline on the Wasm engine, as on the V8 player: render() hands the output graph to
 * the web host, which draws it between the scene and the output, over the scene and camera the
 * graph's `pass(scene, camera)` points at (`target`), else the renderer's last scene.
 */
export function defineRenderPipeline(
  tsl: ITslRuntime,
  target: { scene?: unknown; camera?: unknown },
) {
  return class RenderPipeline {
    outputNode: unknown;
    outputColorTransform = true;
    readonly context: { onBeforeRenderPipeline?: () => void; onAfterRenderPipeline?: () => void } =
      {};
    private outputSource?: number;
    private outputGraph?: number;
    readonly renderer: IPipelineRenderer;

    constructor(renderer: IPipelineRenderer, outputNode?: unknown) {
      this.renderer = renderer;
      this.outputNode = outputNode;
      // The engine's post graph sets the main pass's sample count (TRAA draws it at 1x), so a warm-up
      // that compiles before the first render() installs it too, or it builds a pass the game never draws.
      renderer[PIPELINE_POST] = this.install;
    }

    private readonly install = (): void => {
      if (isTslNode(this.outputNode)) tsl.setPost(this.graph(this.outputNode[TSL_NODE]));
    };

    render(): void {
      if (!isTslNode(this.outputNode))
        throw new TypeError("TN_WASM_POST: RenderPipeline.outputNode is not a TSL node");
      this.context.onBeforeRenderPipeline?.();
      try {
        this.install();
        if (target.scene !== undefined && target.camera !== undefined && this.renderer.render)
          this.renderer.render(target.scene, target.camera);
        else this.renderer[RENDER_AGAIN]?.();
      } finally {
        this.context.onAfterRenderPipeline?.();
      }
    }

    private graph(source: number): number {
      if (this.outputSource !== source) {
        if (this.outputGraph !== undefined) tsl.release(this.outputGraph);
        this.outputSource = source;
        this.outputGraph = undefined;
      }
      if (!this.outputColorTransform)
        this.outputGraph ??= tsl.call("pipelineOutput", null, [
          { kind: "node", node: source },
          { kind: "number", number: 0 },
        ]);
      return this.outputColorTransform ? source : (this.outputGraph ?? source);
    }

    dispose(): void {
      if (this.renderer[PIPELINE_POST] === this.install) delete this.renderer[PIPELINE_POST];
      tsl.setPost(null);
      if (this.outputGraph !== undefined) tsl.release(this.outputGraph);
      this.outputGraph = undefined;
    }
  };
}
