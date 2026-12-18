/**
 * Clean-room facial accessory fit: two Gauss-Newton steps per eye, each solved by a
 * diagonally preconditioned 20-step conjugate gradient over sparse residual rows.
 *
 * Coordinates are centimetres, matching raw DNA units.
 */
import { Quaternion, Vector3 } from "three";

import { requireDNA } from "./format.js";

export interface IEyeFitMeshParams {
  readonly offset: number;
  readonly regularity: number;
  readonly alignment: number;
  readonly contact: number;
  readonly tear: number;
}

export interface IEyeFitPart {
  readonly side: Uint32Array;
  readonly points: Float32Array;
  readonly weights: Float32Array;
  readonly match: Uint32Array;
  readonly tris: Uint32Array;
}

export interface IEyeFitTemplate {
  readonly faces0: Int32Array;
  readonly faces1: Int32Array;
  readonly eye0: Float32Array;
  readonly eye1: Float32Array;
  readonly shell: readonly [IEyeFitPart, IEyeFitPart];
  readonly edge: readonly [IEyeFitPart, IEyeFitPart];
  readonly meshes: Readonly<Record<number, { readonly eye: IEyeFitMeshParams }>>;
  readonly locks5: Uint32Array;
  readonly locks7: Uint32Array;
  readonly tear5: Uint32Array;
  readonly tear7: Uint32Array;
}

export type IEyePositionSet = Readonly<Record<number, Float32Array | undefined>>;

const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const vector = (n: number): Float64Array => new Float64Array(n);
const v = (p: ArrayLike<number>, i: number): Vector3 =>
  new Vector3(p[3 * i] as number, p[3 * i + 1] as number, p[3 * i + 2] as number);

function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += (a[i] as number) * (b[i] as number);
  return s;
}

function mean(p: ArrayLike<number>): Vector3 {
  const center = new Vector3();
  for (let i = 0; i < p.length; i += 3) {
    center.x += p[i] as number;
    center.y += p[i + 1] as number;
    center.z += p[i + 2] as number;
  }
  return center.multiplyScalar(3 / p.length);
}

interface ILaplacianMesh {
  readonly normals: Vector3[];
  readonly rows: Map<number, number>[] | null;
}

// Mixed Voronoi areas keep small, irregular triangles around the lid
// from dominating the constraint energy and the sampled normal.
function mesh(
  p: ArrayLike<number>,
  tris: ArrayLike<number>,
  needLaplacian = false,
): ILaplacianMesh {
  const count = p.length / 3;
  const normals = Array.from({ length: count }, () => new Vector3());
  const area = vector(count);
  const rows = needLaplacian
    ? Array.from({ length: count }, () => new Map<number, number>())
    : null;
  for (let i = 0; i < tris.length; i += 3) {
    const ids = [tris[i] as number, tris[i + 1] as number, tris[i + 2] as number];
    const x = ids.map((j) => v(p, j));
    const edge = x.map((a, k) => (x[(k + 1) % 3] as Vector3).clone().sub(a));
    const n = (edge[0] as Vector3).clone().cross(edge[1] as Vector3);
    const twice = n.length();
    if (twice < 1e-13) continue;
    n.multiplyScalar(1 / twice);
    const product = edge.map((a, k) => -a.dot(edge[(k + 2) % 3] as Vector3));
    const obtuse = product.findIndex((a) => a <= 0);
    for (let k = 0; k < 3; k += 1) {
      const id = ids[k] as number;
      const b = (k + 1) % 3;
      const c = (k + 2) % 3;
      const part =
        obtuse >= 0
          ? twice * (obtuse === k ? 0.25 : 0.125)
          : ((edge[k] as Vector3).lengthSq() * (product[c] as number) +
              (edge[c] as Vector3).lengthSq() * (product[b] as number)) /
            (8 * twice);
      area[id] = (area[id] as number) + part;
      (normals[id] as Vector3).addScaledVector(n, part);
      if (rows) {
        const L = (edge[k] as Vector3).length();
        const R = (edge[c] as Vector3).length();
        const cos = clamp((product[k] as number) / (L * R), -1 + 1e-12, 1);
        const half = Math.sqrt((1 - cos) / (1 + cos));
        const row = rows[id] as Map<number, number>;
        row.set(ids[b] as number, (row.get(ids[b] as number) || 0) + half / L);
        row.set(ids[c] as number, (row.get(ids[c] as number) || 0) + half / R);
      }
    }
  }
  for (const n of normals) n.normalize();
  if (rows) {
    for (let i = 0; i < count; i += 1) {
      const row = rows[i] as Map<number, number>;
      let sum = 0;
      for (const w of row.values()) sum += w;
      if (!sum || !area[i]) continue;
      const scale = 1 / Math.sqrt(area[i] as number);
      for (const [j, w] of row) row.set(j, (-scale * w) / sum);
      row.set(i, scale);
    }
  }
  return { normals, rows };
}

