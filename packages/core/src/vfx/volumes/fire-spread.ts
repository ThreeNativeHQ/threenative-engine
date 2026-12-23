// Ported from FireyJS src/spread.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { type Vec2, clamp, finite, vector } from "./flow.js";

const STEP = 1 / 60;
/** What a 32-bit cell keeps. The last traces of heat and smoke go to zero, so a cold grid can rest. */
const rest = (value: number): number => (value < 1e-6 ? 0 : Math.fround(value));

function hash(value: number): number {
  let x = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** One value per cell: an array of `columns * rows`, or a function of the cell centre. */
export type FireSpreadField = ArrayLike<number> | ((x: number, z: number, index: number) => number);

export interface IFireSpreadOptions {
  readonly columns?: number;
  readonly rows?: number;
  /** Metres per cell. Default: 1. */
  readonly cellSize?: number;
  readonly seed?: number;
  readonly wind?: Vec2;
  /** Fuel per cell, 0 to 1. Zero is a firebreak. Default: 0.82. */
  readonly fuel?: FireSpreadField;
  /** Ignition and burn pace per cell, 0 to 2. Default: 1. */
  readonly fuelRate?: FireSpreadField;
  /** Moisture per cell, 0 to 1. Default: 0. */
  readonly moisture?: FireSpreadField;
  /** Ground height per cell in metres. Fire climbs faster than it descends. Default: 0. */
  readonly elevation?: FireSpreadField;
  /** Preheat of cells two rings away, 0 to 1. Default: 0. */
  readonly radiation?: number;
  /** Flying embers that can start spot fires, 0 to 256. Default: 0. */
  readonly emberCapacity?: number;
  /** Chance per second and burning cell to throw an ember. Default: 1. */
  readonly emberRate?: number;
  /** Farthest flight in cells, 1 to 12. Default: 4. */
  readonly emberRange?: number;
  /** Mean flight in seconds. Default: 0.8. */
  readonly emberLifetime?: number;
}

export interface IFireSpreadWeather {
  readonly wind?: Vec2;
  /** Rain from 0 to 1. It cools the fire and wets the cells. */
  readonly rain?: number;
}

/** An ember in flight between two cells. */
export interface IFlyingEmber {
  readonly from: number;
  readonly to: number;
  readonly life: number;
  readonly heat: number;
  /** Flight progress, 0 to 1. */
  progress: number;
}

/**
 * A deterministic fire front on a ground grid: heat runs downwind and uphill, moisture and rain slow
 * it, fuel burns away into char, and embers can jump a firebreak. It draws nothing.
 * @situation a wildfire, a burning field or a burning city block that spreads during play
 * @situation gameplay that asks which cells burn, or that puts out a fire with water
 * @constraint It draws nothing. Use `createSpreadingFire({ front })` for the flames.
 * @constraint It is a visual effect, not a model of real fire behaviour, risk or spread rate.
 * @constraint The grid is centred on the origin and row 0 is the negative Z edge. It steps at a fixed 60 Hz.
 * @override columns, rows, cellSize, seed, wind, fuel, fuelRate, moisture, elevation, radiation, emberCapacity, emberRate, emberRange, emberLifetime
 * @example const front = new FireSpread({ columns: 48, rows: 48 }); front.ignite(0, 0, 2); front.step(dt, { wind: [3, 0] });
 */
export class FireSpread {
  readonly columns: number;
  readonly rows: number;
  readonly cellSize: number;
  /** Row-major cells, 0 to 1. Read them; write through `ignite` and `quench`. */
  readonly heat: Float32Array;
  readonly fuel: Float32Array;
  readonly moisture: Float32Array;
  readonly char: Float32Array;
  readonly smoke: Float32Array;
  /** Ground height per cell in metres. */
  readonly elevation: Float32Array;
  readonly embers: IFlyingEmber[] = [];
  /** Simulated seconds, and the cells that burn now. */
  time = 0;
  burning = 0;
  readonly #seed: number;
  readonly #start: {
    readonly fuel: Float32Array;
    readonly moisture: Float32Array;
    readonly wind: Vec2;
  };
  readonly #rate: Float32Array;
  readonly #nextHeat: Float32Array;
  readonly #nextSmoke: Float32Array;
  readonly #ember: {
    readonly capacity: number;
    readonly rate: number;
    readonly range: number;
    readonly life: number;
  };
  readonly #radiation: number;
  #wind: Vec2;
  #rain = 0;
  #steps = 0;
  #remainder = 0;

  constructor(options: IFireSpreadOptions = {}) {
    const { columns = 32, rows = 24, cellSize = 1, seed = 1, wind = [0, 0] } = options;
    const count = columns * rows;
    if (
      !Number.isInteger(columns) ||
      !Number.isInteger(rows) ||
      columns < 1 ||
      rows < 1 ||
      count > 1_000_000
    )
      throw new RangeError(
        "TN_VFX_VOLUME: columns and rows must be positive integers with at most 1000000 cells.",
      );
    this.columns = columns;
    this.rows = rows;
    this.cellSize = finite(cellSize, "cellSize", 1e-4, 1e6);
    this.#seed = finite(seed, "seed") | 0;
    this.#radiation = finite(options.radiation ?? 0, "radiation", 0, 1);
    const capacity = finite(options.emberCapacity ?? 0, "emberCapacity", 0, 256);
    this.#ember = {
      capacity: Math.floor(capacity),
      rate: finite(options.emberRate ?? 1, "emberRate", 0, 120),
      range: finite(options.emberRange ?? 4, "emberRange", 1, 12),
      life: finite(options.emberLifetime ?? 0.8, "emberLifetime", 0.05, 10),
    };
    const read = (
      source: FireSpreadField | undefined,
      fallback: number,
      name: string,
      max = Number.POSITIVE_INFINITY,
    ) => {
      if (source !== undefined && typeof source !== "function" && source.length !== count)
        throw new RangeError(`TN_VFX_VOLUME: ${name} needs ${count} values, got ${source.length}.`);
      return Float32Array.from({ length: count }, (_, i) => {
        if (source === undefined) return fallback;
        const value = typeof source === "function" ? source(...this.center(i), i) : source[i];
        return finite(
          value as number,
          name,
          max === Number.POSITIVE_INFINITY ? Number.NEGATIVE_INFINITY : 0,
          max,
        );
      });
    };
    this.elevation = read(options.elevation, 0, "elevation");
    this.#rate = read(options.fuelRate, 1, "fuelRate", 2);
    this.#wind = vector(wind, 2, "wind");
    this.#start = {
      fuel: read(options.fuel, 0.82, "fuel", 1),
      moisture: read(options.moisture, 0, "moisture", 1),
      wind,
    };
    this.fuel = this.#start.fuel.slice();
    this.moisture = this.#start.moisture.slice();
    this.heat = new Float32Array(count);
    this.char = new Float32Array(count);
    this.smoke = new Float32Array(count);
    this.#nextHeat = new Float32Array(count);
    this.#nextSmoke = new Float32Array(count);
  }

  /** Centre of a cell on the ground plane. */
  center(index: number): readonly [x: number, z: number] {
    return [
      ((index % this.columns) + 0.5 - this.columns / 2) * this.cellSize,
      (Math.floor(index / this.columns) + 0.5 - this.rows / 2) * this.cellSize,
    ];
  }

  /** Cell under a point, or -1 outside the grid. */
  cellAt(x: number, z: number): number {
    const column = Math.floor(finite(x, "x") / this.cellSize + this.columns / 2);
    const row = Math.floor(finite(z, "z") / this.cellSize + this.rows / 2);
    if (column < 0 || column >= this.columns || row < 0 || row >= this.rows) return -1;
    return row * this.columns + column;
  }

  /** Heat the cells with fuel inside a circle. Returns how many cells it touched. */
  ignite(x: number, z: number, radius = 0, strength = 1): number {
    return this.#paint(x, z, radius, strength, (i, weight) => {
      if (!this.#flammable(i)) return false;
      this.heat[i] = Math.max(this.heat[i] as number, weight);
      return true;
    });
  }

  /** Cool the cells inside a circle. Returns how many cells it touched. */
  quench(x: number, z: number, radius = 0, strength = 1): number {
    return this.#paint(x, z, radius, strength, (i, weight) => {
      this.heat[i] = (this.heat[i] as number) * (1 - weight);
      return true;
    });
  }

  /** Put out every cell and drop the embers in flight. The char and the smoke stay. */
  extinguish(): this {
    this.heat.fill(0);
    this.embers.length = 0;
    this.burning = 0;
    return this;
  }

  /** Advance by up to 120 seconds. The wind stays until the next change; rain applies to this call. */
  step(seconds: number, weather: IFireSpreadWeather = {}): this {
    finite(seconds, "seconds", 0, 120);
    if (weather.wind !== undefined) this.#wind = vector(weather.wind, 2, "wind");
    this.#rain = finite(weather.rain ?? 0, "rain", 0, 1);
    this.time += seconds;
    this.#remainder += seconds;
    const count = Math.floor((this.#remainder + 1e-12) / STEP);
    this.#remainder = Math.max(0, this.#remainder - count * STEP);
    for (let i = 0; i < count; i++) {
      // Later steps of a burned-out grid change nothing, so only the clock moves.
      if (!this.#advance()) {
        this.#steps += count - i - 1;
        break;
      }
    }
    return this;
  }

  /** Go back to the initial fuel and moisture, with no fire. */
  reset(): this {
    this.extinguish();
    this.fuel.set(this.#start.fuel);
    this.moisture.set(this.#start.moisture);
    this.char.fill(0);
    this.smoke.fill(0);
    this.#wind = this.#start.wind;
    this.time = this.#remainder = this.#steps = 0;
    return this;
  }

  #flammable(i: number): boolean {
    return (this.fuel[i] as number) > 1e-6 && (this.#rate[i] as number) > 0;
  }

  #paint(
    x: number,
    z: number,
    radius: number,
    strength: number,
    write: (i: number, weight: number) => boolean,
  ): number {
    finite(radius, "radius", 0);
    finite(strength, "strength", 0, 1);
    if (radius === 0) {
      const i = this.cellAt(x, z);
      return i >= 0 && strength > 0 && write(i, strength) ? 1 : 0;
    }
    const first = (at: number, cells: number) =>
      Math.max(0, Math.floor((at - radius) / this.cellSize + cells / 2));
    const last = (at: number, cells: number) =>
      Math.min(cells - 1, Math.floor((at + radius) / this.cellSize + cells / 2));
    finite(x, "x");
    finite(z, "z");
    let touched = 0;
    for (let row = first(z, this.rows); strength > 0 && row <= last(z, this.rows); row++)
      for (let column = first(x, this.columns); column <= last(x, this.columns); column++) {
        const i = row * this.columns + column;
        const [cx, cz] = this.center(i);
        const reach = ((cx - x) ** 2 + (cz - z) ** 2) / (radius * radius);
        if (reach <= 1 && write(i, strength * (1 - 0.45 * reach))) touched++;
      }
    return touched;
  }

  #advance(): boolean {
    this.#land();
    const { columns, rows, heat, fuel, moisture, char, smoke } = this;
    const rain = this.#rain;
    const drift = (0.22 * STEP) / this.cellSize;
    let burning = 0;
    let changed = false;
    for (let row = 0; row < rows; row++)
      for (let column = 0; column < columns; column++) {
        const i = row * columns + column;
        const before = heat[i] as number;
        const wet = moisture[i] as number;
        let next = before * Math.exp(-(0.3 + rain * 1.1) * STEP);
        let consumed = 0;
        if (this.#flammable(i)) {
          const rate = this.#rate[i] as number;
          const dry = clamp(1 - wet * 0.88, 0.12, 1);
          const incoming = this.#exposure(i, row, column) * dry * Math.sqrt(rate) * STEP;
          const warmed = before * Math.exp(-(0.3 + wet * 0.58 + rain * 1.1) * STEP) + incoming;
          const threshold = 0.18 + wet * 0.48;
          if (warmed > threshold) {
            const variation = 0.92 + 0.16 * hash(this.#seed ^ Math.imul(i + 1, 0x9e3779b1));
            consumed = Math.min(
              fuel[i] as number,
              (warmed - threshold + 0.14) * 0.28 * dry * variation * rate * STEP,
            );
          }
          next = clamp(warmed + consumed * 1.35, 0, 1);
        }
        const wetter = clamp(wet + (rain * 0.2 - before * 0.24) * STEP - consumed * 0.45, 0, 1);
        const carried = this.#smokeAt(column - this.#wind[0] * drift, row - this.#wind[1] * drift);
        const haze = clamp(carried * Math.exp(-0.62 * STEP) + consumed * 1.05, 0, 1);
        // The cells hold 32-bit floats. Without the same rounding here, a burned-out grid never rests.
        changed ||=
          rest(next) !== before ||
          Math.fround(wetter) !== wet ||
          rest(haze) !== smoke[i] ||
          consumed > 0;
        fuel[i] = Math.max(0, (fuel[i] as number) - consumed);
        moisture[i] = wetter;
        char[i] = clamp((char[i] as number) + consumed, 0, 1);
        this.#nextHeat[i] = rest(next);
        this.#nextSmoke[i] = rest(haze);
        if (consumed > 0) {
          burning++;
          this.#throw(i, consumed);
        }
      }
    heat.set(this.#nextHeat);
    smoke.set(this.#nextSmoke);
    this.burning = burning;
    this.#steps++;
    return changed || this.embers.length > 0;
  }

  /** Strongest heat that reaches a cell from its neighbours, with the wind and the slope. */
  #exposure(i: number, row: number, column: number): number {
    const { columns, rows, heat, elevation, cellSize } = this;
    const speed = Math.hypot(...this.#wind);
    const strength = Math.min(1, speed / 6);
    const wx = speed > 1e-8 ? this.#wind[0] / speed : 0;
    const wz = speed > 1e-8 ? this.#wind[1] / speed : 0;
    const rings = this.#radiation > 0 ? 2 : 1;
    let contact = 0;
    let radiant = 0;
    for (let dz = -rings; dz <= rings; dz++) {
      const r = row + dz;
      if (r < 0 || r >= rows) continue;
      for (let dx = -rings; dx <= rings; dx++) {
        const c = column + dx;
        if (c < 0 || c >= columns || (dx === 0 && dz === 0)) continue;
        const source = heat[r * columns + c] as number;
        if (source <= 0) continue;
        const square = dx * dx + dz * dz;
        if (square > 2) {
          radiant = Math.max(radiant, source / square);
          continue;
        }
        const length = Math.sqrt(square);
        // The neighbour is the source, so a positive alignment puts this cell downwind of it.
        const align = (-dx * wx - dz * wz) / length;
        const slope =
          ((elevation[i] as number) - (elevation[r * columns + c] as number)) / (cellSize * length);
        const value =
          (source / length) * (1 + 0.82 * strength * align) * clamp(1 + 0.12 * slope, 0.72, 1.38);
        contact = Math.max(contact, value);
      }
    }
    return contact * 1.05 + radiant * this.#radiation * 0.9;
  }

  #smokeAt(x: number, z: number): number {
    const x0 = Math.floor(x);
    const z0 = Math.floor(z);
    let value = 0;
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 2; i++) {
        const c = x0 + i;
        const r = z0 + j;
        if (c < 0 || c >= this.columns || r < 0 || r >= this.rows) continue;
        const weight = Math.abs(1 - i - (x - x0)) * Math.abs(1 - j - (z - z0));
        value += (this.smoke[r * this.columns + c] as number) * weight;
      }
    return value;
  }

  #land(): void {
    for (let i = this.embers.length - 1; i >= 0; i--) {
      const ember = this.embers[i] as IFlyingEmber;
      ember.progress += STEP / ember.life;
      if (ember.progress < 1) continue;
      if (this.#flammable(ember.to))
        this.heat[ember.to] = Math.max(this.heat[ember.to] as number, ember.heat);
      this.embers.splice(i, 1);
    }
  }

  #throw(source: number, consumed: number): void {
    const { capacity, rate, range, life } = this.#ember;
    if (rate === 0 || this.embers.length >= capacity) return;
    const key =
      this.#seed ^ Math.imul(this.#steps + 1, 0x9e3779b1) ^ Math.imul(source + 1, 0x85ebca6b);
    const intensity = Math.min(1.25, consumed * 220) * (this.#rate[source] as number);
    if (hash(key) >= 1 - Math.exp(-rate * STEP * intensity)) return;
    const far = Math.max(1, Math.floor(range));
    const near = Math.max(1, Math.ceil(far * 0.5));
    const distance = near + Math.floor(hash(key + 7) * (far - near + 1));
    const speed = Math.hypot(...this.#wind);
    const angle = hash(key + 11) * Math.PI * 2;
    const dirX = speed > 1e-6 ? this.#wind[0] / speed : Math.cos(angle);
    const dirZ = speed > 1e-6 ? this.#wind[1] / speed : Math.sin(angle);
    const side = (hash(key + 19) - 0.5) * distance * 0.8;
    const column = (source % this.columns) + Math.round(dirX * distance - dirZ * side);
    const row = Math.floor(source / this.columns) + Math.round(dirZ * distance + dirX * side);
    if (column < 0 || column >= this.columns || row < 0 || row >= this.rows) return;
    const to = row * this.columns + column;
    if (to === source || !this.#flammable(to)) return;
    this.embers.push({
      from: source,
      to,
      progress: 0,
      life: life * (0.76 + 0.48 * hash(key + 23)),
      heat: 0.68 + 0.28 * hash(key + 37),
    });
  }
}
