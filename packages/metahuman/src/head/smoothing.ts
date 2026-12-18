import type { IFaceArchive } from "./archive.js";
import { headIndex, headValue } from "./indexed.js";
interface IRow {
  id: number;
  mask: number;
  forehead?: boolean;
  chin?: number;
}
export interface IHeadSmoothing {
  readonly cheeks?: number;
  readonly chin?: number;
  readonly forehead?: number;
  readonly paint?: Readonly<Record<number, number>>;
}
import { Matrix3, Vector3 } from "three";
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
import { HEAD, JOINTS } from "./archive.js";

export const smoothRegions = ["cheeks", "chin", "forehead"] as const;
const origin = 3 * JOINTS;
const percent = (v: unknown) => clamp(Number(v) || 0, 0, 100);

// Template coordinates keep the brush attached to the same skin across
// identity edits. Leave the lip border, eyes, nose, ears and neck alone.
export function smoothZone(anchor: Float32Array, i: number) {
  const j = 3 * i;
  const x = Math.abs(headIndex(anchor, j)) * 1000;
  const y = headIndex(anchor, j + 1) * 1000 - 1600;
  const z = headIndex(anchor, j + 2) * 1000;
  const forehead = smooth(29, 49, y) * smooth(113, 80, y) * smooth(65, 42, x) * smooth(60, 88, z);
  if (forehead) return { mask: forehead, forehead: true };
  const cheek = smooth(20, 32, x) * smooth(65, 53, x) * smooth(-7, -22, y) * smooth(-110, -93, y);
  const chin = smooth(-78, -89, y) * smooth(-111, -101, y) * smooth(46, 34, x);
  const mouth = ((x / 31) ** 4 + ((y + 63) / 18) ** 4) ** 0.25;
  const mask = Math.max(cheek, chin) * smooth(52, 78, z) * smooth(0.99, 1.25, mouth);
  if (mask) return { mask, chin: smooth(40, 21, x) * smooth(-65, -82, y) };
}

// Solve the symmetric normal equations for the height at the patch
// centre. Pivoting and a small ridge keep sparse neighbourhoods stable.
function intercept(a: Float64Array) {
  for (let i = 0; i < 6; i++) {
    const row = i * 7;
    a[row + i] = headIndex(a, row + i) + 1e-8;
    for (let k = 0; k < i; k++) a[row + k] = headIndex(a, 7 * k + i);
  }
  for (let k = 0; k < 6; k++) {
    let pivot = k;
    for (let i = k + 1; i < 6; i++)
      if (Math.abs(headIndex(a, i * 7 + k)) > Math.abs(headIndex(a, pivot * 7 + k))) pivot = i;
    if (pivot !== k)
      for (let j = k; j < 7; j++) {
        const tmp = headIndex(a, 7 * k + j);
        a[7 * k + j] = headIndex(a, 7 * pivot + j);
        a[7 * pivot + j] = tmp;
      }
    for (let i = k + 1; i < 6; i++) {
      const f = headIndex(a, i * 7 + k) / headIndex(a, k * 7 + k);
      for (let j = k + 1; j < 7; j++)
        a[i * 7 + j] = headIndex(a, i * 7 + j) - f * headIndex(a, k * 7 + j);
    }
  }
  for (let k = 5; k >= 0; k--) {
    for (let j = k + 1; j < 6; j++)
      a[k * 7 + 6] = headIndex(a, k * 7 + 6) - headIndex(a, k * 7 + j) * headIndex(a, j * 7 + 6);
    a[k * 7 + 6] = headIndex(a, k * 7 + 6) / headIndex(a, k * 7 + k);
  }
  return headIndex(a, 6);
}

