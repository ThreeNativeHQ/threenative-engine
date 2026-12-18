import type { IBodyTopology } from "./archive.js";
import type { BodyTape, BodyVector } from "./tables.js";

export type BodySample = readonly [number, number, number, number, number, number];
interface IHalfEdges {
  t: Uint32Array;
  first: Int32Array;
  opposite: Int32Array;
}

// Sample along a directed half-edge walk. In particular a ray
// leaving the skin can stop on an edge even if a nearby face projects closer.
// Single precision is significant at the branch between a vertex and an edge.
const f = Math.fround;
const sub = (a: BodyVector, b: BodyVector): BodyVector => [
  f(a[0] - b[0]),
  f(a[1] - b[1]),
  f(a[2] - b[2]),
];
const dot = (a: BodyVector, b: BodyVector) =>
  f(f(f(a[0] * b[0]) + f(a[1] * b[1])) + f(a[2] * b[2]));
const cross = (a: BodyVector, b: BodyVector): BodyVector => [
  f(f(a[1] * b[2]) - f(a[2] * b[1])),
  f(f(a[2] * b[0]) - f(a[0] * b[2])),
  f(f(a[0] * b[1]) - f(a[1] * b[0])),
];
const along = (a: BodyVector, d: BodyVector, t: number): BodyVector => [
  f(a[0] + f(d[0] * t)),
  f(a[1] + f(d[1] * t)),
  f(a[2] + f(d[2] * t)),
];
const weighted = (a: BodyVector, b: BodyVector, t: number): BodyVector => [
  f(f(a[0] * f(1 - t)) + f(t * b[0])),
  f(f(a[1] * f(1 - t)) + f(t * b[1])),
  f(f(a[2] * f(1 - t)) + f(t * b[2])),
];
const normalized = (a: BodyVector): BodyVector => {
  const n = f(Math.sqrt(dot(a, a))) || 1;
  return [f(a[0] / n), f(a[1] / n), f(a[2] / n)];
};
const point = (arr: Float32Array, i: number): BodyVector => [
  arr[i * 3] as number,
  arr[i * 3 + 1] as number,
  arr[i * 3 + 2] as number,
];
const single = (i: number): BodySample => [i, i, i, 1, 0, 0];
const edges = new WeakMap<Uint32Array, IHalfEdges>();
const next = (i: number) => (i % 3 === 2 ? i - 2 : i + 1);
const prev = (i: number) => (i % 3 === 0 ? i + 2 : i - 1);
function halfEdges(body: IBodyTopology): IHalfEdges {
  const t = body.triangles;
  const cached = edges.get(t);
  if (cached) return cached;
  const n = body.vertexCount;
  const first = new Int32Array(n).fill(-1);
  const opposite = new Int32Array(t.length).fill(-1);
  // Store the first outgoing edge, then search the small incident lists for
  // reverse pairs. No per-face Map allocations during initialisation.
  const chain = new Int32Array(t.length);
  const head = first.slice();
  for (let e = 0; e < t.length; e++) {
    const a = t[e] as number;
    const b = t[next(e)] as number;
    if (first[a] === -1) first[a] = e;
    for (let i = head[b] as number; i >= 0; i = chain[i] as number)
      if ((t[next(i)] as number) === a) {
        opposite[i] = e;
        opposite[e] = i;
        break;
      }
    chain[e] = head[a] as number;
    head[a] = e;
  }
  const he = { t, first, opposite };
  edges.set(t, he);
  return he;
}

