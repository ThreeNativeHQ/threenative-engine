import type { IContactField, IContactSurface } from "./types.js";

// A signed narrow band in portrait space. Rasterize the outermost front
// and back of the dressed torso, including open knits and collar seams.
// The same bytes drive the CPU constraints and the follower shader.
const { min, max, floor, ceil, abs, sqrt } = Math;
export const cell = 0.006;
export const origin = [-0.24, 0.96, -0.222] as const;
export const size = [81, 97, 89] as const;
const [W, H, D] = size;
const plane = W * H;
const unit = 0.0005;

export interface IMatrix4Like {
  elements: ArrayLike<number>;
}

export function contactField(
  surfaces: readonly IContactSurface[],
  inverse?: IMatrix4Like,
): IContactField {
  const near = new Float32Array(plane).fill(Number.POSITIVE_INFINITY);
  const far = new Float32Array(plane).fill(Number.NEGATIVE_INFINITY);
  for (const { positions: p, index, anchor } of surfaces) {
    const v = new Float32Array(p.length);
    const e = inverse?.elements;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i] ?? 0;
      const y = p[i + 1] ?? 0;
      const z = p[i + 2] ?? 0;
      for (let d = 0; d < 3; d += 1) {
        v[i + d] =
          ((e
            ? x * (e[d] as number) +
              y * (e[d + 4] as number) +
              z * (e[d + 8] as number) +
              (e[12 + d] as number)
            : (p[i + d] ?? 0)) -
            (origin[d] ?? 0)) /
          cell;
      }
    }
    // Retain ridges narrower than a grid cell (knitted collars, seams).
    for (let i = 0; i < v.length; i += 3) {
      if (anchor && (anchor[i + 1] ?? 0) > 1.49) continue;
      const x = Math.round(v[i] ?? 0);
      const y = Math.round(v[i + 1] ?? 0);
      const k = x + y * W;
      if (x < 0 || x >= W || y < 0 || y >= H) continue;
      near[k] = min(near[k] ?? 0, v[i + 2] ?? 0);
      far[k] = max(far[k] ?? 0, v[i + 2] ?? 0);
    }
    for (let i = 0; i < index.length; i += 3) {
      const a = 3 * (index[i] as number);
      const b = 3 * (index[i + 1] as number);
      const c = 3 * (index[i + 2] as number);
      if (anchor && min(anchor[a + 1] ?? 0, anchor[b + 1] ?? 0, anchor[c + 1] ?? 0) > 1.49)
        continue;
      const x = v[a] ?? 0;
      const y = v[a + 1] ?? 0;
      const z = v[a + 2] ?? 0;
      const j0 = max(0, ceil(min(y, v[b + 1] ?? 0, v[c + 1] ?? 0)));
      const j1 = min(H - 1, floor(max(y, v[b + 1] ?? 0, v[c + 1] ?? 0)));
      if (j1 < j0) continue;
      const k0 = max(0, ceil(min(x, v[b] ?? 0, v[c] ?? 0)));
      const k1 = min(W - 1, floor(max(x, v[b] ?? 0, v[c] ?? 0)));
      if (k1 < k0) continue;
      const dx = (v[b] ?? 0) - x;
      const dy = (v[b + 1] ?? 0) - y;
      const ex = (v[c] ?? 0) - x;
      const ey = (v[c + 1] ?? 0) - y;
      const det = dx * ey - ex * dy;
      if (abs(det) < 1e-10) continue;
      for (let j = j0; j <= j1; j += 1) {
        for (let k = k0; k <= k1; k += 1) {
          const u = ((k - x) * ey - (j - y) * ex) / det;
          const t = (dx * (j - y) - dy * (k - x)) / det;
          if (u < 0 || t < 0 || u + t > 1) continue;
          const r = z + u * ((v[b + 2] ?? 0) - z) + t * ((v[c + 2] ?? 0) - z);
          const id = j * W + k;
          near[id] = min(near[id] ?? 0, r);
          far[id] = max(far[id] ?? 0, r);
        }
      }
    }
  }
  // Start with exact signed distances along Z. Propagate both sides of
  // the interface along Y and X. Smooth the taxicab distance at corners.
  const raw = new Float32Array(plane * D);
  const data = new Uint8Array(raw.length);
  for (let k = 0, i = 0; k < D; k += 1) {
    for (let j = 0; j < plane; j += 1, i += 1)
      raw[i] = max(-10, min(10, max((near[j] ?? 0) - k, k - (far[j] ?? 0))));
  }
  function extend(i: number, j: number): void {
    const d = raw[i] ?? 0;
    const n = raw[j] ?? 0;
    raw[i] = d < 0 ? max(d, min(-0.5, n - 1)) : min(d, max(0.5, n + 1));
  }
  for (let k = 0; k < D; k += 1) {
    const start = k * plane;
    const end = start + plane;
    for (let i = start + W; i < end; i += 1) extend(i, i - W);
    for (let i = end - W - 1; i >= start; i -= 1) extend(i, i + W);
    for (let j = start; j < end; j += W) {
      for (let i = j + 1; i < j + W; i += 1) extend(i, i - 1);
      for (let i = j + W - 2; i >= j; i -= 1) extend(i, i + 1);
    }
  }
  data.fill(248);
  for (let i = plane + W + 1; i < raw.length - plane - W - 1; i += 1) {
    const d =
      ((raw[i] ?? 0) * 6 +
        (raw[i - 1] ?? 0) +
        (raw[i + 1] ?? 0) +
        (raw[i - W] ?? 0) +
        (raw[i + W] ?? 0) +
        (raw[i - plane] ?? 0) +
        (raw[i + plane] ?? 0)) /
      12;
    data[i] = Math.round(128 + (d * cell) / unit);
  }
  return fromContact(data);
}

