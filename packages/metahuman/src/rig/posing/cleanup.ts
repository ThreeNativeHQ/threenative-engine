import { normals, topology } from "../../dna/mesh.js";

/**
 * Relaxes inverted pose folds on welded vertices before UV expansion.
 * @situation reduce local folding where a corrective reverses a surface normal
 * @requires npm i @threenative/metahuman
 * @example const repaired = cleanupPoseFolds(bind, posed, triangleIndices);
 */
export function cleanupPoseFolds(
  bind: Float32Array,
  posed: Float32Array,
  triangles: ArrayLike<number>,
): Float32Array {
  if (
    bind.length !== posed.length ||
    bind.length % 3 !== 0 ||
    !bind.every(Number.isFinite) ||
    !posed.every(Number.isFinite)
  )
    throw new Error("Invalid bind-fold mesh.");
  const reference = normals(bind, triangles);
  const { offsets, neighbors } = topology(bind.length / 3, triangles);
  let result = posed.slice();
  for (let pass = 0; pass < 3; pass++) {
    const actual = normals(result, triangles);
    const next = result.slice();
    for (let i = 0; i < result.length; i += 3) {
      const vertex = i / 3;
      const dot =
        (actual[i] as number) * (reference[i] as number) +
        (actual[i + 1] as number) * (reference[i + 1] as number) +
        (actual[i + 2] as number) * (reference[i + 2] as number);
      const start = offsets[vertex] as number;
      const end = offsets[vertex + 1] as number;
      if (dot >= 0 || start === end) continue;
      for (let component = 0; component < 3; component++) {
        let sum = 0;
        for (let k = start; k < end; k++)
          sum += result[3 * (neighbors[k] as number) + component] as number;
        next[i + component] = ((result[i + component] as number) + sum / (end - start)) * 0.5;
      }
    }
    result = next;
  }
  return result;
}
