import {
  type IPatternBody,
  type IPatternFrame,
  type IPatternMeshOptions,
  attachAnchors,
  sections,
  waistHeight,
} from "./fit.js";
import type { IPatternMesh, IPatternMeshGroup, IPatternSeamEntry } from "./mesh-types.js";
/**
 * 5-column knife-pleat mesher (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/pattern-pleats.js` (MIT): a pressed skirt has a ridge and a
 * return at every pleat. Each pleat is five columns wide (flat, ridge, inward return, pressed edge,
 * outer face), the rest wrap follows the hip envelope, creases carry their rest angle, and the
 * optional seated pose lays each warp over the lap by arc length (`seatPleats`).
 */
import { type IPattern, type IPatternPanel, type IPatternPoint, sampleEdge } from "./pattern.js";
import { seatPleats } from "./seated-pleats.js";

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const smooth = (t: number): number => {
  const v = clamp(t, 0, 1);
  return v * v * (3 - 2 * v);
};
const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;
const mixPoint = (p: { x: number; y: number }, q: { x: number; y: number }, t: number) => ({
  x: lerp(p.x, q.x, t),
  y: lerp(p.y, q.y, t),
});
// Unfolded and projected distances within a single repeated unit. A negative
// change of projected distance folds the material back behind the outer face.
const flat = [0, 0.215, 0.404, 0.613, 0.804, 1] as const;
const knife = [0, 0.305, 0.58, 0.375, 0.64, 1] as const;
const height = [0.7, 0.88, 1, 0, 0.34, 0.7] as const;
// A return consumes fabric on both its inward and outward runs.
const foldedLength = 1 + 2 * (knife[2] - knife[3]);

function at<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error(`Pattern pleat index ${index} is missing.`);
  return value;
}

function along(panel: IPatternPanel, a: number, b: number, t: number): { x: number; y: number } {
  return t <= 0.5 ? sampleEdge(panel, a, t * 2) : sampleEdge(panel, b, t * 2 - 1);
}

function sample(panel: IPatternPanel, t: number, f: number): { x: number; y: number } {
  const left = along(panel, 4, 5, 1 - t);
  const right = along(panel, 1, 2, t);
  const upper = sampleEdge(panel, 0, f);
  const lower = sampleEdge(panel, 3, 1 - f);
  const top = mixPoint(at(panel.points, 0), at(panel.points, 1), f);
  const bottom = mixPoint(at(panel.points, 4), at(panel.points, 3), f);
  const side = mixPoint(left, right, f);
  const straight = mixPoint(top, bottom, t);
  const cut = mixPoint(upper, lower, t);
  return { x: side.x + cut.x - straight.x, y: side.y + cut.y - straight.y };
}

function joins(pattern: IPattern, chains: ReadonlyMap<string, number[][]>): IPatternSeamEntry[] {
  const result: IPatternSeamEntry[] = [];
  const seen = new Set<number>();
  function range(s: { panel: string; edge: number; start?: number; end?: number }) {
    const chain = chains.get(s.panel)?.[s.edge];
    if (chain === undefined) throw new Error("Seam references a missing panel edge.");
    const start = Math.round((s.start ?? 0) * (chain.length - 1));
    const end = Math.round((s.end ?? 1) * (chain.length - 1));
    return {
      steps: Math.abs(end - start),
      at: (t: number) => at(chain, Math.round(lerp(start, end, t))),
    };
  }
  for (const s of pattern.seams) {
    const a = range(s.a);
    const b = range(s.b);
    const n = Math.max(1, a.steps, b.steps);
    for (let i = 0; i <= n; i += 1) {
      const x = a.at(i / n);
      const y = b.at(i / n);
      const k = Math.min(x, y) * 65536 + Math.max(x, y);
      if (x === y || seen.has(k)) continue;
      seen.add(k);
      result.push([
        x,
        y,
        { strength: s.strength ?? 1, ...(s.tear === undefined ? {} : { tear: s.tear }) },
      ] as IPatternSeamEntry);
    }
  }
  return result;
}

