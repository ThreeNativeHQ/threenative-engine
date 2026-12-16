import { type ICtx, type IOceanPhysicsOptions, WaterSurface3D } from "@threenative/core";
import { type Object3D, Vector3 } from "three";
import type { WebGPURenderer } from "three/webgpu";
import { DisposalScope } from "./realisticOceanLifetime.js";
import {
  type IRealisticWaterSurface,
  SEA_STATE,
  createRealisticMaps,
  createRealisticSea,
  createRealisticWaterMesh,
} from "./render/realisticSea.js";
import type { ISeaState } from "./render/realisticSpectrum.js";
import {
  type ISierraConditions,
  type ISierraOptions,
  type SierraControls,
  sierraControls,
} from "./render/sierraWater.js";
import { waveCaustics } from "./render/ultraCaustics.js";

import type { IRealisticWaterOptions } from "./render/realisticSea.js";
import {
  type IShore,
  type IWaterOptics,
  WATER_PRESETS,
  bakeShore,
  breakerSpray,
  diveFog,
  impactSpray,
  receiverLight,
  waterControls,
} from "./render/ultraWater.js";
type OceanContext = Pick<ICtx, "renderer" | "scene" | "camera" | "add" | "every">;

export interface IRealisticOceanOptions {
  readonly physics?: IOceanPhysicsOptions;
  /** The sea state. Defaults to `SEA_STATE` in `./render/realisticSea.ts`. */
  readonly state?: ISeaState;
  /** Direction toward the sun and the radiance of the crest glow. The scene's own light is separate. */
  readonly sun?: readonly [number, number, number];
  /** `false` omits the planar mirror of hulls and marks; the image-based sky reflection stays. */
  readonly reflection?: boolean;
  /** Drawn objects must be on this layer to appear in the mirror; see `reflect`. */
  readonly reflectionLayer?: number;
}

export type RealisticOcean = ReturnType<typeof createRealisticOcean>;

function isWebGPURenderer(value: unknown): value is WebGPURenderer {
  return (
    typeof value === "object" &&
    value !== null &&
    "isWebGPURenderer" in value &&
    value.isWebGPURenderer === true
  );
}

/**
 * One call, no render loop to install: the scene owns the clock, the compute dispatch and the
 * removal lifecycle. The mesh is horizontal, in world coordinates, and must stay an untransformed
 * scene-root child. Appearance lives in ./render/realistic*.ts, which the game may rewrite.
 *
 * Do not also `ctx.add` the returned `ocean` or `maps`: this call already registered each once, and
 * a second registration would dispatch the simulation twice.
 */
export function createRealisticOcean(ctx: OceanContext, input: IRealisticOceanOptions = {}) {
  return buildOcean(ctx, input);
}

export interface IUltraWaterOptions extends IRealisticOceanOptions {
  readonly shore?: IShore;
  readonly underwater?: boolean;
  readonly caustics?: number;
  readonly spray?: number;
  readonly spraySize?: number;
  readonly choppiness?: number;
  readonly reflectionScale?: number;
  readonly timeScale?: number;
  readonly preset?: keyof typeof WATER_PRESETS;
  readonly optics?: Partial<IWaterOptics>;
  readonly whitecapCoverage?: number;
  readonly hullWash?: IRealisticWaterOptions["hullWash"];
}

function resolveOptics(input: Pick<IUltraWaterOptions, "preset" | "optics">) {
  const preset = WATER_PRESETS[input.preset ?? "clear"];
  if (!Object.hasOwn(WATER_PRESETS, input.preset ?? "clear"))
    throw new Error("Unknown Ultra Water preset");
  const optics = { ...preset, ...input.optics };
  if (
    ![optics.absorption, optics.scatter, optics.foam].every(
      (rgb) => rgb.length === 3 && rgb.every((v) => Number.isFinite(v) && v >= 0),
    ) ||
    !Number.isFinite(optics.turbidity) ||
    optics.turbidity < 0
  )
    throw new RangeError("Invalid Ultra Water optics");
  return optics;
}

export function createUltraWater(
  ctx: OceanContext & Pick<ICtx, "beforeRender">,
  input: IUltraWaterOptions = {},
) {
  return opticalWater(ctx, input);
}

export interface ISierraWaterOptions extends Omit<IUltraWaterOptions, "state">, ISierraOptions {}

