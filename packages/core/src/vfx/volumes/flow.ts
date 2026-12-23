// Ported from FireyJS src/field.js and src/math.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { Data3DTexture, LinearFilter, MathUtils, RepeatWrapping } from "three";
import {
  cameraPosition,
  cameraProjectionMatrix,
  cameraWorldMatrix,
  float,
  inverse,
  mix,
  modelWorldMatrix,
  texture3D,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

export const { clamp, lerp } = MathUtils;
/** Name the type of a TSL expression: three's typings widen swizzles, `varying` and `uniform`. */
export const typed = <T>(node: unknown): T => node as T;

export const TAU = Math.PI * 2;

export function smooth(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Replayable hash stream: the same seed gives the same effect on every host. */
export function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let x = Math.imul(s ^ (s >>> 15), s | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise on a `size` grid (a power of two). */
export function periodic(size: number, seed: number): (x: number, y: number) => number {
  const field = Float32Array.from({ length: size * size }, random(seed));
  const at = (x: number, y: number) => field[(x & (size - 1)) + (y & (size - 1)) * size] as number;
  return (x, y) => {
    const a = Math.floor(x);
    const b = Math.floor(y);
    const u = smooth(0, 1, x - a);
    const v = smooth(0, 1, y - b);
    return lerp(lerp(at(a, b), at(a + 1, b), u), lerp(at(a, b + 1), at(a + 1, b + 1), u), v);
  };
}

export function finite(
  value: number,
  name: string,
  min = Number.NEGATIVE_INFINITY,
  max = Number.POSITIVE_INFINITY,
): number {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new RangeError(
      `TN_VFX_VOLUME: ${name} must be a number in [${min}, ${max}], got ${value}.`,
    );
  return value;
}

export function choice<T extends string>(
  value: T,
  table: Readonly<Record<T, unknown>>,
  name: string,
): T {
  if (!Object.hasOwn(table, value))
    throw new RangeError(
      `TN_VFX_VOLUME: unknown ${name} "${value}". Use ${Object.keys(table).join(", ")}.`,
    );
  return value;
}

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

export function vector<T extends readonly number[]>(value: T, size: number, name: string): T {
  if (value?.length !== size) throw new RangeError(`TN_VFX_VOLUME: ${name} needs ${size} numbers.`);
  for (const component of value) finite(component, name);
  return value;
}

/** Mean gust over a parcel's flight time, so old gas does not jump with the instantaneous wind. */
export function gust(time: number, age: number, phase: number): number {
  const sinc = (x: number) => (Math.abs(x) < 0.00001 ? 1 : Math.sin(x) / x);
  const centre = time - 0.5 * age;
  return (
    1 +
    0.17 * sinc(0.917 * age) * Math.sin(1.834 * centre + phase) +
    0.093 * sinc(2.07 * age) * Math.sin(4.14 * centre + 0.58 * phase)
  );
}

const HISTORY = 256;

/**
 * A bounded history of wind changes. Gas in flight keeps the displacement that it got before a
 * change; the running integrals make a query logarithmic in the number of changes.
 */
export class WindHistory {
  readonly #when = new Float64Array(HISTORY);
  readonly #vx = new Float64Array(HISTORY);
  readonly #vz = new Float64Array(HISTORY);
  readonly #x = new Float64Array(HISTORY);
  readonly #z = new Float64Array(HISTORY);
  readonly #mean = { x: 0, z: 0 };
  #count = 0;
  #current = 0;
  #time = 0;

  begin(t: number, x: number, z: number): void {
    const when = this.#when;
    // The first sample seeds the whole past, so an effect made at t = 0 starts with a settled trail.
    if (t < this.#time || this.#count === 0 || t === 0 || this.#time === 0) {
      this.#current = this.#count = 1;
      when[1] = t;
      this.#vx[1] = x;
      this.#vz[1] = z;
      this.#x[1] = this.#z[1] = 0;
    } else if (this.#vx[this.#current] !== x || this.#vz[this.#current] !== z) {
      const last = this.#current;
      const since = t - (when[last] as number);
      if (since > 0 || this.#count === 1) {
        const next = (last + 1) & (HISTORY - 1);
        this.#count = Math.min(HISTORY, this.#count + 1);
        this.#x[next] = (this.#x[last] as number) + since * (this.#vx[last] as number);
        this.#z[next] = (this.#z[last] as number) + since * (this.#vz[last] as number);
        this.#current = next;
      }
      when[this.#current] = t;
      this.#vx[this.#current] = x;
      this.#vz[this.#current] = z;
    }
    this.#time = t;
  }

  /** Mean wind over the last `age` seconds. The returned object is reused by the next call. */
  over(age: number): { readonly x: number; readonly z: number } {
    const mean = this.#mean;
    const now = this.#current;
    const t = this.#time - age;
    if (this.#count <= 1 || t >= (this.#when[now] as number) || age < 1e-6) {
      mean.x = this.#vx[now] as number;
      mean.z = this.#vz[now] as number;
      return mean;
    }
    let low = now - this.#count + 1;
    let high = now;
    while (low + 1 < high) {
      const middle = (low + high) >> 1;
      if ((this.#when[middle & (HISTORY - 1)] as number) > t) high = middle;
      else low = middle;
    }
    const j = low & (HISTORY - 1);
    if (this.#when[(j + 1) & (HISTORY - 1)] === this.#time) {
      mean.x = this.#vx[j] as number;
      mean.z = this.#vz[j] as number;
      return mean;
    }
    const tail = this.#time - (this.#when[now] as number);
    const head = t - (this.#when[j] as number);
    const integral = (sum: Float64Array, velocity: Float64Array) =>
      ((sum[now] as number) +
        tail * (velocity[now] as number) -
        (sum[j] as number) -
        head * (velocity[j] as number)) /
      age;
    mean.x = integral(this.#x, this.#vx);
    mean.z = integral(this.#z, this.#vz);
    return mean;
  }
}

const SIZE = 64;

/** Periodic, band-limited vector noise. Every volume samples this one map at its own offset. */
function buildFlow(): Data3DTexture {
  const data = new Uint8Array(SIZE ** 3 * 4);
  const rand = random(0xca7e);
  const samples = new Float32Array(SIZE ** 3);
  for (let channel = 0; channel < 4; channel++) {
    samples.fill(0);
    for (let octave = 0; octave < 3; octave++) {
      const n = 8 << octave;
      const mask = n - 1;
      const grid = Float32Array.from({ length: n ** 3 }, rand);
      const amplitude = [0.61, 0.27, 0.12][octave] as number;
      const f = Array.from({ length: SIZE }, (_, i) => smooth(0, 1, ((i * n) / SIZE) % 1));
      const id = Array.from({ length: SIZE }, (_, i) => Math.floor((i * n) / SIZE));
      const g = (index: number) => grid[index] as number;
      let p = 0;
      for (let z = 0; z < SIZE; z++) {
        const iz = id[z] as number;
        const a = iz * n * n;
        const b = ((iz + 1) & mask) * n * n;
        for (let y = 0; y < SIZE; y++) {
          const iy = id[y] as number;
          const c = iy * n;
          const d = ((iy + 1) & mask) * n;
          const v = f[y] as number;
          for (let x = 0; x < SIZE; x++) {
            const l = id[x] as number;
            const r = (l + 1) & mask;
            const u = f[x] as number;
            const low = lerp(
              lerp(g(a + c + l), g(a + c + r), u),
              lerp(g(a + d + l), g(a + d + r), u),
              v,
            );
            const high = lerp(
              lerp(g(b + c + l), g(b + c + r), u),
              lerp(g(b + d + l), g(b + d + r), u),
              v,
            );
            samples[p] = (samples[p] as number) + amplitude * lerp(low, high, f[z] as number);
            p++;
          }
        }
      }
    }
    for (let i = 0; i < samples.length; i++)
      data[4 * i + channel] = Math.round((samples[i] as number) * 255);
  }
  return volumeTexture(data, SIZE, SIZE, SIZE, true, "vfx turbulence");
}

/** An RGBA byte volume with linear filtering: the one 3D format both engines take. */
export function volumeTexture(
  data: Uint8Array,
  width: number,
  height: number,
  depth: number,
  repeat: boolean,
  name: string,
): Data3DTexture {
  const map = new Data3DTexture(data, width, height, depth);
  if (repeat) map.wrapS = map.wrapT = map.wrapR = RepeatWrapping;
  map.magFilter = map.minFilter = LinearFilter;
  map.name = name;
  map.needsUpdate = true;
  return map;
}

let cached: Data3DTexture | undefined;
let owners = 0;

/** Shared turbulence map. The last `release` disposes it; the next acquire builds it again. */
export function acquireFlow(): { readonly map: Data3DTexture; release(): void } {
  cached ??= buildFlow();
  const map = cached;
  owners++;
  let alive = true;
  return {
    map,
    release() {
      if (!alive) return;
      alive = false;
      owners--;
      if (owners > 0) return;
      map.dispose();
      cached = undefined;
    },
  };
}

/** One binding for the map; each call samples it at level 0, which a loop needs. */
export function volumeSampler(map: Data3DTexture): (p: Node<"vec3">) => Node<"vec4"> {
  const bound = texture3D(map);
  return (p) => typed<Node<"vec4">>(bound.sample(p).level(float(0)));
}

/** Live owners of the shared map, for a leak test. */
export const flowOwners = (): number => owners;

/** Column `i` of a matrix node. */
export const column = (matrix: unknown, i: number): Node<"vec4"> =>
  (matrix as { element(i: number): Node<"vec4"> }).element(i);

/**
 * The eye in the local frame of the mesh: a position with w = 1, or for an orthographic camera the
 * direction towards it with w = 0. Shared by every volume that follows view rays.
 */
export function localEye(): Node<"vec4"> {
  const orthographic = column(cameraProjectionMatrix, 3).w;
  const axis = column(cameraWorldMatrix, 2).xyz;
  const world = vec4(mix(cameraPosition, axis, orthographic), orthographic.oneMinus());
  return typed<Node<"vec4">>(inverse(modelWorldMatrix).mul(world));
}
