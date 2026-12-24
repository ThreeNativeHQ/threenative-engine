// Ported from FireyJS src/ash-field.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import { Box3, type Data3DTexture, Vector3 } from "three";
import type { VolumeQuality } from "./effect.js";
import { clamp, lerp, random, volumeTexture } from "./flow.js";

/** A tile of overlapping lobes with its gradient, so the small lit crowns stay on their own edges. */
function buildRelief(): Data3DTexture {
  const n = 64;
  const mask = n - 1;
  const height = new Float32Array(n ** 3);
  const rand = random(0xe4f6);
  const id = (x: number, y: number, z: number) => (x & mask) + n * ((y & mask) + n * (z & mask));
  for (const [k, gain] of [0.598, 0.277, 0.125].entries()) {
    const cells = 5 << k;
    const r = n / cells;
    const atlas = new Float32Array(height.length);
    for (let i = 0; i < cells ** 3; i++) {
      const u = ((i % cells) + rand() * 0.84) * r;
      const v = ((Math.floor(i / cells) % cells) + rand() * 0.84) * r;
      const w = (Math.floor(i / (cells * cells)) + rand() * 0.84) * r;
      const radius = r * (0.826 + 0.263 * rand());
      for (let z = Math.floor(w - radius); z <= w + radius; z++)
        for (let y = Math.floor(v - radius); y <= v + radius; y++)
          for (let x = Math.floor(u - radius); x <= u + radius; x++) {
            const t = 1 - ((z - w) ** 2 + (y - v) ** 2 + (x - u) ** 2) / (radius * radius);
            if (t <= 0) continue;
            const j = id(x, y, z);
            const q = atlas[j] as number;
            const m = Math.max(0, 0.137 - Math.abs(q - t));
            atlas[j] = Math.max(q, t) + m * m * 1.824;
          }
    }
    for (let i = 0; i < height.length; i++)
      height[i] = (height[i] as number) + gain * (atlas[i] as number);
  }
  const bytes = new Uint8Array(height.length * 4);
  const at = (x: number, y: number, z: number) => height[id(x, y, z)] as number;
  for (let z = 0; z < n; z++)
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const i = id(x, y, z) * 4;
        const dx = at(x - 1, y, z) - at(x + 1, y, z);
        const dy = at(x, y - 1, z) - at(x, y + 1, z);
        const dz = at(x, y, z - 1) - at(x, y, z + 1);
        const gain = 126 / Math.sqrt(0.0161 + dx * dx + dy * dy + dz * dz);
        bytes[i] = clamp((at(x, y, z) - 0.674) * 1.381 + 0.5, 0, 1) * 255;
        bytes[i + 1] = 128 + gain * dx;
        bytes[i + 2] = 128 + gain * dy;
        bytes[i + 3] = 128 + gain * dz;
      }
  return volumeTexture(bytes, n, n, n, true, "vfx ash relief");
}

let shared: Data3DTexture | undefined;

/** The relief of every ash flow. It stays for the next one, like `flowMap`. */
export function ashRelief(): Data3DTexture {
  shared ??= buildRelief();
  return shared;
}

export interface ILobe {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Radii across, up and along the heading. */
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
  readonly gain: number;
  /** Hot, ground-hugging share; the rest is in suspension. */
  readonly basal: number;
  readonly tx: number;
  readonly tz: number;
  readonly tilt?: number;
}

const DENSITY = { low: 7, medium: 11, high: 15 } as const;

/**
 * One low-frequency density field. Every lobe adds to it before the light sweep, so overlapping puffs
 * have one shadow and one integration order. A long path uses a bounded window behind the head.
 */
export class AshField {
  readonly texture: Data3DTexture;
  readonly origin: Vector3;
  readonly size: Vector3;
  readonly #width: number;
  readonly #fixed: boolean;
  readonly #n: readonly [number, number, number];
  readonly #step: Vector3;
  readonly #bytes: Uint8Array;
  readonly #layer: Float32Array;

