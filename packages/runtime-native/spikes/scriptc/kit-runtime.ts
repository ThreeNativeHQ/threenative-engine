import {
  type IExposureSettings,
  type IWorldEnvironmentOptions,
  exposureSettings,
  qualityPreset,
} from "@threenative/core";
import type { IPhysicsContext, PhysicsPlugin } from "@threenative/physics";
import type { IThreeNativeConfig } from "player-config";
import { ICtx as BaseContext, type IAction } from "player-context";
import { projectedBounds, snapshotEntities } from "player-entities";
import { refreshStaticTransforms } from "player-instances";
import { FROZEN_SETTLE_STEPS, type IAfterPhysicsPhase, createAfterPhysicsPhase } from "player-loop";
import { createRandom } from "player-random";
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  AmbientLight,
  Box3,
  CanvasTexture,
  Color,
  CompressedTexture,
  CubeTexture,
  CustomToneMapping,
  Data3DTexture,
  DataArrayTexture,
  DataTexture,
  DepthTexture,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Line,
  NeutralToneMapping,
  NoToneMapping,
  Plane,
  PointLight,
  Points,
  Quaternion,
  SpotLight,
  Sprite,
} from "three";
import {
  type BufferGeometry,
  type Camera,
  FloatType,
  HalfFloatType,
  type Material,
  Mesh,
  Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  RenderTarget,
  UnsignedByteType,
  Vector2,
  Vector3,
  Scene as World,
} from "three";
import {
  ao,
  convertToTexture,
  denoise,
  effectParameter,
  float,
  ivec2,
  max,
  min,
  pipelineOutput,
  postTexture,
  scenePasses,
  smaa,
  smoothstep,
  ssr,
  bloom as stockBloom,
  texture,
  textureLoad,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { tslRelease, tslUpdateReferences } from "three/tsl";
import {
  NodeMaterial,
  type PassNode,
  QuadMesh,
  Storage3DTexture,
  StorageTexture,
  TslNode,
} from "three/webgpu";
import { AutoBatch, type IAutoBatchConfig } from "./auto-batch.js";
import { BloomPass, vignetteMask } from "./bloom.js";
import { AO_MULTIBOUNCE_FIT, UNREAL_AO_MULTIBOUNCE_ALBEDO, UNREAL_AO_REACH_PX } from "./contact.js";
import {
  adaptExposure,
  applyExposure,
  exposureBins,
  exposureLuminance,
  exposureMeter,
  exposureReductionSizes,
  exposureTarget,
  exposureTiles,
  histogramExposure,
  histogramTiles,
  reduceExposure,
  validateExposureSettings,
} from "./exposure.js";
import { COLOR_GRADE, type IColorGrade, nativeFilmic, resolveColorGrade } from "./filmic.js";
import { dispatchPasses, setReadbackSettling } from "./gpu-readback.js";
import { PhysicsInterpolation } from "./interpolation.js";
import type { GameState } from "./kit/src/state.js";
import { SpectralOcean } from "./ocean.js";
export type { ISpectralOceanHeight, ISpectralOceanOptions } from "./ocean.js";
import { SoftBody3D } from "./softbody.js";
export { WaterSurface3D } from "./water.js";
import {
  GPUParticles3D,
  beginParticleComputeBatch,
  flushParticleComputeBatch,
} from "./particles.js";
import { REFLECTION_CUTOFF, REFLECTION_FADE, chainSettings, gather } from "./screen.js";
export { GPUParticles3D, SoftBody3D, SpectralOcean };
import { LocalExposureNode } from "./local.js";
export type { IThreeNativeConfig } from "player-config";
export type { Assets as IAssetLoader } from "player-context";
export { afterPhysics } from "player-loop";
export type ICtx<S = GameState, P = IPhysicsContext> = KitContext;
export type SceneFrame<S = GameState, P = IPhysicsContext> = (ctx: KitContext, dt: number) => void;

/** Options for a generated setup function that can hand its release to the scene. */
export interface ISceneResourceOptions {
  readonly sceneResources?: ISceneResources;
  readonly ownership?: "scene" | "caller";
}

/** Explicit ownership for one scene generation. Scriptw has no class-to-record conversion, so the
 * interface is the scope class itself: `generation`, `live`, `totalLive`, `own(label, dispose, ownership)`. */
export type ISceneResources = SceneResourceScope;

interface IProbe {
  events: () => { entity: string; name: string }[];
}
export function playtest(options?: IProbe): IProbe | undefined {
  return options;
}
class Replay {
  private previousKeys: string[] = [];
  private previousPointer: Pointer = [0, 0, 0, 1, 1];
  private samples: IReplayRecordingSample[] = [];
  private ticks = 0;
  private seed: number | undefined;
  private rapier: string | null = null;
  constructor(private readonly portable: boolean) {}
  setup(seed: number | undefined, physics: boolean): void {
    if (seed === undefined) throw new Error("TN_REPLAY_UNSEEDED: replay requires a seed");
    this.seed = seed;
    this.rapier = physics ? PLAYER_RAPIER : null;
    const size = playerSurfaceSize();
    this.previousPointer = [0, 0, 0, size, playerSurfaceHeight()];
    this.previousKeys = [];
    this.samples = [];
    this.ticks = 0;
  }
  beforeUpdate(ctx: KitContext): void {
    const keys = [...ctx.input.raw.keys].sort();
    const { position, buttons } = ctx.input.raw.pointer;
    const { width, height } = ctx.viewport.size;
    const pointer: Pointer = [position.x, position.y, buttons, width, height];
    const pointerChanged = !samePointer(this.previousPointer, pointer);
    if (pointerChanged || !sameKeys(this.previousKeys, keys)) {
      this.samples.push({ keys, pointer: pointerChanged ? pointer : undefined, tick: this.ticks });
      this.previousKeys = keys;
      this.previousPointer = pointer;
    }
    this.ticks++;
  }
  get recording(): IReplayRecording | undefined {
    const seed = this.seed;
    if (seed === undefined) return undefined;
    return {
      input: [...this.samples],
      ticks: this.ticks,
      version: 1,
      seed,
      randomState: seed >>> 0,
      runtime: {
        agent: "scriptw-linux",
        core: CORE_VERSION,
        portable: this.portable,
        rapier: this.rapier,
        step: 1 / 60,
      },
    };
  }
}
export function replay(options: IReplayOptions = {}): Replay {
  return new Replay(options.portable === true);
}
interface IConfig {
  recorder?: Replay;
  start: string;
  scenes: { name: string; create: () => Scene }[];
  physics?: PhysicsPlugin;
  physicsInterpolation?: boolean;
  input: IAction[];
  probe?: IProbe | undefined;
  initialState: GameState;
  seed?: number;
  maxSteps?: number;
  step?: number;
  autoBatch?: boolean | IAutoBatchConfig;
  render?: IThreeNativeConfig["renderer"];
  camera?: CameraConfig;
  stateFlushMs?: number;
  display?: IThreeNativeConfig["display"];
  renderer?: IThreeNativeConfig["renderer"];
  /** Warm-up runs on the native player's own startup path; the option is accepted and not read here. */
  warmUp?: boolean | { readonly [key: string]: unknown };
  assets?: {
    readonly basePath?: string;
    readonly manifest?: string;
    readonly sourcePath?: string;
    readonly cache?: boolean;
    readonly backgroundFill?: boolean;
    readonly streamMeshes?: boolean;
    readonly streamTextures?: boolean;
    readonly texturePoolBytes?: number;
  };
}
class State {
  private dirty = false;
  private current: GameState;
  private published: GameState;
  constructor(initial: GameState) {
    this.current = { ...initial };
    this.published = { ...initial };
  }
  getState(): GameState {
    return this.current;
  }
  getPublishedState(): GameState {
    return this.published;
  }
  set(value: Partial<GameState> | ((state: GameState) => Partial<GameState>)): void {
    const patch = typeof value === "function" ? value(this.current) : value;
    /* apply patch */
  }
  flush(): void {
    if (this.dirty) {
      this.published = { ...this.current };
      this.dirty = false;
    }
  }
}
class IntentChannel {
  connected = false;
  private listeners: ((name: string, payload?: unknown) => void)[] = [];
  onIntent(listener: (name: string, payload?: unknown) => void): void {
    this.listeners.push(listener);
  }
  send(name: string, payload?: unknown): void {
    for (const listener of this.listeners) listener(name, payload);
  }
}
export type { IRawInputPointerEdge } from "player-context";
export type InputMap = BaseContext["input"];
class Game {
  readonly random: () => number;
  private randomStateValue = 0;
  private randomDeterministic = true;
  ctx: KitContext | undefined;
  readonly ui = new IntentChannel();
  readonly state: State;
  readonly scenes: IConfig["scenes"];
  readonly startScene: string;
  readonly physics: PhysicsPlugin | undefined;
  readonly probe: IProbe | undefined;
  checkpointEvents = false;
  paused = false;
  constructor(readonly config: IConfig) {
    if (
      config.maxSteps !== undefined &&
      !(Number.isInteger(config.maxSteps) && config.maxSteps >= 1)
    )
      throw new Error("TN_PLAYER_MAX_STEPS");
    if (config.step !== undefined && config.step !== 1 / 60) throw new Error("TN_PLAYER_STEP");
    const seed = config.seed;
    this.randomDeterministic = seed !== undefined;
    this.randomStateValue = seed === undefined ? 0 : seed >>> 0;
    this.random = (): number => {
      if (!this.randomDeterministic) return Math.random();
      this.randomStateValue = (Math.imul(1_664_525, this.randomStateValue) + 1_013_904_223) >>> 0;
      return this.randomStateValue / 4_294_967_296;
    };
    // Setup precedes the first draw from createRandom, whose initial state is seed >>> 0.
    config.recorder?.setup(config.seed, config.physics !== undefined);
    this.scenes = config.scenes;
    this.startScene = config.start;
    this.physics = config.physics;
    this.state = new State(config.initialState);
    this.probe = config.probe;
  }
  randomState(): number {
    return this.randomStateValue;
  }
  start(): Promise<void> {
    return Promise.resolve();
  }
  stop(): void {
    this.clearEntities();
  }
  clearEntities(): void {
    if (this.ctx) {
      this.ctx.releaseSceneResources();
      for (const emitter of this.ctx.particles) emitter.detach();
      this.ctx.particles.clear();
      for (const cloth of this.ctx.cloths) cloth.detach();
      this.ctx.cloths.clear();
      for (const sea of this.ctx.oceans) sea.detach();
      this.ctx.oceans.clear();
    }
    this.ctx?.renderCallbacks.clear();
    this.ctx?.entities.clear();
    this.ctx?.interpolation.clear();
  }
  private lastFlush = Number.NEGATIVE_INFINITY;
  private processOcean(cadence: "fixed" | "render"): void {
    if (this.ctx) {
      for (const sea of [...this.ctx.oceans]) {
        if (sea.released || sea.parent === null) {
          this.ctx.oceans.delete(sea);
          sea.detach();
        } else if (sea.processCadence === cadence) sea.process();
      }
    }
  }
  warmCloth(): void {
    if (this.ctx) for (const cloth of this.ctx.cloths) dispatchPasses(cloth.warmupNodes);
  }
  hasWarmupNodes(): boolean {
    const ctx = this.ctx;
    return !!ctx && !!(ctx.oceans.size || ctx.cloths.size || ctx.particles.size);
  }
  afterTick(): void {
    this.processOcean("fixed");
    if (this.ctx) {
      for (const cloth of [...this.ctx.cloths]) {
        if (cloth.released || cloth.parent === null) {
          this.ctx.cloths.delete(cloth);
          cloth.detach();
        } else cloth.process();
      }
    }
  }
  finishFrame(): void {
    this.ctx?.renderer.syncShadows();
    if (this.probe && !this.checkpointEvents)
      for (const e of this.probe.events()) console.log(`event ${e.entity} ${e.name}`);
  }
  // Core publishes after the world pass, so state written by ctx.beforeRender and Scene.render is
  // in this frame's snapshot (game-frame-loop.ts:754-757). Publishing in finishFrame, in front of
  // the draw, put every such write one frame late.
  flushState(): void {
    const now = this.ctx?.frameTime ?? 0;
    if (now - this.lastFlush >= (this.config.stateFlushMs ?? 0)) {
      this.state.flush();
      this.lastFlush = now;
    }
  }
  beforeRender(): void {
    const timed = phaseTimingOn();
    let t = timed ? playerClock() : 0;
    this.processOcean("render");
    if (timed) {
      const n = playerClock();
      phaseRecord(1, n - t);
      t = n;
    }
    if (this.ctx) {
      const camera = this.ctx.camera;
      const scale =
        camera instanceof PerspectiveCamera && camera.fov > 0 && camera.fov < 180
          ? playerSurfaceHeight() / (2 * Math.tan((camera.fov * Math.PI) / 360))
          : 0;
      prepareAnimation(this.ctx.scene, camera, scale);
    }
    if (timed) {
      const n = playerClock();
      phaseRecord(2, n - t);
      t = n;
    }
    if (this.ctx) {
      beginParticleComputeBatch();
      for (const emitter of [...this.ctx.particles]) {
        if (emitter.released || emitter.parent === null) {
          this.ctx.particles.delete(emitter);
          emitter.detach();
        } else emitter.process(this.ctx.camera, this.ctx.simulatedTime);
      }
      flushParticleComputeBatch();
    }
    if (timed) {
      const n = playerClock();
      phaseRecord(3, n - t);
      if (this.ctx?.renderCallbacks.size)
        for (const render of [...this.ctx.renderCallbacks]) render();
      const cbEnd = playerClock();
      phaseRecord(4, cbEnd - n);
      flushAnimationTicks();
      phaseRecord(5, playerClock() - cbEnd);
      return;
    }
    if (this.ctx?.renderCallbacks.size)
      for (const render of [...this.ctx.renderCallbacks]) render();
    flushAnimationTicks();
  }
  goto(name: string, options?: { readonly carry?: Partial<GameState> }): void {
    if (!this.ctx) throw new Error("TN_PLAYER_NOT_STARTED");
    if (options?.carry !== undefined) this.state.set(options.carry);
    this.ctx.goto(name);
  }
  pause(): void {
    this.paused = true;
  }
  resume(): void {
    this.paused = false;
  }
}
type IGame = Game;
function createScene(game: Game, name: string): Scene | null {
  for (const scene of game.scenes) if (scene.name === name) return scene.create();
  return null;
}
function createContext(game: Game, phase: IAfterPhysicsPhase): KitContext {
  const ctx = new KitContext(phase.register, game);
  game.ctx = ctx;
  return ctx;
}
export function defineGame(config: IConfig): Game {
  return new Game(config);
}
declare function playerSurfaceSize(): number;
declare function playerSurfaceHeight(): number;
const viewportRay = new Raycaster();
const viewportNdc = new Vector2();
const viewportPlane = new Plane(new Vector3(0, 0, 1));
const viewportProjected = new Vector3();
const viewportUnprojected = new Vector3();
function playerViewport(ctx: BaseContext) {
  const width = playerSurfaceSize();
  const height = playerSurfaceHeight();
  const size = { width, height, aspect: width / height };
  const safeArea = { width, height, x: 0, y: 0 };
  const resizeHandlers: ((size: { width: number; height: number; aspect: number }) => void)[] = [];
  return {
    size,
    safeArea,
    onResize: (
      handler: (size: { width: number; height: number; aspect: number }) => void,
    ): (() => void) => {
      resizeHandlers.push(handler);
      return () => {
        const index = resizeHandlers.indexOf(handler);
        if (index >= 0) resizeHandlers.splice(index, 1);
      };
    },
    resize: () => {
      const edge = playerSurfaceSize();
      size.width = safeArea.width = edge;
      size.height = safeArea.height = playerSurfaceHeight();
      size.aspect = size.width / size.height;
      const camera = ctx.camera;
      if (camera instanceof PerspectiveCamera) {
        camera.aspect = size.aspect;
        camera.updateProjectionMatrix();
      } else if (camera instanceof OrthographicCamera) {
        const half = (camera.top - camera.bottom) / 2;
        camera.left = -half * size.aspect;
        camera.right = half * size.aspect;
        camera.top = half;
        camera.bottom = -half;
        camera.updateProjectionMatrix();
      }
      for (const handler of [...resizeHandlers]) handler(size);
    },
    projectPosition: (screen: Vector2, z = 0, target?: Vector3): Vector3 => {
      if (!Number.isFinite(z)) throw new Error("Viewport.projectPosition z must be finite.");
      viewportNdc.set((screen.x / size.width) * 2 - 1, -((screen.y / size.height) * 2 - 1));
      viewportRay.setFromCamera(viewportNdc, ctx.camera);
      viewportPlane.constant = -z;
      const point = viewportRay.ray.intersectPlane(viewportPlane, viewportProjected);
      if (point === null)
        throw new Error("Viewport.projectPosition cannot reach the requested z plane.");
      return target?.copy(point) ?? point.clone();
    },
    unprojectPosition: (world: Vector3, target?: Vector2): Vector2 => {
      viewportUnprojected.copy(world).project(ctx.camera);
      const result = target ?? new Vector2();
      return result.set(
        ((viewportUnprojected.x + 1) / 2) * size.width,
        ((1 - viewportUnprojected.y) / 2) * size.height,
      );
    },
  };
}
declare function playerAdapter(): number;
declare function playerAdapterField(field: number, buffer: Uint8Array): number;
function adapterField(field: number): string {
  const count = playerAdapterField(field, new Uint8Array(0));
  if (count < 0) throw new Error("TN_PLAYER_ADAPTER_FIELD");
  const bytes = new Uint8Array(count);
  if (playerAdapterField(field, bytes) !== count) throw new Error("TN_PLAYER_ADAPTER_FIELD");
  return new TextDecoder().decode(bytes);
}
declare function playerShadows(enabled: number, type: number): number;
declare function playerCompile(scene: number, camera: number): number;
declare function playerCompileIn(root: number, camera: number, scene: number): number;

declare function playerCompute(node: number): number;
declare function playerDrawMeter(target: number, root: number, camera: number): number;
declare function playerDrawTarget(target: number, root: number, camera: number): number;
declare function playerReadTarget(
  target: number,
  x: number,
  y: number,
  width: number,
  height: number,
  out: Uint8Array,
): number;
declare function playerOutput(mapping: number, exposure: number, custom: number): number;
declare function playerSetPostGraph(graph: number): number;
declare function playerDebugFlag(key: Uint8Array): number;
const PHASE_FLAG_KEY = new TextEncoder().encode("TN_DEBUG_PHASE_BREAKDOWN");
let phaseFlagCached = -1;
function phaseTimingOn(): boolean {
  if (phaseFlagCached < 0) phaseFlagCached = playerDebugFlag(PHASE_FLAG_KEY) === 1 ? 1 : 0;
  return phaseFlagCached === 1;
}
const PHASE_NAMES = [
  "finishFrame",
  "ocean",
  "prepAnim",
  "particles",
  "callbacks",
  "flushAnim",
  "autoBatch",
  "audio",
  "interp",
  "matrixWorld",
  "tslRefs",
  "drawPrep",
  "reuseWorld",
  "meterPasses",
  "local",
  "contact",
  "bloom",
  "authored",
  "aa",
  "finalRender",
  "afterWorld",
  "present",
  "yieldTurn",
  "stepUpdate",
] as const;
const phaseAccum = new Float64Array(PHASE_NAMES.length);
const phaseWindows: number[][] = [];
for (let i = 0; i < PHASE_NAMES.length; i++) phaseWindows.push([]);
function phaseRecord(index: number, deltaSec: number): void {
  phaseAccum[index] = (phaseAccum[index] ?? 0) + deltaSec * 1000;
}
function phaseCommitFrame(): void {
  for (let i = 0; i < PHASE_NAMES.length; i++) {
    phaseWindows[i]?.push(phaseAccum[i] ?? 0);
    phaseAccum[i] = 0;
  }
}
function phaseFlushWindow(windowId: number): void {
  const phases: Record<string, { mean: number; p50: number }> = {};
  for (let i = 0; i < PHASE_NAMES.length; i++) {
    const xs = phaseWindows[i];
    const name = PHASE_NAMES[i];
    if (!xs?.length || !name) continue;
    xs.sort((a, b) => a - b);
    let sum = 0;
    for (const v of xs) sum += v;
    const mean = Math.round((sum * 100) / xs.length) / 100;
    const p50 = Math.round(100 * (xs[Math.ceil(0.5 * xs.length) - 1] ?? 0)) / 100;
    xs.length = 0;
    phases[name] = { mean, p50 };
  }
  console.log(`TN_PHASE_BREAKDOWN ${JSON.stringify({ window: windowId, phases })}`);
}
export type OutputRenderer = KitRenderer;

export function alwaysRender(object: Object3D, enabled = true): void {
  object.userData.alwaysRender = enabled;
  object.__alwaysRender = enabled;
}

// Direct output follows WorldEnvironment.apply when there are no node passes.
export class WorldEnvironment {
  constructor(private readonly options: IWorldEnvironmentOptions = {}) {}
  apply(
    renderer: KitRenderer,
    _scene: import("three").Scene,
    _camera: Camera,
    _target: {
      godraysLight?: DirectionalLight;
      baseColour?: (scenePass: PassNode) => TslNode;
      atmosphere?: unknown;
    } = {},
  ) {
    const o = this.options;
    const preset = qualityPreset(
      o.renderChainTier === "low" ? "low" : o.renderChainTier === "medium" ? "medium" : "high",
    );
    const auto = o.autoExposureEnabled ?? preset.autoExposureEnabled ?? false;
    const local = o.localExposureEnabled ?? preset.localExposureEnabled ?? false;
    const contact = o.gtaoEnabled ?? preset.gtaoEnabled ?? false;
    const bloom = o.bloomEnabled ?? preset.bloomEnabled ?? false;
    const stock = bloom && !(o.unrealBloomEnabled ?? preset.unrealBloomEnabled);
    const vignette = o.vignetteAmount ?? preset.vignetteAmount ?? 0;
    if (!Number.isFinite(vignette)) throw new Error("Invalid vignette");
    const gi =
      o.ssgiEnabled ?? (o.finalGatherMethod ?? preset.finalGatherMethod) === "screenProbeGather";
    const reflection = o.ssrEnabled ?? preset.ssrEnabled ?? true;
    if (gi && (o.ssgiScreenProbes || o.ssgiTimedPass !== undefined))
      throw new Error("TN_NATIVE_POST_UNSUPPORTED renderChain");
    // Look-only stages the native chain lacks: the frame stays correct without them, so skip, not abort.
    const skipped = [
      o.godraysEnabled ? "godrays" : "",
      o.sharpenEnabled ? "sharpen" : "",
      o.motionBlurEnabled ? "motionBlur" : "",
      o.temporalAA ? "temporalAA" : "",
    ].filter((stage) => stage !== "");
    if (skipped.length > 0) console.warn(`TN_NATIVE_POST_STAGE_SKIPPED ${skipped.join(",")}`);
    const authored = o.authoredStages?.() ?? [];
    const last = authored[0];
    if (
      authored.length > 1 ||
      (last &&
        (last.after !== "gradualBackground" ||
          last.before ||
          last.afterOutputTransform ||
          !last.build)) ||
      (o.authoredStageNames?.length &&
        (o.authoredStageNames.length !== 1 || o.authoredStageNames[0] !== last?.name))
    )
      throw new Error("TN_NATIVE_POST_UNSUPPORTED authoredStages");
    const mode = o.tonemapMode ?? preset.tonemapMode ?? "filmic";
    const mapping =
      mode === "filmic"
        ? CustomToneMapping
        : mode === "aces"
          ? ACESFilmicToneMapping
          : mode === "neutral"
            ? NeutralToneMapping
            : mode === "agx"
              ? AgXToneMapping
              : mode === "none"
                ? NoToneMapping
                : -1;
    const previous = renderer.raw.toneMapping;
    const exposure = renderer.raw.toneMappingExposure;
    const fixed = o.exposure ?? preset.exposure ?? 1;
    // The chain's stages, in its order (what V8 reports as applied). Exposure is not a chain stage.
    const stages: string[] = [];
    if (contact) stages.push("ambientOcclusion");
    if (gi) stages.push("ssgi");
    if (reflection) stages.push("ssr");
    if (bloom) stages.push("bloom");
    if (vignette > 0) stages.push("vignette");
    if (last) stages.push(last.name);
    // Post antialiasing runs last when any stage runs, as the chain's `antialias` stage does.
    const aaMode = o.screenSpaceAA ?? preset.screenSpaceAA ?? "smaa";
    if (aaMode === "fxaa") throw new Error("TN_NATIVE_POST_UNSUPPORTED fxaa");
    const antialias = aaMode !== "disabled" && stages.length > 0;
    if (antialias) stages.push("antialias");
    // Core's TN_RENDER_CHAIN marker (render/chain.ts): playtests read the applied tier and stages from it.
    const listed = stages.map((stage) => `"${stage}"`).join(",");
    console.log(
      `TN_RENDER_CHAIN:{"applied":{"contributions":[],"dropped":[],"requested":[${listed}],"source":"pinned","stages":[${listed}],"tier":"${o.renderChainTier ?? "high"}","velocity":{"provisioned":false,"required":false,"source":null}},"marker":"TN_RENDER_CHAIN"}`,
    );
    const meterStages = [
      ...(auto ? ["autoExposure"] : []),
      ...(local ? ["localExposure"] : []),
      ...stages,
    ];
    const meter =
      meterStages.length > 0
        ? new ExposurePass(
            playerSurfaceSize(),
            o.exposurePolicy ?? exposureSettings,
            fixed,
            local,
            auto,
            bloom && !stock,
            vignette,
            stages.length > 0
              ? new ContactPass(_scene, _camera, o, preset, contact, stock, gi, reflection)
              : undefined,
            antialias,
          )
        : undefined;
    if (last?.build && meter) {
      const build = last.build;
      meter.finishWith((input) => build(input, { tier: o.renderChainTier ?? "high" }));
    }
    if (mode !== "filmic" && o.colorGrade !== undefined)
      console.warn(
        `TN_TONEMAP_OPTIONS_IGNORED: filmicCurve and colorGrade need tonemapMode: "filmic", got '${mode}'.`,
      );
    const grade = resolveColorGrade(o.colorGrade);
    const previousMeter = renderer.meter;
    renderer.output(mapping, meter ? 1 : fixed, grade);
    renderer.meter = meter;
    console.info(`TN_WORLD_ENVIRONMENT ${meter ? meterStages.join(" ") : "direct"}`);
    let active = true;
    return {
      stages,
      exposure: auto ? meter : undefined,
      dropped: [] as { name: string; reason: string }[],
      dispose: () => {
        if (active) {
          renderer.meter = previousMeter;
          renderer.output(previous, exposure);
          last?.dispose?.();
          meter?.dispose();
        }
        active = false;
      },
    };
  }
}
declare function playerRecordWorld(target: number): number;
declare function playerWorldCounter(counter: number): number;

// Keep captured references live across frames, as in the native WebGPU facade.
class WorldDrawStats {
  get mainDraws(): number {
    return playerWorldCounter(0);
  }
  get mainTriangles(): number {
    return playerWorldCounter(1);
  }
  get shadowDraws(): number {
    return playerWorldCounter(2);
  }
  get shadowTriangles(): number {
    return playerWorldCounter(3);
  }
  get drawCalls(): number {
    return this.mainDraws + this.shadowDraws;
  }
  get calls(): number {
    return this.drawCalls;
  }
  get triangles(): number {
    return this.mainTriangles + this.shadowTriangles;
  }
}
export class RendererDomElement {
  get width(): number {
    return playerSurfaceSize();
  }
  get height(): number {
    return playerSurfaceHeight();
  }
  addEventListener(_type: string, _listener: EventListener): void {}
  removeEventListener(_type: string, _listener: EventListener): void {}
  requestPointerLock(): Promise<void> | void {}
  dispatchEvent(_event: Event): boolean {
    return true;
  }
}

class RendererInfo {
  readonly render = new WorldDrawStats();
  readonly engine = { frameSplit: this.render };
}

// The same WebGPU sampler limit and fixed backing size as core-webgpu.mjs.
export class RawRenderer {
  readonly info = new RendererInfo();
  readonly domElement = new RendererDomElement();
  toneMapping = 0;
  toneMappingExposure = 1;
  outputColorSpace = "srgb";
  autoClear = true;
  private activeFace = 0;
  private activeMip = 0;
  readonly shadowMap = { enabled: false, type: 1 };
  getMaxAnisotropy(): number {
    return 16;
  }
  getPixelRatio(): number {
    return 1;
  }
  setPixelRatio(ratio: number): void {
    if (ratio !== 1) throw new Error("TN_PLAYER_FIXED_PIXEL_RATIO");
  }
  private appliedShadows = 0;
  syncShadows(): void {
    if (this.outputColorSpace !== "srgb") throw new Error("TN_PLAYER_COLOR_SPACE");
    const { enabled, type } = this.shadowMap;
    if (type !== 1 && type !== 2) throw new Error("TN_PLAYER_SHADOW_TYPE");
    const key = type * 2 + (enabled ? 1 : 0);
    if (key === this.appliedShadows) return;
    if (!playerShadows(enabled ? 1 : 0, type)) throw new Error("TN_PLAYER_SHADOWS");
    this.appliedShadows = key;
  }
  /** core-webgpu.mjs compileAsync: the pipelines the draw of `root` takes, lit by `scene`. */
  // Not an async method: a game reads it through a structural view, and Scriptw looks up no async method there.
  compileAsync(root: Object3D, camera: Camera, scene: Object3D = root): Promise<void> {
    this.syncShadows();
    if (!playerCompileIn(root.handle.id, camera.handle.id, scene.handle.id))
      return Promise.reject(new Error("TN_PLAYER_COMPILE"));
    return Promise.resolve();
  }
  /**
   * core-webgpu.mjs render publishes the view for the frame's draw, and the frame's own render replaces it, so
   * what a game's extra render leaves behind is the pipelines that view needs. The player compiles them.
   */
  render(scene: Object3D, camera: Camera): void {
    this.syncShadows();
    // core-webgpu.mjs defineRenderTargets: render() draws into the set target at the call.
    const target = this.target;
    if (target) {
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      if (!playerDrawTarget(target.handle.id, scene.handle.id, camera.handle.id))
        throw new Error("TN_NATIVE_RENDER_TARGET");
      return;
    }
    if (!playerCompileIn(scene.handle.id, camera.handle.id, scene.handle.id))
      throw new Error("TN_PLAYER_COMPILE");
  }
  private target: RenderTarget | null = null;
  getRenderTarget(): RenderTarget | null {
    return this.target;
  }
  getActiveCubeFace(): number {
    return this.activeFace;
  }
  getActiveMipmapLevel(): number {
    return this.activeMip;
  }
  setRenderTarget(target: RenderTarget | null, face = 0, mip = 0): void {
    this.target = target;
    this.activeFace = face;
    this.activeMip = mip;
  }
  /**
   * three-native render-target.ts pixelsOfType for an RGBA8 target: the engine's half rows, each
   * channel clamped to [0, 1] and rounded as the target stores it. Not an async method (see compileAsync).
   */
  readRenderTargetPixelsAsync(
    target: RenderTarget,
    x: number,
    y: number,
    width: number,
    height: number,
  ): Promise<Uint8Array> {
    const count = width * height * 4;
    if (target.texture.type !== UnsignedByteType)
      return Promise.reject(new Error("TN_NATIVE_READ_TARGET_UNSUPPORTED"));
    if (!Number.isInteger(count) || count < 4)
      return Promise.reject(new Error("TN_NATIVE_READ_TARGET"));
    const halves = new Uint16Array(count);
    if (!playerReadTarget(target.handle.id, x, y, width, height, new Uint8Array(halves.buffer)))
      return Promise.reject(new Error("TN_NATIVE_READ_TARGET"));
    const pixels = new Uint8Array(count);
    for (let i = 0; i < count; i++) {
      const bits = halves[i];
      const exponent = (bits >> 10) & 31;
      const mantissa = bits & 1023;
      const value =
        bits & 0x8000
          ? 0
          : exponent === 0
            ? mantissa * 2 ** -24
            : exponent === 31
              ? 1
              : (mantissa + 1024) * 2 ** (exponent - 25);
      pixels[i] = Math.round(Math.min(1, value) * 255);
    }
    return Promise.resolve(pixels);
  }
}
// model-lod.ts uses optional structural fields. Native cameras expose typed accessors.
export function lodPixelScale(camera: Camera, viewportHeight: number, depth: number): number {
  if (!(viewportHeight > 0)) throw new Error("AutoLOD needs a positive viewport height.");
  if (camera instanceof OrthographicCamera) {
    const height = camera.top - camera.bottom;
    if (!(height > 0)) throw new Error("AutoLOD needs a positive frustum height.");
    return (viewportHeight * camera.zoom) / height;
  }
  if (!(depth > 0)) return Number.POSITIVE_INFINITY;
  if (!(camera instanceof PerspectiveCamera))
    throw new Error("AutoLOD needs a perspective camera.");
  return (viewportHeight * camera.zoom) / (2 * Math.tan((camera.fov * Math.PI) / 360) * depth);
}

declare function playerDrawPost(
  target: number,
  root: number,
  camera: number,
  graph: number,
  samples: number,
): number;

// The meter needs unoccluded HDR. Render the scene with its depth, normals and
// emission in the native post graph after the meter has resolved the frame's gain.
class ContactPass {
  readonly output = new RenderTarget(playerSurfaceSize(), playerSurfaceHeight(), {
    type: HalfFloatType,
    depthBuffer: false,
  });
  private readonly occlusion: TslNode | undefined;
  private readonly indirect: boolean;
  private readonly cap: number;
  private readonly stock: { strength: number; radius: number; threshold: number } | undefined;
  private graph?: TslNode;
  private readonly samples: number;
  constructor(
    private readonly root: World,
    private readonly camera: Camera,
    private readonly o: IWorldEnvironmentOptions,
    preset: IWorldEnvironmentOptions,
    enabled: boolean,
    stock: boolean,
    private readonly gi: boolean,
    private readonly reflection: boolean,
  ) {
    // The native engine draws the world with the renderer's multisampling (4x, `antialias` defaults on) and ignores the
    // look's per-pass `samples`, which only three's own pass reads. V8 does the same, so both arms run the aux pass.
    this.samples = 4;
    this.indirect = o.gtaoIndirectOnly ?? preset.gtaoIndirectOnly ?? true;
    this.cap =
      o.gtaoMultiBounceAlbedo ?? preset.gtaoMultiBounceAlbedo ?? UNREAL_AO_MULTIBOUNCE_ALBEDO;
    this.stock = stock
      ? {
          strength: o.bloomStrength ?? preset.bloomStrength ?? 0.7,
          radius: o.bloomRadius ?? preset.bloomRadius ?? 0.5,
          threshold: o.bloomThreshold ?? preset.bloomThreshold ?? 0.2,
        }
      : undefined;
    if (!enabled) return;
    const scale = o.gtaoResolutionScale ?? preset.gtaoResolutionScale ?? 1;
    const depth = postTexture("depth");
    const contact = ao(depth, null, camera);
    const radius = o.gtaoRadius ?? preset.gtaoRadius;
    if (radius === undefined) {
      const reach = o.gtaoReachPx ?? preset.gtaoReachPx ?? UNREAL_AO_REACH_PX;
      effectParameter(contact, "reachPx", reach * scale);
    } else {
      if (!(radius > 0 && Number.isFinite(radius))) throw new Error("Invalid AO radius");
      effectParameter(contact, "radius", radius);
    }
    effectParameter(contact, "scale", o.gtaoScale ?? preset.gtaoScale ?? 1);
    effectParameter(contact, "samples", o.gtaoSamples ?? preset.gtaoSamples ?? 16);
    effectParameter(
      contact,
      "distanceExponent",
      o.gtaoDistanceExponent ?? preset.gtaoDistanceExponent ?? 1,
    );
    effectParameter(
      contact,
      "distanceFallOff",
      o.gtaoDistanceFalloff ?? preset.gtaoDistanceFalloff ?? 1,
    );
    effectParameter(contact, "thickness", o.gtaoThickness ?? preset.gtaoThickness ?? 1);
    effectParameter(contact, "resolutionScale", scale);
    const filterRadius = o.gtaoDenoiseRadius ?? preset.gtaoDenoiseRadius;
    if ((o.denoiseEnabled ?? preset.denoiseEnabled ?? true) && filterRadius !== 0) {
      const filtered = denoise(contact, depth, postTexture("normal"), camera);
      if (filterRadius !== undefined) effectParameter(filtered, "radius", filterRadius);
      effectParameter(filtered, "resolutionScale", scale);
      this.occlusion = filtered.r;
    } else this.occlusion = contact.r;
  }
  private surface() {
    // PassNode stores the 3-bit metalness level in the surface normal's alpha.
    const alpha = postTexture("normal").a;
    const metal = alpha.greaterThan(0.125).select(alpha.mul(0.5).floor().div(7), 0);
    const rough = alpha
      .greaterThan(0.125)
      .select(alpha.sub(alpha.mul(0.5).floor().mul(2)).sub(0.25).mul(2).clamp(0, 1), 1);
    return { metal, rough };
  }
  private bounce(factor: TslNode): TslNode {
    const base = min(postTexture("albedo").rgb.mul(this.surface().metal.oneMinus()), this.cap);
    const a = base.mul(AO_MULTIBOUNCE_FIT.a[0]).add(AO_MULTIBOUNCE_FIT.a[1]);
    const b = base.mul(AO_MULTIBOUNCE_FIT.b[0]).add(AO_MULTIBOUNCE_FIT.b[1]);
    const c = base.mul(AO_MULTIBOUNCE_FIT.c[0]).add(AO_MULTIBOUNCE_FIT.c[1]);
    return max(vec3(factor), a.mul(factor).add(b).mul(factor).add(c).mul(factor));
  }
  private composite(input: TslNode, gain: TslNode, frameGain: TslNode, factor: TslNode): TslNode {
    const translucent = postTexture("translucent").rgb.mul(gain);
    const emitted = postTexture("emissive").rgb.mul(gain).add(translucent);
    const lit = input
      .mul(vec4(factor, factor, factor, 1))
      .add(vec4(emitted.mul(factor.oneMinus()), 0));
    if (!this.indirect) return lit;
    const keeps = this.cap > 0 ? this.bounce(factor) : factor;
    const indirect = postTexture("indirectDiffuse").rgb.mul(frameGain);
    const opaque = input.rgb.sub(translucent);
    return vec4(max(opaque.sub(indirect.mul(keeps.oneMinus())).add(translucent), lit.rgb), input.a);
  }
  // The engine's own SSRNode, as V8 builds it: the march, the roughness mip chain and the resolve are native passes.
  private reflections(input: TslNode): TslNode {
    const base = convertToTexture(input);
    const { metal, rough } = this.surface();
    const tier = chainSettings(this.o.renderChainTier ?? "high");
    const reflected = ssr(base, postTexture("depth"), postTexture("normal"), metal, rough);
    effectParameter(reflected, "reflectNonMetals", 1);
    effectParameter(reflected, "maxDistance", this.o.ssrMaxDistance ?? 30);
    effectParameter(reflected, "maxSteps", this.o.ssrMaxSteps ?? tier.ssrMaxSteps);
    effectParameter(reflected, "resolutionScale", this.o.ssrResolutionScale ?? 1);
    const traced = smoothstep(
      REFLECTION_CUTOFF - REFLECTION_FADE,
      REFLECTION_CUTOFF,
      rough,
    ).oneMinus();
    return base.add(reflected.mul(traced));
  }
  private indirectLight(input: TslNode, gain: TslNode): TslNode {
    const camera = this.camera;
    if (!(camera instanceof PerspectiveCamera)) throw new Error("TN_NATIVE_GI_CAMERA");
    const o = this.o;
    const base = convertToTexture(input);
    const depth = postTexture("depth");
    const normal = postTexture("normal");
    const scale = o.ssgiResolutionScale ?? 0.5;
    const gathered = gather(
      camera,
      base,
      depth,
      normal,
      scale,
      o.ssgiRadius ?? 4,
      o.ssgiQuality ?? "medium",
    );
    const tier = chainSettings(o.renderChainTier ?? "high");
    const passes = (o.denoiseEnabled ?? true) ? (o.giDenoisePasses ?? tier.denoiseIterations) : 0;
    const filter = (node: TslNode, index: number, layout?: number): TslNode => {
      const f = denoise(node, depth, normal, camera, layout);
      effectParameter(f, "index", index);
      effectParameter(f, "resolutionScale", scale);
      effectParameter(f, "stage", 1);
      return f;
    };
    let indirect = gathered;
    let visibility = gathered.a.oneMinus().clamp(0, 1);
    if (passes >= 2 && o.ssgiDenoiseRadius === undefined) {
      for (let j = 0; j < passes; j++) indirect = filter(indirect, j, j === 0 ? 2 : 1);
      visibility = indirect.a;
    } else if (passes > 0) {
      let aoNode = vec4(visibility, visibility, visibility, 1);
      for (let j = 0; j < passes; j++) {
        indirect = filter(indirect, j);
        aoNode = filter(aoNode, j);
      }
      if (o.ssgiDenoiseRadius !== undefined)
        effectParameter(indirect, "radius", o.ssgiDenoiseRadius);
      visibility = aoNode.r;
    }
    const emitted = postTexture("emissive").rgb.add(postTexture("translucent").rgb).mul(gain);
    let bounce = postTexture("albedo")
      .rgb.mul(this.surface().metal.oneMinus())
      .mul(indirect.rgb)
      .mul(o.ssgiIntensity ?? 1);
    const factor = this.occlusion;
    if (factor) bounce = bounce.mul(this.indirect && this.cap > 0 ? this.bounce(factor) : factor);
    return base
      .mul(vec4(visibility, visibility, visibility, 1))
      .add(vec4(bounce.add(emitted.mul(visibility.oneMinus())), 0));
  }
  add(gain: TslNode, frameGain: TslNode): TslNode {
    const input = applyExposure(postTexture("scene"), frameGain);
    let colour = this.occlusion ? this.composite(input, gain, frameGain, this.occlusion) : input;
    if (this.gi) colour = this.indirectLight(colour, gain);
    if (this.reflection) colour = this.reflections(colour);
    const stock = this.stock;
    // Auxiliary targets are allocated for effect inputs. Stock bloom already requests this resolve.
    const lit = stock
      ? colour.add(stockBloom(colour, stock.strength, stock.radius, stock.threshold))
      : convertToTexture(colour);
    this.graph = pipelineOutput(lit, 0);
    return texture(this.output.texture);
  }
  draw(): void {
    const graph = this.graph;
    if (
      !graph ||
      !playerDrawPost(
        this.output.handle.id,
        this.root.handle.id,
        this.camera.handle.id,
        graph.nodeId,
        this.samples,
      )
    )
      throw new Error("TN_NATIVE_CONTACT_PASS");
  }
  dispose(): void {
    playerDrawPost(0, 0, 0, 0, 0);
    this.output.dispose();
  }
}

// The headless surface and step are fixed. Build both history directions
// once, so no draw samples its own output or needs a texture rebind.
export type AutoExposureNode = ExposurePass;
class ExposurePass {
  private readonly bias = uniform(0);
  private disposed = false;
  setExposureBias(stops: number): void {
    if (this.disposed) throw new Error("Exposure node is disposed.");
    if (!Number.isFinite(Math.fround(stops)))
      throw new Error("Exposure bias must be a finite float32 number of stops.");
    this.bias.value = stops;
  }
  readonly input = new RenderTarget(playerSurfaceSize(), playerSurfaceHeight(), {
    type: HalfFloatType,
  });
  readonly scene = new World();
  private readonly quad = new QuadMesh(new NodeMaterial());
  private readonly offscreenQuad = new QuadMesh(new NodeMaterial());
  private readonly passes: { material: NodeMaterial; target: RenderTarget }[] = [];
  private readonly adapt: NodeMaterial[] = [];
  private readonly resolve: NodeMaterial;
  private readonly previousWorld?: NodeMaterial;
  private readonly historyIndex = uniform(0);
  private readonly delta = uniform(1 / 60);
  private maxDelta = 1 / 60;
  private readonly history: RenderTarget[] = [];
  private readonly bloom: BloomPass | undefined;
  private readonly composite: NodeMaterial | undefined;
  readonly aaGraph: TslNode | undefined;
  private aaBound = false;
  markAaBound(bound: boolean): void {
    this.aaBound = bound;
  }
  // The chain's last stage. SMAA expects display-range colour, so the Karis weighting squeezes the HDR frame and expands it back.
  private smooth(input: TslNode): TslNode {
    const peak = max(input.r, max(input.g, input.b));
    const filtered = smaa(convertToTexture(vec4(input.rgb.div(peak.add(1)), input.a)));
    const back = max(filtered.r, max(filtered.g, filtered.b));
    return vec4(filtered.rgb.div(float(1).sub(back).max(1e-4)), filtered.a);
  }
  private authored?: { input: RenderTarget; material: NodeMaterial; passes: PassNode[] };
  finishWith(build: (input: TslNode) => unknown): void {
    const input = new RenderTarget(this.input.width, this.input.height, {
      type: HalfFloatType,
      depthBuffer: false,
    });
    const before = [...scenePasses];
    const node = build(texture(input.texture));
    if (!(node instanceof TslNode)) throw new Error("TN_NATIVE_POST_STAGE_OUTPUT");
    // Passes first sampled by this graph read the resolved colour, not the raw scene.
    const passes = [...scenePasses].filter((pass) => !before.includes(pass));
    for (const pass of passes) scenePasses.delete(pass);
    this.authored = { input, material: this.material(node), passes };
  }
  private index = 0;
  private material(node: TslNode): NodeMaterial {
    const material = new NodeMaterial();
    material.fragmentNode = node;
    return material;
  }
  private pass(node: TslNode, w: number, h: number): TslNode {
    const target = exposureTarget();
    target.setSize(w, h);
    this.passes.push({ material: this.material(node), target });
    return texture(target.texture);
  }
  readonly local: LocalExposureNode | undefined;
  constructor(
    side: number,
    policy: IExposureSettings,
    fixed: number,
    local: boolean,
    auto: boolean,
    bloom: boolean,
    vignette: number,
    private readonly contact: ContactPass | undefined,
    antialias: boolean,
  ) {
    this.aaGraph = antialias ? this.smooth(postTexture("scene")) : undefined;
    if (auto) validateExposureSettings(policy);
    this.maxDelta = policy.maxDelta;
    if (!(Math.fround(fixed) > 0 && Number.isFinite(Math.fround(fixed))))
      throw new Error("Invalid exposure");
    if (contact && (local || auto)) this.previousWorld = this.material(postTexture("scene"));
    const colour = texture(this.input.texture);
    this.local = local ? new LocalExposureNode(colour, side, playerSurfaceHeight()) : undefined;
    this.bloom = bloom
      ? new BloomPass(side, playerSurfaceHeight(), this.contact?.output)
      : undefined;
    const finish = (input: TslNode): TslNode =>
      vignette > 0 ? vec4(input.rgb.mul(vignetteMask(vignette)), input.a) : input;
    this.composite = this.bloom ? this.material(finish(this.bloom.colour)) : undefined;
    const globalGain = auto ? this.exposure(colour, side, policy, fixed) : float(fixed);
    const frameGain = this.local ? globalGain.mul(this.local.gain(globalGain)) : globalGain;
    const exposed = this.contact
      ? this.contact.add(globalGain, frameGain)
      : applyExposure(colour, frameGain);
    this.resolve = this.material(this.bloom ? exposed : finish(exposed));
    this.quad.material.dispose();
    this.offscreenQuad.material.dispose();
    this.offscreenQuad.mesh.updateMatrixWorld();
    this.offscreenQuad.camera.updateMatrixWorld();
    this.offscreenQuad.mesh.matrixWorldAutoUpdate = false;
    this.offscreenQuad.camera.matrixWorldAutoUpdate = false;
    this.scene.add(this.quad.mesh);
  }
  private exposure(
    colour: TslNode,
    side: number,
    policy: IExposureSettings,
    fixed: number,
  ): TslNode {
    this.history.push(exposureTarget(), exposureTarget());
    const gains: TslNode[] = [];
    let source = colour;
    let size = vec2(side, playerSurfaceHeight());
    let first = true;
    for (const [w, h] of exposureReductionSizes(side, playerSurfaceHeight()).slice(0, 2)) {
      const reduced = first
        ? reduceExposure(source, size, exposureMeter)
        : reduceExposure(source, size);
      source = this.pass(reduced, w, h);
      size = vec2(w, h);
      first = false;
    }
    const tiles = this.pass(histogramTiles(source, size, policy), exposureBins, exposureTiles);
    const histogram = this.pass(histogramExposure(tiles), exposureBins, 1);
    for (let i = 0; i < 2; i++) {
      const previous = texture((this.history[1 - i] as RenderTarget).texture);
      const gain = adaptExposure(
        histogram,
        previous,
        float(0),
        float(Math.log2(policy.initialExposure)),
        this.delta,
        policy,
        exposureLuminance,
        this.bias,
      );
      this.adapt.push(this.material(gain));
      const value = textureLoad(
        texture((this.history[i] as RenderTarget).texture),
        ivec2(0),
      ).r.exp2();
      gains.push(policy.enabled ? value : float(fixed));
    }
    // Keep the scene graph and its virtual shadow cache alive on consecutive draws.
    // Only the 1x1 adaptation pass needs separate read and write targets.
    return this.historyIndex.equal(0).select(gains[0] as TslNode, gains[1] as TslNode);
  }
  // V8 updates the meter before the next world draw. Seed a new graph from the scene once.
  reuseWorld(): boolean {
    if (!this.contact) return false;
    if (!this.history.length && !this.local) return true;
    if (!this.previousWorld) return false;
    this.offscreenQuad.material = this.previousWorld;
    const result = playerDrawMeter(
      this.input.handle.id,
      this.offscreenQuad.mesh.handle.id,
      this.offscreenQuad.camera.handle.id,
    );
    if (!result) throw new Error("TN_NATIVE_METER_INPUT");
    return result === 1;
  }
  get result(): RenderTarget {
    if (!this.history.length) throw new Error("Automatic exposure is disabled");
    return this.history[1 - this.index] as RenderTarget;
  }
  update(renderer: KitRenderer): void {
    const timed = phaseTimingOn();
    let t = timed ? playerClock() : 0;
    this.delta.value = Math.min(renderer.frameSeconds, this.maxDelta);
    for (const pass of this.passes) {
      this.offscreenQuad.material = pass.material;
      renderer.renderQuadTarget(pass.target, this.offscreenQuad.mesh, this.offscreenQuad.camera);
    }
    if (this.history.length) {
      this.offscreenQuad.material = this.adapt[this.index] as NodeMaterial;
      renderer.renderQuadTarget(
        this.history[this.index] as RenderTarget,
        this.offscreenQuad.mesh,
        this.offscreenQuad.camera,
      );
    }
    if (timed) {
      const n = playerClock();
      phaseRecord(13, n - t);
      t = n;
    }
    this.local?.update((material, target) => {
      this.offscreenQuad.material = material;
      renderer.renderQuadTarget(target, this.offscreenQuad.mesh, this.offscreenQuad.camera);
    });
    if (timed) {
      const n = playerClock();
      phaseRecord(14, n - t);
      t = n;
    }
    this.historyIndex.value = this.index;
    this.contact?.draw();
    if (timed) {
      const n = playerClock();
      phaseRecord(15, n - t);
      t = n;
    }
    let finalMaterial = this.resolve;
    if (this.bloom && this.composite) {
      if (!this.contact) {
        this.offscreenQuad.material = finalMaterial;
        renderer.renderQuadTarget(
          this.bloom.input,
          this.offscreenQuad.mesh,
          this.offscreenQuad.camera,
        );
      }
      this.bloom.update((material, target) => {
        this.offscreenQuad.material = material;
        renderer.renderQuadTarget(target, this.offscreenQuad.mesh, this.offscreenQuad.camera);
      });
      finalMaterial = this.composite;
    }
    if (timed) {
      const n = playerClock();
      phaseRecord(16, n - t);
      t = n;
    }
    if (this.authored) {
      this.offscreenQuad.material = finalMaterial;
      renderer.renderQuadTarget(
        this.authored.input,
        this.offscreenQuad.mesh,
        this.offscreenQuad.camera,
      );
      for (const pass of this.authored.passes) renderer.drawPass(pass);
      finalMaterial = this.authored.material;
    }
    if (timed) {
      const n = playerClock();
      phaseRecord(17, n - t);
      t = n;
    }
    this.quad.material = finalMaterial;
    this.scene.updateMatrixWorld();
    if (this.aaGraph && !this.aaBound && !renderer.hasCustomOutput()) {
      // Attach SMAA directly as the main renderer's post graph so it resolves + tone-maps in one pass.
      if (!playerSetPostGraph(this.aaGraph.nodeId)) throw new Error("TN_NATIVE_ANTIALIAS_PASS");
      this.aaBound = true;
    }
    if (timed) phaseRecord(18, playerClock() - t);
    if (this.history.length) this.index = 1 - this.index;
  }
  draw(renderer: KitRenderer, render: (world: World, camera: Camera) => number): number {
    this.update(renderer);
    if (!phaseTimingOn()) return render(this.scene, this.quad.camera);
    const t = playerClock();
    const pixels = render(this.scene, this.quad.camera);
    phaseRecord(19, playerClock() - t);
    return pixels;
  }
  dispose(): void {
    if (this.aaBound) {
      playerSetPostGraph(0);
      this.aaBound = false;
    }
    this.previousWorld?.dispose();
    this.contact?.dispose();
    this.disposed = true;
    this.local?.dispose();
    this.bloom?.dispose();
    this.composite?.dispose();
    this.authored?.input.dispose();
    this.authored?.material.dispose();
    this.input.dispose();
    for (const pass of this.passes) {
      pass.target.dispose();
      pass.material.dispose();
    }
    for (const target of this.history) target.dispose();
    this.resolve.dispose();
    for (const m of this.adapt) m.dispose();
    this.quad.mesh.geometry.dispose();
    this.offscreenQuad.mesh.geometry.dispose();
  }
}

export class KitRenderer {
  readonly domElement = new RendererDomElement();
  setSize(_width: number, _height: number, _updateStyle = true): void {}
  /** Dispatch one compute node synchronously on the active decoder. */
  compute(node: TslNode): void {
    if (!playerCompute(node.nodeId)) throw new Error("TN_NATIVE_COMPUTE");
  }
  private quadTarget: RenderTarget | null = null;
  readonly quadRenderer = {
    getRenderTarget: (): RenderTarget | null => this.quadTarget,
    setRenderTarget: (target: RenderTarget | null): void => {
      this.quadTarget = target;
    },
    render: (mesh: Mesh, camera: Camera): void => {
      if (!this.quadTarget) throw new Error("TN_NATIVE_QUAD_TARGET");
      this.renderTarget(this.quadTarget, mesh, camera);
    },
  };
  meter: ExposurePass | undefined;
  // Seconds the drawn frame stands for: wall time live, 1/60 on a fixed-step clock (pass 0).
  frameSeconds = 1 / 60;
  private drawnAt = 0;
  private customOutput: TslNode | null = null;
  private syncedToneMapping = -1;
  private syncedExposure = 0;
  private syncOutput(): void {
    const mapping = this.raw.toneMapping;
    const exposure = this.raw.toneMappingExposure;
    if (mapping === this.syncedToneMapping && exposure === this.syncedExposure) return;
    const custom = mapping === CustomToneMapping ? nativeFilmic(COLOR_GRADE).nodeId : 0;
    if (!playerOutput(mapping, exposure, custom)) throw new Error("TN_NATIVE_OUTPUT");
    this.syncedToneMapping = mapping;
    this.syncedExposure = exposure;
  }
  hasCustomOutput(): boolean {
    return this.customOutput !== null;
  }
  setOutputNode(
    node: TslNode | null,
    _worldPass?: unknown,
    options?: { outputColorTransform?: boolean },
  ): { isCurrent(): boolean; dispose(): void } {
    this.meter?.markAaBound(false);
    const fallback = node === null ? (this.meter?.aaGraph ?? null) : null;
    const graph =
      node === null
        ? fallback
        : options?.outputColorTransform === false
          ? pipelineOutput(node, 0)
          : node;
    if (!playerSetPostGraph(graph ? graph.nodeId : 0)) throw new Error("TN_NATIVE_POST_GRAPH");
    this.customOutput = node === null ? null : graph;
    if (node === null && fallback) this.meter?.markAaBound(true);
    this.syncOutput();
    return {
      isCurrent: () => (node === null ? this.customOutput === null : this.customOutput === graph),
      dispose: () => {
        if (node !== null && this.customOutput === graph) this.clearOutputNode();
      },
    };
  }
  clearOutputNode(_expectedNode?: unknown): void {
    if (this.customOutput === null) return;
    this.customOutput = null;
    const restore = this.meter?.aaGraph;
    if (!playerSetPostGraph(restore ? restore.nodeId : 0)) throw new Error("TN_NATIVE_POST_GRAPH");
    if (restore) this.meter?.markAaBound(true);
  }
  drawClock(seconds: number): void {
    this.frameSeconds =
      seconds > 0 && this.drawnAt > 0 ? Math.max(0, seconds - this.drawnAt) : 1 / 60;
    this.drawnAt = seconds;
  }
  drawPass(pass: PassNode): void {
    pass.setSize(playerSurfaceSize(), playerSurfaceHeight());
    this.renderTarget(pass.renderTarget, pass.scene, pass.camera);
  }
  draw(
    scene: World,
    camera: Camera,
    render: (world: World, camera: Camera) => number,
    matricesFresh = false,
  ): number {
    const timed = phaseTimingOn();
    let t = timed ? playerClock() : 0;
    this.syncOutput();
    refreshStaticTransforms();
    for (const pass of [...scenePasses]) this.drawPass(pass);
    if (timed) {
      const n = playerClock();
      phaseRecord(11, n - t);
      t = n;
    }
    const meter = this.meter;
    if (!meter) {
      const pixels = render(scene, camera);
      if (pixels && !playerRecordWorld(0)) throw new Error("TN_NATIVE_WORLD_STATS");
      return pixels;
    }
    if (!meter.reuseWorld()) {
      this.renderTarget(meter.input, scene, camera);
      if (!playerRecordWorld(meter.input.handle.id)) throw new Error("TN_NATIVE_WORLD_STATS");
    } else {
      this.syncShadows();
      if (!matricesFresh && scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      camera.updateMatrixWorld();
    }
    if (timed) phaseRecord(12, playerClock() - t);
    return meter.draw(this, render);
  }
  // One fixed-size offscreen surface. There is no upscaling pass.
  temporalUpscale(): boolean {
    return false;
  }
  surface() {
    return {
      resolutionScale: 1,
      drawingBufferWidth: playerSurfaceSize(),
      drawingBufferHeight: playerSurfaceHeight(),
    };
  }
  output(mapping: number, exposure: number, grade: IColorGrade = COLOR_GRADE): void {
    const custom = mapping === CustomToneMapping ? nativeFilmic(grade).nodeId : 0;
    if (!playerOutput(mapping, exposure, custom)) throw new Error("TN_NATIVE_OUTPUT");
    this.syncedToneMapping = mapping;
    this.syncedExposure = exposure;
    this.raw.toneMapping = mapping;
    this.raw.toneMappingExposure = exposure;
  }
  renderQuadTarget(target: RenderTarget, mesh: Mesh, camera: Camera): void {
    if (!playerDrawTarget(target.handle.id, mesh.handle.id, camera.handle.id))
      throw new Error("TN_NATIVE_RENDER_TARGET");
  }
  renderTarget(target: RenderTarget, root: Object3D, camera: Camera): void {
    this.syncShadows();
    if (root.matrixWorldAutoUpdate) root.updateMatrixWorld();
    camera.updateMatrixWorld();
    if (!playerDrawTarget(target.handle.id, root.handle.id, camera.handle.id))
      throw new Error("TN_NATIVE_RENDER_TARGET");
  }
  async readRenderTargetPixelsAsync(
    target: RenderTarget,
    x: number,
    y: number,
    width: number,
    height: number,
  ): Promise<Float32Array> {
    if (target.texture.type !== FloatType) throw new Error("TN_NATIVE_READ_TARGET_UNSUPPORTED");
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      x < 0 ||
      y < 0 ||
      width < 1 ||
      height < 1 ||
      width > 16384 ||
      height > 16384 ||
      x + width > target.width ||
      y + height > target.height
    )
      throw new Error("TN_NATIVE_READ_TARGET");
    const pixels = new Float32Array(width * height * 4);
    if (!playerReadTarget(target.handle.id, x, y, width, height, new Uint8Array(pixels.buffer)))
      throw new Error("TN_NATIVE_READ_TARGET");
    return pixels;
  }
  readonly kind = "webgpu";
  readonly raw = new RawRenderer();
  readonly info = this.raw.info;
  syncShadows(): void {
    this.raw.syncShadows();
  }
  readonly softwareAdapter: string | undefined;
  readonly gpuClass: { class: string; fields: { vendor: string; architecture: string } };
  constructor(private readonly startup: BaseContext["startup"]) {
    const adapter = playerAdapter();
    if (!adapter) throw new Error("TN_PLAYER_ADAPTER");
    this.softwareAdapter = adapter === 2 ? "cpu" : undefined;
    this.gpuClass = {
      class:
        adapter === 2
          ? "software"
          : adapter === 3
            ? "discrete"
            : adapter === 4
              ? "integrated"
              : "unknown",
      fields: { vendor: adapterField(0), architecture: adapterField(1) },
    };
    console.log(`TN_GPU_CLASS:${JSON.stringify(this.gpuClass)}`);
  }
  async compileAsync(scene: import("three").Scene, camera: Camera): Promise<void> {
    this.syncShadows();
    if (!playerCompile(scene.handle.id, camera.handle.id)) throw new Error("TN_PLAYER_COMPILE");
    this.startup.compileSettled = true;
  }
}

export class SceneResourceScope {
  private readonly pending = new Set<() => void>();
  private closed = false;
  constructor(
    readonly generation: number,
    private readonly stats: { live: number },
  ) {}
  get live(): number {
    return this.pending.size;
  }
  get totalLive(): number {
    return this.stats.live;
  }
  own(label: string, dispose: () => void, ownership: "scene" | "caller" = "scene"): () => void {
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      if (this.pending.delete(release)) this.stats.live--;
      try {
        dispose();
      } catch (error) {
        console.error(`TN_SCENE_CLEANUP_FAILED ${this.generation} ${label}: ${String(error)}`);
      }
    };
    if (ownership === "caller") {
      console.warn(`TN_SCENE_CLEANUP_CALLER_OWNED ${this.generation} ${label}`);
    } else if (this.closed) {
      release();
    } else {
      this.pending.add(release);
      this.stats.live++;
    }
    return release;
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const release of [...this.pending].reverse()) release();
  }
}
class KitContext extends BaseContext {
  readonly renderCallbacks = new Set<() => void>();
  beforeRender(callback: () => void): () => void {
    this.renderCallbacks.add(callback);
    return () => {
      this.renderCallbacks.delete(callback);
    };
  }
  readonly random: () => number;
  readonly randomState: () => number;
  readonly renderer = new KitRenderer(this.startup);
  readonly viewport = playerViewport(this);
  private readonly sceneResourceStats = { live: 0 };
  private sceneGeneration = 1;
  private sceneScope: SceneResourceScope | undefined = undefined;
  get sceneResources(): ISceneResources {
    if (this.sceneScope === undefined)
      this.sceneScope = new SceneResourceScope(this.sceneGeneration, this.sceneResourceStats);
    return this.sceneScope;
  }
  /** The lifecycle calls this after the active scene's exit; the next scene gets a fresh generation. */
  releaseSceneResources(): void {
    this.sceneGeneration++;
    const scope = this.sceneScope;
    this.sceneScope = undefined;
    scope?.close();
  }
  get frameTime(): number {
    return this.time * 1000;
  }
  readonly entities = new Registry();
  autoBatch?: AutoBatch;
  settleBatches(config: IConfig["autoBatch"]): void {
    this.autoBatch = new AutoBatch(this.scene, {
      enabled: config !== false,
      entities: this.entities.named,
      guard: typeof config === "object" ? config.guard : undefined,
    });
    this.autoBatch.settleNow();
  }
  readonly interpolation: PhysicsInterpolation;
  interpolate(object: Object3D): () => void {
    return this.interpolation.track(object);
  }
  resetInterpolation(object: Object3D): void {
    this.interpolation.reset(object);
  }
  private readonly worldRay = new Raycaster();
  raycast(ray: {
    origin: Vector3;
    direction: Vector3;
    far: number;
    targets: Object3D | Object3D[];
  }) {
    this.worldRay.set(ray.origin, ray.direction);
    this.worldRay.far = ray.far;
    const targets = Array.isArray(ray.targets) ? ray.targets : [ray.targets];
    return this.worldRay
      .intersectObjects(targets, true)
      .find((hit) => !hit.object.__autoBatchMerged);
  }
  raycastAll(ray: {
    origin: Vector3;
    direction: Vector3;
    far: number;
    targets: Object3D[];
  }) {
    this.worldRay.set(ray.origin, ray.direction);
    this.worldRay.far = ray.far;
    return this.worldRay
      .intersectObjects(ray.targets, true)
      .filter((hit) => !hit.object.__autoBatchMerged);
  }
  readonly state: State;
  readonly physics: IPhysicsContext | undefined;
  constructor(register: (callback: (dt: number) => void) => () => void, game: Game) {
    super(register);
    this.camera = createCamera(game.config.camera);
    this.viewport.resize();
    this.random = game.random;
    this.randomState = () => game.randomState();
    this.physics = game.physics?.physics;
    this.interpolation = new PhysicsInterpolation(game.config.physicsInterpolation ?? true);
    this.state = game.state;
    this.input.bind(game.config.input);
  }
  readonly particles = new Set<GPUParticles3D>();
  readonly oceans = new Set<SpectralOcean>();
  readonly cloths = new Set<SoftBody3D>();
  private attach(object: Object3D): void {
    if (object instanceof SpectralOcean && !this.oceans.has(object)) {
      object.attachRenderer(this.renderer);
      this.oceans.add(object);
    }
    if (object instanceof SoftBody3D) this.cloths.add(object);
    if (object instanceof GPUParticles3D && !this.particles.has(object)) {
      object.restart();
      this.particles.add(object);
    }
  }
  add<T extends Object3D>(object: T): T {
    this.attach(object);
    this.scene.add(object);
    return object;
  }
}

