/**
 * Welded and expanded mesh utilities from the Humanoit mesh port.
 *
 * All positions are right-handed, Y-up barycentric arrays; triangles are flat index triples.
 */
import { requireDNA } from "./format.js";

export function normals(
  positions: ArrayLike<number>,
  triangles: ArrayLike<number>,
  out: Float32Array = new Float32Array(positions.length),
): Float32Array {
  out.fill(0);
  for (let k = 0; k < triangles.length; k += 3) {
    const i = 3 * (triangles[k] as number);
    const j = 3 * (triangles[k + 1] as number);
    const l = 3 * (triangles[k + 2] as number);
    const ax = (positions[j] as number) - (positions[i] as number);
    const ay = (positions[j + 1] as number) - (positions[i + 1] as number);
    const az = (positions[j + 2] as number) - (positions[i + 2] as number);
    const bx = (positions[l] as number) - (positions[i] as number);
    const by = (positions[l + 1] as number) - (positions[i + 1] as number);
    const bz = (positions[l + 2] as number) - (positions[i + 2] as number);
    const x = ay * bz - az * by;
    const y = az * bx - ax * bz;
    const z = ax * by - ay * bx;
    out[i] = (out[i] as number) + x;
    out[i + 1] = (out[i + 1] as number) + y;
    out[i + 2] = (out[i + 2] as number) + z;
    out[j] = (out[j] as number) + x;
    out[j + 1] = (out[j + 1] as number) + y;
    out[j + 2] = (out[j + 2] as number) + z;
    out[l] = (out[l] as number) + x;
    out[l + 1] = (out[l + 1] as number) + y;
    out[l + 2] = (out[l + 2] as number) + z;
  }
  for (let i = 0; i < out.length; i += 3) {
    const x = out[i] as number;
    const y = out[i + 1] as number;
    const z = out[i + 2] as number;
    const inv = 1 / (Math.sqrt(x * x + y * y + z * z) || 1);
    out[i] = x * inv;
    out[i + 1] = y * inv;
    out[i + 2] = z * inv;
  }
  return out;
}

export function expand(
  src: ArrayLike<number>,
  map: ArrayLike<number>,
  out: Float32Array = new Float32Array(map.length * 3),
): Float32Array {
  for (let i = 0, j = 0; i < map.length; i += 1, j += 3) {
    const k = 3 * (map[i] as number);
    out[j] = src[k] as number;
    out[j + 1] = src[k + 1] as number;
    out[j + 2] = src[k + 2] as number;
  }
  return out;
}

export function extent(pos: ArrayLike<number>, axis = 1): [number, number] {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (let i = axis; i < pos.length; i += 3) {
    if ((pos[i] as number) < lo) lo = pos[i] as number;
    if ((pos[i] as number) > hi) hi = pos[i] as number;
  }
  return [lo, hi];
}

export interface IMeshTopology {
  readonly offsets: Uint32Array;
  readonly neighbors: Uint32Array;
}

/** CSR two-neighbors-per-incident-face adjacency, kept in winding order. */
export function topology(n: number, triangles: ArrayLike<number>): IMeshTopology {
  requireDNA(Number.isInteger(n) && n >= 0, "Invalid vertex count.");
  const offsets = new Uint32Array(n + 1);
  for (let k = 0; k < triangles.length; k += 1) {
    const vertex = triangles[k] as number;
    requireDNA(vertex < n, "Triangle references a vertex outside the mesh.");
    offsets[vertex + 1] = (offsets[vertex + 1] as number) + 2;
  }
  for (let i = 1; i <= n; i += 1) offsets[i] = (offsets[i] as number) + (offsets[i - 1] as number);
  const neighbors = new Uint32Array(offsets[n] as number);
  const cursor = offsets.slice();
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] as number;
    const b = triangles[i + 1] as number;
    const c = triangles[i + 2] as number;
    neighbors[cursor[a] as number] = b;
    cursor[a] = (cursor[a] as number) + 1;
    neighbors[cursor[a] as number] = c;
    cursor[a] = (cursor[a] as number) + 1;
    neighbors[cursor[b] as number] = c;
    cursor[b] = (cursor[b] as number) + 1;
    neighbors[cursor[b] as number] = a;
    cursor[b] = (cursor[b] as number) + 1;
    neighbors[cursor[c] as number] = a;
    cursor[c] = (cursor[c] as number) + 1;
    neighbors[cursor[c] as number] = b;
    cursor[c] = (cursor[c] as number) + 1;
  }
  return { offsets, neighbors };
}

export interface IApplySkin4Input {
  readonly jointIds: ArrayLike<number>;
  readonly weights: ArrayLike<number>;
  readonly offsets: ArrayLike<number>;
  readonly baseIndex: ArrayLike<number>;
}

export function applySkin4(data: IApplySkin4Input): {
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
} {
  const { jointIds, weights, offsets, baseIndex } = data;
  const skinIndices = new Uint16Array(4 * baseIndex.length);
  const skinWeights = new Float32Array(skinIndices.length);
  for (let i = 0; i < baseIndex.length; i += 1) {
    const v = baseIndex[i] as number;
    const start = offsets[v] as number;
    const end = Math.min(start + 4, offsets[v + 1] as number);
    let sum = 0;
    for (let q = start; q < end; q += 1) sum += weights[q] as number;
    for (let q = start; q < end; q += 1) {
      const k = i * 4 + (q - start);
      skinIndices[k] = jointIds[q] as number;
      skinWeights[k] = (weights[q] as number) / sum;
    }
  }
  return { skinIndices, skinWeights };
}

export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

export function smooth(a: number, b: number, x: number): number {
  const u = clamp((x - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
}

export const smoothstep = smooth;
