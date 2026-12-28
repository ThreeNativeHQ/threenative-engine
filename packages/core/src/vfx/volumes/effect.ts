// `Ignition` is ported from FireyJS src/fire.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import {
  type Camera,
  Color,
  type ColorRepresentation,
  Frustum,
  Group,
  Matrix4,
  Sphere,
} from "three";
import type { IComputeDriven } from "../../compute-driven.js";
import { finite, smooth, vector } from "./flow.js";

/** The named overrides that every volumetric effect takes. */
export interface IVolumeOverrides {
  /** Moves the effect to its own part of the noise. The same seed replays the same frames. Default: 6138. */
  readonly seed?: number;
  /** Strength from 0 to 2. Zero draws nothing. Default: 1. */
  readonly amount?: number;
  /** Tint multiplied into the stock palette. Default: white (no change). */
  readonly color?: ColorRepresentation;
  /** Multiplier on every length of the effect, its port layout included. Default: 1. */
  readonly size?: number;
  /** Multiplier on every duration, so the effect plays slower above 1. Default: 1. */
  readonly lifetime?: number;
}

/** Slices or march steps per effect. `low` costs about half of `medium`; `high` about double. */
export type VolumeQuality = "low" | "medium" | "high";
export const QUALITY = { low: 16, medium: 32, high: 56 } as const;

export type Rgb = readonly [number, number, number];
/** Scene-linear radiance from the cool edge of a flame to its hot core. */
export interface IFirePalette {
  readonly edge: Rgb;
  readonly body: Rgb;
  readonly core: Rgb;
  /** Colour of the light that the flame casts. */
  readonly light: ColorRepresentation;
}

/** Reject a palette without its three colours, and name the one that is wrong. */
export function paletteOf(palette: IFirePalette): IFirePalette {
  for (const part of ["edge", "body", "core"] as const) vector(palette[part], 3, `palette.${part}`);
  return palette;
}

export function tinted(rgb: Rgb, tint: Color): Rgb {
  return [rgb[0] * tint.r, rgb[1] * tint.g, rgb[2] * tint.b];
}

const viewProjection = /* @__PURE__ */ new Matrix4();
const frustum = /* @__PURE__ */ new Frustum();
const worldBounds = /* @__PURE__ */ new Sphere();

/**
 * One volumetric effect: a `Group` to place in the scene. `ctx.add(effect)` drives it from the game
 * clock. Without `ctx`, call `update(seconds)` each frame. It reads no clock and owns no renderer.
 * @situation start, put out, pause, scrub or reset a volumetric flame, lava or exhaust effect
 * @situation keep a list of mixed volumetric effects and control them together
 * @constraint Make one with its factory, such as `createWoodFire`. The class itself is abstract.
 * @constraint `ctx.add` makes the scene own it, and leaving the scene releases it. Without `ctx`, call `dispose()`.
 * @constraint The loop draws an effect for its own camera. Set `paintUnseen` when a mirror, a water reflection, a minimap or a second camera shows the effect while the player looks away.
 * @override paused, seed, paintUnseen
 * @example const fires: VolumeEffect[] = [createWoodFire(), createLavaFlow()]; for (const fire of fires) fire.extinguish();
 */
export abstract class VolumeEffect extends Group implements IComputeDriven {
  readonly warmupNodes: readonly unknown[] = [];
  readonly processCadence = "render" as const;
  /** Holds the clock that `ctx.add` drives. `update(seconds)` still works, so a game can scrub. */
  paused = false;
  /**
   * Keep the picture current outside the view of the loop's camera, for a second view of the effect.
   * Off by default: a lava field costs about 3 ms a frame that no one sees.
   */
  paintUnseen = false;
  readonly seed: number;
  protected readonly size: number;
  protected readonly tint: Color;
  readonly #lifetime: number;
  #released = false;
  #lit = true;
  #time = 0;
  #last: number | undefined;
  #unseen = false;
  /** All that `paint` can draw, in the frame of the effect. Without it the effect is always painted. */
  protected drawBounds: Sphere | undefined;

  constructor(name: string, overrides: IVolumeOverrides) {
    super();
    this.name = name;
    this.seed = finite(overrides.seed ?? 6138, "seed");
    this.size = finite(overrides.size ?? 1, "size", 1e-4, 1e4);
    this.#lifetime = finite(overrides.lifetime ?? 1, "lifetime", 1e-3, 1e3);
    this.tint = new Color(overrides.color ?? 0xffffff);
  }

