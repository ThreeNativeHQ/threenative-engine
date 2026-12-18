import type { IBodyTopology } from "../archive.js";
import type { BodyVector } from "../tables.js";

type PlanarPoint = readonly [number, number];

export interface IBodySlice {
  readonly level: number;
  readonly left: number;
  readonly right: number;
  readonly lo: number;
  readonly hi: number;
  readonly width: number;
  readonly depth: number;
  readonly girth: number;
  /** Counterclockwise hull, with its start repeated at the end. */
  readonly hull: readonly PlanarPoint[];
}

export interface IBodySliceOptions {
  readonly normal?: BodyVector;
  readonly across?: BodyVector;
  readonly originMm?: BodyVector;
  readonly vertices?: ReadonlySet<number>;
}

export interface IBodySlicer {
  sweep(levels: readonly number[]): IBodySlice[];
  cut(level: number): IBodySlice | undefined;
}

export const dot = (a: BodyVector, b: BodyVector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const sub = (a: BodyVector, b: BodyVector): BodyVector => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const cross = (a: BodyVector, b: BodyVector): BodyVector => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export function unit(v: BodyVector): BodyVector {
  const magnitude = Math.hypot(...v);
  if (!Number.isFinite(magnitude) || magnitude < 1e-10)
    throw new RangeError("Invalid survey plane axis");
  return [v[0] / magnitude, v[1] / magnitude, v[2] / magnitude];
}
export function pointMm(p: Float32Array, i: number): BodyVector {
  return [
    1000 * (p[3 * i] as number),
    1000 * (p[3 * i + 1] as number),
    1000 * (p[3 * i + 2] as number),
  ];
}
function turn(a: PlanarPoint, b: PlanarPoint, c: PlanarPoint) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function hullAt(points: PlanarPoint[], level: number): IBodySlice | undefined {
  if (points.length < 3) return;
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique = points.filter(
    (p, i) => i === 0 || p[0] !== points[i - 1]?.[0] || p[1] !== points[i - 1]?.[1],
  );
  if (unique.length < 3) return;
  const hull: PlanarPoint[] = [];
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const p of unique) {
    lo = Math.min(lo, p[1]);
    hi = Math.max(hi, p[1]);
    while (hull.length > 1 && turn(hull.at(-2) as PlanarPoint, hull.at(-1) as PlanarPoint, p) <= 0)
      hull.pop();
    hull.push(p);
  }
  const pivot = hull.length;
  for (let i = unique.length - 2; i >= 0; i--) {
    const p = unique[i] as PlanarPoint;
    while (
      hull.length > pivot &&
      turn(hull.at(-2) as PlanarPoint, hull.at(-1) as PlanarPoint, p) <= 0
    )
      hull.pop();
    hull.push(p);
  }
  if (hull.length < 4) return;
  let girth = 0;
  for (let i = 1; i < hull.length; i++) {
    const a = hull[i - 1] as PlanarPoint;
    const b = hull[i] as PlanarPoint;
    girth += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const left = (unique[0] as PlanarPoint)[0];
  const right = (unique.at(-1) as PlanarPoint)[0];
  return { level, left, right, lo, hi, width: right - left, depth: hi - lo, girth, hull };
}

const edges = new WeakMap<Uint32Array, Uint32Array>();
function surveyEdges(topology: IBodyTopology) {
  const found = edges.get(topology.triangles);
  if (found) return found;
  const out: number[] = [];
  const seen = new Set<number>();
  const triangles = topology.triangles;
  for (let i = 0; i < triangles.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = triangles[i + j] as number;
      const b = triangles[i + ((j + 1) % 3)] as number;
      const key = Math.min(a, b) * topology.vertexCount + Math.max(a, b);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(a, b);
    }
  }
  const result = Uint32Array.from(out);
  edges.set(triangles, result);
  return result;
}

/**
 * Measure a planar convex-hull section, including width, depth and girth.
 * @situation Compare leg, torso or foot sections of a welded body to a millimetre survey target.
 * @requires npm i @threenative/metahuman
 * @override options.normal: choose the section plane. options.vertices: restrict the sweep to one limb or region.
 * @constraint The mesh uses metres. Section levels and output distances are millimetres. Empty or collinear cuts return no row.
 * @example const waist = createBodySlicer(topology, frame).cut(995);
 */
export function createBodySlicer(
  topology: IBodyTopology,
  positions: Float32Array,
  {
    normal = [0, 1, 0],
    across = [1, 0, 0],
    originMm = [0, 0, 0],
    vertices,
  }: IBodySliceOptions = {},
): IBodySlicer {
  if (
    positions.length !== topology.vertexCount * 3 ||
    !positions.every(Number.isFinite) ||
    !originMm.every(Number.isFinite)
  ) {
    throw new RangeError("Invalid survey frame");
  }
  const n = unit(normal);
  const v = unit(cross(across, n));
  const u = unit(cross(n, v));
  const pairs = surveyEdges(topology);
  const x = new Float64Array(topology.vertexCount);
  const y = new Float64Array(topology.vertexCount);
  const z = new Float64Array(topology.vertexCount);
  for (let i = 0; i < topology.vertexCount; i++) {
    const p = sub(pointMm(positions, i), originMm);
    x[i] = dot(p, u);
    y[i] = dot(p, v);
    z[i] = dot(p, n);
  }
  function sweep(levels: readonly number[]) {
    if (!levels.every(Number.isFinite)) throw new RangeError("Invalid survey level");
    const order = [...new Set(levels)].sort((a, b) => a - b);
    const cuts = order.map(() => [] as PlanarPoint[]);
    for (let i = 0; i < pairs.length; i += 2) {
      const a = pairs[i] as number;
      const b = pairs[i + 1] as number;
      if (vertices && (!vertices.has(a) || !vertices.has(b))) continue;
      const za = z[a] as number;
      const zb = z[b] as number;
      const lo = Math.min(za, zb);
      const hi = Math.max(za, zb);
      let l = 0;
      let r = order.length;
      while (l < r) {
        const m = (l + r) >>> 1;
        if ((order[m] as number) < lo) l = m + 1;
        else r = m;
      }
      const xa = x[a] as number;
      const ya = y[a] as number;
      const xb = x[b] as number;
      const yb = y[b] as number;
      for (let k = l; k < order.length && (order[k] as number) <= hi; k++) {
        const cut = cuts[k] as PlanarPoint[];
        if (za === zb) cut.push([xa, ya], [xb, yb]);
        else {
          const t = ((order[k] as number) - za) / (zb - za);
          cut.push([xa + (xb - xa) * t, ya + (yb - ya) * t]);
        }
      }
    }
    return cuts.flatMap((points, i) => {
      const cut = hullAt(points, order[i] as number);
      return cut ? [cut] : [];
    });
  }
  return { sweep, cut: (level) => sweep([level])[0] };
}
