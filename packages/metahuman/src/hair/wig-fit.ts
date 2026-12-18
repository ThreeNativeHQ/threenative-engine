import { extent, hairline, inferUp } from "./math.js";
import type { IWigFit } from "./types.js";

const { min, max, round, abs, sqrt } = Math;

export interface IWigMesh {
  positions: Float32Array;
  indices: Int32Array | Uint32Array | ArrayLike<number>;
}

// Sample a head in units of 100 mm. Treat the face as clear space.
function template(): [number[], number[]] {
  const scalp: number[] = [];
  const open: number[] = [];
  const goldenAngle = Math.PI * (3 - sqrt(5));
  for (let j = 0; j < 96; j += 1) {
    const a = goldenAngle * j;
    const y = (j + 0.5) / 48 - 1;
    const r = sqrt(1 - y * y);
    const x = r * Math.sin(a);
    const z = r * Math.cos(a);
    if (Math.asin(y) > hairline(Math.atan2(x, z), false)) scalp.push(0.85 * x, 1.11 * y, 1.05 * z);
    else if (z > 0.5 || y < -0.75) open.push(0.85 * x, 1.25 * y, 1.05 * z);
  }
  return [scalp, open];
}
const [cap, face] = template();

interface IDistanceField {
  w: number;
  h: number;
  l: number;
  sample(x: number, y: number, z: number): number;
}

