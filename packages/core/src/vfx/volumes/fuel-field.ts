// Ported from FireyJS src/combustion.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import type { Data3DTexture } from "three";
import { clamp, lerp, random, smooth, volumeTexture } from "./flow.js";

// At each height, the rising gas is traced back to its time at the inlet. One continuous signal
// drives every section of a stream, so the field needs no previous frame.
type Vent = readonly [x: number, z: number, radius: number, rise: number, angle: number];
const VENTS: readonly Vent[] = [
  [-0.094, 0.044, 0.106, 0.88, 0.22],
  [0.109, -0.032, 0.094, 0.99, 1.52],
  [0.009, -0.126, 0.113, 0.75, 0.32],
  [-0.028, 0.156, 0.081, 0.68, 0.01],
  [-0.245, -0.077, 0.072, 0.52, 1.43],
  [0.239, 0.093, 0.084, 0.57, 1.28],
  [0.068, 0.211, 0.064, 0.43, 0.14],
  [-0.166, 0.173, 0.054, 0.45, 0.29],
  [0.197, -0.178, 0.063, 0.49, 0.24],
];

export interface IFuelShape {
  /** Separates the vents of two appliances that share a scene seed. */
  readonly intake: number;
  /** How far the vents spread from the axis. */
  readonly spread: number;
  /** `torch` thins and lifts the vents; `forced` shortens them under a draught. */
  readonly draught?: "torch" | "forced";
}

function stream(seed: number): (x: number) => number {
  const rand = random(seed);
  const noise = Float32Array.from({ length: 1024 }, () => rand() * 2 - 1);
  return (x) => {
    const i = Math.floor(x);
    const u = x - i;
    return lerp(noise[i & 1023] as number, noise[(i + 1) & 1023] as number, u * u * (3 - 2 * u));
  };
}

