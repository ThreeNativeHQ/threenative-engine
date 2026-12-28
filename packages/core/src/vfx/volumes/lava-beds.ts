// Ported from FireyJS src/channel.js and src/lava.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { BufferAttribute, BufferGeometry, DynamicDrawUsage, Vector4 } from "three";
import type { VolumeQuality } from "./effect.js";
import { TAU, clamp, lerp, periodic, random, smooth } from "./flow.js";

export interface IBedPoint {
  /** Surface height. */
  y: number;
  /** Signed distance into the flow: above 0 is lava, below 0 is rock. */
  stream: number;
}

export interface IVent {
  readonly x: number;
  readonly z: number;
  readonly rate: number;
  readonly offset: number;
  crest: number;
  rupture: number;
  wave: number;
  rim: number;
}

/** A deforming grid with the flow distance and the slope per vertex. */
export abstract class LavaBed {
  readonly geometry = new BufferGeometry();
  readonly jets = new Vector4();
  readonly vents: readonly IVent[] = [];
  protected readonly stride: number;
  protected readonly rest: Float32Array;
  protected readonly band: Float32Array;
  protected readonly position: BufferAttribute;
  protected readonly data: BufferAttribute;
  protected readonly skin: BufferAttribute;
  // Written directly: a `setX` per vertex is a call into the engine, 130 000 of them per frame.
  protected readonly cap: Float32Array;
  #moved = Number.NaN;

  constructor(
    protected readonly nx: number,
    protected readonly nz: number,
    protected readonly scale: number,
  ) {
    this.stride = nx + 1;
    const count = this.stride * (nz + 1);
    this.rest = new Float32Array(count * 3);
    this.band = new Float32Array(count * 4);
    this.position = new BufferAttribute(new Float32Array(count * 3), 3);
    this.data = new BufferAttribute(this.band, 4);
    this.cap = new Float32Array(count);
    this.skin = new BufferAttribute(this.cap, 1);
  }

  /** Centre line of the flow, in bed units. */
  path(_z: number): number {
    return 0;
  }

  move(t: number): void {
    if (t === this.#moved) return;
    this.#moved = t;
    this.pulse(t);
    this.deform(t);
    this.position.needsUpdate = this.data.needsUpdate = true;
  }

  /** Move the vents and the jets alone. */
  pulse(_t: number): void {}

  /** Height and flow distance on the triangle under a point, or the analytic bed outside the grid. */
  sample(x: number, z: number, out: IBedPoint): IBedPoint {
    this.field(x / this.scale, z / this.scale, out);
    out.y *= this.scale;
    const { nx, nz, stride } = this;
    const p = this.position.array;
    const px = (i: number) => p[i * 3] as number;
    const pz = (i: number) => p[i * 3 + 2] as number;
    if (z < pz(0) || z > pz(stride * nz)) return out;
    const row = search(nz, (j) => pz(j * stride) <= z);
    const a = row * stride;
    const b = a + stride;
    const f = (z - pz(a)) / (pz(b) - pz(a));
    const edge = (i: number) => lerp(px(a + i), px(b + i), f);
    if (x < edge(0) || x > edge(nx)) return out;
    const base = a + search(nx, (i) => edge(i) <= x);
    // The diagonal selects the half of the quad that the engine draws.
    const diagonal = lerp(px(base + 1), px(base + stride), f);
    const near = x <= diagonal;
    const side = near ? base : base + stride;
    const w = clamp(1 - f + (x - diagonal) / (px(side + 1) - px(side)), 0, 1);
    const corner = near ? base : base + stride + 1;
    const h = near ? 1 - f - w : w + f - 1;
    const u = 1 - w - (near ? h : 0);
    const v = w - (near ? 0 : h);
    const blend = (at: (i: number) => number) =>
      at(corner) * h + at(base + stride) * u + at(base + 1) * v;
    out.y = blend((i) => p[i * 3 + 1] as number);
    out.stream = blend((i) => this.band[i * 4] as number);
    return out;
  }

  protected abstract field(x: number, z: number, out: IBedPoint): unknown;
  protected abstract deform(t: number): void;

  /** Fill the resting surface and its slopes. */
  protected build(vertex: (i: number, j: number, k: number) => void): void {
    const { nx, nz, stride, geometry } = this;
    const indices: number[] = [];
    for (let j = 0; j <= nz; j++)
      for (let i = 0; i <= nx; i++) {
        const k = j * stride + i;
        vertex(i, j, k);
        if (i < nx && j < nz) indices.push(k, k + stride, k + 1, k + 1, k + stride, k + stride + 1);
      }
    this.position.array.set(this.rest);
    geometry.setAttribute("position", this.position);
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const normal = geometry.getAttribute("normal");
    for (let k = 0; k < normal.count; k++) {
      const up = Math.max(0.083, normal.getY(k));
      this.band[k * 4 + 2] = normal.getX(k) / up;
      this.band[k * 4 + 3] = normal.getZ(k) / up;
    }
    geometry.deleteAttribute("normal");
    geometry.setAttribute("lavaBand", this.data);
    geometry.setAttribute("lavaSkin", this.skin);
    for (const attribute of [this.position, this.data, this.skin])
      attribute.setUsage(DynamicDrawUsage);
    geometry.computeBoundingSphere();
  }

  protected put(k: number, x: number, y: number, z: number): void {
    this.rest[3 * k] = x * this.scale;
    this.rest[3 * k + 1] = y * this.scale;
    this.rest[3 * k + 2] = z * this.scale;
  }
}

/** Largest index below `count` for which the predicate holds; index 0 is assumed to hold. */
function search(count: number, holds: (i: number) => boolean): number {
  let low = 0;
  let high = count;
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (holds(middle)) low = middle;
    else high = middle;
  }
  return low;
}

