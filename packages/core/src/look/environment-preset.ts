import {
  type BufferGeometry,
  type Camera,
  Color,
  type ColorRepresentation,
  DirectionalLight,
  Float32BufferAttribute,
  Fog,
  FogExp2,
  HemisphereLight,
  type Scene,
  type Texture,
} from "three";
import type { Node } from "three/src/nodes/Nodes.js";
import type { IRendererLike } from "../renderer.js";
import {
  type IWorldEnvironmentOptions,
  type IWorldEnvironmentTarget,
  WorldEnvironment,
} from "./world-environment.js";

/** A point in world metres. */
export interface IEnvironmentVector {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/** Distance fog: `density` is three's `FogExp2`; `near` and `far` are its linear `Fog`. */
export type EnvironmentFog =
  | { readonly color: ColorRepresentation; readonly density: number }
  | { readonly color: ColorRepresentation; readonly near: number; readonly far: number };

/** The sun: a `DirectionalLight` from `position` toward `target` (the origin when unset). */
export interface IEnvironmentSun {
  readonly color: ColorRepresentation;
  readonly intensity: number;
  readonly position: IEnvironmentVector;
  readonly target?: IEnvironmentVector;
  /** Casts shadows, and turns the renderer's shadow map on for it. */
  readonly castShadow?: boolean;
  /** Shadow map edge in texels; three's own default when unset. */
  readonly shadowMapSize?: number;
}

/** The sky/ground fill: a `HemisphereLight`. */
export interface IEnvironmentHemisphere {
  readonly skyColor: ColorRepresentation;
  readonly groundColor: ColorRepresentation;
  readonly intensity: number;
}

/**
 * One scene's whole environment, declared in one place. Every value is the game's: an omitted key
 * leaves that part of the scene exactly as it was, and nothing here has a default look.
 */
export interface IEnvironmentConfig {
  /** `scene.background`: a colour, an equirect or cube texture (a sky), or `null` for none. */
  readonly background?: ColorRepresentation | Texture | null;
  readonly backgroundIntensity?: number;
  /** `scene.environment`: the image-based lighting texture, or `null` for none. */
  readonly environment?: Texture | null;
  readonly environmentIntensity?: number;
  /** `scene.fog`, or `null` to clear it. */
  readonly fog?: EnvironmentFog | null;
  /**
   * `scene.fogNode`: a TSL fog node the game built, such as its own height fog. It replaces `fog`
   * on a WebGPU renderer; `null` clears it.
   */
  readonly fogNode?: Node | null;
  readonly sun?: IEnvironmentSun;
  readonly hemisphere?: IEnvironmentHemisphere;
  /** `renderer.toneMappingExposure`. With `world`, put exposure in its options instead. */
  readonly exposure?: number;
  /** The post chain: `WorldEnvironment` built from these options and applied with this camera. */
  readonly world?: {
    readonly camera: Camera;
    readonly options?: IWorldEnvironmentOptions;
    readonly target?: IWorldEnvironmentTarget;
  };
}

/** What `applyEnvironment` built, so the game keeps tuning it; `dispose` puts the scene back. */
export interface IEnvironmentHandle {
  readonly sun: DirectionalLight | undefined;
  readonly hemisphere: HemisphereLight | undefined;
  readonly fog: Fog | FogExp2 | null | undefined;
  readonly world: ReturnType<WorldEnvironment["apply"]> | undefined;
  dispose(): void;
}

const applied = new WeakMap<Scene, IEnvironmentHandle>();

function finite(name: string, value: number, min = 0): number {
  if (!Number.isFinite(value) || value < min)
    throw new Error(`applyEnvironment ${name} must be a finite number >= ${min}.`);
  return value;
}

function vector(name: string, value: IEnvironmentVector): IEnvironmentVector {
  for (const axis of ["x", "y", "z"] as const)
    if (!Number.isFinite(value[axis]))
      throw new Error(`applyEnvironment ${name}.${axis} must be finite.`);
  return value;
}

function buildFog(fog: EnvironmentFog): Fog | FogExp2 {
  if ("density" in fog)
    return new FogExp2(new Color(fog.color), finite("fog.density", fog.density));
  const near = finite("fog.near", fog.near);
  const far = finite("fog.far", fog.far);
  if (far <= near) throw new Error("applyEnvironment fog.far must be greater than fog.near.");
  return new Fog(new Color(fog.color), near, far);
}

/**
 * Sets a scene's sky, fog, lights, image-based lighting, exposure and post chain from one config,
 * and returns a handle whose `dispose` restores what was there before. A second call on the same
 * scene disposes the first, so two files can no longer fight over `scene.fog` or the background.
 */
export function applyEnvironment(
  scene: Scene,
  renderer: IRendererLike,
  config: IEnvironmentConfig,
): IEnvironmentHandle {
  if (config.world !== undefined && config.exposure !== undefined)
    throw new Error(
      "applyEnvironment takes exposure once: with world, set world.options.exposure (or autoExposureEnabled) instead.",
    );
  // Validate everything before touching the scene, so a bad value leaves it as it was.
  const fog = config.fog === undefined || config.fog === null ? config.fog : buildFog(config.fog);
  if (config.backgroundIntensity !== undefined)
    finite("backgroundIntensity", config.backgroundIntensity);
  if (config.environmentIntensity !== undefined)
    finite("environmentIntensity", config.environmentIntensity);
  if (config.exposure !== undefined) finite("exposure", config.exposure);
  if (config.sun !== undefined) {
    finite("sun.intensity", config.sun.intensity);
    vector("sun.position", config.sun.position);
    if (config.sun.target !== undefined) vector("sun.target", config.sun.target);
    if (
      config.sun.shadowMapSize !== undefined &&
      (!Number.isInteger(config.sun.shadowMapSize) || config.sun.shadowMapSize <= 0)
    )
      throw new Error("applyEnvironment sun.shadowMapSize must be a positive integer.");
  }
  if (config.hemisphere !== undefined) finite("hemisphere.intensity", config.hemisphere.intensity);

  const previousHandle = applied.get(scene);
  if (previousHandle !== undefined) {
    previousHandle.dispose();
    console.info(
      "TN_ENVIRONMENT_REPLACED: applyEnvironment ran again on a scene that already had one; the earlier environment was disposed first.",
    );
  }

  const raw = renderer.raw as { toneMappingExposure?: number };
  const before = {
    background: scene.background,
    backgroundIntensity: scene.backgroundIntensity,
    environment: scene.environment,
    environmentIntensity: scene.environmentIntensity,
    fog: scene.fog,
    fogNode: scene.fogNode,
    exposure: raw.toneMappingExposure,
    shadows: undefined as boolean | undefined,
  };

  if (config.background !== undefined)
    scene.background =
      config.background === null || (config.background as Texture).isTexture === true
        ? (config.background as Texture | null)
        : new Color(config.background as ColorRepresentation);
  if (config.backgroundIntensity !== undefined)
    scene.backgroundIntensity = config.backgroundIntensity;
  if (config.environment !== undefined) scene.environment = config.environment;
  if (config.environmentIntensity !== undefined)
    scene.environmentIntensity = config.environmentIntensity;
  if (fog !== undefined) scene.fog = fog;
  if (config.fogNode !== undefined) scene.fogNode = config.fogNode;
  if (config.exposure !== undefined) raw.toneMappingExposure = config.exposure;

  let sun: DirectionalLight | undefined;
  if (config.sun !== undefined) {
    sun = new DirectionalLight(new Color(config.sun.color), config.sun.intensity);
    sun.name = "environment-sun";
    sun.position.set(config.sun.position.x, config.sun.position.y, config.sun.position.z);
    const target = config.sun.target;
    if (target !== undefined) sun.target.position.set(target.x, target.y, target.z);
    sun.castShadow = config.sun.castShadow === true;
    if (config.sun.shadowMapSize !== undefined)
      sun.shadow.mapSize.set(config.sun.shadowMapSize, config.sun.shadowMapSize);
    scene.add(sun, sun.target);
    if (sun.castShadow) {
      before.shadows = renderer.shadowMap.enabled;
      renderer.shadowMap.enabled = true;
    }
  }
  let hemisphere: HemisphereLight | undefined;
  if (config.hemisphere !== undefined) {
    hemisphere = new HemisphereLight(
      new Color(config.hemisphere.skyColor),
      new Color(config.hemisphere.groundColor),
      config.hemisphere.intensity,
    );
    hemisphere.name = "environment-hemisphere";
    scene.add(hemisphere);
  }
  const world =
    config.world === undefined
      ? undefined
      : new WorldEnvironment(config.world.options).apply(
          renderer,
          scene,
          config.world.camera,
          config.world.target,
        );

  let disposed = false;
  const handle: IEnvironmentHandle = {
    sun,
    hemisphere,
    fog,
    world,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (applied.get(scene) === handle) applied.delete(scene);
      world?.dispose?.();
      if (sun !== undefined) {
        scene.remove(sun, sun.target);
        sun.dispose();
        if (before.shadows !== undefined) renderer.shadowMap.enabled = before.shadows;
      }
      if (hemisphere !== undefined) {
        scene.remove(hemisphere);
        hemisphere.dispose();
      }
      if (config.background !== undefined) scene.background = before.background;
      if (config.backgroundIntensity !== undefined)
        scene.backgroundIntensity = before.backgroundIntensity;
      if (config.environment !== undefined) scene.environment = before.environment;
      if (config.environmentIntensity !== undefined)
        scene.environmentIntensity = before.environmentIntensity;
      if (fog !== undefined) scene.fog = before.fog;
      if (config.fogNode !== undefined) scene.fogNode = before.fogNode;
      if (config.exposure !== undefined) raw.toneMappingExposure = before.exposure;
    },
  };
  applied.set(scene, handle);
  return handle;
}

