// Ported from FireyJS src/area.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { PointLight } from "three";
import {
  type IFirePalette,
  type IVolumeOverrides,
  VolumeEffect,
  type VolumeQuality,
} from "./effect.js";
import { FireSpread } from "./fire-spread.js";
import { fireFront } from "./flame-kernels.js";
import { FlameEffect, type IFirePort, type IFlameSettings } from "./flame.js";
import { type Vec2, choice, clamp, finite, random, smooth, vector } from "./flow.js";
import { FIRE_PALETTES } from "./palettes.js";

export interface ISpreadingFireOverrides extends IVolumeOverrides {
  /** `forest` burns tall and slow; `city` burns lower and tighter. Default: `forest`. */
  readonly preset?: "forest" | "city";
  /** The grid that burns. Default: a new 32 by 24 `FireSpread` with this seed. */
  readonly front?: FireSpread;
  /** Speed of the spread, 0 to 12. With 0 the game steps `front` itself. Default: 1. */
  readonly rate?: number;
  /** Flame height per cell in metres: one value, or a function of the cell centre. */
  readonly flameHeight?: number | ((x: number, z: number, index: number) => number);
  /** Flames that draw at once. More burning cells share a flame per block. Default: 196. */
  readonly capacity?: number;
  readonly wind?: Vec2;
  /** Rain from 0 to 1. It cools the fire and wets the cells. */
  readonly rain?: number;
  readonly palette?: IFirePalette;
  readonly quality?: VolumeQuality;
  /** Add three `PointLight`s that follow the brightest parts. Default: true. */
  readonly light?: boolean;
}

export interface ISpreadingFireSettings extends IFlameSettings {
  readonly rate?: number;
  readonly rain?: number;
}

const PRESETS = {
  forest: { width: 5.2, height: 9.4, speed: 0.57, light: 1.2, scatter: 0.63, tall: 3.42 },
  city: { width: 5.4, height: 8.6, speed: 0.69, light: 1.22, scatter: 0.38, tall: 2.16 },
} as const;
const LAMPS = 3;

/**
 * Flames on the burning cells of a `FireSpread` grid, in one draw.
 * @situation ignite, quench or rain on a drawn fire that spreads over the ground
 * @constraint Make one with `createSpreadingFire`.
 * @example fire.front.quench(hose.x, hose.z, 2, 0.4); fire.set({ rain: 0.6 });
 */