const POOL = { low: 102, medium: 194, high: 258 } as const;

/** A magma chamber that circulates around three upwellings. */
export class PoolBed extends LavaBed {
  override readonly vents: readonly IVent[] = [0.827, 0.691, 0.941].map((rate, i) => {
    const a = (TAU * i) / 3 + 0.48;
    return {
      x: Math.cos(a) * 1.42,
      z: Math.sin(a) * 1.27,
      rate,
      offset: i * 0.343,
      crest: 0,
      rupture: 0,
      wave: 0,
      rim: 0,
    };
  });
  readonly #noise: (x: number, y: number) => number;
  readonly #active: number[] = [];

  constructor(seed: number, scale: number, quality: VolumeQuality) {
    const n = POOL[quality];
    super(n, n, scale);
    this.#noise = periodic(256, seed + 641);
    const point: IBedPoint = { y: 0, stream: 0 };
    this.build((i, j, k) => {
      const u = (i / n) * 2 - 1;
      const v = (j / n) * 2 - 1;
      // Detail stays near the lips; the sparse outer grid runs well behind the shore.
      const x = 4.37 * u + 2.47 * u ** 3 + 15.37 * u ** 13;
      const z = 3.96 * v + 1.84 * v ** 3 + 16.07 * v ** 13;
      this.field(x, z, point);
      this.put(k, x, point.y, z);
      this.band[k * 4] = point.stream;
      this.band[k * 4 + 1] = this.#sky(x, point.y, z, point.stream);
      this.cap[k] = 1;
      if (point.stream > 0) this.#active.push(k);
    });
    this.move(0);
  }

  // The ledge is an upper envelope of tilted basalt benches.
  protected field(x: number, z: number, out: IBedPoint): IBedPoint {
    const noise = this.#noise;
    const a = noise(0.38 * x, 0.313 * z);
    const b = noise(0.945 * x + 5, z * 1.21);
    const c = noise(x * 3.94, z * 3.47 + 18);
    const radius = Math.hypot(x * 0.84, z);
    const rim = 3.24 - radius + 0.86 * (a - 0.5) + 0.47 * (b - 0.5) + 0.21 * (c - 0.5);
    const notch = noise(x * 1.54 + z * 0.37 + 0.22 * c, z * 1.13 - 0.46 * x);
    const split = Math.min(1, Math.abs(b + 0.116 * c - 0.537) * 4.2, Math.abs(notch - 0.56) * 4.61);
    const slab =
      0.029 + 0.087 * a + 0.246 * Math.min(1.09, 2.23 * split, 0.68 + 0.58 * notch) + 0.062 * c;
    const lip = smooth(0.137, -0.215, rim) * slab;
    const bench =
      smooth(0.072, 1.91, -rim) * (0.117 + 0.338 * a + 0.231 * notch + 0.112 * c + 0.239 * split);
    const wall = smooth(4.83, 9.95, radius) * (0.429 + 1.219 * a + 0.558 * b);
    out.y =
      0.218 + 0.033 * (b - 0.42) + 0.026 * (c - 0.44) + Math.max(lip, bench + 0.49 * lip) + wall;
    out.stream = clamp(rim * 0.957 + 0.18, -4, 1.3);
    return out;
  }

