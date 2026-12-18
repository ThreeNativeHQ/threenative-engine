/**
 * Constrained Delaunay sewing mesher (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/pattern-mesh.js` (MIT): ear clipping gives the initial
 * triangulation of an arbitrary concave outline, an equilateral lattice fills the interior (each
 * point inserted into its containing triangle and legalized through interior edges only), and seam
 * pairs share boundary sample counts so unequal edges stitch evenly. Boundaries never flip because
 * a boundary half-edge has no reverse.
 */
import { ShapeUtils, Vector2 } from "three";
import { type IPatternMeshOptions, arrangement, attachAnchors } from "./fit.js";
import type { IPatternMesh, IPatternMeshGroup, IPatternSeamEntry } from "./mesh-types.js";
import {
  type IPattern,
  type IPatternPanel,
  type IPatternPoint,
  edgeLength,
  sampleEdge,
  validatePattern,
} from "./pattern.js";
import { pleatedMesh } from "./pleats.js";

const cross = (
  a: { x: number; y: number },
  b: { x: number; y: number },
  p: { x: number; y: number },
): number => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
const dot = (
  a: { x: number; y: number },
  b: { x: number; y: number },
  p: { x: number; y: number },
): number => (a.x - p.x) * (b.x - p.x) + (a.y - p.y) * (b.y - p.y);
const clamp = (n: number, a: number, b: number): number => Math.min(b, Math.max(a, n));
const key = (a: number, b: number): number => a * 65536 + b;
const STEPS = 1e7;
const mark = (t: number): number => Math.round(t * STEPS);
function limit(): never {
  throw new Error(
    "Pattern too dense for live preview. Increase particle spacing or reduce the cut.",
  );
}

interface IEdgeRef {
  readonly panel: IPatternPanel;
  readonly edge: number;
  readonly marks: Map<number, number>;
  readonly spans: Array<[number, number]>;
}

interface IPart {
  readonly edge: IEdgeRef;
  readonly t: number;
}

interface IBoundaries {
  readonly refs: Map<string, IEdgeRef[]>;
  readonly pairs: Array<[IPart, IPart, IPattern["seams"][number]]>;
}

// Build common span samples before triangulation. A pair of unequal edges
// gets the same number of stitches, including at both ends of a partial join.
function boundaries(pattern: IPattern, spacing: number): IBoundaries {
  const refs = new Map<string, IEdgeRef[]>();
  const pairs: IBoundaries["pairs"] = [];
  for (const panel of pattern.panels) {
    const edges = panel.points.map((_, edge) => ({
      panel,
      edge,
      marks: new Map<number, number>([
        [0, -1],
        [STEPS, -1],
      ]),
      spans: [] as Array<[number, number]>,
    }));
    refs.set(panel.id, edges);
  }
  const span = (s: { panel: string; edge: number; start?: number; end?: number }) => {
    const edge = refs.get(s.panel)?.[s.edge] as IEdgeRef;
    const l = s.start ?? 0;
    const r = s.end ?? 1;
    const len = edgeLength(edge.panel, edge.edge, l, r);
    edge.spans.push([Math.min(l, r), Math.max(l, r)]);
    return { edge, len, l, r };
  };
  const add = (part: { edge: IEdgeRef; l: number; r: number }, f: number): IPart => {
    const { edge, l, r } = part;
    const t = mark(l + (r - l) * f);
    edge.marks.set(t, -1);
    return { edge, t };
  };
  for (const seam of pattern.seams) {
    const a = span(seam.a);
    const b = span(seam.b);
    const n = Math.max(1, Math.round(Math.max(a.len, b.len) / spacing));
    if (n + pairs.length > 24000) limit();
    for (let k = 0; k <= n; k += 1) pairs.push([add(a, k / n), add(b, k / n), seam]);
  }
  for (const edges of refs.values())
    for (const e of edges) {
      const len = edgeLength(e.panel, e.edge);
      const intervals = [0, 1, ...e.spans.flat()].sort((a, b) => a - b);
      for (let i = 1; i < intervals.length; i += 1) {
        const l = intervals[i - 1] as number;
        const r = intervals[i] as number;
        if (r === l || e.spans.some(([a, b]) => a <= l && b >= r)) continue;
        const n = Math.max(1, Math.round(((r - l) * len) / spacing));
        for (let k = 1; k < n; k += 1) e.marks.set(mark(l + ((r - l) * k) / n), -1);
      }
    }
  return { refs, pairs };
}