function surface(p: Float64Array, triangles: Uint32Array) {
  const n = new Float64Array(p.length);
  const area = new Float64Array(HEAD);
  for (let f = 0; f < triangles.length; f += 3) {
    const i = 3 * headIndex(triangles, f);
    const j = 3 * headIndex(triangles, f + 1);
    const k = 3 * headIndex(triangles, f + 2);
    if (Math.max(i, j, k) >= p.length) continue;
    const x = headIndex(p, j) - headIndex(p, i);
    const y = headIndex(p, j + 1) - headIndex(p, i + 1);
    const z = headIndex(p, j + 2) - headIndex(p, i + 2);
    const u = headIndex(p, k) - headIndex(p, i);
    const v = headIndex(p, k + 1) - headIndex(p, i + 1);
    const w = headIndex(p, k + 2) - headIndex(p, i + 2);
    const a = y * w - z * v;
    const b = z * u - x * w;
    const c = x * v - y * u;
    const size = Math.sqrt(a * a + b * b + c * c);
    for (let h = f; h < f + 3; h++) {
      const id = headIndex(triangles, h);
      const t = 3 * id;
      area[id] = headIndex(area, id) + size;
      n[t] = headIndex(n, t) + a;
      n[t + 1] = headIndex(n, t + 1) + b;
      n[t + 2] = headIndex(n, t + 2) + c;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const length = Math.hypot(headIndex(n, i), headIndex(n, i + 1), headIndex(n, i + 2)) || 1;
    n[i] = headIndex(n, i) / length;
    n[i + 1] = headIndex(n, i + 1) / length;
    n[i + 2] = headIndex(n, i + 2) / length;
  }
  return { n, area };
}

// Moving least squares in the local tangent frame. A quadratic follows
// broad curvature without the shrinkage of averaging vertex positions.
function pass(p: Float64Array, triangles: Uint32Array, rows: readonly IRow[], sigma: number) {
  const { n, area } = surface(p, triangles);
  const out = p.slice();
  const a = new Float64Array(42);
  const radius = 2.9 * sigma;
  const buckets = new Map<number, number[]>();
  const cell = (j: number) =>
    Math.floor(headIndex(p, j) / radius) +
    256 * Math.floor(headIndex(p, j + 1) / radius) +
    65536 * Math.floor(headIndex(p, j + 2) / radius);
  for (let j = 0; j < p.length; j += 3) {
    const key = cell(j);
    if (!buckets.has(key)) buckets.set(key, []);
    headValue(buckets.get(key)).push(j);
  }
  const offsets = [];
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++)
      for (let k = -1; k <= 1; k++) offsets.push(i + 256 * j + 65536 * k);
  for (const row of rows) {
    const i = 3 * row.id;
    const nx = headIndex(n, i);
    const ny = headIndex(n, i + 1);
    const nz = headIndex(n, i + 2);
    const mask = row.mask * smooth(0.04, 0.38, nz);
    if (!mask) continue;
    const inv = 1 / Math.hypot(nx, nz);
    const ux = -nz * inv;
    const uz = nx * inv;
    const key = cell(i);
    a.fill(0);
    for (const offset of offsets) {
      const bucket = buckets.get(key + offset);
      if (!bucket) continue;
      for (const j of bucket) {
        const x = headIndex(p, j) - headIndex(p, i);
        const y = headIndex(p, j + 1) - headIndex(p, i + 1);
        const z = headIndex(p, j + 2) - headIndex(p, i + 2);
        const r2 = x * x + y * y + z * z;
        if (r2 > radius * radius) continue;
        const alignment =
          nx * headIndex(n, j) + ny * headIndex(n, j + 1) + nz * headIndex(n, j + 2);
        if (alignment <= 0.35) continue;
        const w =
          headIndex(area, j / 3) *
          Math.exp((-0.5 * r2) / (sigma * sigma)) *
          smooth(0.35, 0.8, alignment);
        const u = (ux * x + uz * z) / sigma;
        const v = (ny * uz * x + (nz * ux - nx * uz) * y - ny * ux * z) / sigma;
        // Upper triangle of the weighted normal matrix for
        // [1, u, v, u², uv, v² | height]. This loop visits millions of
        // neighbours per fit. Keep the products in registers.
        const uu = u * u;
        const uv = u * v;
        const vv = v * v;
        const h = nx * x + ny * y + nz * z;
        const wu = w * u;
        const wv = w * v;
        const wuu = w * uu;
        const wuv = w * uv;
        const wvv = w * vv;
        a[0] = headIndex(a, 0) + w;
        a[1] = headIndex(a, 1) + wu;
        a[2] = headIndex(a, 2) + wv;
        a[3] = headIndex(a, 3) + wuu;
        a[4] = headIndex(a, 4) + wuv;
        a[5] = headIndex(a, 5) + wvv;
        a[6] = headIndex(a, 6) + w * h;
        a[8] = headIndex(a, 8) + wu * u;
        a[9] = headIndex(a, 9) + wu * v;
        a[10] = headIndex(a, 10) + wu * uu;
        a[11] = headIndex(a, 11) + wu * uv;
        a[12] = headIndex(a, 12) + wu * vv;
        a[13] = headIndex(a, 13) + wu * h;
        a[16] = headIndex(a, 16) + wv * v;
        a[17] = headIndex(a, 17) + wv * uu;
        a[18] = headIndex(a, 18) + wv * uv;
        a[19] = headIndex(a, 19) + wv * vv;
        a[20] = headIndex(a, 20) + wv * h;
        a[24] = headIndex(a, 24) + wuu * uu;
        a[25] = headIndex(a, 25) + wuu * uv;
        a[26] = headIndex(a, 26) + wuu * vv;
        a[27] = headIndex(a, 27) + wuu * h;
        a[32] = headIndex(a, 32) + wuv * uv;
        a[33] = headIndex(a, 33) + wuv * vv;
        a[34] = headIndex(a, 34) + wuv * h;
        a[40] = headIndex(a, 40) + wvv * vv;
        a[41] = headIndex(a, 41) + wvv * h;
      }
    }
    const d = mask * 0.65 * Math.tanh(intercept(a) / 0.65);
    out[i] = headIndex(out, i) + d * nx;
    out[i + 1] = headIndex(out, i + 1) + d * ny;
    out[i + 2] = headIndex(out, i + 2) + d * nz;
  }
  return out;
}