  /** Share of the light from the hot pool that nearby benches do not block. */
  #sky(x: number, y: number, z: number, stream: number): number {
    if (stream >= 0.21 || stream <= -3.68) return 1;
    const point: IBedPoint = { y: 0, stream: 0 };
    let shade = 0;
    for (const s of [0.962, 0.911, 0.847, 0.761, 0.651]) {
      const plane = 0.43 + (y - 0.43) * s;
      shade = Math.max(
        shade,
        (this.field(x * s, z * s, point).y - plane) / (0.111 + 1.53 * (1 - s)),
      );
    }
    return 1 - smooth(0.007, 1.28, shade);
  }

  override pulse(t: number): void {
    let pressure = 0;
    for (const [i, vent] of this.vents.entries()) {
      const u = (t * vent.rate + vent.offset) % 1;
      vent.crest = smooth(0.04, 0.437, u) * (1 - smooth(0.462, 0.589, u));
      vent.rupture = smooth(0.394, 0.479, u) * (1 - smooth(0.505, 0.65, u));
      vent.wave = smooth(0.421, 0.528, u) * (1 - smooth(0.581, 0.974, u));
      vent.rim = (u - 0.445) * 2.46;
      this.jets.setComponent(i, u);
      pressure +=
        0.186 * vent.crest + 0.814 * smooth(0.389, 0.489, u) * (1 - smooth(0.493, 0.637, u));
    }
    this.jets.w = pressure;
  }

  protected deform(t: number): void {
    const { rest, band, scale, stride } = this;
    const p = this.position.array;
    for (const k of this.#active)
      p[k * 3 + 1] =
        (rest[k * 3 + 1] as number) +
        this.#lift(
          (rest[k * 3] as number) / scale,
          (rest[k * 3 + 2] as number) / scale,
          band[k * 4] as number,
          t,
        ) *
          scale;
    // Continuous vertex slopes keep a rolling reflection across each bulge.
    for (const k of this.#active) {
      const m = k * 3;
      const l = m - stride * 3;
      const r = m + stride * 3;
      const at = (i: number) => p[i] as number;
      band[k * 4 + 2] = (at(m - 2) - at(m + 4)) / (at(m + 3) - at(m - 3));
      band[k * 4 + 3] = (at(l + 1) - at(r + 1)) / (at(r + 2) - at(l + 2));
    }
  }

  #lift(x: number, z: number, stream: number, t: number): number {
    const waves =
      0.026 * Math.sin(x * 5.7 + z * 2.7 - t * 2.45) +
      0.032 * Math.sin(x * 3.61 - z * 5.9 + t * 5.3) +
      0.011 * Math.cos(x * 13 + z * 7.7 - t * 6.57);
    let bulge = 0;
    for (const vent of this.vents) {
      const dx = x - vent.x;
      const dz = z - vent.z;
      const d = dx * dx + dz * dz;
      if (d > 2.91) continue;
      const edge = Math.sqrt(d) - vent.rim;
      bulge +=
        0.302 * vent.crest * Math.exp(-d * 4.29) +
        0.085 * vent.wave * Math.exp(-edge * edge * 19.7);
      if (vent.rupture === 0 || d >= 0.48) continue;
      // The middle sinks before the ring runs outwards. The torn rim still rises when the first hot
      // fragments clear the surface.
      const skew =
        Math.sin(9.73 * x + 6.01 * z + t * 1.72) * Math.sin(10.4 * z - 6.1 * x - 2.36 * t);
      const lip = Math.sqrt(d) - 0.241 - 0.043 * skew;
      bulge +=
        vent.rupture *
        ((0.109 + 0.067 * skew) * Math.exp(-lip * lip * 35) - 0.187 * Math.exp(-d * 28));
    }
    return smooth(0, 0.61, stream) * (waves + bulge);
  }
}