// Ear clipping provides an initial constrained triangulation of arbitrary
// concave outlines. Insert triangular lattice points, legalizing only interior
// edges. A boundary half-edge has no reverse and can never be flipped.
function triangulate(
  points: IPoint2[],
  spacing: number,
  pins: readonly { x: number; y: number }[],
): { indices: number[]; ids: number[] } {
  const boundary = points.length;
  if (boundary > 10_000) limit();
  const half = new Map<number, number>();
  const put = (a: number, b: number, c: number): void => {
    half.set(key(a, b), c);
    half.set(key(b, c), a);
    half.set(key(c, a), b);
  };
  const drop = (a: number, b: number, c: number): void => {
    half.delete(key(a, b));
    half.delete(key(b, c));
    half.delete(key(c, a));
  };
  function improve(queue: number[]): void {
    let budget = queue.length * 8 + 128;
    while (queue.length && budget-- > 0) {
      const edge = queue.pop() as number;
      const a = edge >>> 16;
      const b = edge & 65535;
      const c = half.get(edge);
      const d = half.get(key(b, a));
      if (c === undefined || d === undefined) continue;
      const A = points[a] as IPoint2;
      const B = points[b] as IPoint2;
      const C = points[c] as IPoint2;
      const D = points[d] as IPoint2;
      if (cross(C, D, B) < 1e-6 || cross(D, C, A) < 1e-6) continue;
      // Sum of cotangents is negative iff the opposite angles sum past pi.
      const lhs = dot(A, B, C) * cross(B, A, D) + dot(A, B, D) * cross(A, B, C);
      if (lhs >= -1e-7) continue;
      drop(a, b, c);
      drop(b, a, d);
      put(c, d, b);
      put(d, c, a);
      queue.push(key(b, c), key(c, a), key(a, d), key(d, b));
    }
  }
  const tris = ShapeUtils.triangulateShape(
    points.map((p) => new Vector2(p.x, p.y)),
    [],
  );
  for (const tri of tris) {
    const i = tri[0] as number;
    const j = tri[1] as number;
    const k = tri[2] as number;
    const det = cross(points[i] as IPoint2, points[j] as IPoint2, points[k] as IPoint2);
    if (det > 1e-7) put(i, j, k);
    if (det < -1e-7) put(i, k, j);
  }
  if (!half.size) throw new Error("Unable to triangulate the panel.");
  // A triangulator can omit points on perfectly straight sides. Reinsert
  // those marks before mapping seams, elastic and attachment constraints.
  const used = new Set([...half.keys()].map((k) => k >>> 16));
  for (let i = 0; i < boundary; i += 1)
    if (!used.has(i)) {
      let a = (i + boundary - 1) % boundary;
      let b = (i + 1) % boundary;
      while (!used.has(a)) a = (a + boundary - 1) % boundary;
      while (!used.has(b)) b = (b + 1) % boundary;
      if (!half.has(key(a, b))) [a, b] = [b, a];
      const c = half.get(key(a, b));
      if (c === undefined) throw new Error("Check overlapping panel edges.");
      drop(a, b, c);
      put(a, i, c);
      put(i, b, c);
      used.add(i);
    }
  improve([...half.keys()]);
  let seed = half.keys().next().value as number;
  function insert(p: IPoint2): number {
    let edge = seed;
    for (let j = 0; j < half.size; j += 1) {
      const a = edge >>> 16;
      const b = edge & 65535;
      const c = half.get(edge);
      if (c === undefined) return -1;
      const A = points[a] as IPoint2;
      const B = points[b] as IPoint2;
      const C = points[c] as IPoint2;
      const x = cross(A, B, p);
      const y = cross(B, C, p);
      const z = cross(C, A, p);
      if (x < -1e-7) {
        edge = key(b, a);
        continue;
      }
      if (y < -1e-7) {
        edge = key(c, b);
        continue;
      }
      if (z < -1e-7) {
        edge = key(a, c);
        continue;
      }
      for (const id of [a, b, c])
        if (Math.hypot((points[id] as IPoint2).x - p.x, (points[id] as IPoint2).y - p.y) < 0.025)
          return id;
      const ids = [a, b, c];
      const areas = [x, y, z];
      const k = areas.findIndex((v) => v < 1e-7);
      const id = points.length;
      if (id >= 24_000) limit();
      if (k >= 0) {
        const i = ids[k] as number;
        const j = ids[(k + 1) % 3] as number;
        const l = ids[(k + 2) % 3] as number;
        const d = half.get(key(j, i));
        if (d === undefined) return -1;
        points.push(p);
        drop(i, j, l);
        drop(j, i, d);
        put(i, id, l);
        put(id, j, l);
        put(j, id, d);
        put(id, i, d);
        seed = key(i, id);
        improve([key(j, l), key(l, i), key(i, d), key(d, j)]);
      } else {
        points.push(p);
        drop(a, b, c);
        put(a, b, id);
        put(b, c, id);
        put(c, a, id);
        seed = key(a, id);
        improve([key(a, b), key(b, c), key(c, a)]);
      }
      return id;
    }
    return -1;
  }
  // Walking through a non-convex polygon can reach the outline first.
  // Retry from the triangle containing the sample in that case.
  function place(p: IPoint2): number {
    const id = insert(p);
    if (id >= 0) return id;
    for (const [e, c] of half) {
      const a = e >>> 16;
      const b = e & 65535;
      if (a > b || a > c) continue;
      if (
        cross(points[a] as IPoint2, points[b] as IPoint2, p) >= -1e-7 &&
        cross(points[b] as IPoint2, points[c] as IPoint2, p) >= -1e-7 &&
        cross(points[c] as IPoint2, points[a] as IPoint2, p) >= -1e-7
      ) {
        seed = e;
        return insert(p);
      }
    }
    return -1;
  }
  const ids: number[] = [];
  for (const pin of pins) {
    let nearest = -1;
    let best = (spacing * 0.18) ** 2;
    for (let i = 0; i < points.length; i += 1) {
      const d = (pin.x - (points[i] as IPoint2).x) ** 2 + (pin.y - (points[i] as IPoint2).y) ** 2;
      if (d < best) {
        nearest = i;
        best = d;
      }
    }
    if (nearest < 0) nearest = place({ x: pin.x, y: pin.y });
    if (nearest < 0) {
      for (let i = 0; i < boundary; i += 1) {
        const d = (pin.x - (points[i] as IPoint2).x) ** 2 + (pin.y - (points[i] as IPoint2).y) ** 2;
        if (nearest < 0 || d < best) {
          best = d;
          nearest = i;
        }
      }
    }
    ids.push(nearest);
  }
  const x = points.map((p) => p.x);
  const y = points.map((p) => p.y);
  const x0 = Math.min(...x);
  const x1 = Math.max(...x);
  const y0 = Math.min(...y);
  const y1 = Math.max(...y);
  if ((x1 - x0) * (y1 - y0) > spacing * spacing * 40_000) limit();
  const minD = (spacing * 0.56) ** 2;
  function clear(p: IPoint2): boolean {
    let inside = false;
    for (let i = 0, j = boundary - 1; i < boundary; j = i, i += 1) {
      const a = points[i] as IPoint2;
      const b = points[j] as IPoint2;
      if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y))
        inside = !inside;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
      if ((a.x + dx * t - p.x) ** 2 + (a.y + dy * t - p.y) ** 2 < minD) return false;
    }
    for (const pin of pins) if ((pin.x - p.x) ** 2 + (pin.y - p.y) ** 2 < minD) return false;
    return inside;
  }
  const dx = spacing;
  const dy = spacing * Math.sqrt(0.75);
  for (let row = 1; y0 + row * dy < y1; row += 1)
    for (let col = 1; x0 + col * dx < x1 + dx; col += 1) {
      const p = { x: x0 + (col - 0.5 * (row % 2)) * dx, y: y0 + row * dy };
      if (clear(p)) place(p);
    }
  const indices: number[] = [];
  for (const [e, c] of half) {
    const a = e >>> 16;
    const b = e & 65535;
    if (a < b && a < c) indices.push(a, b, c);
  }
  if (indices.length !== 3 * (2 * points.length - 2 - boundary))
    throw new Error("Invalid panel surface. Check overlapping edges.");
  return { indices, ids };
}