type IEyeCast = (
  point: Vector3,
) => { readonly normal: Vector3; readonly ray: Vector3; readonly distance: number } | null;

// Invert each triangle in the center-relative frame. The inverse applied to
// a ray gives its unnormalized barycentric weights. Their sum gives 1/range.
function radial(p: Float32Array, faces: Int32Array): IEyeCast {
  const center = mean(p);
  const { normals } = mesh(p, faces);
  const inv = vector(faces.length * 3);
  for (let i = 0; i < faces.length; i += 3) {
    const a = v(p, faces[i] as number).sub(center);
    const b = v(p, faces[i + 1] as number).sub(center);
    const c = v(p, faces[i + 2] as number).sub(center);
    const u = b.clone().cross(c);
    const det = u.dot(a);
    if (Math.abs(det) < 1e-13) continue;
    u.multiplyScalar(1 / det).toArray(inv, 3 * i);
    c.clone()
      .cross(a)
      .multiplyScalar(1 / det)
      .toArray(inv, 3 * i + 3);
    a.clone()
      .cross(b)
      .multiplyScalar(1 / det)
      .toArray(inv, 3 * i + 6);
  }
  return (point: Vector3) => {
    const ray = point.clone().sub(center);
    const length = ray.length();
    if (length < 1e-7) return null;
    ray.multiplyScalar(1 / length);
    const { x, y, z } = ray;
    let hit = -1;
    let far = 0;
    let u = 0;
    let v1 = 0;
    let w = 0;
    for (let k = 0; k < inv.length; k += 9) {
      const a = (inv[k] as number) * x + (inv[k + 1] as number) * y + (inv[k + 2] as number) * z;
      if (a < -1e-8) continue;
      const b =
        (inv[k + 3] as number) * x + (inv[k + 4] as number) * y + (inv[k + 5] as number) * z;
      if (b < -1e-8) continue;
      const c =
        (inv[k + 6] as number) * x + (inv[k + 7] as number) * y + (inv[k + 8] as number) * z;
      if (c < -1e-8 || a + b + c <= far) continue;
      hit = k / 3;
      u = a;
      v1 = b;
      w = c;
      far = a + b + c;
    }
    if (hit < 0) return null;
    const normal = (normals[faces[hit] as number] as Vector3).clone().multiplyScalar(u);
    normal
      .addScaledVector(normals[faces[hit + 1] as number] as Vector3, v1)
      .addScaledVector(normals[faces[hit + 2] as number] as Vector3, w)
      .normalize();
    return { normal, ray, distance: length - 1 / far };
  };
}