const CHANNEL = {
  low: { nx: 94, nz: 148, rate: 12 },
  medium: { nx: 180, nz: 244, rate: 18 },
  high: { nx: 256, nz: 344, rate: 23 },
} as const;
const path = (z: number) => 0.92 * Math.sin(z * 0.59) + 0.39 * Math.cos(z * 0.91) - 0.074 * z;
const width = (z: number) => 1.51 + 0.301 * Math.cos(z * 0.96) + 0.126 * Math.sin(z * 1.72);
const high = (z: number) => smooth(-3.78, -1.81, z);
const low = (z: number) => smooth(0.31, 2.14, z);
// The integral of the inverse speed along z gives a travel frame that does not drift.
const transit = (z: number) =>
  z + 0.17 * Math.sin(z * 0.96) - 0.1 * Math.cos(z * 1.72) - 0.46 * high(z) - 0.492 * low(z);

/** Jointed rock shelves along both banks, as one height field so that no piece floats. */
function levees(seed: number): (x: number, z: number, base: number, noise: number) => number {
  const rand = random(seed ^ 17816);
  const cells = new Map<number, ((x: number, z: number, noise: number) => number)[]>();
  const shelf = (
    sign: number,
    bedX: number,
    z: number,
    size: number,
    run: number,
    main: boolean,
  ) => {
    const s = main ? size : size * (0.115 + rand() * 0.581);
    const x = bedX + (main ? 0 : (rand() - 0.5) * size * 2.39);
    const w = z + (main ? 0 : (rand() - 0.5) * run * size * 2.176);
    const angle = 0.36 * sign + Math.sin(z * 0.7) * 0.4 + (rand() - 0.5) * 1.32;
    const reach = s * (run + 0.38);
    const c = Math.cos(angle) / s;
    const r = Math.sin(angle) / s;
    const height = s * (0.414 + rand() * 0.481);
    const lean = sign * (0.104 + rand() * 0.39);
    const tip = rand() * 0.392 - 0.199;
    const level = (px: number, pz: number, noise: number) => {
      const dx = (px - x) * c - (pz - w) * r;
      const dz = ((px - x) * r + (pz - w) * c) / run;
      const edge = Math.min(
        0.91 - Math.abs(dx),
        1 - Math.abs(dz),
        1.149 - Math.abs(0.874 * dx - dz),
      );
      if (edge < -0.025) return Number.NEGATIVE_INFINITY;
      return height * Math.min(3.49 * edge, 0.857 + dx * lean + dz * tip) + noise * 0.092;
    };
    for (let i = Math.floor(w - reach); i <= Math.floor(w + reach); i++)
      cells.set(i, [...(cells.get(i) ?? []), level]);
  };
  for (const sign of [-1, 1])
    for (let z = -42; z < 42; z += 0.51 + rand() * 0.93) {
      const size = 0.27 + 0.71 * rand();
      const run = 0.79 + rand();
      const bedX = path(z) + sign * (width(z) + 0.34 + rand() * 0.51);
      for (let j = 0; j < 6; j++) shelf(sign, bedX, z, size, run, j === 0);
    }
  return (x, z, base, noise) =>
    Math.max(base, ...(cells.get(Math.floor(z)) ?? []).map((level) => level(x, z, noise)));
}

interface ISection extends Float32Array {
  key?: number;
}

/**
 * A stream between two banks. Its skin moves in two frames: the middle runs and the margins stick, so
 * the plates tear along the shoulders.
 */
export class ChannelBed extends LavaBed {
  readonly #noise: (x: number, y: number) => number;
  readonly #grain: (x: number, y: number) => number;
  readonly #bank: ReturnType<typeof levees>;
  readonly #rate: number;
  readonly #edge: Float32Array;
  readonly #drag: Float32Array;
  readonly #rows: { offset: number; first: number; last: number; s: number; lip: number }[] = [];
  readonly #center: ISection[] = [];
  readonly #side: ISection[] = [];