  constructor(nodes: readonly Vector3[], width: number, quality: VolumeQuality) {
    this.#width = width;
    const reach = width * 4.6;
    const box = new Box3().setFromPoints([...nodes]);
    const extent = box.getSize(new Vector3());
    this.#fixed = Math.max(extent.x, extent.y, extent.z) <= reach;
    if (!this.#fixed)
      box.setFromCenterAndSize(nodes[0] as Vector3, new Vector3().setScalar(reach * 0.74));
    box.min.addScaledVector(new Vector3(-1.51, -0.521, -1.51), width);
    box.max.addScaledVector(new Vector3(1.51, 2.13, 1.51), width);
    this.origin = box.min;
    this.size = box.getSize(new Vector3());
    const cells = (length: number) => Math.ceil((length / width) * DENSITY[quality]);
    this.#n = [cells(this.size.x), cells(this.size.y), cells(this.size.z)];
    const [n, h, d] = this.#n;
    this.#step = new Vector3(this.size.x / n, this.size.y / h, this.size.z / d);
    this.#bytes = new Uint8Array(n * h * d * 4);
    this.#layer = new Float32Array(n * d);
    this.texture = volumeTexture(this.#bytes, n, h, d, false, "vfx ash density");
  }

  /** Clear the field. `behind` is the point that the window of a long path follows. */
  begin(behind: Vector3): void {
    if (!this.#fixed) {
      const { size } = this;
      const step = this.#step;
      this.origin.set(
        Math.floor((behind.x - size.x * 0.5) / step.x) * step.x,
        Math.floor((behind.y - size.y * 0.361) / step.y) * step.y,
        Math.floor((behind.z - size.z * 0.5) / step.z) * step.z,
      );
    }
    this.#bytes.fill(0);
  }

  lobe({ x, y, z, rx, ry, rz, gain, basal, tx, tz, tilt = 0 }: ILobe): void {
    if (gain <= 0.002) return;
    const [n, h, d] = this.#n;
    const { x: sx, y: sy, z: sz } = this.#step;
    const bytes = this.#bytes;
    const radius = Math.max(rx, rz);
    const ix = (x - this.origin.x) / sx - 0.5;
    const iy = (y - this.origin.y) / sy - 0.5;
    const iz = (z - this.origin.z) / sz - 0.5;
    const dy = (ry + Math.abs(tilt) * rz) / sy;
    const from = (at: number, r: number) => Math.max(1, Math.floor(at - r));
    const to = (at: number, r: number, cells: number) => Math.min(cells - 2, Math.ceil(at + r));
    const y0 = from(iy, dy);
    const y1 = to(iy, dy, h);
    for (let k = from(iz, radius / sz); k <= to(iz, radius / sz, d); k++) {
      const dz = (k - iz) * sz;
      for (let i = from(ix, radius / sx); i <= to(ix, radius / sx, n); i++) {
        const dx = (i - ix) * sx;
        const across = (tz * dx - tx * dz) / rx;
        const along = tx * dx + tz * dz;
        const remaining = 1 - across * across - (along / rz) ** 2;
        if (remaining <= 0) continue;
        const row = iy + (along * tilt) / sy;
        for (let j = y0; j <= y1; j++) {
          const v = ((j - row) * sy) / ry;
          const density = remaining - v * v;
          if (density <= 0) continue;
          const at = ((k * h + j) * n + i) * 4;
          const value = Math.min(255, 255 * density * gain);
          const old = bytes[at] as number;
          // A soft union: a little material collects at a join.
          const f = Math.max(0, 1 - Math.abs(value - old) / 52);
          bytes[at] = Math.min(255, Math.max(value, old) + f * f * Math.min(value, old, 13));
          bytes[at + 2] = Math.max(
            bytes[at + 2] as number,
            basal * value * clamp(0.65 - v * 1.19, 0, 1),
          );
          bytes[at + 3] = Math.max(bytes[at + 3] as number, value * (1 - basal));
        }
      }
    }
  }

  /** Sweep the sunlight from the top, with a fractional horizontal step for each level. */
  illuminate(): void {
    const [n, h, d] = this.#n;
    const bytes = this.#bytes;
    const layer = this.#layer.fill(1);
    const extinction = ((this.#step.y / this.#width) * 5.45) / 255;
    for (let j = h - 1; j >= 0; j--)
      for (let k = d - 1; k >= 0; k--) {
        let p = ((k * h + j) * n + n - 1) * 4;
        for (let i = n - 1; i >= 0; i--, p -= 4) {
          const l = k * n + i;
          const across = i === 0 ? 1 : (layer[l - 1] as number);
          const back = k === 0 ? 1 : (layer[l - n] as number);
          const direct = 0.166 * (layer[l] as number) + 0.587 * across + 0.247 * back;
          const mass = (bytes[p] as number) * extinction;
          const exit = direct / (1 + mass * (1 + 0.537 * mass));
          bytes[p + 1] = Math.round(255 * lerp(direct, exit, 0.371));
          layer[l] = exit;
        }
      }
    this.texture.needsUpdate = true;
  }

  /** Shade that the cloud throws on a point, 0 to 1. */
  shadowAt(x: number, y: number, z: number): number {
    const [n, h, d] = this.#n;
    const u = (x - this.origin.x) / this.#step.x - 0.5;
    const w = (z - this.origin.z) / this.#step.z - 0.5;
    if (u < 0 || u >= n - 1 || w < 0 || w >= d - 1) return 0;
    const v = clamp((y - this.origin.y) / this.#step.y - 0.5, 0, h - 1.001);
    const [i, j, k] = [Math.floor(u), Math.floor(v), Math.floor(w)];
    const light = (a: number, b: number, c: number) =>
      this.#bytes[(((k + c) * h + j + b) * n + i + a) * 4 + 1] as number;
    const level = (b: number) =>
      lerp(
        lerp(light(0, b, 0), light(1, b, 0), u - i),
        lerp(light(0, b, 1), light(1, b, 1), u - i),
        w - k,
      );
    return 1 - lerp(level(0), level(1), v - j) / 255;
  }
}
