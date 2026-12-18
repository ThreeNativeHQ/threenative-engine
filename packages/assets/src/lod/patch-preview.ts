import { createSimplifyPool } from "./simplify-pool.js";

export interface IPatchPreviewLevel {
  readonly indices: Uint32Array;
  readonly error: number;
}

export interface IPatchPreview {
  readonly start: number;
  readonly count: number;
  readonly materialIndex: number;
  readonly levels: readonly IPatchPreviewLevel[];
}

interface IPatchGroup {
  readonly start: number;
  readonly count: number;
  readonly materialIndex: number;
}

const patchIndices = 2048 * 3;
const tolerances = [0.00004, 0.00009, 0.00018, 0.00036, 0.00072, 0.00144, 0.00288];

/**
 * Build independent preview index levels in 2,048-triangle material patches.
 * @situation reduce garment preview draw calls against a screen-space error budget
 * @constraint The master index buffer is read-only and each patch keeps its boundaries locked.
 * @example const patches = await buildPatchPreview(positions, indices, groups);
 */
export async function buildPatchPreview(
  positions: Float32Array,
  indices: Uint32Array,
  groups: readonly IPatchGroup[] = [{ start: 0, count: indices.length, materialIndex: 0 }],
  attributes?: { readonly normals: Float32Array; readonly uv?: Float32Array },
): Promise<readonly IPatchPreview[]> {
  const vertices = positions.length / 3;
  if (
    positions.length % 3 ||
    indices.length % 3 ||
    !positions.every(Number.isFinite) ||
    indices.some((id) => id >= vertices) ||
    (attributes &&
      (attributes.normals.length !== positions.length ||
        !attributes.normals.every(Number.isFinite) ||
        (attributes.uv &&
          (attributes.uv.length !== vertices * 2 || !attributes.uv.every(Number.isFinite)))))
  ) {
    throw new Error("Invalid patch preview geometry");
  }
  const patches: IPatchPreview[] = [];
  let cursor = 0;
  for (const { start, count, materialIndex } of groups) {
    if (
      start !== cursor ||
      !Number.isInteger(count) ||
      count < 0 ||
      count % 3 ||
      start + count > indices.length ||
      !Number.isSafeInteger(materialIndex) ||
      materialIndex < 0
    ) {
      throw new Error("Invalid patch preview material groups");
    }
    for (let offset = start; offset < start + count; offset += patchIndices) {
      patches.push({
        start: offset,
        count: Math.min(patchIndices, start + count - offset),
        levels: [],
        materialIndex,
      });
    }
    cursor += count;
  }
  if (cursor !== indices.length)
    throw new Error("Patch preview groups do not cover the master mesh");
  if (!patches.some((patch) => patch.count >= 192)) return patches;
  const pool = createSimplifyPool(tolerances.length);
  try {
    for (const [id, patch] of patches.entries()) {
      if (patch.count < 192) continue;
      const local = new Uint32Array(patch.count);
      const ids = new Map<number, number>();
      for (let i = 0; i < patch.count; i++) {
        const vertex = indices[patch.start + i] ?? 0;
        if (!ids.has(vertex)) ids.set(vertex, ids.size);
        local[i] = ids.get(vertex) ?? 0;
      }
      const remap = Uint32Array.from(ids.keys());
      const xyz = new Float32Array(remap.length * 3);
      const fields = new Float32Array(remap.length * 5);
      for (const [i, vertex] of remap.entries()) {
        xyz.set(positions.subarray(3 * vertex, 3 * vertex + 3), i * 3);
        if (attributes) fields.set(attributes.normals.subarray(3 * vertex, 3 * vertex + 3), i * 5);
        if (attributes?.uv)
          fields.set(attributes.uv.subarray(2 * vertex, 2 * vertex + 2), i * 5 + 3);
      }
      const target = Math.ceil(patch.count / 24) * 3;
      const simplified = await Promise.all(
        tolerances.map((tolerance) =>
          pool.simplify(
            local,
            xyz,
            3,
            fields,
            5,
            [0.001, 0.001, 0.001, 0.002, 0.002],
            null,
            target,
            tolerance,
            ["LockBorder", "ErrorAbsolute"],
          ),
        ),
      );
      let length = patch.count;
      let previousError = 0;
      const levels: IPatchPreviewLevel[] = [];
      for (const [i, [triangles, error]] of simplified.entries()) {
        if (!triangles.length || triangles.length >= length * 0.91 || !Number.isFinite(error))
          continue;
        previousError = Math.max(previousError, error, (tolerances[i] ?? 0) * 0.5);
        levels.push({
          indices: Uint32Array.from(triangles, (vertex) => remap[vertex] ?? 0),
          error: previousError,
        });
        length = triangles.length;
        if (length <= patch.count * 0.13) break;
      }
      patches[id] = { ...patch, levels };
    }
  } finally {
    await pool.dispose();
  }
  return patches;
}

/**
 * Select a preview level using a pixel error budget with 20% hysteresis.
 * @situation retain a garment patch level while the camera moves across an LOD threshold
 * @example const level = choosePatchPreview(patch, pixelsPerMetre, 0.38, previousLevel);
 */
export function choosePatchPreview(
  patch: IPatchPreview,
  pixelsPerMetre: number,
  limit: number,
  previous = -1,
) {
  if (
    !Number.isFinite(pixelsPerMetre) ||
    pixelsPerMetre < 0 ||
    !Number.isFinite(limit) ||
    limit <= 0 ||
    !Number.isInteger(previous) ||
    previous < -1 ||
    previous >= patch.levels.length
  ) {
    throw new Error("Invalid patch preview selection");
  }
  let level = -1;
  for (const [i, candidate] of patch.levels.entries()) {
    if (candidate.error * pixelsPerMetre > limit * (i <= previous ? 1 : 0.8)) break;
    level = i;
  }
  return level;
}