// Assemble sparse residual rows, then apply JᵀJ without a dense matrix.
// Each unknown set contains individual XYZ deltas and one 6-DoF rigid step.
function leastSquares(n: number) {
  const ids: number[] = [];
  const coefficients: number[] = [];
  const ends: number[] = [0];
  const rhs = vector(n);
  const diagonal = vector(n);
  const variable = (id: number, w: number): void => {
    if (w) {
      ids.push(id);
      coefficients.push(w);
    }
  };
  function residual(error: number): void {
    for (let i = ends[ends.length - 1] as number; i < ids.length; i += 1) {
      const w = coefficients[i] as number;
      const j = ids[i] as number;
      diagonal[j] = (diagonal[j] as number) + w * w;
      rhs[j] = (rhs[j] as number) - error * w;
    }
    ends.push(ids.length);
  }
  function solve(): Float64Array {
    const x = vector(n);
    const r = rhs.slice();
    const p = vector(n);
    const z = vector(n);
    const q = vector(n);
    const reg = 1e-5;
    for (let i = 0; i < n; i += 1) {
      const value = (r[i] as number) / ((diagonal[i] as number) + reg);
      z[i] = value;
      p[i] = value;
    }
    let rz = dot(r, z);
    const limit = Math.max(1e-21, rz * 1e-13);
    for (let pass = 0; pass < 20 && rz > limit; pass += 1) {
      for (let i = 0; i < n; i += 1) q[i] = reg * (p[i] as number);
      for (let row = 1; row < ends.length; row += 1) {
        const start = ends[row - 1] as number;
        const end = ends[row] as number;
        let s = 0;
        for (let i = start; i < end; i += 1)
          s += (coefficients[i] as number) * (p[ids[i] as number] as number);
        for (let i = start; i < end; i += 1) {
          const id = ids[i] as number;
          q[id] = (q[id] as number) + (coefficients[i] as number) * s;
        }
      }
      const alpha = rz / dot(p, q);
      for (let i = 0; i < n; i += 1) {
        x[i] = (x[i] as number) + alpha * (p[i] as number);
        r[i] = (r[i] as number) - alpha * (q[i] as number);
        z[i] = (r[i] as number) / ((diagonal[i] as number) + reg);
      }
      const next = dot(r, z);
      const beta = next / rz;
      for (let i = 0; i < n; i += 1) p[i] = (z[i] as number) + beta * (p[i] as number);
      rz = next;
    }
    return x;
  }
  return { variable, residual, solve };
}

const basis = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];

interface IEyeShape extends ILaplacianMesh {
  readonly rows: Map<number, number>[];
  readonly depth: Float64Array;
}

const cache = new WeakMap<Float32Array, IEyeShape>();

function optimize(
  template: IEyeFitTemplate,
  partIndex: 5 | 7,
  side: 0 | 1,
  target: Float32Array,
  cast: IEyeCast,
): void {
  const part = partIndex === 5 ? template.shell[side] : template.edge[side];
  const ids = part.side;
  const points = part.points;
  const weights = part.weights;
  const match = part.match;
  const params = (template.meshes[partIndex] as { readonly eye: IEyeFitMeshParams }).eye;
  requireDNA(
    points.length === ids.length * 3 && weights.length === ids.length && part.tris.length % 3 === 0,
    "Invalid eye fit part dimensions.",
  );
  const n = points.length;
  const curr = Float64Array.from(points);
  const offset = vector(n);
  let shape = cache.get(points);
  if (!shape) {
    const rest = radial(
      side === 0 ? template.eye0 : template.eye1,
      side === 0 ? template.faces0 : template.faces1,
    );
    const built = mesh(points, part.tris, true);
    const depth = vector(ids.length);
    for (let j = 0; j < ids.length; j += 1) {
      if (!weights[j]) continue;
      const sample = rest(v(points, j));
      requireDNA(sample !== null, "The archetype eyeball is not closed.");
      depth[j] = sample.distance + params.offset;
    }
    shape = { normals: built.normals, rows: built.rows as Map<number, number>[], depth };
    cache.set(points, shape);
  }
  for (let pass = 0; pass < 2; pass += 1) {
    const system = leastSquares(n + 6);
    const center = mean(curr);
    const add = (
      id: number,
      point: Vector3,
      normal: Vector3,
      error: number,
      weight: number,
    ): void => {
      const scale = Math.sqrt(weight);
      const r = point.clone().sub(center).cross(normal);
      for (let k = 0; k < 3; k += 1) {
        const value = scale * normal.getComponent(k);
        system.variable(id * 3 + k, value);
        system.variable(n + k, value);
        system.variable(n + 3 + k, scale * r.getComponent(k));
      }
      system.residual(scale * error);
    };
    for (const row of shape.rows) {
      for (let k = 0; k < 3; k += 1) {
        let error = 0;
        for (const [j, w] of row) {
          const value = w * Math.sqrt(params.regularity);
          system.variable(j * 3 + k, value);
          error += value * (offset[j * 3 + k] as number);
        }
        system.residual(error);
      }
    }
    for (const j of match) {
      const point = v(curr, j);
      for (let k = 0; k < 3; k += 1) {
        add(
          j,
          point,
          basis[k] as Vector3,
          (curr[3 * j + k] as number) - (target[3 * (ids[j] as number) + k] as number),
          params.alignment,
        );
      }
    }
    for (let j = 0; j < ids.length; j += 1) {
      if (!weights[j]) continue;
      const point = v(curr, j);
      const sample = cast(point);
      if (!sample) continue;
      const error = (sample.distance - (shape.depth[j] as number)) * sample.normal.dot(sample.ray);
      add(
        j,
        point,
        sample.normal,
        error,
        params.contact * (weights[j] as number) * (weights[j] as number),
      );
    }
    const step = system.solve();
    const d = new Vector3().fromArray(step, n);
    const axis = new Vector3().fromArray(step, n + 3);
    const angle = axis.length();
    const q = new Quaternion().setFromAxisAngle(axis.normalize(), angle);
    for (let j = 0; j < ids.length; j += 1) {
      const local = v(step, j);
      v(curr, j)
        .sub(center)
        .add(local)
        .applyQuaternion(q)
        .add(center)
        .add(d)
        .toArray(curr, 3 * j);
      v(offset, j)
        .add(local)
        .applyQuaternion(q)
        .toArray(offset, 3 * j);
    }
  }
  for (let j = 0; j < ids.length; j += 1) v(curr, j).toArray(target, 3 * (ids[j] as number));
}