export function fromContact(data: Uint8Array): IContactField {
  if (data.length !== W * H * D) throw new Error("Invalid fitted contact dimensions");
  function gap(x: number, y: number, z: number): number {
    if (y > 1.53) return 0.06;
    const a = (x - origin[0]) / cell;
    const b = (y - origin[1]) / cell;
    const c = (z - origin[2]) / cell;
    if (a < 1 || a >= W - 2 || b < 1 || b >= H - 2 || c < 1 || c >= D - 2) return 0.06;
    const i = floor(a);
    const j = floor(b);
    const k = floor(c);
    const u = a - i;
    const v = b - j;
    const w = c - k;
    const l = i + j * W + k * plane;
    const r = l + plane;
    return (
      unit *
      ((1 - w) *
        ((1 - v) * ((1 - u) * (data[l] ?? 0) + u * (data[l + 1] ?? 0)) +
          v * ((1 - u) * (data[l + W] ?? 0) + u * (data[l + W + 1] ?? 0))) +
        w *
          ((1 - v) * ((1 - u) * (data[r] ?? 0) + u * (data[r + 1] ?? 0)) +
            v * ((1 - u) * (data[r + W] ?? 0) + u * (data[r + W + 1] ?? 0))) -
        128)
    );
  }
  function project(p: Float32Array, i: number, margin = 0.006, h = 0.004): boolean {
    let moved = false;
    for (let pass = 0; pass < 4; pass += 1) {
      const x = p[i] ?? 0;
      const y = p[i + 1] ?? 0;
      const z = p[i + 2] ?? 0;
      const d = gap(x, y, z);
      if (d >= margin - 0.0001) break;
      const dx = gap(x + h, y, z) - gap(x - h, y, z);
      const dy = gap(x, y + h, z) - gap(x, y - h, z);
      const dz = gap(x, y, z + h) - gap(x, y, z - h);
      const norm = sqrt(dx * dx + dy * dy + dz * dz);
      if (norm < 1e-7) {
        p[i + 1] = (p[i + 1] ?? 0) + 0.012;
        moved = true;
        continue;
      }
      const scale = min(0.022, (margin - d) * min(1.4, (2 * h) / norm)) / norm;
      p[i] = (p[i] ?? 0) + dx * scale;
      p[i + 1] = (p[i + 1] ?? 0) + dy * scale;
      p[i + 2] = (p[i + 2] ?? 0) + dz * scale;
      moved = true;
    }
    return moved;
  }
  return { data, gap, project };
}

export interface IMeshLike {
  isMesh?: boolean;
  geometry?: {
    index?: { array: ArrayLike<number> } | null;
    attributes?: { position?: { array: Float32Array } };
  };
}

export function garmentSurfaces(group: {
  traverseVisible(callback: (object: IMeshLike) => void): void;
}): { positions: Float32Array; index: ArrayLike<number> }[] {
  const layers: { positions: Float32Array; index: ArrayLike<number> }[] = [];
  group.traverseVisible((o) => {
    const g = o.geometry;
    if (o.isMesh && g?.index && g.attributes?.position)
      layers.push({ positions: g.attributes.position.array, index: g.index.array });
  });
  return layers;
}
