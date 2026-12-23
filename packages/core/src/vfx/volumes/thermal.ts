// Ported from FireyJS src/thermal.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { choice, clamp, finite, lerp, smooth, typed } from "./flow.js";

/**
 * Materials that `ThermalBody` and `ThermalStrip` know. Wood chars and burns, wax melts and burns,
 * steel and copper keep a temper colour, basalt grows a crust.
 */
export type ThermalMaterial = "wood" | "wax" | "steel" | "copper" | "basalt";

interface IModel {
  readonly heating: number;
  readonly passiveCooling: number;
  readonly activeCooling: number;
  readonly glowStart: number;
  readonly melt?: {
    readonly start: number;
    readonly end: number;
    readonly in: number;
    readonly out: number;
  };
  readonly burn?: { readonly ignition: number; readonly rate: number };
  readonly char?: { readonly start: number; readonly end: number; readonly rate: number };
  readonly temper?: { readonly low: number; readonly high: number; readonly rate: number };
}

const MODELS: Readonly<Record<ThermalMaterial, IModel>> = {
  wood: {
    heating: 0.82,
    passiveCooling: 0.055,
    activeCooling: 0.62,
    glowStart: 0.77,
    burn: { ignition: 0.47, rate: 0.19 },
    char: { start: 0.25, end: 0.64, rate: 0.48 },
  },
  wax: {
    heating: 0.55,
    passiveCooling: 0.05,
    activeCooling: 0.55,
    glowStart: 0.67,
    burn: { ignition: 0.53, rate: 0.17 },
    melt: { start: 0.16, end: 0.34, in: 2, out: 1.15 },
  },
  steel: {
    heating: 0.43,
    passiveCooling: 0.035,
    activeCooling: 0.55,
    glowStart: 0.54,
    melt: { start: 0.77, end: 0.94, in: 1.25, out: 0.82 },
    temper: { low: 0.12, high: 0.51, rate: 1.25 },
  },
  copper: {
    heating: 0.63,
    passiveCooling: 0.05,
    activeCooling: 0.73,
    glowStart: 0.45,
    melt: { start: 0.61, end: 0.82, in: 1.45, out: 0.94 },
    temper: { low: 0.09, high: 0.43, rate: 1.05 },
  },
  basalt: {
    heating: 0.31,
    passiveCooling: 0.027,
    activeCooling: 0.32,
    glowStart: 0.49,
    melt: { start: 0.68, end: 0.89, in: 0.62, out: 0.28 },
  },
};

const unit = (value: number, name: string): number => finite(value, name, 0, 1);

/** Up to 4 % of variation in the char, burn and temper rates, so two bodies do not match. */
function seedFactor(seed: number): number {
  let value = seed | 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value = (value ^ (value >>> 16)) >>> 0;
  return 0.96 + 0.08 * (value / 4294967296);
}

export interface IThermalBodyOptions {
  readonly material?: ThermalMaterial;
  readonly seed?: number;
  /** Start values, 0 to 1. `fuel` starts full for wood and wax. */
  readonly heat?: number;
  readonly fuel?: number;
  readonly char?: number;
  readonly temper?: number;
  readonly crust?: number;
}

export interface IThermalControls {
  /** Heat input, 0 to 1. */
  readonly power?: number;
  /** Active cooling such as water or a quench, 0 to 1. */
  readonly cooling?: number;
  readonly oxygen?: number;
}

/**
 * The heat state of one prop: it warms, chars, melts, burns its fuel, keeps a temper colour and grows
 * a crust. Every value is normalised from 0 to 1, so a game reads it into its own material.
 * @situation a sword blade that glows red hot in the forge, cools down and keeps its temper colour
 * @situation a log that chars and burns away, wax that melts, or lava that crusts over
 * @constraint It is an art control, not a physical temperature model.
 * @constraint It draws nothing. Call `sampleThermalColor` for the scene-linear colour of a state.
 * @override material, seed, heat, fuel, char, temper, crust
 * @example const blade = new ThermalBody({ material: "steel" }); blade.step(dt, { power: 1 }); blade.color(out);
 */