// Use a fixed grid so centimetres, metres and translated assets agree.
function distanceField(
  { positions, indices }: IWigMesh,
  width: number,
): IDistanceField | undefined {
  const plane = width * width;
  if (!indices.length || indices.length > 600000 || positions.length > 1800000) return undefined;
  const lo = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
  const hi = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
  for (let i = 0; i < positions.length; i += 3) {
    for (let d = 0; d < 3; d += 1) {
      const value = positions[i + d] ?? 0;
      lo[d] = min(lo[d] ?? 0, value);
      hi[d] = max(hi[d] ?? 0, value);
    }
  }
  const span = hi.map((x, d) => x - (lo[d] ?? 0));
  const scale = (width - 3) / max(...span);
  if (!Number.isFinite(scale) || min(...span) * scale < 6) return undefined;
  const [w, h, l] = span.map((x) => x * scale) as [number, number, number];
  const grid = new Float32Array(width ** 3).fill(1e5);
  const origin = [w, h, l].map((v) => 0.5 * (width - 1 - v));
  const verts = new Float32Array(positions.length);
  for (let i = 0; i < verts.length; i += 1)
    verts[i] = ((positions[i] ?? 0) - (lo[i % 3] ?? 0)) * scale + (origin[i % 3] ?? 0);
  // Mark the surface, subdividing only large triangles.
  let budget = 3000000;
  for (let j = 0; j < indices.length; j += 3) {
    const a = (indices[j] as number) * 3;
    const b = (indices[j + 1] as number) * 3;
    const c = (indices[j + 2] as number) * 3;
    const x = verts[a] ?? 0;
    const y = verts[a + 1] ?? 0;
    const z = verts[a + 2] ?? 0;
    const dx = (verts[b] ?? 0) - x;
    const dy = (verts[b + 1] ?? 0) - y;
    const dz = (verts[b + 2] ?? 0) - z;
    const ex = (verts[c] ?? 0) - x;
    const ey = (verts[c + 1] ?? 0) - y;
    const ez = (verts[c + 2] ?? 0) - z;
    const n = max(1, Math.ceil(max(abs(dx), abs(dy), abs(dz), abs(ex), abs(ey), abs(ez))));
    budget -= ((n + 1) * (n + 2)) / 2;
    if (budget < 0 || !Number.isFinite(n)) return undefined;
    for (let u = 0; u <= n; u += 1) {
      for (let v = 0; v <= n - u; v += 1) {
        const k =
          round(x + (u * dx + v * ex) / n) +
          width * round(y + (u * dy + v * ey) / n) +
          plane * round(z + (u * dz + v * ez) / n);
        grid[k] = 0;
      }
    }
  }

  // Lower envelope of 1D parabolas, once along each axis.
  // Exact squared Euclidean distance transform of occupied cells.
  const ids = new Int16Array(width);
  const cost = new Float32Array(width);
  const start = new Float32Array(width);
  for (const step of [1, width, plane]) {
    for (let i = 0; i < grid.length; i += width * step) {
      for (let b = i; b < i + step; b += 1) {
        let n = -1;
        for (let x = 0; x < width; x += 1) {
          const f = grid[b + x * step] ?? 0;
          if (f > 1e4) continue;
          let s = 0;
          while (n >= 0) {
            const a = ids[n] ?? 0;
            s = 0.5 * (x + a + (f - (cost[n] ?? 0)) / (x - a));
            if (s > (start[n] ?? 0)) break;
            n -= 1;
          }
          n += 1;
          ids[n] = x;
          cost[n] = f;
          start[n] = n ? s : Number.NEGATIVE_INFINITY;
        }
        if (n < 0) continue;
        for (let x = 0, k = 0; x < width; x += 1) {
          while (k < n && (start[k + 1] ?? 0) < x) k += 1;
          grid[b + x * step] = (cost[k] ?? 0) + (x - (ids[k] ?? 0)) ** 2;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i += 1) grid[i] = sqrt(grid[i] ?? 0);
  return { w, h, l, sample };

  function sample(x: number, y: number, z: number): number {
    const a = round(x + (origin[0] ?? 0));
    const b = round(y + (origin[1] ?? 0));
    const c = round(z + (origin[2] ?? 0));
    if (a < 0 || a > width - 1 || b < 0 || b > width - 1 || c < 0 || c > width - 1)
      return Number.POSITIVE_INFINITY;
    return grid[a + b * width + c * plane] ?? 0;
  }
}

// A keyed bust uses the visible mannequin instead. Only estimate a head
// from the hollow space when importing a hair-only GLB or OBJ.
function estimate(data: IWigMesh, width: number): IWigFit | undefined {
  const field = distanceField(data, width);
  if (!field) return undefined;
  const { w, h, l, sample } = field;
  // Cardinal views differ between authoring tools. Search the same grid
  // in each, then refine the best head position and radius in that view.
  interface ICandidate {
    score: number;
    x: number;
    y: number;
    z: number;
    r: number;
    blocked: number;
    hits: number;
    fit: IWigFit;
  }
  const choices: ICandidate[] = [];
  for (const yaw of [0, -90, 90, 180]) {
    const c = round(Math.cos((yaw * Math.PI) / 180));
    const s = round(Math.sin((yaw * Math.PI) / 180));
    const rotate = (p: number[]): number[] =>
      p.map((v, i) =>
        i % 3 === 1
          ? v
          : i % 3 === 0
            ? c * v - s * (p[i + 2] as number)
            : c * v + s * (p[i - 2] as number),
      );
    const crown = rotate(cap);
    const clear = rotate(face);
    const across = s ? l : w;
    let best: {
      score: number;
      x: number;
      y: number;
      z: number;
      r: number;
      blocked: number;
      hits: number;
    } = { score: Number.NEGATIVE_INFINITY, x: 0, y: 0, z: 0, r: 0, blocked: 0, hits: 0 };

    function rate(x: number, y: number, z: number, r: number): void {
      if (sample(x, y, z) < r * 0.4) return;
      if (h - y > r * 2.57 || h - y < 0.89 * r) return;
      if (r < across / 5 || r > across * 0.68) return;
      // Reward support near the scalp and penalize hair inside the skull.
      let fit = 0;
      let block = 0;
      let hits = 0;
      for (let k = 0; k < crown.length; k += 3) {
        const a = (crown[k] ?? 0) * r;
        const b = (crown[k + 1] ?? 0) * r;
        const d = (crown[k + 2] ?? 0) * r;
        const dist = sample(x + a * 1.13, y + b * 1.13, z + d * 1.13) / r;
        const inner = sample(x + a * 0.62, y + b * 0.62, z + d * 0.62) / r;
        fit += max(0, 1 - dist / 0.32);
        if (dist < 0.18) hits += 1;
        block += max(0, 1 - inner / 0.3);
      }
      let closed = 0;
      for (let k = 0; k < clear.length; k += 3) {
        const a = (clear[k] ?? 0) * r;
        const b = (clear[k + 1] ?? 0) * r;
        const d = (clear[k + 2] ?? 0) * r;
        closed += max(
          0,
          1 -
            min(sample(x + a, y + b, z + d), sample(x + a * 0.67, y + b * 0.67, z + d * 0.67)) /
              0.27,
        );
      }
      const blocked = (closed * 3) / clear.length;

      // Keep a clear line of sight in front of the face. A dense fringe
      // may cross some of these rays, so only penalize the blocked fraction.
      let shield = 0;
      for (const eye of [-0.4, -0.2, 0, 0.2, 0.4]) {
        for (const down of [-0.05, -0.3, -0.55, -0.8, -1.05]) {
          const fx = x + r * eye * c;
          const fz = z + r * eye * s;
          const fy = y + r * down;
          let dist = r;
          for (let k = 0.8; k < 2.8; k += 0.13)
            dist = min(dist, sample(fx - s * r * k, fy, fz + c * r * k));
          shield += max(0, 1 - dist / (r * 0.18));
        }
      }
      const cost = shield / 25;
      const score =
        ((fit - block) * 3) / crown.length -
        0.42 * blocked -
        0.78 * cost -
        0.1 * abs(x / w - 0.5) -
        0.1 * abs(z / l - 0.5);
      if (score > best.score)
        best = {
          score,
          x,
          y,
          z,
          r,
          blocked,
          hits: (hits * 3) / crown.length,
        };
    }

    for (let r = across / 4.8; r < across * 0.65; r *= 1.18)
      for (let v = 1.12; v < 2.4; v += 0.25)
        for (let u = 0; u < 5; u += 1)
          for (let t = 0; t < 5; t += 1)
            rate(w * (0.28 + 0.11 * u), h - v * r, l * (0.28 + 0.11 * t), r);
    if (!Number.isFinite(best.score)) continue;
    for (const step of [0.09, 0.06, 0.03]) {
      const { x, y, z, r } = best;
      for (let u = -1; u <= 1; u += 1)
        for (let v = -1; v <= 1; v += 1)
          for (let t = -1; t <= 1; t += 1)
            for (let q = -1; q <= 1; q += 1)
              rate(x + u * r * step, y + v * r * step, z + t * r * step, r * (1 + q * step));
    }
    const { x, y, z, r } = best;
    const a = ((w * 0.5 - x) * 100) / r;
    const b = ((l * 0.5 - z) * 100) / r;
    // Convert the fitted centre to the existing width-based sliders.
    // The pivot is the top of the mesh, 127 mm above the scalp centre.
    const fit: IWigFit = {
      scale: round((100 * across) / (2.2 * r)),
      x: round(c * a + s * b),
      y: round(((h - y) * 100) / r - 127),
      z: round(10 - s * a + c * b),
      yaw,
    };
    choices.push({ ...best, fit });
  }
  choices.sort((a, b) => b.score - a.score);

  // A partial, solid, or symmetric mesh may fit several ways. Only
  // initialize the sliders for a supported, unambiguous pose in range.
  const [first, next] = choices;
  if (
    !first ||
    !next ||
    first.score < 0.6 ||
    first.score - next.score < 0.15 ||
    first.hits < 0.8 ||
    first.blocked > 0.15
  )
    return undefined;
  const { fit } = first;
  // Another hollow in a lock may also resemble a scalp. Ask the artist
  // to place it if the inferred centre is more than a head radius away
  // from the usual top-centred fit, even when the local score is high.
  if (
    fit.scale > 220 ||
    fit.scale < 40 ||
    Math.hypot(fit.x / 85, fit.y / 111, (fit.z - 10) / 105) > 1
  )
    return undefined;
  return fit;
}

// A hollow lock can look like a second head, especially on a tilted
// mesh. Require the same placement at an independent grid resolution.
export function wigFit(data: IWigMesh): IWigFit | undefined {
  const a = estimate(data, 68);
  if (!a) return undefined;
  const b = estimate(data, 53);
  if (!b || a.yaw !== b.yaw || abs(a.scale - b.scale) > 0.15 * min(a.scale, b.scale))
    return undefined;
  if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 25) return undefined;
  return a;
}

// Keep the original file coordinates for refitting. Probe a Z-up OBJ in
// the same frame the preview uses, under the usual distance-field limits.
export function wigPlacement(
  data: IWigMesh,
  isObj = false,
): { up: "y" | "z" | null; fit: IWigFit | undefined } {
  const { positions, indices } = data;
  const guess = isObj ? inferUp(extent(positions), "hair") : "y";
  const fits: { y?: IWigFit; z?: IWigFit } = {};
  if (guess !== "z") fits.y = wigFit(data);
  if (guess !== "y" && !fits.y && indices.length <= 600000 && positions.length <= 1800000) {
    const upright = positions.slice();
    for (let i = 1; i < positions.length; i += 3) {
      upright[i] = positions[i + 1] ?? 0;
      upright[i + 1] = -(positions[i] ?? 0);
    }
    fits.z = wigFit({ positions: upright, indices });
  }
  const up = guess ?? (fits.z ? "z" : "y");
  return { up, fit: fits[up] };
}