function nearest(
  { t, first, opposite }: IHalfEdges,
  p: Float32Array,
  id: number,
  o: BodyVector,
  direction: BodyVector,
): BodySample {
  const dir = normalized(direction);
  function dist(v: BodyVector) {
    const diff = sub(v, along(o, dir, dot(sub(v, o), dir)));
    return dot(diff, diff);
  }
  let e = first[id] as number;
  let bc = single(id);
  let vertex = true;
  let best = dist(point(p, id));
  let nextEdge = e;
  let nextVertex = true;
  let nextPoint = bc;
  function segment(i: number) {
    const ia = t[i] as number;
    const ib = t[next(i)] as number;
    const a = point(p, ia);
    const b = point(p, ib);
    const delta = sub(b, a);
    const l2 = dot(delta, delta);
    const normal = cross(dir, cross(delta, dir));
    const len = f(Math.sqrt(l2));
    const c = along(a, delta, f(f(dot(sub(o, a), normal) / dot(delta, normal)) / len));
    const u = l2 < 1e-16 ? 0.5 : Math.min(1, Math.max(0, f(dot(sub(c, a), delta) / len)));
    const distance = dist(l2 < 1e-16 ? weighted(a, b, 0.5) : along(a, delta, u));
    if (!(distance < best)) return false;
    best = distance;
    nextVertex = u <= 0 || u >= 1;
    nextPoint = nextVertex ? single(u >= 1 ? ib : ia) : [ia, ib, ib, f(1 - u), u, 0];
    nextEdge = u >= 1 ? next(i) : i;
    return true;
  }
  function face(i: number) {
    const ia = t[i] as number;
    const ib = t[next(i)] as number;
    const ic = t[prev(i)] as number;
    const a = point(p, ia);
    const b = point(p, ib);
    const c = point(p, ic);
    const ab = sub(b, a);
    const ac = sub(c, a);
    const n = cross(ab, ac);
    const len = dot(n, n);
    const den = dot(n, dir);
    if (len < 1e-16 || den < 1e-16) return;
    const offset = sub(along(o, dir, f(dot(sub(a, o), n) / den)), a);
    const u = f(dot(cross(offset, ac), n) / len);
    const v = f(dot(cross(ab, offset), n) / len);
    const w = f(f(1 - u) - v);
    if (u < 0 || v < 0 || w < 0 || u > 1 || v > 1 || w > 1) return;
    const hit = along(along(along([0, 0, 0], a, w), b, u), c, v);
    const distance = dist(hit);
    if (distance < best) {
      best = distance;
      nextPoint = [ia, ib, ic, w, u, v];
    }
  }
  for (let it = 0; it < 1000 && e >= 0 && best > 0; it++) {
    let found = false;
    if (vertex) {
      let i = e;
      let border = false;
      let steps = 0;
      do {
        if (t[i] !== bc[0]) return bc;
        if (segment(i)) {
          if (nextPoint[3] === 1 && nextPoint[0] === t[i]) return bc;
          found = true;
        }
        if ((opposite[i] as number) < 0) {
          if (border) break;
          border = true;
          i = e;
          while ((opposite[prev(i)] as number) >= 0 && steps++ < 1000)
            i = opposite[prev(i)] as number;
        } else i = next(opposite[i] as number);
      } while (i !== e && steps++ < 1000);
    } else {
      for (const j of [e, opposite[e] as number])
        if (j >= 0) {
          if (segment(next(j))) found = true;
          if (segment(prev(j))) found = true;
        }
      if (!found) {
        face(e);
        if ((opposite[e] as number) >= 0) face(opposite[e] as number);
        return nextPoint;
      }
    }
    if (!found) break;
    bc = nextPoint;
    e = nextEdge;
    vertex = nextVertex;
  }
  return bc;
}

export function sampleMeasurements(
  data: IBodyTopology,
  tapes: readonly BodyTape[],
  p: Float32Array,
  n: Float32Array,
): BodySample[][] {
  const he = halfEdges(data);
  return tapes.map((tape) => {
    if (tape.type === "Semantic") return [];
    const { type, vertices: v, normal } = tape;
    if (type === "IndexedLine" || type === "Axis") return v.map(single);
    const plane: BodyVector | undefined = normal && [f(normal[0]), f(normal[1]), f(normal[2])];
    if (type === "Circumference") {
      const origin = point(p, v[0] as number);
      const axis = plane as BodyVector;
      const tape = v.map((id) => {
        const a = point(p, id);
        const b = point(n, id);
        const o = along(a, axis, -dot(sub(a, origin), axis));
        const dir = sub(along([0, 0, 0], axis, dot(b, axis)), b);
        return nearest(he, p, id, o, dir);
      });
      tape.push(tape[0] as BodySample);
      return tape;
    }
    const steps = Math.max(2, Math.floor(16 / (v.length - 1)));
    const dir = normalized(
      plane?.some(Boolean)
        ? plane
        : along(point(n, v[0] as number), point(n, v[v.length - 1] as number), 1),
    );
    const strip: BodySample[] = [];
    let start = v[0] as number;
    for (let q = 1; q < v.length; q++) {
      const a = point(p, v[q - 1] as number);
      const d = sub(point(p, v[q] as number), a);
      for (let j = 0; j < steps; j++) {
        const bc = nearest(he, p, start, along(a, d, f(j / (steps - 1))), dir);
        start = bc[0];
        strip.push(bc);
      }
    }
    return strip;
  });
}