/** Fuel (red) and enthalpy (green) of a wood fire, advected analytically on a small grid. */
export class FuelField {
  readonly texture: Data3DTexture;
  /** Three delayed copies share one texture, so a hundred ports cost the same as two. */
  readonly layers: number;
  readonly margin: number;
  /** Centre of the burning gas, as fractions of a port. */
  readonly center = { x: 0, y: 0, z: 0 };
  readonly #n: number;
  readonly #ny: number;
  readonly #values: Float32Array;
  readonly #bytes: Uint8Array;
  readonly #shape: IFuelShape;
  readonly #noise: (x: number) => number;
  readonly #roots: readonly {
    readonly x: number;
    readonly z: number;
    readonly r: number;
    readonly h: number;
    readonly angle: number;
    readonly phase: number;
    readonly sense: number;
  }[];
  #previous = Number.NaN;
  #light = 0;

  constructor(seed: number, shape: IFuelShape, slices: number, ports: number) {
    this.#shape = shape;
    this.layers = ports === 1 ? 1 : 3;
    const many = this.layers > 1;
    const n = slices < 20 ? 21 : slices < 45 ? (many ? 26 : 30) : many ? 34 : 40;
    this.#n = n;
    this.#ny = Math.round(n * 1.41);
    this.margin = 0.5 / n;
    this.#values = new Float32Array(n * this.#ny * n * 2);
    this.#bytes = new Uint8Array(n * this.#ny * n * 4 * this.layers);
    this.texture = volumeTexture(this.#bytes, n, this.#ny, n * this.layers, false, "vfx fuel");
    this.#noise = stream(seed + 113 + shape.intake);
    const rand = random(seed + 8417 + shape.intake);
    const torch = shape.draught === "torch";
    const forced = shape.draught === "forced";
    this.#roots = VENTS.map(([x, z, r, h, angle], i) => ({
      x: x * shape.spread * 1.24,
      z: z * shape.spread * 1.31,
      r: r * (torch ? 0.78 : 0.965),
      h: h * (forced ? 0.87 : 1),
      angle,
      phase: rand() * 879.6,
      sense: i % 2 ? 1 : -1,
    }));
  }

  /** Fill the field for `time` and return the relative light output. */
  update(time: number): number {
    if (time === this.#previous) return this.#light;
    this.#previous = time;
    this.center.x = this.center.y = this.center.z = 0;
    let light = 0;
    for (let i = 0; i < this.layers; i++)
      light += this.#advect(time - 0.274 * i - 0.103 * i * i, i);
    this.#light = light / this.layers;
    this.texture.needsUpdate = true;
    return this.#light;
  }

  dispose(): void {
    this.texture.dispose();
  }

  #advect(time: number, layer: number): number {
    const n = this.#n;
    const ny = this.#ny;
    const values = this.#values;
    const noise = this.#noise;
    const stride = 2 * n;
    const plane = stride * ny;
    const torch = this.#shape.draught === "torch";
    const forced = this.#shape.draught === "forced";
    values.fill(0);
    let weight = 0;
    let mx = 0;
    let my = 0;
    let mz = 0;
    for (let section = 0; section < ny; section++) {
      const y = (section + 0.5) / ny;
      const base = section * stride;
      // The inverse of y = 0.73 a + 1.25 a^2, which the shader also uses.
      const age = (Math.sqrt(0.5329 + 5 * y) - 0.73) * 0.4;
      const draw = Math.exp(-(torch ? 1.69 : 1.034) * age);
      const born = time - age;
      const plume = 0.69 * noise(2.07 * born + 5.14) + 0.31 * noise(4.17 * born + 47.2);
      const tiltX = noise(2.43 * born + 471);
      const tiltZ = noise(2.81 * born + 97);
      const wave = born * 14.19 + plume * 2.56 + noise(1.33 * born) * 3.11;
      const surge = Math.sin(wave);
      const gather = draw * (1 + 0.21 * age * surge);
      for (const root of this.#roots) {
        const { x, z, r, h, phase: phi, sense } = root;
        // biome-ignore lint/suspicious/noApproximativeNumericConstant: a donor flame-height fit, not log10(e).
        const progress = age / (0.194 + 0.434 * h);
        if (progress >= 1.38) continue;
        const f = born * 4.48 + phi;
        const feed = clamp(
          0.861 + 0.536 * noise(f) + 0.273 * noise(f * 2.131) + 0.196 * plume + 0.079 * surge,
          0.123,
          1.42,
        );
        const shear = noise(f * 1.36 + 131);
        const fuel =
          (0.767 + 0.273 * feed + 0.134 * noise(f * 0.633 + 24)) * (0.997 + 0.058 * plume);
        const p = progress / fuel;
        if (p >= 1) continue;
        const turn = 0.32 * phi + age * (8.1 + 2.6 * shear) * sense;
        const curl = (0.25 + 1.17 * age) * (0.048 + 0.044 * surge);
        const wander = (0.012 + 0.316 * age) * (torch ? 0.86 : 1);
        const px =
          x * gather +
          wander * (0.69 * noise(f * 1.23 + 371) + 0.97 * tiltX) +
          curl * Math.cos(turn);
        const pz =
          z * gather +
          wander * (0.72 * noise(f * 1.14 + 96) + 0.84 * tiltZ) +
          curl * Math.sin(turn);
        const a =
          root.angle + sense * (0.57 * shear + age * 3.79 + 0.31 * Math.sin(wave + 0.13 * phi));
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const stretch = 1 - 0.723 * smooth(0.4, 1, p);
        const breadth =
          (0.72 + 0.33 * feed) * (1.007 + 0.103 * smooth(0, 0.11, age) + 0.137 * surge);
        const rx = 0.018 + 1.402 * r * breadth * stretch;
        const rz = 0.018 + r * (0.624 + 0.138 * noise(f + 337)) * breadth * stretch;
        const fold = 0.847 * shear + 0.169 * surge;
        const mass = feed * (1 - 0.287 * p) * (1 - smooth(0.62, 1, p)) * (1 - smooth(0.91, 1, y));
        const heat = clamp(0.66 + 0.26 * feed - 0.197 * p + 0.217 * noise(f * 1.183 + 137), 0, 1);
        const share = mass * heat * rx * rz * (0.6 + age);
        weight += share;
        mx += px * share;
        my += y * share;
        mz += pz * share;
        // A compact bent cross section: only the cells under the sheet are touched.
        const u = (px + 0.5) * n - 0.5;
        const v = (pz + 0.5) * n - 0.5;
        const bx = (Math.abs(cs) * rx + Math.abs(sn) * rz * 1.32) * n;
        const bz = (Math.abs(sn) * rx + Math.abs(cs) * rz * 1.32) * n;
        const left = Math.max(0, Math.ceil(u - bx));
        const right = Math.min(n - 1, Math.floor(u + bx));
        const low = Math.max(0, Math.ceil(v - bz));
        const high = Math.min(n - 1, Math.floor(v + bz));
        for (let k = low; k <= high; k++) {
          const dz = k - v;
          let i = base + k * plane + left * 2;
          for (let j = left; j <= right; j++, i += 2) {
            const dx = j - u;
            const s = (dx * cs + dz * sn) / (n * rx);
            const t = (dz * cs - dx * sn) / (n * rz) + fold * (s * s - 0.234);
            const d = 1 - s * s - t * t;
            if (d <= 0) continue;
            const dm = d * d * mass;
            values[i] = (values[i] as number) + dm;
            values[i + 1] = (values[i + 1] as number) + dm * heat;
          }
        }
      }
    }
    const bytes = this.#bytes;
    let at = layer * values.length * 2;
    for (let j = 0; j < values.length; j += 2, at += 4) {
      const m = values[j] as number;
      bytes[at] = m === 0 ? 0 : Math.min(255, Math.round((255 * m) / (0.681 + m * 0.83)));
      bytes[at + 1] = m === 0 ? 0 : Math.min(255, (255 * (values[j + 1] as number)) / (0.024 + m));
    }
    const inverse = 1 / Math.max(0.00001, weight * this.layers);
    this.center.x += mx * inverse;
    this.center.y += my * inverse;
    this.center.z += mz * inverse;
    return clamp(0.442 + (weight / ny) * (torch ? 47 : forced ? 36 : 31), 0.576, 1.39);
  }
}
