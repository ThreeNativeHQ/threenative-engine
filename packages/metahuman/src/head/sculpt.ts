import { headIndex } from "./indexed.js";
// Solve (A^T W A + lambda I) x = A^T W d. Factor once per set of
// landmarks, then reuse it throughout a drag. A contains only the selected
// rows of this patch's identity basis, in native centimetres.
export function ridgeCholesky(
  a: Float64Array,
  rows: number,
  cols: number,
  weights: Float64Array,
  lambda: number,
) {
  const l = new Float64Array(cols * cols);
  for (let i = 0; i < cols; i++)
    for (let j = 0; j <= i; j++) {
      let q = i === j ? lambda : 0;
      for (let k = 0; k < rows; k++)
        q += headIndex(weights, k) * headIndex(a, k * cols + i) * headIndex(a, k * cols + j);
      for (let k = 0; k < j; k++) q -= headIndex(l, i * cols + k) * headIndex(l, j * cols + k);
      l[i * cols + j] = i === j ? Math.sqrt(Math.max(q, 1e-14)) : q / headIndex(l, j * cols + j);
    }
  return (d: Float64Array, x: Float64Array) => {
    for (let i = 0; i < cols; i++) {
      let v = 0;
      for (let k = 0; k < rows; k++)
        v += headIndex(a, k * cols + i) * headIndex(weights, k) * headIndex(d, k);
      for (let k = 0; k < i; k++) v -= headIndex(l, i * cols + k) * headIndex(x, k);
      x[i] = v / headIndex(l, i * cols + i);
    }
    for (let i = cols - 1; i >= 0; i--) {
      let v = headIndex(x, i);
      for (let k = i + 1; k < cols; k++) v -= headIndex(l, k * cols + i) * headIndex(x, k);
      x[i] = v / headIndex(l, i * cols + i);
    }
  };
}