interface IPoint2 {
  x: number;
  y: number;
}

/**
 * Mesh a pattern: 2D panels into a sewn 3D rest surface.
 * @situation turn a drafted 2D garment pattern into a sewn cloth mesh
 * @example const skirt = meshPattern(createPattern("skirt"), { body, frame });
 */
export function meshPattern(pattern: IPattern, options: IPatternMeshOptions = {}): IPatternMesh {
  validatePattern(pattern);
  if (
    pattern.pleats &&
    pattern.kind === "skirt" &&
    pattern.panels.every((p) => p.points.length === 6)
  )
    return pleatedMesh(pattern, options);
  const spacing = clamp(pattern.spacing || 30, 5, 100);
  const { refs, pairs } = boundaries(pattern, spacing);
  const arrange = arrangement(pattern, options);
  const pinnedElastic = new Set<IPatternMesh["pinnedElastic"] extends Set<infer T> ? T : never>();
  const positions: number[] = [];
  const rest: number[] = [];
  const uv: number[] = [];
  const indices: number[] = [];
  const seams: IPatternSeamEntry[] = [];
  const pins = new Set<number>();
  const elastic: IPatternMesh["elastic"] = [];
  const groups: IPatternMeshGroup[] = [];
  const panelIds: number[] = [];
  for (const [index, panel] of pattern.panels.entries()) {
    const offset = positions.length / 3;
    const points: IPatternPoint[] = [];
    const edges = refs.get(panel.id) as IEdgeRef[];
    for (const edge of edges) {
      const ts = [...edge.marks.keys()].sort((a, b) => a - b);
      for (const t of ts)
        if (t !== STEPS) {
          edge.marks.set(t, offset + points.length);
          points.push(sampleEdge(panel, edge.edge, t / STEPS));
        }
    }
    for (const edge of edges) {
      const next = edges[(edge.edge + 1) % edges.length] as IEdgeRef;
      edge.marks.set(STEPS, next.marks.get(0) as number);
      const p = panel.points[edge.edge] as IPatternPoint;
      const ids = [...edge.marks.values()].sort((a, b) => a - b);
      if (p.pin) for (const id of ids) pins.add(id);
      if (p.elastic?.enabled) {
        if (p.pin) pinnedElastic.add(p.elastic);
        const chain = [...edge.marks.entries()].sort(([a], [b]) => a - b).map(([, id]) => id);
        for (let k = 1; k < chain.length; k += 1)
          elastic.push([chain[k - 1] as number, chain[k] as number, p.elastic]);
      }
    }
    const boundary = points.length;
    const tri = triangulate(
      points,
      spacing,
      pattern.pins.filter((p) => p.panel === panel.id),
    );
    if (points.length + offset > 64_000) limit();
    for (const id of tri.ids) pins.add(offset + id);
    const project = arrange(panel);
    // Keep the turned hem at v=0 even after removing pleats or adding a
    // point on the skirt. Measure against the tessellated outline so the
    // dark binding follows the exact visible silhouette of a curved cut.
    const skirt = pattern.kind === "skirt";
    const p0 = project(points[0] as IPoint2);
    const p1 = project({ x: (points[0] as IPoint2).x, y: (points[0] as IPoint2).y + 1 });
    const metres = Math.hypot(p1.u - p0.u, p1.v - p0.v);
    for (const pt of points) {
      const { x, y, z, u, v } = project(pt);
      positions.push(x, y, z);
      rest.push(u, v);
      panelIds.push(index);
      if (skirt) {
        let hem = pt.y;
        for (let j = 0; j < boundary; j += 1) {
          const a = points[j] as IPoint2;
          const b = points[(j + 1) % boundary] as IPoint2;
          if (pt.x < Math.min(a.x, b.x) || pt.x > Math.max(a.x, b.x)) continue;
          if (a.x === b.x) hem = Math.max(hem, a.y, b.y);
          else hem = Math.max(hem, a.y + ((b.y - a.y) * (pt.x - a.x)) / (b.x - a.x));
        }
        uv.push(u, (hem - pt.y) * metres);
      } else uv.push(u, v);
    }
    groups.push({ id: panel.id, start: indices.length, count: tri.indices.length });
    const back = panel.placement === "back";
    for (let k = 0; k < tri.indices.length; k += 3) {
      const a = offset + (tri.indices[k] as number);
      const b = offset + (tri.indices[k + 1] as number);
      const c = offset + (tri.indices[k + 2] as number);
      indices.push(a, back ? b : c, back ? c : b);
    }
  }
  const seen = new Set<number>();
  for (const [a, b, s] of pairs) {
    const i = a.edge.marks.get(a.t) as number;
    const j = b.edge.marks.get(b.t) as number;
    const pair = key(Math.min(i, j), Math.max(i, j));
    if (i === j || seen.has(pair)) continue;
    seen.add(pair);
    seams.push([
      i,
      j,
      { strength: s.strength ?? 1, ...(s.tear === undefined ? {} : { tear: s.tear }) },
    ] as IPatternSeamEntry);
  }
  const rest2d = Float32Array.from(rest);
  const mesh: IPatternMesh = {
    positions: Float32Array.from(positions),
    rest2d,
    rest: rest2d,
    uv: Float32Array.from(uv),
    indices: Uint32Array.from(indices),
    seams,
    pins: [...pins],
    pinnedElastic,
    elastic,
    panelIds: Uint16Array.from(panelIds),
    groups,
  };
  mesh.anchors = attachAnchors(mesh, options.body, options.frame);
  return mesh;
}