export class ThermalBody {
  readonly material: ThermalMaterial;
  heat = 0;
  /** Melted share. */
  liquid = 0;
  /** Frozen skin on basalt that was liquid. */
  crust = 0;
  /** Burned surface of wood. */
  char = 0;
  /** Fuel that is left in wood or wax. */
  fuel = 0;
  glow = 0;
  /** Oxide colour position that steel and copper keep after they cool. */
  temper = 0;
  /** Strength of the flame that this body feeds. */
  flame = 0;
  readonly #model: IModel;
  readonly #variation: number;
  readonly #start: Required<Omit<IThermalBodyOptions, "material" | "seed">>;

  constructor(options: IThermalBodyOptions = {}) {
    const { material = "wood", seed = 1, heat = 0, char = 0, temper = 0, crust = 0 } = options;
    const model = MODELS[choice(material, MODELS, "thermal material")];
    const fuel = options.fuel ?? (model.burn ? 1 : 0);
    const reject = (given: number, allowed: boolean, name: string, owner: string) => {
      unit(given, name);
      if (given > 0 && !allowed)
        throw new RangeError(
          `TN_VFX_VOLUME: ${name} exists only for ${owner}, not for ${material}.`,
        );
    };
    reject(char, model.char !== undefined, "char", "wood");
    reject(temper, model.temper !== undefined, "temper", "steel and copper");
    reject(crust, material === "basalt", "crust", "basalt");
    reject(fuel, model.burn !== undefined, "fuel", "wood and wax");
    this.material = material;
    this.#model = model;
    this.#variation = seedFactor(finite(seed, "seed"));
    this.#start = { heat: unit(heat, "heat"), fuel, char, temper, crust };
    this.reset();
  }

  reset(): this {
    const { melt, burn, glowStart } = this.#model;
    Object.assign(this, this.#start);
    this.liquid = melt ? smooth(melt.start, melt.end, this.heat) : 0;
    this.glow = smooth(glowStart, 0.99, this.heat);
    this.flame =
      burn && this.heat > burn.ignition
        ? smooth(burn.ignition, Math.min(0.99, burn.ignition + 0.18), this.heat) * this.fuel
        : 0;
    return this;
  }

  /** Advance by `seconds` with constant controls. */
  step(seconds: number, controls: IThermalControls = {}): this {
    finite(seconds, "seconds", 0);
    const power = unit(controls.power ?? 0, "power");
    const cooling = unit(controls.cooling ?? 0, "cooling");
    const oxygen = unit(controls.oxygen ?? 1, "oxygen");
    if (seconds === 0) return this;
    const model = this.#model;
    // The heat equation is exact inside each short interval; the phases integrate along its ramp.
    const pieces = Math.min(600, Math.max(1, Math.ceil(seconds * 10)));
    const dt = seconds / pieces;
    const input = model.heating * power;
    const rate = input + model.passiveCooling + model.activeCooling * cooling;
    const equilibrium = input / rate;
    const decay = Math.exp(-rate * dt);
    for (let piece = 0; piece < pieces; piece++) {
      const mean = equilibrium + ((this.heat - equilibrium) * (1 - decay)) / (rate * dt);
      this.heat = clamp(equilibrium + (this.heat - equilibrium) * decay, 0, 1);
      this.#melt(mean, dt);
      this.#burn(mean, oxygen, dt);
      this.#anneal(mean, oxygen, dt);
      const glow = smooth(model.glowStart, 0.99, this.heat);
      this.glow = approach(this.glow, glow, glow > this.glow ? 7 : 3.5, dt);
    }
    return this;
  }

  /** Scene-linear reflectance plus incandescence of this state, written into `out`. */
  color<T extends { [index: number]: number }>(out: T): T {
    return thermalColor(this.material, this, out);
  }

  #melt(mean: number, dt: number): void {
    const { melt } = this.#model;
    if (!melt) return;
    const before = this.liquid;
    const target = smooth(melt.start, melt.end, mean);
    this.liquid = approach(before, target, target > before ? melt.in : melt.out, dt);
    if (this.material === "basalt") this.crust = clamp(this.crust - (this.liquid - before), 0, 1);
  }