function regionalStrength(layer: IHeadSmoothing, { forehead, chin = 0 }: IRow) {
  return forehead
    ? percent(layer.forehead)
    : percent(layer.cheeks) * (1 - chin) + percent(layer.chin) * chin;
}

export function smoothingLayer(db: IFaceArchive, anchor: Float32Array, triangles: Uint32Array) {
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
  const rows: IRow[] = [];
  for (let i = 0; i < HEAD; i++) {
    if (headIndex(db.mask, i) < 0.9) continue;
    const zone = smoothZone(anchor, i);
    if (zone) rows.push({ id: i, ...zone });
  }
  // Cache the three radii against the unfiltered identity. Expressions,
  // painted weights and slider drags only need the inexpensive blend.
  let source: Float32Array | undefined;
  let levels: Float64Array[] = [];
  function prepare(delta: Float32Array) {
    let p = new Float64Array(3 * HEAD);
    for (let i = 0; i < p.length; i += 3) {
      const j = i + origin;
      const k = headIndex(db.mask, i / 3) * 10;
      for (let c = 0; c < 3; c++) {
        const a = c * 4;
        p[i + c] =
          1000 * headIndex(anchor, i + c) +
          k *
            (headIndex(m, a) * headIndex(delta, j) +
              headIndex(m, a + 1) * headIndex(delta, j + 1) +
              headIndex(m, a + 2) * headIndex(delta, j + 2));
      }
    }
    const buffers = [p];
    for (const radius of [5.2, 7.5, 9]) {
      p = pass(p, triangles, rows, radius);
      buffers.push(p);
    }
    source = delta;
    levels = buffers;
  }
  return (delta: Float32Array, layer: IHeadSmoothing | undefined, pins: ReadonlySet<number>) => {
    if (!layer || (!smoothRegions.some((k) => percent(layer[k])) && !layer.paint)) return delta;
    // During a shape drag transport the settled local offsets on the new
    // surface. Keep this gesture's field even if another view is evaluated.
    // A committed fit always derives its own levels from the final shape.
    if (delta !== source) prepare(delta);
    const field = levels;
    const out = delta.slice();
    const v = new Vector3();
    for (const row of rows) {
      const { id } = row;
      if (pins.has(id)) continue;
      const base = regionalStrength(layer, row);
      const t = percent(base + (Number(layer.paint?.[id]) || 0)) * 0.03;
      if (!t) continue;
      const i = 3 * id;
      const l = Math.min(2, Math.floor(t));
      const a = headIndex(field, l);
      const b = headIndex(field, l + 1);
      const offset = (j: number) =>
        headIndex(a, j) +
        (headIndex(b, j) - headIndex(a, j)) * (t - l) -
        headIndex(headIndex(field, 0), j);
      v.set(offset(i), offset(i + 1), offset(i + 2))
        .multiplyScalar(0.1 / headIndex(db.mask, id))
        .applyMatrix3(inverse);
      out[origin + i] = headIndex(out, origin + i) + v.x;
      out[origin + i + 1] = headIndex(out, origin + i + 1) + v.y;
      out[origin + i + 2] = headIndex(out, origin + i + 2) + v.z;
    }
    return out;
  };
}