function sceneBackground(world: World): string {
  const value = world.background;
  if (value === null) return "none";
  if (value instanceof Color) return `color:#${value.getHexString()}`;
  // A texture's .type is a numeric pixel format, not its constructor.
  if (value instanceof DataTexture) return "DataTexture";
  if (value instanceof CanvasTexture) return "CanvasTexture";
  if (value instanceof CubeTexture) return "CubeTexture";
  if (value instanceof DepthTexture) return "DepthTexture";
  if (value instanceof Data3DTexture) return "Data3DTexture";
  if (value instanceof DataArrayTexture) return "DataArrayTexture";
  if (value instanceof StorageTexture) return "StorageTexture";
  if (value instanceof Storage3DTexture) return "Storage3DTexture";
  if (value instanceof CompressedTexture) return "CompressedTexture";
  return "Texture";
}

function captureScene(
  ctx: KitContext,
  scene: string,
  frame: number,
  probe: IProbe | undefined,
): void {
  const physicsSteps = ctx.physics?.completedSteps;
  const events = probe?.events();
  // Mirror playtest/three's observeSceneResources walk, including its caps.
  const world = ctx.scene;
  let nodes = 0;
  let truncated = false;
  const materials: Record<string, number> = {};
  const counted = new Set<string>();
  const lights: { color: string; intensity: number; type: string; visible: boolean }[] = [];
  function count(material: Material): void {
    const id = material.uuid;
    if (counted.has(id)) return;
    counted.add(id);
    const name = material.type;
    materials[name] = (materials[name] ?? 0) + 1;
  }
  world.traverse((object) => {
    nodes++;
    if (nodes > SCENE_WALK_OBJECT_CAP) {
      truncated = true;
      return;
    }
    if (
      object instanceof DirectionalLight ||
      object instanceof PointLight ||
      object instanceof AmbientLight ||
      object instanceof HemisphereLight ||
      object instanceof SpotLight
    ) {
      if (lights.length === SCENE_LIGHT_CAP) truncated = true;
      else
        lights.push({
          color: `#${object.color.getHexString()}`,
          intensity: object.intensity,
          type: object.type,
          visible: object.visible,
        });
    } else if (object instanceof Mesh) {
      const slots = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of slots) count(material);
    } else if (object instanceof Line || object instanceof Points || object instanceof Sprite)
      count(object.material);
  });
  const background = sceneBackground(world);
  const mist = world.fog;
  const fog =
    mist === null
      ? undefined
      : mist instanceof FogExp2
        ? { type: "exponential", color: `#${mist.color.getHexString()}`, density: mist.density }
        : {
            type: "linear",
            color: `#${mist.color.getHexString()}`,
            near: mist.near,
            far: mist.far,
          };
  const bounds = new Box3().setFromObject(world);
  const worldExtent = bounds.isEmpty()
    ? undefined
    : { min: bounds.min.toArray(), max: bounds.max.toArray() };
  const camera = ctx.camera;
  const position = camera.getWorldPosition(new Vector3()).toArray();
  const q = camera.getWorldQuaternion(new Quaternion());
  const rotation = [q.x, q.y, q.z, q.w];
  const type = camera.type;
  const near =
    camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera
      ? camera.near
      : undefined;
  const far =
    camera instanceof PerspectiveCamera || camera instanceof OrthographicCamera
      ? camera.far
      : undefined;
  const fov = camera instanceof PerspectiveCamera ? camera.fov : undefined;
  const entities = ctx.entities.snapshot();
  const { width, height } = ctx.viewport.size;
  const poses = ctx.entities.poses(camera, width, height);
  const cameraPose = entityPose(camera, camera, width, height);
  console.log(
    `TN_PLAYER_SCENE_CHECKPOINT ${JSON.stringify({ frame, scene, nodes, background, lights, materials, truncated, fog, worldExtent, camera: { position, rotation, type, near, far, fov, pose: cameraPose }, entities, poses, physicsSteps, events })}`,
  );
}

