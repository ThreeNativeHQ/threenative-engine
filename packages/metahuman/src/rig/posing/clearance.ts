import { Vector3 } from "three";
import { topology } from "../../dna/mesh.js";

const GRID = 64;
const PASSES = 19;

export interface IClearanceInput {
  /** Welded topology in the neutral pose, in metres. */
  readonly anchor: Float32Array;
  readonly triangles: ArrayLike<number>;
  readonly clearance?: number;
}

/**
 * Projects posed arm vertices outside a sagittal torso heightfield with 19 contact relaxation passes.
 * @situation clear arm intersections against a fitted, posed torso without shifting torso vertices
 * @requires npm i @threenative/metahuman
 * @example const clear = createClearance({ anchor, triangles }); const positions = clear(posed);
 */
export function createClearance({ anchor, triangles, clearance = 0.002 }: IClearanceInput) {
  if (
    anchor.length % 3 !== 0 ||
    !anchor.every(Number.isFinite) ||
    !Number.isFinite(clearance) ||
    clearance < 0
  )
    throw new Error("Invalid torso clearance input.");
  const { offsets, neighbors } = topology(anchor.length / 3, triangles);
  const arms = [[], []] as [number[], number[]];
  const sides = [[], []] as [number[], number[]];
  for (let i = 0; i < anchor.length; i += 3) {
    const x = Math.abs(anchor[i] as number);
    const y = anchor[i + 1] as number;
    const side = (anchor[i] as number) < 0 ? 1 : 0;
    if (x > 0.245 && y < 1.162) (arms[side] as number[]).push(i / 3);
    if (x > 0.095 && x < 0.21 && y > 0.625 && y < 1.162) (sides[side] as number[]).push(i / 3);
  }
  return (posed: Float32Array): Float32Array => {
    if (posed.length !== anchor.length || !posed.every(Number.isFinite))
      throw new Error("Invalid posed clearance mesh.");
    const result = posed.slice();
    const v = new Vector3();
    for (const side of [0, 1] as const) {
      if (sides[side].length === 0 || arms[side].length === 0) continue;
      const sign = side === 0 ? 1 : -1;
      let minY = Number.POSITIVE_INFINITY;
      let maxY = Number.NEGATIVE_INFINITY;
      let minZ = Number.POSITIVE_INFINITY;
      let maxZ = Number.NEGATIVE_INFINITY;
      for (const id of sides[side]) {
        v.fromArray(posed, 3 * id);
        minY = Math.min(minY, v.y);
        maxY = Math.max(maxY, v.y);
        minZ = Math.min(minZ, v.z);
        maxZ = Math.max(maxZ, v.z);
      }
      const dy = Math.max((maxY - minY) / (GRID - 1), 0.001);
      const dz = Math.max((maxZ - minZ) / (GRID - 1), 0.001);
      const cell = (y: number, z: number) =>
        Math.round((y - minY) / dy) * GRID + Math.round((z - minZ) / dz);
      const grid = new Float32Array(GRID * GRID).fill(Number.NEGATIVE_INFINITY);
      for (const id of sides[side]) {
        const at = id * 3;
        const index = cell(posed[at + 1] as number, posed[at + 2] as number);
        grid[index] = Math.max(grid[index] as number, sign * (posed[at] as number));
      }
      const contact = new Float32Array(anchor.length / 3);
      for (const id of arms[side]) {
        const at = id * 3;
        const y = posed[at + 1] as number;
        const z = posed[at + 2] as number;
        if (y < minY || y > maxY || z < minZ || z > maxZ) continue;
        const index = cell(y, z);
        let surface = grid[index] as number;
        for (const offset of [-GRID, -1, 1, GRID]) {
          const neighbor = index + offset;
          if (
            neighbor >= 0 &&
            neighbor < grid.length &&
            (Math.abs(offset) === GRID || Math.floor(index / GRID) === Math.floor(neighbor / GRID))
          )
            surface = Math.max(surface, grid[neighbor] as number);
        }
        contact[id] = Math.max(0, surface + clearance - sign * (posed[at] as number));
      }
      let prior = contact;
      for (let i = 0; i < PASSES; i++) {
        const next = prior.slice();
        for (const id of arms[side]) {
          const start = offsets[id] as number;
          const end = offsets[id + 1] as number;
          let sum = 0;
          for (let j = start; j < end; j++) sum += prior[neighbors[j] as number] as number;
          next[id] = Math.max(
            contact[id] as number,
            end === start ? 0 : (0.8 * sum) / (end - start),
          );
        }
        prior = next;
      }
      for (const id of arms[side]) (result[3 * id] as number) += sign * (prior[id] as number);
    }
    return result;
  };
}
