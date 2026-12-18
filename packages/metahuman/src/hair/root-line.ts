import { N, stride } from "./curves.js";
import { hairLayer } from "./lock-picker.js";
import { rootDefaults } from "./root-pigment.js";
import { scalpOrigin } from "./scalp-field.js";
import type { IFiberProjection } from "./types.js";

export interface IRootLineUi {
  zone?: number;
  guideFilter?: ReadonlySet<number>;
  brushDepth?: number;
}

export interface IRootLineHit {
  fiber: number;
  depth: number;
  x: number;
  y: number;
  screenFraction: number;
  segment: number;
  offset: number;
}

export interface IRootLineSweep {
  (end: { x: number; y: number }): Map<number, IRootLineHit>;
  path: { x: number; y: number }[];
}

// Match the cumulative rest distance in detailGeometry. Trimming has already
// redistributed the knots. The shader interpolates distance along each chord.
function arcAt(out: Float32Array, first: number, end: number, t: number): number {
  let length = 0;
  for (let i = first + 3; i <= end; i += 3) {
    const x = (out[i] ?? 0) - (out[i - 3] ?? 0);
    const y = (out[i + 1] ?? 0) - (out[i - 2] ?? 0);
    const z = (out[i + 2] ?? 0) - (out[i - 1] ?? 0);
    length += (i === end ? t : 1) * Math.sqrt(x * x + y * y + z * z);
  }
  return length * 1000;
}

// Invert hairGrowth at the center of its smoothstep, including the stable
// guide and follower multipliers. Convert back to a signed brush offset.
function offsetAt(
  arc: number,
  guide: number,
  shade: number,
  halfBlend: number,
  base: number,
): number {
  const seed = Math.max(0, Math.min(1, (shade - 0.72) / 0.56));
  const factor = 0.77 + 0.32 * ((guide * 0.618034) % 1) + 0.15 * seed;
  return Math.max(0, Math.min(120, (arc - halfBlend) / factor)) - base;
}

// Some follicles turn into the scalp briefly before looping out again.
function inward(out: Float32Array, i: number): boolean {
  let dot = 0;
  for (let k = 0; k < 3; k += 1)
    dot +=
      ((out[i + k - 3] ?? 0) - (scalpOrigin[k] ?? 0)) * ((out[i + k] ?? 0) - (out[i + k - 3] ?? 0));
  return dot < 0;
}

// Freehand strokes usually advance by just a few pixels. Skip whole fibers
// outside each step instead of revisiting every knot on every pointer event.
function fiberBounds(p: Float32Array): Float32Array {
  const bounds = new Float32Array((p.length / stride) * 4);
  for (let i = 0, k = 0; i < p.length; i += stride, k += 4) {
    let left = p[i] ?? 0;
    let right = left;
    let top = p[i + 1] ?? 0;
    let bottom = top;
    for (let j = i + 3; j < i + stride; j += 3) {
      left = Math.min(left, p[j] ?? 0);
      right = Math.max(right, p[j] ?? 0);
      top = Math.min(top, p[j + 1] ?? 0);
      bottom = Math.max(bottom, p[j + 1] ?? 0);
    }
    bounds[k] = left;
    bounds[k + 1] = right;
    bounds[k + 2] = top;
    bounds[k + 3] = bottom;
  }
  return bounds;
}

