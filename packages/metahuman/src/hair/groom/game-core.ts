import type { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { N, stride } from "../curves.js";
import { viewDirections } from "./exposure.js";

export interface IHairCore {
  positions: Float32Array;
  indices: Uint32Array;
}

function density(paths: Float32Array) {
  const lower = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const upper = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = 0; i < paths.length; i++) {
    const axis = i % 3;
    lower[axis] = Math.min(lower[axis] as number, paths[i] as number);
    upper[axis] = Math.max(upper[axis] as number, paths[i] as number);
  }
  const extent = upper.map((value, axis) => value - (lower[axis] as number));
  const pitch = Math.max(0.0035, Math.max(...extent) / 96);
  const [width, height, depth] = extent.map((length) => Math.ceil(length / pitch) + 9) as [
    number,
    number,
    number,
  ];
  const origin = lower.map((value) => value - 4 * pitch);
  const offsets = [1, width, width * height] as const;
  let grid = new Float32Array(width * height * depth);
  let scratch = new Float32Array(grid.length);
  for (let fiber = 0; fiber < paths.length; fiber += stride) {
    for (let j = 1; j < N; j++) {
      const at = fiber + (j - 1) * 3;
      const x = paths[at] as number;
      const y = paths[at + 1] as number;
      const z = paths[at + 2] as number;
      const dx = (paths[at + 3] as number) - x;
      const dy = (paths[at + 4] as number) - y;
      const dz = (paths[at + 5] as number) - z;
      const count = Math.max(1, Math.ceil((2 * Math.hypot(dx, dy, dz)) / pitch));
      const taper = Math.min(1, (1.02 - j / (N - 1)) * 4);
      for (let sample = 0; sample < count; sample++) {
        const t = (sample + 0.5) / count;
        const col = Math.round((x + dx * t - (origin[0] as number)) / pitch);
        const row = Math.round((y + dy * t - (origin[1] as number)) / pitch);
        const slice = Math.round((z + dz * t - (origin[2] as number)) / pitch);
        const id = col + width * (row + height * slice);
        grid[id] = (grid[id] as number) + taper * taper;
      }
    }
  }
  // The margin keeps all nonzero samples clear of the linear row boundaries.
  for (const step of offsets) {
    scratch.fill(0);
    for (let id = step; id < grid.length - step; id++)
      scratch[id] =
        ((grid[id - step] as number) + 2 * (grid[id] as number) + (grid[id + step] as number)) *
        0.25;
    [grid, scratch] = [scratch, grid];
  }
  const occupied = grid.filter((sample) => sample > 0).sort();
  const threshold = Math.max(0.08, 0.88 * (occupied[Math.floor(occupied.length * 0.753)] ?? 0));
  return { width, height, depth, pitch, offsets, grid, origin, threshold };
}

export function surfaceHairCore(paths: Float32Array): IHairCore {
  const { width, height, depth, pitch, offsets, grid, origin, threshold } = density(paths);
  const positions: number[] = [];
  const indices: number[] = [];
  const cells = new Uint32Array(grid.length);
  const corners = Array.from(
    { length: 8 },
    (_, i) => (i & 1) + ((i >> 1) & 1) * width + (i >> 2) * width * height,
  );
  const crossings: [number, number, number][] = [];
  for (let corner = 0; corner < 8; corner++) {
    for (let axis = 0; axis < 3; axis++) {
      const bit = 1 << axis;
      if (!(corner & bit)) crossings.push([corner, corner | bit, axis]);
    }
  }
  for (let z = 1; z < depth - 1; z++) {
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const id = x + width * (y + height * z);
        let mask = 0;
        for (let i = 0; i < 8; i++)
          if ((grid[id + (corners[i] as number)] as number) >= threshold) mask |= 1 << i;
        if (mask === 0 || mask === 255) continue;
        let u = 0;
        let v = 0;
        let w = 0;
        let count = 0;
        for (const [a, b, axis] of crossings) {
          if (!(((mask >> a) ^ (mask >> b)) & 1)) continue;
          const start = grid[id + (corners[a] as number)] as number;
          const end = grid[id + (corners[b] as number)] as number;
          const t = Math.max(0.01, Math.min(0.99, (threshold - start) / (end - start)));
          u += (a & 1) + (axis === 0 ? t : 0);
          v += ((a >> 1) & 1) + (axis === 1 ? t : 0);
          w += (a >> 2) + (axis === 2 ? t : 0);
          count++;
        }
        const vertex = positions.length / 3;
        cells[id] = vertex;
        positions.push(
          (origin[0] as number) + (x + u / count) * pitch,
          (origin[1] as number) + (y + v / count) * pitch,
          (origin[2] as number) + (z + w / count) * pitch,
        );
        for (let axis = 0; axis < 3; axis++) {
          if (!((mask ^ (mask >> (1 << axis))) & 1)) continue;
          const p = offsets[(axis + 1) % 3] as number;
          const q = offsets[(axis + 2) % 3] as number;
          const a = cells[id - p] as number;
          const b = cells[id - p - q] as number;
          const c = cells[id - q] as number;
          if (mask & 1) indices.push(vertex, a, b, vertex, b, c);
          else indices.push(vertex, c, b, vertex, b, a);
        }
      }
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

export function reduceHairCore(
  source: IHairCore,
  budget: number,
  simplifier: typeof MeshoptSimplifier,
) {
  const { positions, indices } = source;
  const vertexCount = positions.length / 3;
  const lock = new Uint8Array(vertexCount);
  const silhouette: [number, number, number][] = [];
  for (const { x, y, z } of viewDirections()) {
    let best = Number.NEGATIVE_INFINITY;
    let pick = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const projection =
        x * (positions[i] as number) +
        y * (positions[i + 1] as number) +
        z * (positions[i + 2] as number);
      if (projection > best) {
        best = projection;
        pick = i;
      }
    }
    if (!lock[pick / 3]) {
      lock[pick / 3] = 1;
      silhouette.push([
        positions[pick] as number,
        positions[pick + 1] as number,
        positions[pick + 2] as number,
      ]);
    }
  }
  if (vertexCount <= budget) return { ...source, silhouette };
  // A vertex lock cannot keep a disconnected tuft once its last face collapses.
  const needsFace = lock.slice();
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] as number;
    const b = indices[i + 1] as number;
    const c = indices[i + 2] as number;
    if (!needsFace[a] && !needsFace[b] && !needsFace[c]) continue;
    needsFace[a] = needsFace[b] = needsFace[c] = 0;
    lock[a] = lock[b] = lock[c] = 1;
  }
  const attrs = new Float32Array(0);
  let target = Math.min(indices.length, 6 * budget);
  while (target >= 3) {
    const [triangles] = simplifier.simplifyWithAttributes(
      indices,
      positions,
      3,
      attrs,
      0,
      [],
      lock,
      target,
      1,
    );
    const [remap, count] = simplifier.compactMesh(triangles);
    if (count <= budget && count > 0) {
      const compact = new Float32Array(count * 3);
      for (let i = 0; i < remap.length; i++) {
        if ((remap[i] as number) < count)
          compact.set(positions.subarray(i * 3, i * 3 + 3), (remap[i] as number) * 3);
        else if (lock[i])
          throw new Error("Hair simplification dropped a locked silhouette vertex.");
      }
      return { positions: compact, indices: triangles, silhouette };
    }
    target = 3 * Math.floor((target * Math.min(0.8, budget / count)) / 3);
  }
  throw new Error(
    "Unable to fit the hair volume to its vertex budget while preserving the silhouette.",
  );
}
