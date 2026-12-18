import type { IFaceArchive } from "./archive.js";
import { headIndex } from "./indexed.js";
import { nativeHeadKernels } from "./native.js";
export interface IHeadPrecision {
  readonly version: 1;
  readonly strength?: number;
  readonly points: Readonly<Record<number, readonly number[]>>;
}
interface IKernel {
  field: Float32Array;
  active: Uint16Array;
}
interface IKernelPoint extends IKernel {
  id: number;
  point: readonly number[];
}
// Absolute offsets from the fitted identity in the welded template frame (mm).
// The kernels have finite support. Solve all handles together so overlaps
// honour both edited targets and zero-displacement pins in the final mesh.
import { Matrix3, Vector3 } from "three";
import { HEAD, JOINTS } from "./archive.js";

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, Number(x) || 0));
export const maxPoints = 256;
// The kernel matrix depends only on the point IDs and radii. Factor it
// once per layout so a drag only solves three new right-hand sides.
function factor(points: readonly IKernelPoint[]) {
  const n = points.length;
  const a = points.map(({ id }) => Float64Array.from(points, (p) => headIndex(p.field, id)));
  const host = nativeHeadKernels();
  if (host) {
    const matrix = new Float64Array(n * n);
    a.forEach((row, i) => matrix.set(row, i * n));
    const factor = new Float64Array(host.rbfFactor(matrix, n));
    return (values: readonly IKernelPoint[]) => {
      const offsets = new Float64Array(n * 3);
      values.forEach(({ point }, i) => offsets.set(point.slice(0, 3), i * 3));
      const result = new Float64Array(host.rbfSolve(factor, offsets));
      return values.map((_, i) => Array.from(result.subarray(i * 3, i * 3 + 3)));
    };
  }
  const order = points.map((_, i) => i);
  // Row pivoting matters when the artist uses different radii on adjacent handles.
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let j = i + 1; j < n; j++)
      if (Math.abs(headIndex(headIndex(a, j), i)) > Math.abs(headIndex(headIndex(a, p), i))) p = j;
    if (Math.abs(headIndex(headIndex(a, p), i)) < 1e-7)
      throw new Error("Singular FACE precision layout");
    const r = headIndex(a, p);
    a[p] = headIndex(a, i);
    a[i] = r;
    const at = headIndex(order, p);
    order[p] = headIndex(order, i);
    order[i] = at;
    for (let j = i + 1; j < n; j++) {
      const t = headIndex(a, j);
      if (!headIndex(t, i)) continue;
      t[i] = headIndex(t, i) / headIndex(r, i);
      const w = headIndex(t, i);
      for (let k = i + 1; k < n; k++) t[k] = headIndex(t, k) - headIndex(r, k) * w;
    }
  }
  return (values: readonly IKernelPoint[]) => {
    const result = order.map((i) =>
      [0, 1, 2].map((k) => clamp(headIndex(headIndex(values, i).point, k), -20, 20)),
    );
    function subtract(i: number, j: number, coefficient: number): void {
      if (!coefficient) return;
      const target = headIndex(result, i);
      const source = headIndex(result, j);
      for (let k = 0; k < 3; k++)
        target[k] = headIndex(target, k) - coefficient * headIndex(source, k);
    }
    for (let i = 0; i < n; i++) {
      const row = headIndex(a, i);
      for (let j = 0; j < i; j++) subtract(i, j, headIndex(row, j));
    }
    for (let i = n - 1; i >= 0; i--) {
      const row = headIndex(a, i);
      for (let j = i + 1; j < n; j++) subtract(i, j, headIndex(row, j));
      const target = headIndex(result, i);
      const diagonal = headIndex(row, i);
      for (let k = 0; k < 3; k++) target[k] = headIndex(target, k) / diagonal;
    }
    return result;
  };
}