  #burn(mean: number, oxygen: number, dt: number): void {
    const { burn, char } = this.#model;
    if (char) {
      const activity = smooth(char.start, char.end, mean);
      const rate = char.rate * this.#variation * activity * (0.72 + 0.28 * oxygen);
      this.char = clamp(1 - (1 - this.char) * Math.exp(-rate * dt), 0, 1);
    }
    if (!burn) return;
    const { ignition } = burn;
    const activity = smooth(ignition, Math.min(0.99, ignition + 0.22), mean) * oxygen;
    const rate = burn.rate * this.#variation * activity * (char ? 0.85 + 0.15 * this.char : 1);
    this.fuel = clamp(this.fuel * Math.exp(-rate * dt), 0, 1);
    const target =
      smooth(ignition, Math.min(0.99, ignition + 0.18), this.heat) *
      oxygen *
      Math.sqrt(this.fuel) *
      (char ? 0.78 + 0.22 * this.char : 1);
    this.flame = approach(this.flame, target, target > this.flame ? 6.5 : 3.2, dt);
  }

  #anneal(mean: number, oxygen: number, dt: number): void {
    const { temper } = this.#model;
    if (!temper || oxygen === 0) return;
    const target = smooth(temper.low, temper.high, mean);
    const available =
      smooth(temper.low - 0.09, temper.low + 0.04, mean) *
      (0.55 + 0.45 * smooth(temper.high - 0.12, temper.high + 0.04, mean));
    if (target > this.temper)
      this.temper = approach(
        this.temper,
        target,
        temper.rate * this.#variation * oxygen * available,
        dt,
      );
  }
}

function approach(value: number, target: number, rate: number, dt: number): number {
  return clamp(value + (target - value) * (1 - Math.exp(-rate * dt)), 0, 1);
}

type Stop = readonly [at: number, r: number, g: number, b: number];
const BASE: Readonly<Record<ThermalMaterial, readonly [number, number, number]>> = {
  wood: [0.31, 0.105, 0.031],
  wax: [0.72, 0.58, 0.34],
  steel: [0.42, 0.47, 0.54],
  copper: [0.61, 0.22, 0.074],
  basalt: [0.15, 0.108, 0.074],
};
const TEMPER: Partial<Record<ThermalMaterial, readonly Stop[]>> = {
  steel: [
    [0, 0.42, 0.47, 0.54],
    [0.18, 0.92, 0.48, 0.16],
    [0.4, 0.65, 0.25, 0.26],
    [0.66, 0.22, 0.28, 0.56],
    [0.86, 0.1, 0.15, 0.27],
    [1, 0.045, 0.055, 0.085],
  ],
  copper: [
    [0, 0.61, 0.22, 0.074],
    [0.22, 0.54, 0.17, 0.08],
    [0.48, 0.31, 0.105, 0.09],
    [0.72, 0.11, 0.23, 0.18],
    [1, 0.035, 0.065, 0.075],
  ],
};
const INCANDESCENCE: readonly Stop[] = [
  [0, 1, 0.012, 0.001],
  [0.31, 1, 0.045, 0.002],
  [0.58, 1, 0.21, 0.018],
  [0.82, 1, 0.68, 0.25],
  [1, 1, 0.96, 0.82],
];
const CHARCOAL = [0.013, 0.009, 0.007] as const;
const CRUST = [0.055, 0.039, 0.028] as const;

function ramp(stops: readonly Stop[], value: number, channel: 1 | 2 | 3): number {
  let left = stops[0] as Stop;
  for (const right of stops) {
    if (value <= right[0])
      return left === right
        ? right[channel]
        : lerp(left[channel], right[channel], smooth(left[0], right[0], value));
    left = right;
  }
  return left[channel];
}

function thermalColor<T extends { [index: number]: number }>(
  material: ThermalMaterial,
  state: {
    readonly heat: number;
    readonly temper: number;
    readonly char: number;
    readonly crust: number;
  },
  out: T,
): T {
  const { heat, temper, char, crust } = state;
  const oxide = TEMPER[material];
  const oxideAmount = oxide ? smooth(0, 0.12, temper) : 0;
  const glow = smooth(MODELS[material].glowStart, 0.99, heat);
  const strength = glow * glow * (0.32 + 5.2 * glow) * (1 - 0.92 * crust);
  for (const channel of [0, 1, 2] as const) {
    const at = (channel + 1) as 1 | 2 | 3;
    let surface: number = BASE[material][channel];
    if (oxide) surface = lerp(surface, ramp(oxide, temper, at), oxideAmount);
    surface = lerp(surface, CHARCOAL[channel], char);
    surface = lerp(surface, CRUST[channel], crust * 0.82);
    (out as { [index: number]: number })[channel] =
      surface + ramp(INCANDESCENCE, heat, at) * strength;
  }
  return out;
}

