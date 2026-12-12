import { type IWorldEnvironmentOptions, qualityPreset } from "@threenative/core";
import type { IPhysicsContext, PhysicsPlugin } from "@threenative/physics";
import type { IThreeNativeConfig } from "player-config";
import { ICtx as BaseContext, type IAction } from "player-context";
import { type IAfterPhysicsPhase, createAfterPhysicsPhase } from "player-loop";
import { createRandom } from "player-random";
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  type DirectionalLight,
  NeutralToneMapping,
  NoToneMapping,
} from "three";
import {
  type Camera,
  FloatType,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  type RenderTarget,
  type Vector3,
  Scene as World,
} from "three";
import { tslRelease, tslUpdateReferences } from "three/tsl";
import type { GameState } from "./kit/src/state.js";
export type { IThreeNativeConfig } from "player-config";
export type { Assets as IAssetLoader } from "player-context";
export { afterPhysics } from "player-loop";
export type ICtx<S = GameState, P = IPhysicsContext> = KitContext;
export type SceneFrame<S = GameState, P = IPhysicsContext> = (ctx: KitContext, dt: number) => void;

interface IProbe {
  events: () => { entity: string; name: string }[];
}
export function playtest(options?: IProbe): IProbe | undefined {
  return options;
}
interface IConfig {
  start: string;
  scenes: { name: string; create: () => Scene }[];
  physics?: PhysicsPlugin;
  input: IAction[];
  probe: IProbe | undefined;
  initialState: GameState;
  seed?: number;
  step?: number;
  autoBatch?: boolean;
  render?: IThreeNativeConfig["renderer"];
  camera?: { projection: "perspective"; fov: number; near: number; far: number };
  display?: IThreeNativeConfig["display"];
  renderer?: IThreeNativeConfig["renderer"];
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
  readonly connected = false;
  private listeners: ((name: string) => void)[] = [];
  onIntent(listener: (name: string) => void): void {
    this.listeners.push(listener);
  }
  send(name: string): void {
    for (const listener of this.listeners) listener(name);
  }
}
export type InputMap = BaseContext["input"];
class Game {
  readonly random: () => number;
  ctx: KitContext | undefined;
  readonly ui = new IntentChannel();
  readonly state: State;
  readonly scenes: IConfig["scenes"];
  readonly start: string;
  readonly physics: PhysicsPlugin | undefined;
  readonly probe: IProbe | undefined;
  paused = false;
  constructor(readonly config: IConfig) {
    if (config.step !== undefined && config.step !== 1 / 60) throw new Error("TN_PLAYER_STEP");
    if (config.autoBatch) throw new Error("TN_PLAYER_AUTO_BATCH");
    this.random = createRandom(config.seed);
    this.scenes = config.scenes;
    this.start = config.start;
    this.physics = config.physics;
    this.state = new State(config.initialState);
    this.probe = config.probe;
  }
  clearEntities(): void {
    this.ctx?.renderCallbacks.clear();
    this.ctx?.entities.clear();
  }
  finishFrame(): void {
    this.ctx?.renderer.syncShadows();
    this.state.flush();
    if (this.probe) for (const e of this.probe.events()) console.log(`event ${e.entity} ${e.name}`);
    if (this.ctx?.renderCallbacks.size)
      for (const render of [...this.ctx.renderCallbacks]) render();
  }
  goto(name: string): void {
    if (!this.ctx) throw new Error("TN_PLAYER_NOT_STARTED");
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
declare function playerRayDistance(
  x: number,
  y: number,
  z: number,
  dx: number,
  dy: number,
  dz: number,
  far: number,
  target: number,
): number;
declare function playerSurfaceSize(): number;
function headlessViewport(ctx: BaseContext) {
  const width = playerSurfaceSize();
  const height = width;
  const size = { width, height, aspect: width / height };
  const safeArea = { width, height, x: 0, y: 0 };
  return {
    size,
    safeArea,
    resize: () => {
      const edge = playerSurfaceSize();
      size.width = safeArea.width = edge;
      size.height = safeArea.height = edge;
      size.aspect = size.width / size.height;
      ctx.camera.aspect = size.aspect;
      ctx.camera.updateProjectionMatrix();
    },
  };
}
declare function playerAdapter(): number;
declare function playerShadows(enabled: number, type: number): number;
declare function playerCompile(scene: number, camera: number): number;

declare function playerDrawTarget(target: number, root: number, camera: number): number;
declare function playerReadTarget(
  target: number,
  x: number,
  y: number,
  width: number,
  height: number,
  out: Uint8Array,
): number;
declare function playerOutput(mapping: number, exposure: number): number;
export type OutputRenderer = KitRenderer;

// Direct output follows WorldEnvironment.apply when there are no node passes.
export class WorldEnvironment {
  constructor(private readonly options: IWorldEnvironmentOptions = {}) {}
  apply(
    renderer: KitRenderer,
    _scene: import("three").Scene,
    _camera: Camera,
    _target: { godraysLight?: DirectionalLight } = {},
  ) {
    const o = this.options;
    const preset = qualityPreset(
      o.renderChainTier === "low" ? "low" : o.renderChainTier === "medium" ? "medium" : "high",
    );
    if (o.autoExposureEnabled ?? preset.autoExposureEnabled)
      throw new Error("TN_NATIVE_POST_UNSUPPORTED autoExposure");
    if (o.localExposureEnabled ?? preset.localExposureEnabled)
      throw new Error("TN_NATIVE_POST_UNSUPPORTED localExposure");
    if (o.bloomEnabled ?? preset.bloomEnabled) throw new Error("TN_NATIVE_POST_UNSUPPORTED bloom");
    if (
      (o.vignetteAmount ?? preset.vignetteAmount ?? 0) > 0 ||
      (o.gtaoEnabled ?? preset.gtaoEnabled) ||
      (o.finalGatherMethod ?? preset.finalGatherMethod) !== "none" ||
      o.ssgiEnabled ||
      (o.ssrEnabled ?? preset.ssrEnabled ?? true) ||
      o.godraysEnabled ||
      o.sharpenEnabled ||
      o.motionBlurEnabled ||
      o.temporalAA ||
      o.authoredStageNames?.length
    )
      throw new Error("TN_NATIVE_POST_UNSUPPORTED renderChain");
    if (o.authoredStages) {
      const stages = o.authoredStages();
      if (stages.length) throw new Error("TN_NATIVE_POST_UNSUPPORTED authoredStages");
    }
    const mode = o.tonemapMode ?? preset.tonemapMode ?? "filmic";
    if (mode === "filmic")
      console.warn(
        'TN_TONEMAP {"requested":"filmic","applied":"aces","reason":"renderer:no-node-library"}',
      );
    const mapping =
      mode === "aces" || mode === "filmic"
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
    renderer.output(mapping, o.exposure ?? preset.exposure ?? 1);
    console.info("TN_WORLD_ENVIRONMENT direct");
    let active = true;
    return {
      stages: [] as string[],
      dropped: [] as { name: string; reason: string }[],
      dispose: () => {
        if (active) renderer.output(previous, exposure);
        active = false;
      },
    };
  }
}
// The same WebGPU sampler limit and fixed backing size as core-webgpu.mjs.
export class RawRenderer {
  toneMapping = 0;
  toneMappingExposure = 1;
  outputColorSpace = "srgb";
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

class KitRenderer {
  // One fixed-size offscreen surface. There is no upscaling pass.
  temporalUpscale(): boolean {
    return false;
  }
  surface() {
    return { resolutionScale: 1 };
  }
  output(mapping: number, exposure: number): void {
    if (!playerOutput(mapping, exposure)) throw new Error("TN_NATIVE_OUTPUT");
    this.raw.toneMapping = mapping;
    this.raw.toneMappingExposure = exposure;
  }
  renderTarget(target: RenderTarget, root: Object3D, camera: Camera): void {
    this.syncShadows();
    root.updateMatrixWorld();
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
    if (
      target.texture.type !== FloatType ||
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
  private appliedShadows = 0;
  syncShadows(): void {
    if (this.raw.outputColorSpace !== "srgb") throw new Error("TN_PLAYER_COLOR_SPACE");
    const { enabled, type } = this.raw.shadowMap;
    if (type !== 1 && type !== 2) throw new Error("TN_PLAYER_SHADOW_TYPE");
    const key = type * 2 + (enabled ? 1 : 0);
    if (key === this.appliedShadows) return;
    if (!playerShadows(enabled ? 1 : 0, type)) throw new Error("TN_PLAYER_SHADOWS");
    this.appliedShadows = key;
  }
  readonly softwareAdapter: string | undefined;
  readonly gpuClass?: { class: string };
  constructor(private readonly startup: BaseContext["startup"]) {
    const adapter = playerAdapter();
    if (!adapter) throw new Error("TN_PLAYER_ADAPTER");
    this.softwareAdapter = adapter === 2 ? "cpu" : undefined;
  }
  async compileAsync(scene: import("three").Scene, camera: Camera): Promise<void> {
    this.syncShadows();
    if (!playerCompile(scene.handle.id, camera.handle.id)) throw new Error("TN_PLAYER_COMPILE");
    this.startup.compileSettled = true;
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
  readonly renderer = new KitRenderer(this.startup);
  readonly viewport = headlessViewport(this);
  readonly entities = new Registry();
  raycast(ray: { origin: Vector3; direction: Vector3; far: number; targets: Object3D }):
    | { distance: number }
    | undefined {
    const distance = playerRayDistance(
      ray.origin.x,
      ray.origin.y,
      ray.origin.z,
      ray.direction.x,
      ray.direction.y,
      ray.direction.z,
      ray.far,
      ray.targets.handle.id,
    );
    if (distance === -1) return undefined;
    if (!(distance >= 0)) throw new Error("TN_PLAYER_RAYCAST");
    return { distance };
  }
  readonly state: State;
  readonly physics: IPhysicsContext | undefined;
  constructor(register: (callback: (dt: number) => void) => () => void, game: Game) {
    super(register);
    const camera = game.config.camera;
    if (camera) this.camera = new PerspectiveCamera(camera.fov, 1, camera.near, camera.far);
    this.random = game.random;
    this.physics = game.physics?.physics;
    this.state = game.state;
    this.input.bind(game.config.input);
  }
  add<T extends Object3D>(object: T): T {
    this.scene.add(object);
    return object;
  }
}

class Registry {
  private named = new Map<string, object>();
  // Capture the concrete entity in add. Scriptw loses its methods after a read through object.
  private cleanup = new Map<object, () => void>();
  add<T extends object>(name: string, entity: T): T {
    if (this.named.has(name)) throw new Error(`Duplicate entity ${name}`);
    this.named.set(name, entity);
    this.cleanup.set(entity, () => {
      const disposable = entity as { dispose?: () => void };
      disposable.dispose?.();
    });
    return entity;
  }
  get<T extends object = object>(name: string): T | undefined {
    return this.named.get(name) as T | undefined;
  }
  clear(): void {
    const callbacks = [...this.cleanup.values()];
    this.named.clear();
    this.cleanup.clear();
    for (const dispose of callbacks) dispose();
  }
}