/** Inland wind spectrum and two-path optics on the same FFT, capture and physics lifecycle. */
export function createSierraWater(
  ctx: OceanContext & Pick<ICtx, "beforeRender">,
  input: ISierraWaterOptions = {},
) {
  const lake = sierraControls(input);
  const physics = input.physics;
  const current = lake.current;
  const water = opticalWater(
    ctx,
    {
      preset: "sierra",
      reflection: false,
      caustics: 0.65,
      choppiness: 0.68,
      whitecapCoverage: 0,
      ...input,
      state: { ...SEA_STATE, waveHeight: 0.15 },
      physics: physics?.enabled
        ? {
            ...physics,
            ripple: {
              ...physics.ripple,
              current: physics.ripple?.current ?? { x: current.x, z: current.y },
            },
          }
        : physics,
    },
    lake,
  );
  return Object.assign(water, {
    setConditions(next: ISierraConditions) {
      if (water.disposed) throw new Error("The Sierra water has been disposed.");
      lake.set(next);
      if (next.current && water.physics && !physics?.ripple?.current)
        water.physics.ripples.current = { x: current.x, z: current.y };
    },
  });
}

function opticalWater(
  ctx: OceanContext & Pick<ICtx, "beforeRender">,
  input: IUltraWaterOptions,
  lake?: SierraControls,
) {
  const {
    spray = 0,
    spraySize = 0.03,
    caustics = 0,
    choppiness = 1.25,
    reflectionScale = 0.5,
    timeScale = 1,
  } = input;
  if (
    !Number.isInteger(spray) ||
    spray < 0 ||
    spray > 65536 ||
    (spray > 0 && !input.shore) ||
    ![spraySize, caustics, choppiness, reflectionScale, timeScale].every(
      (v) => Number.isFinite(v) && v >= 0,
    ) ||
    !spraySize ||
    !reflectionScale ||
    reflectionScale > 1 ||
    caustics > 2
  )
    throw new RangeError("Invalid Ultra Water effects or missing spray shoreline");
  const controls = waterControls(resolveOptics(input));
  const sea = buildOcean(ctx, input, controls, lake);
  return Object.assign(sea, {
    receiverLight: (point: Parameters<typeof receiverLight>[2]) =>
      receiverLight(controls, caustics, point),
    setPreset(preset: keyof typeof WATER_PRESETS, optics?: Partial<IWaterOptics>) {
      if (sea.disposed) throw new Error("Ultra Water has been disposed.");
      controls.set(resolveOptics({ preset, optics }));
    },
  });
}