interface IEntityPose {
  position: number[];
  rotation: number[];
  scale: number[];
  bounds: { x: number; y: number; width: number; height: number } | undefined;
  visible: boolean;
}

function entityPose(object: Object3D, camera: Camera, width: number, height: number): IEntityPose {
  const position = object.getWorldPosition(new Vector3()).toArray();
  const bounds = projectedBounds(object, camera, width, height);
  const q = object.quaternion;
  return {
    position,
    rotation: [q.x, q.y, q.z, q.w],
    scale: object.scale.toArray(),
    bounds,
    visible: object.visible && bounds !== undefined && bounds.width > 0 && bounds.height > 0,
  };
}

class Registry {
  poses(camera: Camera, width: number, height: number) {
    const result: Record<string, IEntityPose> = {};
    for (const [name, entity] of this.named) {
      const roots = entity as { mesh?: unknown; object?: unknown; group?: unknown };
      const mesh =
        entity instanceof Object3D ? entity : (roots.mesh ?? roots.object ?? roots.group);
      if (mesh instanceof Object3D) result[name] = entityPose(mesh, camera, width, height);
    }
    return result;
  }
  snapshot() {
    return snapshotEntities(this.named, this.readers);
  }
  // Capture debug() once per registration, before storing the value as object erases methods.
  private readers = new Map<string, () => Record<string, unknown> | undefined>();
  readonly named = new Map<string, object>();
  // Capture the concrete entity in add. Scriptw loses its methods after a read through object.
  private cleanup = new Map<object, () => void>();
  add<T extends object>(name: string, entity: T): T {
    if (this.named.has(name)) throw new Error(`Duplicate entity ${name}`);
    this.named.set(name, entity);
    // A native handle cannot be spread or read as a dynamic debug record, and autoFields keeps no
    // plain array. V8's engine Object3D enumerates only its transform, a camera its world matrix
    // too (Puzzle's `seal` Group, Rain's camera `player`).
    const node: object = entity;
    if (node instanceof PerspectiveCamera || node instanceof OrthographicCamera) {
      this.readers.set(name, () => ({
        position: node.position.toArray(),
        quaternion: node.quaternion.toArray(),
        matrixWorld: node.matrixWorld.toArray(),
        scale: node.scale.toArray(),
      }));
    } else if (node instanceof Object3D) {
      this.readers.set(name, () => ({
        position: node.position.toArray(),
        quaternion: node.quaternion.toArray(),
        scale: node.scale.toArray(),
      }));
    } else {
      this.readers.set(name, () => {
        const debuggable = entity as { debug?: () => Record<string, unknown> };
        return debuggable.debug?.();
      });
    }
    this.cleanup.set(entity, () => {
      const disposable = entity as { dispose?: () => void };
      disposable.dispose?.();
    });
    return entity;
  }
  get<T extends object = object>(name: string): T | undefined {
    return this.named.get(name) as T | undefined;
  }
  remove(name: string): void {
    const entity = this.named.get(name);
    if (entity === undefined) return;
    this.named.delete(name);
    this.readers.delete(name);
    const dispose = this.cleanup.get(entity);
    if (![...this.named.values()].includes(entity)) this.cleanup.delete(entity);
    dispose?.();
  }
  clear(): void {
    const callbacks = [...this.cleanup.values()];
    this.named.clear();
    this.readers.clear();
    this.cleanup.clear();
    for (const dispose of callbacks) dispose();
  }
}