/**
 * Writes a `uv` attribute by box projection: each vertex takes the two geometry axes its normal does not
 * point along, times `scale` (UV units per metre). A cliff's vertical faces then sample a texture at
 * the same density as its top, instead of stretching one planar projection down the wall.
 */
export function applyTriplanarUvs<TGeometry extends BufferGeometry>(
  geometry: TGeometry,
  scale = 1,
): TGeometry {
  if (!Number.isFinite(scale) || scale <= 0)
    throw new Error("applyTriplanarUvs scale must be a finite number > 0.");
  const position = geometry.getAttribute("position");
  if (position === undefined) throw new Error("applyTriplanarUvs needs a position attribute.");
  if (geometry.getAttribute("normal") === undefined) geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const uv = new Float32Array(position.count * 2);
  for (let index = 0; index < position.count; index += 1) {
    const nx = Math.abs(normal.getX(index));
    const ny = Math.abs(normal.getY(index));
    const nz = Math.abs(normal.getZ(index));
    const x = position.getX(index) * scale;
    const y = position.getY(index) * scale;
    const z = position.getZ(index) * scale;
    // The dominant normal axis is the one the face looks along: project onto the other two.
    if (nx >= ny && nx >= nz) {
      uv[index * 2] = z;
      uv[index * 2 + 1] = y;
    } else if (ny >= nz) {
      uv[index * 2] = x;
      uv[index * 2 + 1] = z;
    } else {
      uv[index * 2] = x;
      uv[index * 2 + 1] = y;
    }
  }
  geometry.setAttribute("uv", new Float32BufferAttribute(uv, 2));
  return geometry;
}