function buildOcean(
  ctx: OceanContext & Partial<Pick<ICtx, "beforeRender">>,
  input: IUltraWaterOptions,
  optics?: ReturnType<typeof waterControls>,
  lake?: SierraControls,
) {
  const renderer = ctx.renderer.raw;
  if (ctx.renderer.kind !== "webgpu" || !isWebGPURenderer(renderer)) {
    throw new Error(
      "The realistic ocean requires ThreeNative's WebGPU renderer (FFT storage/compute); WebGL2 is not a supported fallback.",
    );
  }
  const state = input.state ?? SEA_STATE;
  const layer = input.reflectionLayer ?? 1;
  const scope = new DisposalScope();
  try {
    const shore = optics && input.shore ? bakeShore(input.shore) : undefined;
    if (shore)
      scope.defer(() => {
        shore.texture.dispose();
        shore.waves.dispose();
        shore.foam.dispose();
      });
    const ocean = ctx.add(createRealisticSea(state, input.choppiness, input.physics, lake));
    scope.defer(() => ocean.removeFromParent());
    const maps = ctx.add(createRealisticMaps(ocean, input.whitecapCoverage !== 0));
    scope.defer(() => maps.removeFromParent());
    const capture =
      input.caustics || lake ? new WaterSurface3D({ level: 0, maxThickness: 24 }) : undefined;
    if (capture) scope.defer(() => capture.dispose());
    if (input.caustics && capture && optics && ctx.beforeRender) {
      const light = waveCaustics(
        maps,
        ocean.resolution,
        ocean.cascadePatchSize(2),
        optics.sunlight,
      );
      optics.light.at = light.at;
      scope.defer(light.dispose);
      scope.defer(ctx.beforeRender(() => light.render(renderer)));
    }
    const mirror =
      input.reflection === false
        ? undefined
        : new WaterSurface3D({
            level: 0,
            // Never read: the sea is deep everywhere and has no bed to see.
            maxThickness: 24,
            reflection: { resolutionScale: input.reflectionScale ?? 0.5, layers: 1 << layer },
          });
    let surface: ReturnType<typeof createRealisticWaterMesh>;
    try {
      surface = createRealisticWaterMesh(ocean, maps, mirror, {
        software: ctx.renderer.softwareAdapter !== undefined,
        state,
        lake,
        optics,
        capture,
        caustics: input.caustics,
        underwater: input.underwater,
        shore,
        whitecapCoverage: input.whitecapCoverage,
        hullWash: input.hullWash,
      });
    } catch (error) {
      // No surface took the mirror, so nothing else will release its render target.
      mirror?.dispose();
      throw error;
    }
    // The surface disposes the mirror it was given, so that is not deferred separately.
    scope.defer(() => surface.dispose());
    scope.defer(() => surface.mesh.removeFromParent());
    if (input.sun !== undefined) {
      surface.setSun(input.sun);
      optics?.sunlight.value.set(...input.sun).normalize();
    }
    const onRemoved = () => scope.dispose();
    surface.mesh.addEventListener("removed", onRemoved);
    scope.defer(() => surface.mesh.removeEventListener("removed", onRemoved));
    const spray =
      shore && input.spray ? breakerSpray(shore, input.spray, input.spraySize ?? 0.03) : undefined;
    if (spray) {
      scope.defer(spray.dispose);
      ctx.add(spray.cloud);
    }
    const fog = optics && input.underwater ? diveFog(ctx.scene, optics.fog) : undefined;
    if (fog) scope.defer(fog.restore);
    const cameraPosition = new Vector3();
    let seconds = 0;
    function baseHeight(x: number, z: number) {
      const sample = lake
        ? ocean.sampleHeight(x - lake.offset.value.x, z - lake.offset.value.y)
        : ocean.sampleHeight(x, z);
      if (!sample || !shore) return sample;
      const surf = shore.sample(x, z, seconds);
      return {
        ...sample,
        height: sample.height * surf.attenuation + surf.height,
        verticalVelocity: sample.verticalVelocity * surf.attenuation + surf.velocity,
      };
    }
    const physics = ocean.physics;
    const burst =
      physics?.twoWayInteraction && physics.options.impactSplashes !== false
        ? impactSpray(input.spraySize ?? 0.03)
        : undefined;
    if (physics && burst) {
      physics.onImpact = burst.launch;
      scope.defer(burst.dispose);
      ctx.add(burst.cloud);
    }
    if (physics)
      physics.surface = (x, z) => {
        const h = baseHeight(x, z)?.height;
        return h !== undefined && input.shore && h <= input.shore.heightAt(x, z) ? undefined : h;
      };
    function sampleHeight(x: number, z: number) {
      const sample = baseHeight(x, z);
      return sample && physics
        ? { ...sample, height: sample.height + physics.ripples.surfaceOffset(x, z) }
        : sample;
    }
    const tick = ctx.every((dt) => {
      if (scope.disposed) return;
      const elapsed = dt * (input.timeScale ?? 1);
      seconds += elapsed;
      if (lake) lake.offset.value.addScaledVector(lake.current, elapsed);
      if (spray) spray.seconds.value = seconds;
      if (burst?.cloud.visible) {
        burst.seconds.value += dt;
        if (burst.seconds.value > 1.15) burst.cloud.visible = false;
      }

      if (fog) {
        const p = ctx.camera.getWorldPosition(cameraPosition);
        fog.update(p.y - (sampleHeight(p.x, p.z)?.height ?? 0));
        if (optics) optics.submerged.value = ctx.scene.fog === optics.fog ? 1 : 0;
      }
      ocean.advance(seconds);
      surface.advance(seconds);
    });
    scope.defer(() => tick.cancel());
    ctx.add(surface.mesh);

    const assertLive = () => {
      if (scope.disposed) throw new Error("The realistic ocean has been disposed.");
    };
    return {
      mesh: surface.mesh,
      physics,
      shore,
      ocean,
      maps,
      get submerged(): boolean {
        return !scope.disposed && optics?.submerged.value === 1;
      },
      get disposed(): boolean {
        return scope.disposed;
      },
      /** Keep the drawn disc under a position; the waves stay anchored to the world. */
      follow(x: number, z: number): void {
        assertLive();
        surface.follow(x, z);
        physics?.ripples.recenter(x, z);
      },
      /** A hull's position, heading and way on (0..1), for its wake and waterline wash. */
      wake: (...args: Parameters<IRealisticWaterSurface["wake"]>) => {
        assertLive();
        surface.wake(...args);
      },
      setSun(...args: Parameters<IRealisticWaterSurface["setSun"]>): void {
        assertLive();
        surface.setSun(...args);
        optics?.sunlight.value.set(...args[0]).normalize();
      },
      /** Put an object, and every child, in the planar mirror. Layers are not inherited. */
      reflect(object: Object3D): void {
        object.traverse((part) => part.layers.enable(layer));
      },
      /** Forget every whitecap, for a teleport or a restart. */
      reset(): void {
        assertLive();
        surface.reset();
      },
      /**
       * The surface height at a world position, and how many frames behind the GPU copy is.
       * `undefined` until a copy lands, never zero.
       */
      sampleHeight(x: number, z: number) {
        assertLive();
        return sampleHeight(x, z);
      },
      dispose(): void {
        scope.dispose();
      },
    };
  } catch (error) {
    try {
      scope.dispose();
    } catch {
      /* Preserve the initialization failure, after releasing everything possible. */
    }
    throw error;
  }
}