/**
 * Scene-linear RGB of a hot material: reflectance with its temper colour, plus incandescence. Values
 * go above 1, so write them into an emissive colour or an HDR colour buffer.
 * @situation colour glowing steel, copper or an ember from a heat value
 * @situation a heat gradient along a blade, a weld or an exhaust pipe
 * @constraint `heat` and `temper` are normalised from 0 to 1. `temper` applies to steel and copper.
 * @example material.emissive.fromArray(sampleThermalColor("steel", heat));
 */
export function sampleThermalColor<T extends { [index: number]: number } = number[]>(
  material: ThermalMaterial,
  heat: number,
  temper = 0,
  out: T = typed<T>([0, 0, 0]),
): T {
  choice(material, MODELS, "thermal material");
  return thermalColor(
    material,
    { heat: unit(heat, "heat"), temper: unit(temper, "temper"), char: 0, crust: 0 },
    out,
  );
}

export interface IThermalStripOptions {
  readonly material?: ThermalMaterial;
  /** Cells along the piece, 2 to 256. Default: 24. */
  readonly cells?: number;
  readonly heat?: number;
  /** Heat exchange between neighbours, 0 to 2. Default: 0.34. */
  readonly conductivity?: number;
}

/**
 * Heat along one axis, with conduction between the cells: a blade with a hot tip, or a weld that cools
 * behind the torch. `heat` is one reused `Float32Array` that a texture or an attribute can read.
 * @situation a blade that is hot at the tip and cool at the handle
 * @situation the cooling trail behind a welding torch or a cutting beam
 * @constraint It is an art control, not a physical temperature model, and it draws nothing.
 * @override material, cells, heat, conductivity
 * @example const strip = new ThermalStrip({ cells: 48 }); strip.step(dt, inputPerCell); texture.needsUpdate = true;
 */
export class ThermalStrip {
  readonly heat: Float32Array;
  readonly #next: Float32Array;
  readonly #model: IModel;
  readonly #conductivity: number;
  readonly #start: number;

  constructor(options: IThermalStripOptions = {}) {
    const { material = "steel", cells = 24, heat = 0, conductivity = 0.34 } = options;
    if (!Number.isInteger(cells) || cells < 2 || cells > 256)
      throw new RangeError(`TN_VFX_VOLUME: cells must be an integer from 2 to 256, got ${cells}.`);
    this.#model = MODELS[choice(material, MODELS, "thermal material")];
    this.#conductivity = finite(conductivity, "conductivity", 0, 2);
    this.#start = unit(heat, "heat");
    this.heat = new Float32Array(cells).fill(heat);
    this.#next = new Float32Array(cells);
  }

  /** Advance by `seconds`. `power` and `cooling` are one value, or one value per cell. */
  step(
    seconds: number,
    power: number | ArrayLike<number> = 0,
    cooling: number | ArrayLike<number> = 0,
  ): Float32Array {
    finite(seconds, "seconds", 0);
    const {
      heat,
      heat: { length },
    } = this;
    for (const [name, control] of [
      ["power", power],
      ["cooling", cooling],
    ] as const)
      if (typeof control !== "number" && control.length !== length)
        throw new RangeError(`TN_VFX_VOLUME: ${name} needs one value or ${length} values.`);
    const at = (control: number | ArrayLike<number>, i: number, name: string) =>
      unit(typeof control === "number" ? control : (control[i] as number), name);
    // After 300 s the slowest material has decayed below display precision.
    const duration = Math.min(300, seconds);
    const pieces = Math.max(1, Math.ceil(duration * this.#conductivity * 4));
    const dt = duration / pieces;
    const { heating, passiveCooling, activeCooling } = this.#model;
    for (let piece = 0; dt > 0 && piece < pieces; piece++) {
      for (let i = 0; i < length; i++) {
        const input = heating * at(power, i, "power");
        const rate = input + passiveCooling + activeCooling * at(cooling, i, "cooling");
        const center = heat[i] as number;
        const relaxed = input / rate + (center - input / rate) * Math.exp(-rate * dt);
        const left = i === 0 ? 0 : (heat[i - 1] as number) - center;
        const right = i === length - 1 ? 0 : (heat[i + 1] as number) - center;
        this.#next[i] = clamp(relaxed + this.#conductivity * dt * (left + right), 0, 1);
      }
      heat.set(this.#next);
    }
    return heat;
  }

  reset(heat = this.#start): this {
    this.heat.fill(unit(heat, "heat"));
    return this;
  }
}
