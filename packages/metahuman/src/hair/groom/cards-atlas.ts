import { Vector3 } from "three";
import { N, stride } from "../curves.js";
import type { IGroomLock } from "./cluster.js";

const inner = 16;
const gutter = 8;
const tile = inner + 2 * gutter;
export const virtualCardChildren = 4;
export const maxLockCoverage = 254 / 255;
export const solidLockCoverage = 0.92;

export function hybridCoverage(coverage: number, represented: number) {
  const alpha = Math.max(0, Math.min(maxLockCoverage, coverage));
  if (alpha >= solidLockCoverage) return { solid: true, fringe: 0, fine: 0 };
  const fraction = Math.max(0, Math.min(1, represented));
  const logTransmission = Math.log1p(-alpha);
  return {
    solid: false,
    fringe: -Math.expm1(logTransmission * (1 - fraction)),
    fine: -Math.expm1(logTransmission * fraction),
  };
}

export function bakeLockAtlas(opticalDepths: readonly Float32Array[]) {
  if (opticalDepths.length === 0 || opticalDepths.length > 1920)
    throw new Error("Invalid groom atlas tile count.");
  const columns = Math.min(opticalDepths.length, Math.ceil(Math.sqrt(opticalDepths.length)));
  const rows = Math.ceil(opticalDepths.length / columns);
  const levels: { width: number; height: number; data: Uint8Array }[] = [];
  for (let mip = 0; mip <= 3; mip++) {
    const span = 1 << mip;
    const size = tile / span;
    const pad = gutter / span;
    const content = inner / span;
    const width = columns * size;
    const height = rows * size;
    const data = new Uint8Array(width * height * 4);
    opticalDepths.forEach((depths, i) => {
      if (
        mip === 0 &&
        (depths.length !== inner * inner || !depths.every((x) => Number.isFinite(x) && x >= 0))
      ) {
        throw new Error("Expected 16 x 16 finite optical depths per groom tile.");
      }
      const base = (i % columns) * size + Math.floor(i / columns) * size * width;
      for (let y = 0; y < size; y++) {
        const v = Math.max(0, Math.min(content - 1, y - pad)) * span;
        for (let x = 0; x < size; x++) {
          const u = Math.max(0, Math.min(content - 1, x - pad)) * span;
          let alpha = 0;
          for (let dy = 0; dy < span; dy++) {
            for (let dx = 0; dx < span; dx++)
              alpha -= Math.expm1(-(depths[(v + dy) * inner + u + dx] as number));
          }
          const k = 4 * (base + x + y * width);
          data[k] = Math.min(254, Math.round((alpha * 255) / (span * span)));
          data[k + 1] = Math.round((255 * (v + span / 2)) / inner);
          data[k + 3] = 255;
        }
      }
    });
    levels.push({ width, height, data });
  }
  return {
    levels,
    uv(index: number, u: number, v: number): [number, number] {
      return [
        ((index % columns) * tile + gutter + 0.5 + u * (inner - 1)) /
          (levels[0] as (typeof levels)[number]).width,
        (Math.floor(index / columns) * tile + gutter + 0.5 + v * (inner - 1)) /
          (levels[0] as (typeof levels)[number]).height,
      ];
    },
  };
}

/**
 * The smallest and largest coverage byte any mip of card `index` can return between rows `v0` and
 * `v1` (0 root, 1 tip). Filtering never leaves that range, so a row whose largest byte is below
 * the solid cut can never pass the solid mask, and one whose bytes are all zero blends nothing.
 */
export function cardRowCoverage(
  atlas: ReturnType<typeof bakeLockAtlas>,
  index: number,
  v0: number,
  v1: number,
): { min: number; max: number } {
  const columns = (atlas.levels[0] as (typeof atlas.levels)[number]).width / tile;
  let min = 255;
  let max = 0;
  atlas.levels.forEach((level, mip) => {
    const span = 1 << mip;
    const size = tile / span;
    const pad = gutter / span;
    const content = inner / span;
    const x0 = (index % columns) * size + pad;
    const y0 = Math.floor(index / columns) * size + pad;
    // One texel of margin each side covers bilinear taps; the gutter repeats the edge texels.
    const lo = Math.max(0, Math.floor((v0 * (inner - 1)) / span) - 1);
    const hi = Math.min(content - 1, Math.ceil((v1 * (inner - 1)) / span) + 1);
    for (let y = lo; y <= hi; y++) {
      for (let x = 0; x < content; x++) {
        const value = level.data[4 * (x0 + x + (y0 + y) * level.width)] as number;
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
  });
  return { min, max };
}

export function lockCardDepths(
  fibers: Float32Array,
  lock: IGroomLock,
  crossed: boolean,
): Float32Array {
  const depths = new Float32Array(inner * inner);
  const p = new Vector3();
  const center = new Vector3();
  const normal = new Vector3();
  const tangent = new Vector3();
  for (let y = 0; y < inner; y++) {
    const station = Math.round((y * (N - 1)) / (inner - 1));
    const k = station * 3;
    center.fromArray(lock.centers, k);
    normal.fromArray(crossed ? lock.binormals : lock.normals, k);
    normal.applyAxisAngle(tangent.fromArray(lock.tangents, k), lock.roll[station] as number);
    const halfWidth = ((crossed ? lock.depths : lock.widths)[station] as number) + 0.00015;
    const texelsPerMetre = (inner * 0.5) / halfWidth;
    for (const member of lock.members) {
      const offset = p
        .fromArray(fibers, member * stride + k)
        .sub(center)
        .dot(normal);
      for (let child = 0; child < virtualCardChildren; child++) {
        const phase =
          ((Math.imul(member + 1, 0x9e3779b1) >>> 16) / 65536 + child / virtualCardChildren) % 1;
        const x = (offset + (phase - 0.5) * 0.00014) * texelsPerMetre + (inner - 1) / 2;
        const texel = Math.floor(x);
        const weight = x - texel;
        const mass = 0.000055 * texelsPerMetre * (1 - 0.95 * (y / (inner - 1)) ** 6);
        if (texel >= 0 && texel < inner)
          depths[y * inner + texel] = (depths[y * inner + texel] as number) + mass * (1 - weight);
        if (texel + 1 >= 0 && texel + 1 < inner)
          depths[y * inner + texel + 1] = (depths[y * inner + texel + 1] as number) + mass * weight;
      }
    }
  }
  return depths;
}
