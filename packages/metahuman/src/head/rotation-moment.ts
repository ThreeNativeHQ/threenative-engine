import { Quaternion } from "three";
import { headIndex } from "./indexed.js";
// Jacobi diagonalization of a real symmetric 4x4 matrix. The eigenvector
// with greatest eigenvalue is the best fit unit quaternion. This also
// handles half turns, where iteration starting at the identity can stall.
export function principalQuaternion(a: Float64Array) {
  const basis = new Float64Array(16);
  for (let i = 0; i < 4; i++) basis[5 * i] = 1;
  for (let sweep = 0; sweep < 16; sweep++) {
    let changed = false;
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 4; j++) {
        const x = headIndex(a, 5 * i);
        const y = headIndex(a, 5 * j);
        const v = headIndex(a, 4 * i + j);
        if (Math.abs(v) <= Number.EPSILON * (Math.abs(x) + Math.abs(y))) continue;
        const tau = (y - x) / (2 * v);
        const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(tau, 1));
        const c = 1 / Math.hypot(t, 1);
        const s = c * t;
        for (let k = 0; k < 4; k++) {
          const p = 4 * k + i;
          const q = 4 * k + j;
          if (k !== i && k !== j) {
            const u = headIndex(a, p);
            const w = headIndex(a, q);
            a[4 * i + k] = a[p] = c * u - s * w;
            a[4 * j + k] = a[q] = s * u + c * w;
          }
          const u = headIndex(basis, p);
          const w = headIndex(basis, q);
          basis[p] = c * u - s * w;
          basis[q] = s * u + c * w;
        }
        a[4 * i + j] = a[4 * j + i] = 0;
        a[5 * i] = x - t * v;
        a[5 * j] = y + t * v;
        changed = true;
      }
    if (!changed) break;
  }
  let best = 3;
  for (let i = 0; i < 3; i++) if (headIndex(a, 5 * i) > headIndex(a, 5 * best)) best = i;
  return new Quaternion(
    headIndex(basis, best),
    headIndex(basis, 4 + best),
    headIndex(basis, 8 + best),
    headIndex(basis, 12 + best),
  ).normalize();
}

// Weighted rotation means treat opposite quaternion signs as the same
// orientation. Add their outer products, then take the principal direction.
export function addRotation(moment: Float64Array, quaternion: Quaternion, weight: number) {
  const q = quaternion.toArray();
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++)
      moment[i * 4 + j] = headIndex(moment, i * 4 + j) + headIndex(q, i) * headIndex(q, j) * weight;
}