  constructor(seed: number, scale: number, quality: VolumeQuality) {
    const { nx, nz, rate } = CHANNEL[quality];
    super(nx, nz, scale);
    this.#rate = rate;
    this.#noise = periodic(256, seed + 641);
    this.#grain = periodic(128, seed + 701);
    this.#bank = levees(seed);
    this.#edge = new Float32Array(this.stride * (nz + 1));
    this.#drag = Float32Array.from({ length: this.stride }, (_, i) =>
      smooth(0.48, 0.91, Math.abs(this.#lateral(i))),
    );
    const point: IBedPoint = { y: 0, stream: 0 };
    let first: number = nx;
    let last = 0;
    this.build((i, j, k) => {
      if (i === 0) {
        first = nx;
        last = 0;
      }
      const q = (j / nz) * 2 - 1;
      const z = 8.91 * q + 7.82 * q ** 3 + 25 * q ** 9;
      const u = (i / nx) * 2 - 1;
      const reach = Math.max(0, Math.abs(u) - 0.615) / 0.385;
      const x =
        path(z) +
        width(z) * this.#lateral(i) +
        Math.sign(u) * reach * reach * (2.41 + reach ** 8 * 26);
      const { lip } = this.field(x, z, point);
      this.put(k, x, point.y, z);
      this.band[4 * k] = point.stream;
      this.band[4 * k + 1] = (x - path(z)) / width(z);
      if (point.stream > 0) {
        first = Math.min(first, i);
        last = i;
        this.#edge[k] = smooth(0.002, 0.49, point.stream) * scale;
      }
      if (i === nx && j > 0 && j < nz)
        this.#rows.push({ offset: j * this.stride, first, last, s: transit(z), lip });
    });
    this.#skyline();
    this.move(0);
  }

  override path(z: number): number {
    return path(z);
  }

  #lateral(i: number): number {
    return ((2 * i) / this.nx - 1) * 2.061;
  }

  protected field(x: number, z: number, out: IBedPoint): { lip: number } {
    const noise = this.#noise;
    const radius = Math.abs(x - path(z));
    const a = noise(0.43 * x, 0.36 * z);
    const b = noise(0.96 * x + 5, z * 1.32);
    const c = noise(x * 3.94, z * 3.47 + 18);
    const rim = width(z) - radius + 0.42 * (a - 0.5) + 0.284 * (b - 0.5) + 0.123 * (c - 0.5);
    const stream = clamp(rim * 0.957 + 0.143, -1.52, 1.27);
    const shelf = smooth(0.13, -0.237, rim);
    const flank = smooth(2.84, 10.66, radius) * (1.23 + 3.33 * a + 0.93 * b);
    const rib = 1 - Math.abs(2 * b - 1);
    // Slabs of clinker break the edge of each levee.
    const fault = noise(0.8 * x + 0.27 * z, z * 1.013) * 0.34;
    const cut = Math.abs(noise(x * 1.576 + fault, 1.14 * z - 0.34 * x) - 0.49);
    const plate = Math.min(0.91, 2.4 * cut, 1.18 - 1.48 * Math.abs(c - 0.45), 0.734 + fault * 1.15);
    const scab = smooth(-0.04, 0.61, plate) * (0.039 + 0.339 * noise(1.33 * x, z * 2.15 + 0.37));
    const ledge = shelf * (0.017 + 0.143 * a + 0.098 * rib + 0.159 * c + scab * 0.986);
    const scree =
      smooth(0.05, 1.39, -rim) *
      (0.017 + 0.503 * a + 0.173 * noise(x * 5, z * 6) + 0.258 * b + 0.224 * c + 0.125 * rib);
    const descent = 0.714 - 0.074 * z + 0.619 * (1 - high(z) - low(z));
    const lip =
      smooth(-3.52, -2.62, z) * (1 - smooth(-2.61, -1.68, z)) +
      smooth(0.44, 1.31, z) * (1 - smooth(1.34, 2.34, z));
    const crown = smooth(-0.04, 0.927, stream) * (0.096 + 0.045 * a - 0.066 * lip);
    const rock = stream < 0.121 ? this.#bank(x, z, ledge + scree, c - 0.44) : 0;
    out.y =
      descent +
      flank +
      lerp(ledge + scree, rock, smooth(0.121, -0.117, stream)) +
      crown +
      0.041 * (b - 0.46);
    out.stream = stream;
    return { lip };
  }

