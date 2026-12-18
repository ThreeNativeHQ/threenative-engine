import { normals, smooth, topology } from "../../dna/mesh.js";
import type { IBodyTopology } from "../archive.js";
interface ITangentRow {
  i: number;
  shoulder: number;
  chest: number;
  lower: number;
  idx: number[];
  weights: number[];
}

// Fit a tangent plane by weighting nearby vertices in the undeformed mesh.
// Keep the tangent coordinates fixed while relaxing changes in curvature.
const cache = new WeakMap<IBodyTopology, ITangentRow[]>();
function tangentWeights(data: IBodyTopology) {
  const a = data.neutral;
  const { offsets, neighbors } = topology(data.vertexCount, data.triangles);
  const n = normals(a, data.triangles);
  const rows: ITangentRow[] = [];
  for (let i = 0; i < a.length; i += 3) {
    const x = Math.abs(a[i] as number);
    const y = a[i + 1] as number;
    const z = a[i + 2] as number;
    if (x > 0.265 || y < 0.64 || y > 1.49) continue;
    const chest =
      smooth(0.019, 0.093, z) *
      smooth(0.181, 0.139, x) *
      smooth(1.095, 1.193, y) *
      smooth(1.45, 1.359, y);
    const lower =
      smooth(0.64, 0.79, y) *
      smooth(1.24, 1.04, y) *
      smooth(0.211, 0.173, x) *
      smooth(0.011, 0.073, Math.max(x, (y - 0.91) * 0.73));
    const shoulder =
      smooth(1.245, 1.35, y) *
      smooth(1.49, 1.42, y) *
      smooth(0.028, 0.092, x) *
      smooth(0.265, 0.207, x);
    if (!chest && !lower && !shoulder) continue;
    const v = i / 3;
    const idx: number[] = [];
    const raw: number[] = [];
    let total = 0;
    // Mean value coordinates balance irregular triangle sizes.
    const contributions = new Map<number, number>();
    for (let j = offsets[v] as number; j < (offsets[v + 1] as number); j += 2) {
      const j0 = (neighbors[j] as number) * 3;
      const j1 = (neighbors[j + 1] as number) * 3;
      function tangent(k: number): [number, number, number] {
        const dx = (a[k] as number) - (a[i] as number);
        const dy = (a[k + 1] as number) - y;
        const dz = (a[k + 2] as number) - z;
        const d = (n[i] as number) * dx + (n[i + 1] as number) * dy + (n[i + 2] as number) * dz;
        return [
          dx - (n[i] as number) * d,
          dy - (n[i + 1] as number) * d,
          dz - (n[i + 2] as number) * d,
        ];
      }
      const u = tangent(j0);
      const w = tangent(j1);
      const l = Math.hypot(...u);
      const r = Math.hypot(...w);
      if (Math.min(l, r) < 0.0001) continue;
      const cosine = Math.max(
        -0.95,
        Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (l * r)),
      );
      const t = Math.sqrt((1 - cosine) / (1 + cosine));
      contributions.set(j0, (contributions.get(j0) || 0) + t / l);
      contributions.set(j1, (contributions.get(j1) || 0) + t / r);
    }
    for (const [j, w] of contributions) {
      idx.push(j);
      raw.push(w);
      total += w;
    }
    if (total) rows.push({ i, shoulder, chest, lower, idx, weights: raw.map((w) => w / total) });
  }
  cache.set(data, rows);
  return rows;
}
export function fairTorso(
  data: IBodyTopology,
  p: Float32Array,
  bust: number,
  hip: number,
  cap: number,
) {
  if (!bust && !hip && !cap) return;
  const rows = cache.get(data) || tangentWeights(data);
  const source = p.slice();
  for (let k = 0; k < 13; k++) {
    source.set(p);
    for (const { i, shoulder, chest, lower, idx, weights } of rows) {
      const amount = Math.max(chest * bust + lower * hip, shoulder * cap);
      if (!amount) continue;
      for (let axis = 0; axis < 3; axis++) {
        let mean = 0;
        for (let j = 0; j < idx.length; j++)
          mean += (weights[j] as number) * (source[(idx[j] as number) + axis] as number);
        (p[i + axis] as number) += (mean - (source[i + axis] as number)) * amount * 0.65;
      }
    }
  }
}
