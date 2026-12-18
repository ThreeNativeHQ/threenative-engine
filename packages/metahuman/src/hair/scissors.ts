import { N } from "./curves.js";
import { commitTrim, fiberKey } from "./trim.js";
import type { IFiberProjection, IHairRecipe } from "./types.js";

// Intersect the blade with actual fiber segments, including mid-segment
// hits. Compare depths locally along the line, not across the whole stroke.
export function crossings(
  { points: p, perspective, depth, fibers, base, zones }: IFiberProjection,
  start: { x: number; y: number },
  end: { x: number; y: number },
  zone = 0,
  reach = 0.03,
  guideFilter?: ReadonlySet<number>,
): Map<number, { t: number; u: number }> {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  const hits = new Map<number, { t: number; u: number }>();
  if (length < 3) return hits;
  const near = new Float32Array(Math.ceil(length) + 1).fill(Number.POSITIVE_INFINITY);
  const candidates: { id: number; slot: number; z: number; t: number; u: number }[] = [];
  const left = Math.min(start.x, end.x);
  const right = Math.max(start.x, end.x);
  const top = Math.min(start.y, end.y);
  const bottom = Math.max(start.y, end.y);
  for (let i = 3; i < p.length; i += 3) {
    const j = (i / 3) % N;
    if (!j) continue;
    const ax = p[i - 3] ?? 0;
    const ay = p[i - 2] ?? 0;
    const bx = p[i] ?? 0;
    const by = p[i + 1] ?? 0;
    if (
      (ax < left && bx < left) ||
      (ax > right && bx > right) ||
      (ay < top && by < top) ||
      (ay > bottom && by > bottom)
    )
      continue;
    const sx = bx - ax;
    const sy = by - ay;
    const x = ax - start.x;
    const y = ay - start.y;
    const det = dx * sy - dy * sx;
    if (Math.abs(det) < 1e-8) continue;
    const u = (x * sy - y * sx) / det;
    const v = (x * dy - y * dx) / det;
    if (u < 0 || u > 1 || v < 0 || v > 1) continue;
    const z0 = p[i - 1] ?? 0;
    const z1 = p[i + 2] ?? 0;
    if (perspective && (z0 <= 0 || z1 <= 0)) continue;
    const f = perspective ? (v * z0) / ((1 - v) * z1 + v * z0) : v;
    const z = z0 + (z1 - z0) * f;
    if (z > depth(start.x + u * dx, start.y + u * dy) + 0.0005) continue;
    const slot = Math.round(u * length);
    const id = Math.floor(i / (3 * N));
    near[slot] = Math.min(near[slot] ?? 0, z);
    const guide = fibers.ids[id] ?? 0;
    if ((zone && zones[guide] !== zone) || (guideFilter && !guideFilter.has(guide))) continue;
    const a = fibers.times?.[i / 3 - 1] ?? j - 1;
    const b = fibers.times?.[i / 3] ?? j;
    const t = a + (b - a) * f;
    const limit = (fibers.times?.[(id + 1) * N - 1] ?? N - 1) - 0.0001;
    if (t > 0.0001 && t < limit) candidates.push({ id, slot, z, t, u });
  }
  for (const { id, slot, z, t, u } of candidates) {
    // Keep a thin surface layer of the many translucent fibers in a lock.
    if (z > (near[slot] ?? 0) + reach) continue;
    const key = fiberKey(base, fibers.ids.length, id);
    const prev = hits.get(key);
    if (!prev || t < prev.t) hits.set(key, { t, u });
  }
  return hits;
}

/** Intersect one blade segment and record its cuts on the recipe. */
export function cutLine(
  groom: IHairRecipe,
  projection: IFiberProjection,
  start: { x: number; y: number },
  end: { x: number; y: number },
  zone = 0,
  cutDepth = 0.03,
  guideFilter?: ReadonlySet<number>,
): number {
  const hits = crossings(projection, start, end, zone, cutDepth, guideFilter);
  if (!hits.size) return 0;
  commitTrim(
    groom,
    Array.from(hits, ([key, hit]) => [key, hit.t] as const),
  );
  return hits.size;
}