  /** Open sky per bank vertex, seen from the hot centre of its cross section. Stored below zero. */
  #skyline(): void {
    const { nx, nz, stride, rest, band, scale } = this;
    for (let j = 0; j <= nz; j++)
      for (const side of [-1, 1]) {
        const center = j * stride + nx / 2;
        let horizon = -2;
        for (let i = 1; i <= nx / 2; i++) {
          const k = center + side * i;
          if ((band[k * 4] as number) > 0) continue;
          const rise =
            (rest[k * 3 + 1] as number) - (rest[center * 3 + 1] as number) - 0.116 * scale;
          const slope = rise / Math.abs((rest[k * 3] as number) - (rest[center * 3] as number));
          this.cap[k] = -smooth(-0.412, 0.041, slope - horizon);
          horizon = Math.max(horizon, slope);
        }
      }
  }

  /** A cross section of the skin. The ring is a bounded cache, so a seek rebuilds only its own rows. */
  #section(key: number, slow: boolean): ISection {
    const cache = slow ? this.#side : this.#center;
    const { stride } = this;
    let row = cache[key & 2047];
    if (row === undefined) {
      row = new Float32Array(2 * stride);
      cache[key & 2047] = row;
    }
    if (row.key === key) return row;
    row.key = key;
    const grain = this.#grain;
    const s = key / this.#rate;
    for (let i = 0; i < stride; i++) {
      const v = this.#lateral(i);
      const x = v * 3.351;
      if (slow) {
        const c = grain(x * 3.81 + 0.266, s * 3.158);
        row[i] = 0.614 * grain(x + 0.495, s * 1.274 - 0.738 * v) + 0.386 * c + 0.097;
        row[i + stride] = c;
      } else {
        const a = grain(x + 0.165 * Math.sin(s * 1.43 + v * 1.27), s * 1.371 + v * v * 0.536);
        const b = grain(x * 2.24 - 0.544 * a, s * 3.151 + 0.592 * a);
        row[i] = 0.69301 * a + 0.307 * b;
        row[i + stride] = b;
      }
    }
    return row;
  }

  protected deform(t: number): void {
    const { stride, rest } = this;
    const p = this.position.array;
    for (const { offset, first, last, s, lip } of this.#rows) {
      const main = s - 1.837 * t;
      const qa = main * this.#rate;
      const qb = (s - 0.723 * t) * this.#rate;
      const ia = Math.floor(qa);
      const ib = Math.floor(qb);
      const a = this.#section(ia, false);
      const b = this.#section(ia + 1, false);
      const c = this.#section(ib, true);
      const d = this.#section(ib + 1, true);
      const both = (i: number, drag: number) =>
        lerp(
          lerp(a[i] as number, b[i] as number, qa - ia),
          lerp(c[i] as number, d[i] as number, qb - ib),
          drag,
        );
      for (let i = first; i <= last; i++) {
        const k = offset + i;
        const v = this.#lateral(i);
        const drag = this.#drag[i] as number;
        const pack = both(i, drag);
        const breakup = both(i + stride, drag);
        const cap = smooth(0.318, 0.67, pack - 0.047 * lip);
        const crest =
          0.019 * Math.sin(main * 3.88 + v * 2.97 + 0.594 * pack) + 0.035 * (breakup - 0.5);
        const fold = cap * (0.036 + 0.089 * breakup + 0.059 * cap * cap);
        const toe = lip ? 0.036 * lip * (0.581 + 0.419 * Math.cos(main * 5.2 + v * 3.351)) : 0;
        p[k * 3 + 1] =
          (rest[k * 3 + 1] as number) + (this.#edge[k] as number) * (fold + crest + toe);
        this.cap[k] = cap;
      }
    }
    // Centred differences follow the curving grid.
    for (const { offset, first, last } of this.#rows)
      for (let i = first; i <= last; i++) {
        const k = offset + i;
        const m = 3 * k;
        const l = m - stride * 3;
        const r = m + stride * 3;
        const at = (n: number) => p[n] as number;
        const dx = (at(m + 4) - at(m - 2)) / (at(m + 3) - at(m - 3));
        const dz = (at(r + 1) - at(l + 1) - dx * (at(r) - at(l))) / (at(r + 2) - at(l + 2));
        this.band[k * 4 + 2] = -dx;
        this.band[k * 4 + 3] = -dz;
      }
    this.skin.needsUpdate = true;
  }
}
