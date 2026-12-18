import { N, guides } from "./curves.js";
import { hairLayer } from "./lock-picker.js";
import { fiberKey } from "./trim.js";
import type { IFiberProjection, IHairEdit } from "./types.js";

// First intersection from root to tip with the circular end of the stroke.
function disk(x: number, y: number, dx: number, dy: number, r: number): number {
  const c = x * x + y * y - r * r;
  if (c <= 0) return 0;
  const b = x * dx + y * dy;
  const d = b * b - c * (dx * dx + dy * dy);
  return b >= 0 || d < 0 ? Number.POSITIVE_INFINITY : c / (Math.sqrt(d) - b);
}

// In coordinates along and across the cursor path, the swept brush consists
// of two disks and a strip. Intersect the fiber with all three so a fast
// drag works between pointer events, including when both events miss hair.
function entry(x: number, y: number, dx: number, dy: number, r: number, length: number): number {
  const first = disk(x, y, dx, dy, r);
  if (!length || !first) return first;
  if (x >= 0 && x <= length && Math.abs(y) <= r) return 0;
  const t = (Math.sign(y) * r - y) / dy || 0;
  const along = x + t * dx;
  const side = t >= 0 && along >= 0 && along <= length ? t : Number.POSITIVE_INFINITY;
  return Math.min(first, side, disk(x - length, y, dx, dy, r));
}

export function cutSweep(
  projection: IFiberProjection,
  start: { x: number; y: number },
  radius: number,
  zone = 0,
  reach = 0.03,
  guideFilter?: ReadonlySet<number>,
): (end: { x: number; y: number }) => Map<number, { t: number; x: number; y: number }> {
  const { points: p, perspective, depth, fibers, base, zones, w, h } = projection;
  const { times, ids } = fibers;
  const front = hairLayer(projection);
  const hits = new Map<number, { t: number; x: number; y: number }>();
  let last: { x: number; y: number } | undefined;
  return (end) => {
    const from = last ?? start;
    if (last && last.x === end.x && last.y === end.y) return hits;
    last = end;
    const dx = end.x - from.x;
    const dy = end.y - from.y;
    const length = Math.hypot(dx, dy);
    const cos = length ? dx / length : 1;
    const sin = length ? dy / length : 0;
    const left = Math.min(from.x, end.x) - radius;
    const right = Math.max(from.x, end.x) + radius;
    const top = Math.min(from.y, end.y) - radius;
    const bottom = Math.max(from.y, end.y) + radius;
    for (let id = 0; id < ids.length; id += 1) {
      if ((zone && zones[ids[id] ?? 0] !== zone) || (guideFilter && !guideFilter.has(ids[id] ?? 0)))
        continue;
      const key = fiberKey(base, ids.length, id);
      const offset = id * N;
      const limit = hits.get(key)?.t ?? times?.[offset + N - 1] ?? N - 1;
      for (let j = 1; j < N; j += 1) {
        const k = offset + j;
        const i = k * 3;
        const a = times?.[k - 1] ?? j - 1;
        if (a >= limit - 0.0001) break;
        const ax = p[i - 3] ?? 0;
        const ay = p[i - 2] ?? 0;
        const bx = p[i] ?? 0;
        const by = p[i + 1] ?? 0;
        const z0 = p[i - 1] ?? 0;
        const z1 = p[i + 2] ?? 0;
        if (
          (ax < left && bx < left) ||
          (ax > right && bx > right) ||
          (ay < top && by < top) ||
          (ay > bottom && by > bottom) ||
          (perspective && (z0 <= 0 || z1 <= 0))
        )
          continue;
        const sx = bx - ax;
        const sy = by - ay;
        const x = ax - from.x;
        const y = ay - from.y;
        const u = x * cos + y * sin;
        const v = y * cos - x * sin;
        const du = sx * cos + sy * sin;
        const dv = sy * cos - sx * sin;
        const first = entry(u, v, du, dv, radius, length);
        if (first > 1) continue;
        // If the entry is hidden, follow the segment until it emerges or
        // leaves the circle. Convert screen distance to the original sample
        // time, including on a previously shortened follower.
        const step = 1 / Math.min(Math.max(w, h), Math.max(1, Math.abs(sx), Math.abs(sy)));
        for (let q = first; q <= 1; q += step) {
          const along = u + q * du;
          if (
            q > first &&
            Math.max(-along, along - length, 0) ** 2 + (v + q * dv) ** 2 > radius * radius
          )
            break;
          const px = ax + q * sx;
          const py = ay + q * sy;
          const f = perspective ? (q * z0) / ((1 - q) * z1 + q * z0) : q;
          const z = z0 + f * (z1 - z0);
          if (z > depth(px, py) + 0.0005 || z > front(px, py, i) + reach) continue;
          // Keep the root even when the circle encloses the whole strand.
          const t = Math.max(0.001, a + f * ((times?.[k] ?? j) - a));
          if (t < limit - 0.0001) hits.set(key, { t, x: px, y: py });
          break;
        }
        if ((hits.get(key)?.t ?? Number.POSITIVE_INFINITY) < limit) break;
      }
    }
    return hits;
  };
}