export function rootLine(
  projection: IFiberProjection,
  start: { x: number; y: number },
  ui: IRootLineUi,
  groom: { rootFeather?: number; rootLength?: number },
): IRootLineSweep {
  const {
    points: p,
    depth,
    perspective,
    w,
    h,
    zones,
    fibers: { out, ids, shade },
  } = projection;
  const front = projection.front ?? hairLayer(projection, true);
  const { zone, guideFilter, brushDepth = 12 } = ui;
  const reach = brushDepth * 0.001;
  const halfBlend = (groom.rootFeather ?? rootDefaults.rootFeather) * 0.5;
  const base = groom.rootLength ?? 0;
  const path: { x: number; y: number }[] = [start];
  const groups = new Map<number, Map<number, IRootLineHit>>();
  const hits = new Map<number, IRootLineHit>();
  const bounds = fiberBounds(p);
  const sweep = ((end: { x: number; y: number }): Map<number, IRootLineHit> => {
    const from = path.at(-1) as { x: number; y: number };
    const dx = end.x - from.x;
    const dy = end.y - from.y;
    if (!Number.isFinite(reach) || reach < 0 || Math.hypot(dx, dy) < (path.length === 1 ? 3 : 1))
      return hits;
    path.push(end);
    const left = Math.min(from.x, end.x);
    const right = Math.max(from.x, end.x);
    const top = Math.min(from.y, end.y);
    const bottom = Math.max(from.y, end.y);
    const changed = new Set<number>();
    let covered = false;
    for (let fiber = 0; fiber < ids.length; fiber += 1) {
      const b = 4 * fiber;
      if (
        (bounds[b] ?? 0) > right ||
        (bounds[b + 1] ?? 0) < left ||
        (bounds[b + 2] ?? 0) > bottom ||
        (bounds[b + 3] ?? 0) < top
      )
        continue;
      const id = ids[fiber] ?? 0;
      const first = fiber * stride;
      if ((zone && zone !== zones[id]) || (guideFilter && !guideFilter.has(id))) continue;
      for (let i = first + 3; i < first + stride; i += 3) {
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
        const x = ax - from.x;
        const y = ay - from.y;
        const det = dx * sy - dy * sx;
        if (Math.abs(det) < 1e-8) continue;
        const u = (x * sy - y * sx) / det;
        const v = (x * dy - y * dx) / det;
        if (u < 0 || u > 1 || v < 0 || v > 1) continue;
        const px = from.x + u * dx;
        const py = from.y + u * dy;
        const z0 = p[i - 1] ?? 0;
        const z1 = p[i + 2] ?? 0;
        if (px < 0 || px >= w || py < 0 || py >= h || (perspective && (z0 <= 0 || z1 <= 0)))
          continue;
        const t = perspective ? (v * z0) / ((1 - v) * z1 + v * z0) : v;
        const z = z0 + (z1 - z0) * t;
        if (z > depth(px, py) + 0.0005) continue;
        // Include unselected occluders, even for a zero-width or horizontal
        // stroke. Skip rasterization entirely when a step crosses no hair.
        if (!covered) {
          front.cover?.(left - 1, top - 1, right + 1, bottom + 1);
          covered = true;
        }
        if (z > front(px, py, i) + reach) continue;
        // A returning curl can cross the line twice. Count only the nearer
        // branch, including when the rear branch falls inside Brush depth.
        let group = groups.get(id);
        const previousDepth = group?.get(fiber)?.depth;
        if (previousDepth !== undefined && previousDepth <= z) continue;
        const arc = arcAt(out, first, i, t);
        if (arc < 0.5 || (arc < halfBlend && inward(out, i))) continue;
        if (!group) {
          group = new Map();
          groups.set(id, group);
        }
        group.set(fiber, {
          fiber,
          depth: z,
          x: px,
          y: py,
          screenFraction: v,
          segment: ((i / 3) % N) - 1,
          offset: offsetAt(arc, id, shade?.[fiber] ?? 1, halfBlend, base),
        });
        changed.add(id);
      }
    }
    // One stored offset drives a whole guide. A median keeps a stray wisp
    // from shifting a dense lock's transition away from the drawn line.
    for (const id of changed) {
      const samples = [...(groups.get(id)?.values() ?? [])].sort((a, b) => a.offset - b.offset);
      const a = samples[(samples.length - 1) >> 1] as IRootLineHit;
      const b = samples[samples.length >> 1] as IRootLineHit;
      hits.set(id, { ...a, offset: (a.offset + b.offset) * 0.5 });
    }
    return hits;
  }) as IRootLineSweep;
  sweep.path = path;
  return sweep;
}