/** Mesh a knife-pleated skirt block: `5 × pleats` columns per panel, crease list and seated-lap guide. */
export function pleatedMesh(pattern: IPattern, options: IPatternMeshOptions = {}): IPatternMesh {
  const { body, frame, item, layer = 0 } = options;
  const pleats = pattern.pleats;
  if (pleats === undefined) throw new Error("A pleated mesh needs pattern.pleats.");
  const count = clamp(Math.round(pleats.count * 0.5), 4, 16);
  const depth = clamp(pleats.depth, 3, 45) * 0.001;
  const waist = waistHeight(frame);
  const size = clamp((frame?.stature || 170) / 170, 0.65, 1.45);
  const { offset = 3, ease = 0, length = 100, autoSize = true } = item?.regions?.whole?.fit ?? {};
  const sy = (autoSize ? size : 1) * 0.001 * (length / 100);
  const seated = Boolean(frame?.seated && frame.restPositions && body?.jointNames);
  const extra = 0.001 * (offset + 2 + layer * 2.5);
  const originFrame: IPatternFrame | undefined = seated
    ? { ...frame, positions: frame?.restPositions }
    : frame;
  const cutWaist = seated ? waistHeight(originFrame) : waist;
  const { at: sectionAt } = sections(body, originFrame, cutWaist, extra);
  const rows = Math.max(
    4,
    Math.ceil(
      Math.max(...pattern.panels.map(({ points: p }) => Math.abs(at(p, 3).y - at(p, 0).y))) /
        (pattern.spacing || 30) /
        2,
    ),
  );
  const cols = 5 * count;
  const width = cols + 1;
  if (width * (rows * 2 + 1) * pattern.panels.length > 64_000)
    throw new Error("Increase particle spacing for this cut.");
  const positions: number[] = [];
  const indices: number[] = [];
  const groups: IPatternMeshGroup[] = [];
  const panelIds: number[] = [];
  const rest: number[] = [];
  const uv: number[] = [];
  const grain: number[] = [];
  const pins = new Set<number>();
  const elastic: IPatternMesh["elastic"] = [];
  const pinnedElastic = new Set<IPatternMesh["elastic"][number][2]>();
  const creases: Array<[number, number]> = [];
  const chains = new Map<string, number[][]>();
  for (const [index, panel] of pattern.panels.entries()) {
    const start = indices.length;
    const base = positions.length / 3;
    const back = panel.placement === "back";
    const sign = back ? -1 : 1;
    const rot = ((panel.rotation || 0) * Math.PI) / 180;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const origin = sample(panel, 0, 0.5);
    const points: Array<{ x: number; y: number }> = [];
    const edge: number[][] = Array.from({ length: 6 }, () => []);
    const id = (j: number, i: number): number => base + j * width + i;
    const mirrored = at(panel.points, 0).x > at(panel.points, 1).x;
    const hem = Array.from({ length: width }, (_, i) =>
      sample(panel, 1, (Math.floor(i / 5) + at(flat, i % 5)) / count),
    );
    for (let j = 0; j <= rows * 2; j += 1) {
      const t = j / (rows * 2);
      const open = smooth((t - 0.065) / 0.86);
      const left = along(panel, 4, 5, 1 - t);
      const right = along(panel, 1, 2, t);
      const mid = (right.x + left.x) * 0.5 - origin.x;
      const half = Math.abs(right.x - left.x) * 0.5;
      const v = Math.min(1, t * 2);
      const control = pattern.block === "knife" ? 238 : 243;
      const baseHalf = lerp(lerp(180, control, v), lerp(control, 250, v), v);
      const waistEase =
        clamp(((half - baseHalf) * 0.002) / Math.PI, -0.012, 0.25) * (1 - smooth(t * 2));
      const flare = (Math.max(0, half - 250) * 0.00041 * (autoSize ? size : 1)) / foldedLength;
      const spread = smooth(t * 2) * 0.0015 + ease * 0.00122;
      let arc = 0;
      for (let i = 0; i <= cols; i += 1) {
        const col = i % 5;
        const fold = Math.floor(i / 5);
        const f = (fold + at(flat, col)) / count;
        const p = sample(panel, t, f);
        points.push(p);
        const dy = (p.y - origin.y) * sy;
        const projected = (fold + lerp(at(flat, col), at(knife, col), open)) / count;
        const edgeShift = (p.x - lerp(left.x, right.x, f)) / Math.max(1, 2 * half);
        const u = clamp((mirrored ? 1 - projected : projected) + edgeShift, 0, 1);
        const angle = (u - 0.5) * Math.PI;
        const h = cutWaist - Math.min(0.203 * size, dy);
        const pos = sectionAt(h, u, Number(back));
        // Hang the skirt from the hip envelope. The inner crease has room
        // to fold back towards the body without crossing it at the seat.
        const d = depth * open;
        // Start at the pattern grain and hemline. A sideways sweep or lift
        // here would become part of the solver's rest shape even after settling.
        const radius = waistEase + (flare + spread) * smooth(t * 1.7) + d * at(height, col);
        const x = pos.x + radius * Math.sin(angle) + mid * 0.001;
        const z = pos.z + sign * radius * Math.cos(angle);
        const y = cutWaist - dy;
        positions.push(
          cs * x + sn * z + (panel.offsetX || 0) * 0.001,
          y + (panel.offsetY || 0) * 0.001,
          cs * z - sn * x + (panel.offsetZ || 0) * 0.001,
        );
        if (i) {
          const k = positions.length - 3;
          arc += Math.hypot(
            (positions[k] as number) - (positions[k - 3] as number),
            (positions[k + 1] as number) - (positions[k - 2] as number),
            (positions[k + 2] as number) - (positions[k - 1] as number),
          );
        }
        rest.push(arc, -dy);
        uv.push(arc, Math.max(0, (at(hem, i).y - p.y) * sy));
        panelIds.push(index);
        const k = id(j, i);
        if (j === 0) edge[0]?.push(k);
        if (i === cols) for (const g of j === rows ? [1, 2] : [j < rows ? 1 : 2]) edge[g]?.push(k);
        if (j === rows * 2) edge[3]?.push(k);
        if (i === 0) for (const g of j === rows ? [4, 5] : [j < rows ? 5 : 4]) edge[g]?.push(k);
        if (j > 0) {
          if (col === 2 || col === 3) creases.push([k - width, k]);
          if (i > 0) {
            const a = k - width - 1;
            const b = k - width;
            const c = k - 1;
            if (back !== mirrored) indices.push(a, b, c, c, b, k);
            else indices.push(a, c, b, c, k, b);
          }
        }
      }
      for (let i = 0; i <= cols; i += 1) {
        const slot = 2 * id(j, i);
        rest[slot] = (rest[slot] as number) - arc * 0.5;
      }
    }
    // Arc length measured from the left seam varies across rows. Using it
    // as the warp coordinate shears the yarn farther and farther to the
    // right. Follow the same ends down each pleat, gauged at the lower hip.
    const gauge = Math.round(rows * 1.5);
    for (let j = 0; j <= rows * 2; j += 1) {
      const opened = smooth((j / (2 * rows) - 0.065) / 0.86);
      for (let i = 0; i <= cols; i += 1) {
        grain.push(uv[2 * id(gauge, i)] as number, i, opened * Math.min(depth / 0.028, 1));
      }
    }
    for (const k of [3, 4, 5]) edge[k]?.reverse();
    chains.set(panel.id, edge);
    for (const [k, q] of panel.points.entries()) {
      const line = at(edge, k);
      if (q.pin) for (const v of line) pins.add(v);
      if (q.elastic?.enabled) {
        if (q.pin) pinnedElastic.add(q.elastic);
        for (let t = 1; t < line.length; t += 1)
          elastic.push([at(line, t - 1), at(line, t), q.elastic]);
      }
    }
    for (const pin of pattern.pins.filter((p) => p.panel === panel.id)) {
      let nearest = 0;
      let best = Number.POSITIVE_INFINITY;
      for (const [k, p] of points.entries()) {
        const d = (p.x - pin.x) ** 2 + (p.y - pin.y) ** 2;
        if (d < best) {
          best = d;
          nearest = k;
        }
      }
      pins.add(base + nearest);
    }
    groups.push({ id: panel.id, start, count: indices.length - start, grain: panel.grain || 0 });
  }
  const rest2d = Float32Array.from(rest);
  const mesh: IPatternMesh = {
    positions: Float32Array.from(positions),
    rest2d,
    rest: rest2d,
    uv: Float32Array.from(uv),
    indices: Uint32Array.from(indices),
    pleats,
    rowWidth: width,
    grain: Float32Array.from(grain),
    creases,
    seams: joins(pattern, chains),
    pins: [...pins],
    pinnedElastic,
    elastic,
    panelIds: Uint16Array.from(panelIds),
    groups,
  };
  if (seated)
    seatPleats(mesh, body as IPatternBody, frame as IPatternFrame, {
      width,
      rows: 2 * rows + 1,
      waist,
      at: sections(body, frame, waist, extra).at,
      size,
      depth,
      heights: height,
      panels: pattern.panels,
    });
  mesh.anchors = attachAnchors(mesh, options.body, options.frame);
  return mesh;
}

export type { IPatternPoint };