function positionSet(p: IEyePositionSet, index: number): Float32Array {
  const positions = p[index];
  requireDNA(positions !== undefined, `Eye fit is missing mesh ${index}.`);
  return positions;
}

/**
 * Fit the eye shell (mesh 5) and tear line (mesh 7) to the two eyeball archetypes, keeping locked
 * vertices fixed and closing any remaining tear-corner gap.
 */
export function fitEyes(template: IEyeFitTemplate, p: IEyePositionSet): void {
  requireDNA(
    template.meshes[5] !== undefined && template.meshes[7] !== undefined,
    "Eye fit template is missing eye parameters.",
  );
  const casts: readonly [IEyeCast, IEyeCast] = [
    radial(positionSet(p, 4), template.faces0),
    radial(positionSet(p, 3), template.faces1),
  ];
  for (const partIndex of [5, 7] as const) {
    const original = positionSet(p, partIndex).slice();
    for (const side of [0, 1] as const) {
      optimize(template, partIndex, side, positionSet(p, partIndex), casts[side]);
    }
    const locks = partIndex === 5 ? template.locks5 : template.locks7;
    for (const id of locks) {
      v(original, id).toArray(positionSet(p, partIndex), 3 * id);
    }
  }
  const shell = positionSet(p, 5);
  const edge = positionSet(p, 7);
  const normals: Vector3[] = [];
  for (const side of [0, 1] as const) {
    const part = template.shell[side];
    const ids = part.side;
    const subset = vector(ids.length * 3);
    for (let i = 0; i < ids.length; i += 1) v(shell, ids[i] as number).toArray(subset, i * 3);
    const fitted = mesh(subset, part.tris).normals;
    for (let i = 0; i < ids.length; i += 1) normals[ids[i] as number] = fitted[i] as Vector3;
  }
  // Paired inner corners have independent, authored correction shares.
  for (let j = 0; j < template.tear5.length; j += 1) {
    const a = template.tear5[j] as number;
    const b = template.tear7[j] as number;
    const normal = normals[a];
    requireDNA(normal !== undefined, "Missing tear-line normal.");
    const x = v(shell, a);
    const y = v(edge, b);
    const gap = x.clone().sub(y).dot(normal);
    if (gap < 0) {
      const tear5 = (template.meshes[5] as { readonly eye: IEyeFitMeshParams }).eye.tear;
      const tear7 = (template.meshes[7] as { readonly eye: IEyeFitMeshParams }).eye.tear;
      x.addScaledVector(normal, -gap * tear5).toArray(shell, a * 3);
      y.addScaledVector(normal, gap * tear7).toArray(edge, b * 3);
    }
  }
}
