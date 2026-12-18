// Signed distance primitives in millimetres and a surface-nets mesher. The hand and foot are
// generated from these at load: welded, closed skin with no binary asset.

export type Vec = readonly [number, number, number];
export type Field = (x: number, y: number, z: number) => number;

export const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec, b: Vec): Vec => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const unit = (a: Vec): Vec => scale(a, 1 / Math.hypot(...a));
/** Rotate `v` about the unit axis `k` by `angle` radians (Rodrigues). */
export function rotate(v: Vec, k: Vec, angle: number): Vec {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}

/** Polynomial smooth minimum; `k` is the blend width in millimetres. */
export function smin(a: number, b: number, k: number) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Exact round cone between two centres with end radii `r1` and `r2` (Quilez). */
export function roundCone(p: Vec, a: Vec, b: Vec, r1: number, r2: number) {
  const bx = b[0] - a[0];
  const by = b[1] - a[1];
  const bz = b[2] - a[2];
  const l2 = bx * bx + by * by + bz * bz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const px = p[0] - a[0];
  const py = p[1] - a[1];
  const pz = p[2] - a[2];
  const y = px * bx + py * by + pz * bz;
  const z = y - l2;
  const wx = px * l2 - bx * y;
  const wy = py * l2 - by * y;
  const wz = pz * l2 - bz * y;
  const x2 = wx * wx + wy * wy + wz * wz;
  const y2 = y * y * l2;
  const z2 = z * z * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(z) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
  if (Math.sign(y) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
  return (Math.sqrt(x2 * a2 * il2) + y * rr) * il2 - r1;
}

/** Bound-preserving ellipsoid distance estimate (Quilez). */
export function ellipsoid(p: Vec, c: Vec, r: Vec) {
  const x = (p[0] - c[0]) / r[0];
  const y = (p[1] - c[1]) / r[1];
  const z = (p[2] - c[2]) / r[2];
  const k0 = Math.sqrt(x * x + y * y + z * z);
  const k1 = Math.sqrt((x * x) / (r[0] * r[0]) + (y * y) / (r[1] * r[1]) + (z * z) / (r[2] * r[2]));
  return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(r[0], r[1], r[2]);
}

/**
 * Surface nets over a box: one vertex per sign-changing cell, projected once onto the zero set,
 * and one quad per sign-changing grid edge. Blocks far from the surface skip fine evaluation.
 */
export function surfaceNets(field: Field, min: Vec, max: Vec, cell: number) {
  const n = [0, 1, 2].map((k) => Math.ceil(((max[k] as number) - (min[k] as number)) / cell) + 1);
  const [nx, ny, nz] = n as [number, number, number];
  const values = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const point = (i: number, j: number, k: number): Vec => [
    min[0] + i * cell,
    min[1] + j * cell,
    min[2] + k * cell,
  ];
  const block = 4;
  // Smooth unions only lower the field, so the outside bound is tight; inside needs slack.
  const outer = block * cell * 0.87 + 1.5;
  const inner = block * cell * 0.87 + 6;
  for (let bk = 0; bk < nz; bk += block)
    for (let bj = 0; bj < ny; bj += block)
      for (let bi = 0; bi < nx; bi += block) {
        const centre = point(bi + block / 2, bj + block / 2, bk + block / 2);
        const coarse = field(...centre);
        const far = coarse > outer || coarse < -inner;
        for (let k = bk; k < Math.min(bk + block, nz); k++)
          for (let j = bj; j < Math.min(bj + block, ny); j++)
            for (let i = bi; i < Math.min(bi + block, nx); i++)
              values[at(i, j, k)] = far ? coarse : field(...point(i, j, k));
      }

  const cells = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cellAt = (i: number, j: number, k: number) => i + (nx - 1) * (j + (ny - 1) * k);
  const positions: number[] = [];
  const corner = [0, 0, 0];
  const h = cell * 0.25;
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        let inside = 0;
        for (let c = 0; c < 8; c++)
          if ((values[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] as number) < 0) inside++;
        if (inside === 0 || inside === 8) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (let c = 0; c < 8; c++)
          for (const axis of [1, 2, 4]) {
            if (c & axis) continue;
            const a = values[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] as number;
            const o = c | axis;
            const b = values[at(i + (o & 1), j + ((o >> 1) & 1), k + (o >> 2))] as number;
            if (a < 0 === b < 0) continue;
            const t = a / (a - b);
            corner[0] = (c & 1) + (axis === 1 ? t : 0);
            corner[1] = ((c >> 1) & 1) + (axis === 2 ? t : 0);
            corner[2] = (c >> 2) + (axis === 4 ? t : 0);
            sx += corner[0];
            sy += corner[1];
            sz += corner[2];
            count++;
          }
        let p: Vec = point(i + sx / count, j + sy / count, k + sz / count);
        // One Newton step onto the analytic surface keeps fingertips round at coarse cells.
        const d = field(...p);
        const g: Vec = [
          field(p[0] + h, p[1], p[2]) - field(p[0] - h, p[1], p[2]),
          field(p[0], p[1] + h, p[2]) - field(p[0], p[1] - h, p[2]),
          field(p[0], p[1], p[2] + h) - field(p[0], p[1], p[2] - h),
        ];
        const g2 = dot(g, g) / (4 * h * h);
        if (g2 > 1e-6) {
          const step = scale(g, -d / (g2 * 2 * h));
          if (Math.hypot(...step) < cell) p = add(p, step);
        }
        cells[cellAt(i, j, k)] = positions.length / 3;
        positions.push(...p);
      }

  const triangles: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (Math.min(a, b, c, d) < 0) return;
    if (flip) triangles.push(a, c, b, a, d, c);
    else triangles.push(a, b, c, a, c, d);
  };
  for (let k = 0; k < nz - 1; k++)
    for (let j = 0; j < ny - 1; j++)
      for (let i = 0; i < nx - 1; i++) {
        const v = values[at(i, j, k)] as number;
        const inside = v < 0;
        if (j > 0 && k > 0 && inside !== (values[at(i + 1, j, k)] as number) < 0)
          quad(
            cells[cellAt(i, j - 1, k - 1)] as number,
            cells[cellAt(i, j, k - 1)] as number,
            cells[cellAt(i, j, k)] as number,
            cells[cellAt(i, j - 1, k)] as number,
            !inside,
          );
        if (i > 0 && k > 0 && inside !== (values[at(i, j + 1, k)] as number) < 0)
          quad(
            cells[cellAt(i - 1, j, k - 1)] as number,
            cells[cellAt(i - 1, j, k)] as number,
            cells[cellAt(i, j, k)] as number,
            cells[cellAt(i, j, k - 1)] as number,
            !inside,
          );
        if (i > 0 && j > 0 && inside !== (values[at(i, j, k + 1)] as number) < 0)
          quad(
            cells[cellAt(i - 1, j - 1, k)] as number,
            cells[cellAt(i, j - 1, k)] as number,
            cells[cellAt(i, j, k)] as number,
            cells[cellAt(i - 1, j, k)] as number,
            !inside,
          );
      }
  return { positions: Float32Array.from(positions), triangles: Uint32Array.from(triangles) };
}

/** A sphere that bounds a chain of round cones, for skipping far evaluations. */
export function bounds(joints: readonly Vec[], radii: readonly number[]) {
  const centre = scale(joints.reduce(add, [0, 0, 0] as Vec), 1 / joints.length);
  const radius = Math.max(
    ...joints.map((j, i) => Math.hypot(...sub(j, centre)) + (radii[i] as number)),
  );
  return { centre, radius };
}

/** Distance from `p` to a bounding sphere's surface; negative inside. */
export const outside = (p: Vec, b: ReturnType<typeof bounds>) => {
  const x = p[0] - b.centre[0];
  const y = p[1] - b.centre[1];
  const z = p[2] - b.centre[2];
  return Math.sqrt(x * x + y * y + z * z) - b.radius;
};
