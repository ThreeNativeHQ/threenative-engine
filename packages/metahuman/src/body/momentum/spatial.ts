import type { IMomentumArchive } from "./archive.js";

const NEIGHBORS = 6;
const FRACTION = 4096;

/** Build the FMR1 format-2 predictor from welded triangles using only earlier vertices. */
export function momentumPredictor({ base, baseIndex, indices }: IMomentumArchive) {
  const count = base.length / 3;
  const adjacent = Array.from({ length: count }, () => new Set<number>());
  for (let at = 0; at < indices.length; at += 3) {
    const a = baseIndex[indices[at] as number] as number;
    const b = baseIndex[indices[at + 1] as number] as number;
    const c = baseIndex[indices[at + 2] as number] as number;
    (adjacent[a] as Set<number>).add(b).add(c);
    (adjacent[b] as Set<number>).add(a).add(c);
    (adjacent[c] as Set<number>).add(a).add(b);
  }

  const references = new Uint32Array(count * NEIGHBORS);
  const weights = new Int16Array(references.length);
  const visits = new Uint32Array(count);
  const queue = new Uint32Array(count);
  for (let vertex = 0; vertex < count; vertex += 1) {
    visits[vertex] = vertex + 1;
    queue[0] = vertex;
    let read = 0;
    let end = 1;
    for (let ring = 0; ring < 3; ring += 1) {
      const start = end;
      while (read < start) {
        for (const next of adjacent[queue[read++] as number] as Set<number>) {
          if (visits[next] === vertex + 1) continue;
          visits[next] = vertex + 1;
          queue[end++] = next;
        }
      }
    }

    const origin = vertex * 3;
    const neighbors = [];
    for (let i = 1; i < end; i += 1) {
      const other = queue[i] as number;
      if (other >= vertex) continue;
      const at = other * 3;
      const x = (base[at] as number) - (base[origin] as number);
      const y = (base[at + 1] as number) - (base[origin + 1] as number);
      const z = (base[at + 2] as number) - (base[origin + 2] as number);
      neighbors.push({ at, x, y, z, distance: x * x + y * y + z * z });
    }
    neighbors.sort((a, b) => a.distance - b.distance || a.at - b.at);
    const nearest = neighbors.slice(0, NEIGHBORS);
    const first = nearest[0];
    if (!first) continue;

    // Fit an affine field around the vertex, regularizing the gradients on
    // thin or near-collinear patches. Only the fitted intercept is needed.
    const distance = Math.max(first.distance, 1e-16);
    const features = nearest.map(({ x, y, z }) => [1, x, y, z] as const);
    const importance = nearest.map((entry) => distance / Math.max(entry.distance, 1e-16));
    const matrix = Array.from({ length: 4 }, (_, row) =>
      Array.from({ length: 5 }, (_, col) => {
        if (col === 4) return Number(row === 0);
        let value = row === col ? (row === 0 ? 1e-8 : 0.03 * distance) : 0;
        for (const [i, feature] of features.entries())
          value += (feature[row] as number) * (feature[col] as number) * (importance[i] as number);
        return value;
      }),
    );
    for (let k = 0; k < 4; k += 1) {
      const pivot = matrix[k] as number[];
      const scale = pivot[k] as number;
      for (let col = k; col < 5; col += 1) pivot[col] = (pivot[col] as number) / scale;
      for (let row = 0; row < 4; row += 1) {
        if (row === k) continue;
        const target = matrix[row] as number[];
        const factor = target[k] as number;
        for (let col = k; col < 5; col += 1)
          target[col] = (target[col] as number) - factor * (pivot[col] as number);
      }
    }
    const intercept = matrix.map((row) => row[4] as number);
    for (const [i, feature] of features.entries()) {
      const weight = feature.reduce(
        (sum, coordinate, axis) => sum + coordinate * (intercept[axis] as number),
        0,
      );
      const index = vertex * NEIGHBORS + i;
      references[index] = (nearest[i] as (typeof nearest)[number]).at;
      weights[index] = Math.round(FRACTION * (importance[i] as number) * weight);
    }
  }
  return { references, weights };
}

/** Transcode signed XYZ residuals between the wire byte planes and the solver's RLE values. */
export function spatialDirections(
  values: Int16Array,
  offsets: Uint32Array,
  ranges: Uint32Array,
  valueCount: number,
  { references, weights }: ReturnType<typeof momentumPredictor>,
  encode: boolean,
): Int16Array {
  const result = new Int16Array(values.length);
  const coded = encode
    ? new Uint8Array(result.buffer)
    : new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const prior = new Int16Array(valueCount);
  let cursor = 0;
  for (let row = 0; row + 1 < offsets.length; row += 1) {
    const start = offsets[row] as number;
    const end = offsets[row + 1] as number;
    for (let range = start; range < end; range += 2) {
      for (let at = ranges[range] as number; at < (ranges[range + 1] as number); at += 3) {
        const reference = (at / 3) * NEIGHBORS;
        for (let axis = 0; axis < 3; axis += 1) {
          let sum = 0;
          for (let i = reference; i < reference + NEIGHBORS; i += 1)
            sum += (weights[i] as number) * (prior[(references[i] as number) + axis] as number);
          const predicted = Math.floor((sum + FRACTION / 2) / FRACTION);
          if (encode) {
            const value = values[cursor] as number;
            const residual = ((value - predicted) << 16) >> 16;
            const zigzag = (residual << 1) ^ (residual >> 15);
            coded[cursor] = zigzag;
            coded[cursor + values.length] = zigzag >> 8;
            prior[at + axis] = value;
          } else {
            const zigzag =
              (coded[cursor] as number) | ((coded[cursor + values.length] as number) << 8);
            prior[at + axis] = predicted + ((zigzag >>> 1) ^ -(zigzag & 1));
            result[cursor] = prior[at + axis] as number;
          }
          cursor += 1;
        }
      }
    }
    for (let range = start; range < end; range += 2)
      prior.fill(0, ranges[range] as number, ranges[range + 1] as number);
  }
  return result;
}