export class SpreadingFireEffect extends VolumeEffect {
  /** The grid. Call `front.ignite(x, z, radius)` to start a fire and `front.quench` to fight it. */
  readonly front: FireSpread;
  /** Three lights that follow the fire, or an empty list with `light: false`. */
  readonly lights: readonly PointLight[];
  /** Flames that draw now, and the share of the fuel that has burned. */
  active = 0;
  progress = 0;
  readonly #fire: FlameEffect;
  readonly #preset: (typeof PRESETS)[keyof typeof PRESETS];
  readonly #heights: Float32Array;
  readonly #vary: readonly {
    readonly phase: number;
    readonly o: readonly [number, number, number, number];
  }[];
  readonly #block: Int32Array;
  readonly #best: { cell: Int32Array; score: Float32Array };
  #rate: number;
  #rain: number;
  #wind: Vec2;
  #at = 0;
  #stopped = Number.POSITIVE_INFINITY;
  /** Heat at time zero, for a reset, and at the last cut, for a relight. */
  readonly #first: Float32Array;
  readonly #cut: Float32Array;
  #drawn: readonly IFirePort[] = [];

  constructor(name: string, overrides: ISpreadingFireOverrides) {
    super(name, overrides);
    const preset = PRESETS[choice(overrides.preset ?? "forest", PRESETS, "spreading fire preset")];
    this.#preset = preset;
    this.front = overrides.front ?? new FireSpread({ seed: this.seed });
    const { columns, rows, cellSize } = this.front;
    const cells = columns * rows;
    this.#first = new Float32Array(cells);
    this.#cut = new Float32Array(cells);
    const limit = overrides.capacity ?? 196;
    if (!Number.isInteger(limit) || limit < 1 || limit > 4096)
      throw new RangeError(
        `TN_VFX_VOLUME: capacity must be an integer from 1 to 4096, got ${limit}.`,
      );
    const capacity = Math.min(limit, cells);
    this.#rate = finite(overrides.rate ?? 1, "rate", 0, 12);
    this.#rain = finite(overrides.rain ?? 0, "rain", 0, 1);
    this.#wind = vector(overrides.wind ?? [1.6, 0.18], 2, "wind");
    const tall = overrides.flameHeight ?? cellSize * preset.tall;
    this.#heights = Float32Array.from({ length: cells }, (_, i) =>
      finite(
        typeof tall === "number" ? tall : tall(...this.front.center(i), i),
        "flameHeight",
        0.001,
        1e4,
      ),
    );
    const vary = random(this.seed + 397);
    const phases = Array.from({ length: cells }, () => vary() * 37);
    this.#vary = phases.map((phase) => ({
      phase,
      o: [vary() - 0.5, vary() - 0.5, vary() - 0.5, vary() - 0.5],
    }));
    // With more cells than flames, the strongest cell of each block draws.
    const bx = Math.min(
      columns,
      capacity,
      Math.max(1, Math.floor(Math.sqrt((capacity * columns) / rows))),
    );
    const bz = Math.min(rows, Math.floor(capacity / bx));
    this.#block = Int32Array.from({ length: cells }, (_, i) =>
      capacity === cells
        ? i
        : Math.floor(((i % columns) * bx) / columns) +
          bx * Math.floor((Math.floor(i / columns) * bz) / rows),
    );
    this.#best = { cell: new Int32Array(capacity), score: new Float32Array(capacity) };
    const { width, height, speed, light } = preset;
    const palette = overrides.palette ?? FIRE_PALETTES.flame;
    this.#fire = new FlameEffect(
      name,
      {
        kernel: fireFront,
        family: "front",
        palette: FIRE_PALETTES.flame,
        exposure: 0.085,
        decay: 0.532,
        buildup: 0.468,
        width,
        height,
        speed,
        light,
      },
      {
        seed: this.seed,
        amount: overrides.amount ?? 1,
        color: this.tint,
        palette,
        ports: [],
        capacity,
        wind: this.#wind,
        quality: overrides.quality ?? "medium",
        light: false,
      },
    );
    this.lights =
      overrides.light === false
        ? []
        : Array.from({ length: LAMPS }, () => new PointLight(palette.light, 0, cellSize * 4.25, 2));
    for (const lamp of this.lights) lamp.color.multiply(this.tint);
    this.add(this.#fire, ...this.lights);
    this.update(0);
  }

  get reach(): number {
    return Math.max(this.front.columns, this.front.rows) * this.front.cellSize;
  }

  /** Change the strength, the palette, the weather or the speed of the spread. */
  set(settings: ISpreadingFireSettings): this {
    const rate = finite(settings.rate ?? this.#rate, "rate", 0, 12);
    const rain = finite(settings.rain ?? this.#rain, "rain", 0, 1);
    this.#fire.set(settings);
    this.#wind = settings.wind ?? this.#wind;
    this.#rate = rate;
    this.#rain = rain;
    if (settings.palette)
      for (const lamp of this.lights) lamp.color.set(settings.palette.light).multiply(this.tint);
    return this;
  }

  protected advance(seconds: number): void {
    const { front } = this;
    if (seconds < this.#at) this.restart();
    if (front.time === 0 && this.lit) this.#first.set(front.heat);
    if (this.#rate > 0 && this.#at < this.#stopped && this.#stopped <= seconds) {
      // A seek back went before the cut, so the cut happens again.
      this.#spread(this.#stopped);
      this.#draw(this.#stopped);
      front.extinguish();
    }
    this.#spread(seconds);
    this.#draw(seconds);
  }

  #spread(to: number): void {
    const weather = { wind: this.#wind, rain: this.#rain };
    // An hour of spread burns out any grid, so a longer seek costs no more than that.
    for (let left = Math.min(3600, (to - this.#at) * this.#rate); left > 0; left -= 120)
      this.front.step(Math.min(left, 120), weather);
    this.#at = to;
  }

  #draw(seconds: number): void {
    const ports = this.#ports(seconds);
    this.active = ports.length;
    if (this.lit || ports.length > 0) {
      this.#drawn = ports;
      this.#fire.ignite();
    } else {
      // The last flames stay in place while their own envelope takes them down.
      this.#fire.extinguish();
    }
    this.#fire.setPorts(this.#drawn);
    this.#fire.update(seconds);
    this.#shine(this.#drawn, seconds);
  }

  /** Put out every burning cell, also the ones that the game lit after an earlier cut. */
  override extinguish(): this {
    if (this.lit || this.released) return super.extinguish();
    const { heat } = this.front;
    // An idle repeat keeps the heat of the last real cut for a relight.
    if (heat.some((value) => value > 0)) {
      this.#cut.set(heat);
      this.#stopped = Math.min(this.#stopped, this.#at);
    }
    this.front.extinguish();
    return this;
  }

  protected switched(lit: boolean, seconds: number): void {
    const { heat } = this.front;
    const cut = seconds >= this.#stopped;
    this.#stopped = lit ? Number.POSITIVE_INFINITY : seconds;
    if (!lit) {
      this.#cut.set(heat);
      this.front.extinguish();
    } else if (cut) {
      // The burning cells take their heat again, beside any fire that the game lit since.
      for (const [i, value] of this.#cut.entries()) heat[i] = Math.max(heat[i] as number, value);
    }
  }

  protected restart(): void {
    if (this.lit) this.#stopped = Number.POSITIVE_INFINITY;
    if (this.#rate > 0) {
      this.front.reset();
      if (this.#stopped > 0) this.front.heat.set(this.#first);
    }
    this.#at = 0;
    this.#drawn = [];
    this.#fire.reset();
  }

  protected release(): void {
    this.#fire.dispose();
    for (const lamp of this.lights) lamp.dispose();
  }

  #ports(seconds: number): IFirePort[] {
    const { heat, fuel, char, elevation, cellSize: h } = this.front;
    const { cell, score } = this.#best;
    cell.fill(-1);
    score.fill(0.101);
    let burnt = 0;
    let total = 0;
    for (let i = 0; i < heat.length; i++) {
      const value = (heat[i] as number) * smooth(0.001, 0.17, fuel[i] as number);
      const slot = this.#block[i] as number;
      if (value > (score[slot] as number)) {
        score[slot] = value;
        cell[slot] = i;
      }
      burnt += char[i] as number;
      total += (char[i] as number) + (fuel[i] as number);
    }
    this.progress = burnt / Math.max(1e-6, total);
    const ports: IFirePort[] = [];
    for (const [slot, i] of cell.entries()) {
      if (i < 0) continue;
      const [x, z] = this.front.center(i);
      const { phase, o } = this.#vary[i] as {
        phase: number;
        o: readonly [number, number, number, number];
      };
      const f = smooth(0.1, 0.91, score[slot] as number);
      // Neighbours rise and settle together. A spent root burns smaller and cooler.
      const wave =
        Math.sin(((x + 0.48 * z) * 0.53) / h - seconds * 1.44) +
        0.79 * Math.cos((z * 0.91) / h + 0.61 * seconds);
      const breath = 0.81 + 0.148 * wave + 0.147 * Math.sin(phase + seconds * 1.64);
      const fresh = 0.489 + 0.511 * smooth(0.07, 0.492, fuel[i] as number);
      ports.push({
        gain: 0.01 + f * clamp(breath * fresh, 0.33, 1.08),
        position: [
          x + h * this.#preset.scatter * o[0],
          elevation[i] as number,
          z + h * this.#preset.scatter * o[1],
        ],
        height:
          this.size *
          (this.#heights[i] as number) *
          (0.453 + 0.606 * f) *
          (1 + 0.538 * o[2]) *
          (0.641 + 0.438 * breath) *
          (0.79 + 0.21 * fresh),
        width: this.size * h * (1.13 + 0.571 * f) * (1 + 0.57 * o[3]),
        depth: this.size * h * (1.14 + 0.609 * f) * (1 - 0.51 * o[3]),
        tilt: [
          o[1] * 0.268 + 0.078 * wave,
          o[2] * 0.173 + 0.052 * Math.sin(((x + z) * 0.74) / h - seconds * 0.79),
        ],
        phase,
      });
    }
    return ports;
  }

  /** Pool the sources by location, so a new burning cell far away does not move a light. */
  #shine(ports: readonly IFirePort[], seconds: number): void {
    const { cellSize: h, columns } = this.front;
    for (const [k, lamp] of this.lights.entries()) {
      let mass = 0;
      const sum = [0, 0, 0] as [number, number, number];
      for (const { position = [0, 0, 0], gain = 1, height = 1 } of ports) {
        const target = position[0] / h / columns + 0.5;
        const score = gain * gain * Math.exp(-32 * (target - (k + 0.5) / LAMPS) ** 2);
        sum[0] += position[0] * score;
        sum[1] += (position[1] + height * 0.29) * score;
        sum[2] += position[2] * score;
        mass += score;
      }
      lamp.intensity =
        h *
        h *
        Math.min(1.59, mass) *
        this.#fire.power *
        (7 + 0.52 * Math.sin(5.2 * seconds + k * 4.7));
      if (mass > 0.00001) lamp.position.set(sum[0] / mass, sum[1] / mass, sum[2] / mass);
    }
  }
}

/**
 * Fire that spreads over a ground grid: volumetric flames on the burning cells, three lights that follow
 * them, and wind, slope, moisture and rain that steer the front.
 * @situation a forest fire, a burning wheat field or a city block that burns down during play
 * @situation a blaze that water puts out or a firebreak stops
 * @alias wildfire
 * @alias burning house
 * @alias burning building
 * @constraint Nothing burns until the game calls `fire.front.ignite(x, z, radius)`.
 * @constraint The grid is in metres, centred on the effect. `size` scales the flames, not the grid.
 * @constraint It draws the flames and lights only. Read `fire.front.smoke` and add `createSmoke` layers for the plume.
 * @constraint A smaller time replays the fires lit at time zero. It drops the ones the game lit later.
 * @constraint `ctx.add(fire)` drives the clock. Without `ctx`, call `fire.update(seconds)` each frame.
 * @override preset, front, rate, flameHeight, capacity, wind, rain, palette, color, amount, size, lifetime, seed, quality, light
 * @example const fire = ctx.add(createSpreadingFire({ front: new FireSpread({ columns: 40, rows: 40, cellSize: 2 }) })); fire.front.ignite(0, 0, 4);
 */
export function createSpreadingFire(overrides: ISpreadingFireOverrides = {}): SpreadingFireEffect {
  return new SpreadingFireEffect(`spreading fire: ${overrides.preset ?? "forest"}`, overrides);
}