export function precisionLayer(db: IFaceArchive, anchor: Float32Array) {
  const m = db.fit;
  const inverse = new Matrix3()
    .set(
      headIndex(m, 0),
      headIndex(m, 1),
      headIndex(m, 2),
      headIndex(m, 4),
      headIndex(m, 5),
      headIndex(m, 6),
      headIndex(m, 8),
      headIndex(m, 9),
      headIndex(m, 10),
    )
    .invert();
  const cache = new Map<string, IKernel>();
  function kernel(id: number, radius: number) {
    const key = `${id}/${radius}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const field = new Float32Array(HEAD);
    const active = [];
    const x = headIndex(anchor, 3 * id);
    const y = headIndex(anchor, 3 * id + 1);
    const z = headIndex(anchor, 3 * id + 2);
    const scale = 1e6 / (radius * radius);
    for (let i = 0; i < HEAD; i++) {
      const q = 3 * i;
      const d2 =
        scale *
        ((x - headIndex(anchor, q)) ** 2 +
          (y - headIndex(anchor, q + 1)) ** 2 +
          (z - headIndex(anchor, q + 2)) ** 2);
      if (d2 >= 1 || headIndex(db.mask, i) <= 0) continue;
      const d = Math.sqrt(d2);
      field[i] = (1 - d) ** 4 * (4 * d + 1);
      active.push(i);
    }
    const oldest = cache.keys().next().value;
    if (cache.size >= maxPoints + 32 && oldest !== undefined) cache.delete(oldest);
    const result = { field, active: Uint16Array.from(active) };
    cache.set(key, result);
    return result;
  }
  let layout: Float32Array[] = [];
  let solve: ReturnType<typeof factor> | undefined;
  function weights(layer?: IHeadPrecision) {
    if (!layer) return;
    if (layer.version !== 1 || !layer.points || !Number.isFinite(layer.strength ?? 1))
      throw new Error("Invalid FACE precision layer");
    if (Object.keys(layer.points).length > maxPoints)
      throw new Error("Too many FACE precision points");
    const points: IKernelPoint[] = [];
    for (const [key, point] of Object.entries(layer.points)) {
      const id = Number(key);
      if (
        !Number.isInteger(id) ||
        String(id) !== key ||
        id < 0 ||
        id >= HEAD ||
        headIndex(db.mask, id) < 0.9 ||
        !Array.isArray(point) ||
        point.length < 3 ||
        !point.every(Number.isFinite)
      )
        throw new Error("Invalid FACE precision point");
      points.push({ id, point, ...kernel(id, clamp(point[3] ?? 23, 4, 90)) });
    }
    if (!points.length) return;
    if (
      layout.length !== points.length ||
      points.some((p, i) => p.field !== headIndex(layout, i))
    ) {
      solve = factor(points);
      layout = points.map((p) => p.field);
    }
    if (solve) return { points, rows: solve(points) };
  }
  // New handles inherit the sculpt before strength and bind conversion.
  // A zero offset is an explicit pin and would flatten a nearby edit.
  function offset(layer: IHeadPrecision | undefined, id: number) {
    const field = weights(layer);
    const out = [0, 0, 0];
    if (field)
      field.points.forEach((p, i) => {
        for (let k = 0; k < 3; k++)
          out[k] =
            headIndex(out, k) + headIndex(p.field, id) * headIndex(headIndex(field.rows, i), k);
      });
    return out.map((v) => clamp(v, -20, 20));
  }
  const displacement = new Float64Array(HEAD * 3);
  function apply(delta: Float32Array, layer?: IHeadPrecision) {
    if (layer && !Number.isFinite(layer.strength ?? 1))
      throw new Error("Invalid FACE precision layer");
    const strength = clamp(layer?.strength ?? 1, 0, 1);
    if (!strength) return delta;
    const field = weights(layer);
    if (!field) return delta;
    const { points, rows } = field;
    displacement.fill(0);
    for (let j = 0; j < points.length; j++) {
      const row = headIndex(rows, j);
      const { field, active } = headIndex(points, j);
      for (const i of active) {
        const f = headIndex(field, i);
        for (let k = 0; k < 3; k++)
          displacement[3 * i + k] = headIndex(displacement, 3 * i + k) + f * headIndex(row, k);
      }
    }
    const v = new Vector3();
    const out = delta.slice();
    for (let i = 0; i < HEAD; i++) {
      const j = i * 3;
      if (
        !(
          headIndex(displacement, j) ||
          headIndex(displacement, j + 1) ||
          headIndex(displacement, j + 2)
        )
      )
        continue;
      v.fromArray(displacement, j);
      v.multiplyScalar((0.1 * strength) / Math.max(0.9, headIndex(db.mask, i))).applyMatrix3(
        inverse,
      );
      out[j + 3 * JOINTS] = headIndex(out, j + 3 * JOINTS) + v.x;
      out[j + 3 * JOINTS + 1] = headIndex(out, j + 3 * JOINTS + 1) + v.y;
      out[j + 3 * JOINTS + 2] = headIndex(out, j + 3 * JOINTS + 2) + v.z;
    }
    return out;
  }
  return Object.assign(apply, { offset });
}