export interface IRootTarget {
  rootOffsets?: number[];
  strandDetail?: boolean;
}

// Signed millimetres relative to the global root length. Repainting blends
// toward the requested offset, so a zero brush can erase one lock at a time.
export function paintRoots(
  groom: IRootTarget,
  hits: Iterable<readonly [number, number]>,
  offset: number | ((id: number) => number),
): void {
  const values = groom.rootOffsets?.slice() ?? (Array(guides).fill(0) as number[]);
  for (const [id, weight] of hits) {
    if (!Number.isInteger(id) || id < 0 || id >= guides)
      throw new Error("Invalid hair guide reference.");
    const target = typeof offset === "function" ? offset(id) : offset;
    const clamped = Math.min(120, Math.max(-120, target));
    values[id] = Math.round(10 * ((values[id] ?? 0) + (clamped - (values[id] ?? 0)) * weight)) / 10;
  }
  groom.strandDetail = true;
  if (values.some(Boolean)) groom.rootOffsets = values;
  else groom.rootOffsets = undefined;
}

export type BrushTool =
  | "Comb"
  | "Grab"
  | "Puff"
  | "Smooth"
  | "Cut"
  | "Grow"
  | "Pin"
  | "Tint"
  | "Untint";

// Build one persisted brush edit from picked guide hits and a guide-local
// delta. The UI computes t from the weighted station mean; headless callers
// pass the same value directly.
export function brushEdit(
  op: BrushTool,
  hits: Iterable<readonly [number, number]>,
  t: number,
  delta: readonly [number, number, number] = [0, 0, 0],
): IHairEdit {
  if (!Number.isFinite(t) || t < 0 || t > 1) throw new Error("Invalid brush stroke timing.");
  if (delta.length !== 3 || delta.some((v) => !Number.isFinite(v) || Math.abs(v) > 0.19))
    throw new Error("Invalid brush delta.");
  const entries: [number, number][] = [];
  for (const [id, weight] of hits) {
    if (!Number.isInteger(id) || id < 0 || id >= guides)
      throw new Error("Invalid hair guide reference.");
    if (!Number.isFinite(weight) || weight < 0 || weight > 1)
      throw new Error("Invalid brush weight.");
    entries.push([id, weight]);
  }
  if (!entries.length) throw new Error("No hair guides selected.");
  return { op, t, delta: [delta[0], delta[1], delta[2]], hits: entries };
}

/** Append one non-root brush edit to the recipe, keeping undo order. */
export function applyBrushEdit(groom: { edits: IHairEdit[] }, edit: IHairEdit): void {
  groom.edits.push(edit);
}
