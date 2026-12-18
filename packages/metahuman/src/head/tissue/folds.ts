import { headIndex } from "../indexed.js";
export function folded(t: Uint32Array, p: Float32Array, q: Float32Array) {
  const normal = (a: Float32Array, i: number, j: number, k: number): [number, number, number] => {
    const x = headIndex(a, j) - headIndex(a, i);
    const y = headIndex(a, j + 1) - headIndex(a, i + 1);
    const z = headIndex(a, j + 2) - headIndex(a, i + 2);
    const u = headIndex(a, k) - headIndex(a, i);
    const v = headIndex(a, k + 1) - headIndex(a, i + 1);
    const w = headIndex(a, k + 2) - headIndex(a, i + 2);
    return [y * w - z * v, z * u - x * w, x * v - y * u];
  };
  for (let i = 0; i < t.length; i += 3) {
    const a = 3 * headIndex(t, i);
    const b = 3 * headIndex(t, i + 1);
    const c = 3 * headIndex(t, i + 2);
    if (Math.max(a, b, c) >= p.length) continue;
    const [x, y, z] = normal(p, a, b, c);
    const [u, v, w] = normal(q, a, b, c);
    const area = x * x + y * y + z * z;
    if (area > 1e-16 && x * u + y * v + z * w < 0.07 * area) return true;
  }
  return false;
}