  /** Seconds of host time that the effect shows now. */
  get time(): number {
    return this.#time;
  }

  /** False between `extinguish()` and `ignite()`. */
  get lit(): boolean {
    return this.#lit;
  }

  get released(): boolean {
    return this.#released;
  }

  /** Rough size in metres, to frame the effect with a camera or to choose a distance limit. */
  abstract get reach(): number;

  attachRenderer(): void {}

  /**
   * The loop drives this with the camera of the frame. Outside its view the clock, the heat and the
   * position go on, and the picture waits for `paint`.
   */
  process(
    _renderer?: unknown,
    camera?: Camera,
    _covered?: boolean,
    _view?: undefined,
    simulatedSeconds: number = performance.now() / 1000,
  ): void {
    const previous = this.#last;
    this.#last = simulatedSeconds;
    this.#unseen = !this.paintUnseen && camera !== undefined && !this.#inView(camera);
    if (this.paused || previous === undefined || simulatedSeconds <= previous) {
      // A paused effect can come into view with an old picture.
      if (!this.#unseen && !this.#released) this.paint();
    } else this.update(this.#time + simulatedSeconds - previous);
    this.#unseen = false;
  }

  #inView(camera: Camera): boolean {
    if (this.drawBounds === undefined) return true;
    // With its parents: a rig that turned in this frame has not updated its camera yet.
    if (camera.matrixWorldAutoUpdate) camera.updateWorldMatrix(true, false);
    this.updateWorldMatrix(true, false);
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth);
    return frustum.intersectsSphere(
      worldBounds.copy(this.drawBounds).applyMatrix4(this.matrixWorld),
    );
  }

  /** Show the effect at an absolute time in seconds. A smaller time than the last one seeks back. */
  update(seconds: number): this {
    if (this.#released) return this;
    this.#time = finite(seconds, "time", 0);
    this.advance(this.#time / this.#lifetime);
    if (!this.#unseen) this.paint();
    return this;
  }

  /** Start burning from the current state. */
  ignite(): this {
    if (this.#released) return this;
    this.switched(true, this.#time / this.#lifetime);
    this.#lit = true;
    return this;
  }

  /** Cut the fuel. The effect dies down over its own decay time. */
  extinguish(): this {
    if (this.#released || !this.#lit) return this;
    this.switched(false, this.#time / this.#lifetime);
    this.#lit = false;
    return this;
  }

  /** Go back to time zero, lit. */
  reset(): this {
    if (this.#released) return this;
    this.#lit = true;
    this.restart();
    return this.update(0);
  }

  /** Release the GPU resources. The object stays inert after this; make a new one to start again. */
  override dispose(): void {
    if (this.#released) return;
    this.#released = true;
    this.release();
    this.removeFromParent();
  }

  /** The game loop calls this when the effect leaves the scene. */
  detach(): void {
    this.dispose();
  }

  /** Move the state to a time. It runs each frame, so leave work that only a viewer needs to `paint`. */
  protected abstract advance(seconds: number): void;
  /** Bring the picture up to the state. It does nothing when the picture is current. */
  protected paint(): void {}
  protected abstract switched(lit: boolean, seconds: number): void;
  protected abstract restart(): void;
  protected abstract release(): void;
}

/** The ignition envelope: how far a flame has caught, or died down. */
export class Ignition {
  /** Strength at the last switch, so a relight starts from the residual flame. */
  from: number;
  /** Seconds of the last ignition and of the last cut. */
  onAt: number;
  offAt = Number.NEGATIVE_INFINITY;

  constructor(
    readonly decay: number,
    readonly buildup: number,
    readonly preheat: number,
    readonly cold: boolean,
  ) {
    this.from = cold ? 0 : 1;
    this.onAt = cold ? 0 : Number.NEGATIVE_INFINITY;
  }

  level(t: number, lit: boolean): number {
    if (lit) return this.from + (1 - this.from) * smooth(this.preheat, this.buildup, t - this.onAt);
    return this.from * (1 - smooth(0, this.decay, t - this.offAt));
  }

  /** Returns the strength that was left at the switch. */
  switch(lit: boolean, t: number): number {
    const residual = this.level(t, !lit);
    this.from = residual;
    if (lit) this.onAt = t;
    else this.offAt = t;
    return residual;
  }

  restart(): void {
    this.from = this.cold ? 0 : 1;
    this.onAt = this.cold ? 0 : Number.NEGATIVE_INFINITY;
    this.offAt = Number.NEGATIVE_INFINITY;
  }
}
