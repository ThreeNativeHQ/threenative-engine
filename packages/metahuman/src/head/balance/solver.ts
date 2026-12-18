import { headIndex } from "../indexed.js";

export type Bounds = readonly [low: number, high: number];
export const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

export function dot(a: ArrayLike<number>, b: ArrayLike<number>) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += headIndex(a, i) * headIndex(b, i);
  return sum;
}

// Box-constrained least squares on the measured response columns.
export function balanceStep(
  columns: Float64Array[],
  residual: Float64Array,
  x: Float64Array,
  bounds: Bounds[],
) {
  const damping = 0.005;
  const rows = columns.map((a, i) => columns.map((b, j) => dot(a, b) + (i === j ? damping : 0)));
  const rhs = columns.map((column) => dot(column, residual));
  const step = new Float64Array(x.length);
  for (let pass = 0; pass < 56; pass++) {
    for (let i = 0; i < x.length; i++) {
      const row = headIndex(rows, i);
      const value = headIndex(x, i);
      const [low, high] = headIndex(bounds, i);
      step[i] = clamp(
        headIndex(step, i) + (headIndex(rhs, i) - dot(row, step)) / headIndex(row, i),
        Math.max(-24, low - value),
        Math.min(24, high - value),
      );
    }
  }
  return step;
}
