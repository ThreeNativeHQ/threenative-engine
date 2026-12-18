/**
 * 2D millimetre garment patterns (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/pattern.js` (MIT, (c) 2026 Avetis Zakharyan and Humanoit
 * contributors). Panels are closed lists of quadratic Bézier corners in millimetres, with optional
 * corner pins, rubber-band elastics and parametric seam spans between panel edges. Every edit keeps
 * seam spans attached to their edges, so a split or cut never silently drops a seam.
 */

export type PatternKind = "skirt" | "shirt" | "dress" | "custom";

export interface IPatternElastic {
  readonly enabled: boolean;
  readonly ratio: number;
  readonly strength: number;
}

export interface IPatternPoint {
  x: number;
  y: number;
  cx?: number;
  cy?: number;
  pin?: boolean;
  elastic?: IPatternElastic;
}

export interface IPatternLayout {
  x: number;
  y: number;
}

export interface IPatternPanel {
  id: string;
  name: string;
  placement: "front" | "back";
  grain: number;
  points: IPatternPoint[];
  offsetX?: number;
  offsetY?: number;
  offsetZ?: number;
  rotation?: number;
  layout?: IPatternLayout;
}

export interface IPatternSpan {
  panel: string;
  edge: number;
  start?: number;
  end?: number;
}

export interface IPatternSeam {
  a: IPatternSpan;
  b: IPatternSpan;
  strength?: number;
  tear?: number;
}

export interface IPatternPin {
  panel: string;
  x: number;
  y: number;
}

export interface IPatternPleats {
  count: number;
  depth: number;
  press: number;
  stitch: number;
  hem: number;
}

export interface IPattern {
  kind: PatternKind;
  panels: IPatternPanel[];
  seams: IPatternSeam[];
  pins: IPatternPin[];
  spacing: number;
  block?: "knife";
  pleats?: IPatternPleats;
}

export interface IPoint2 {
  x: number;
  y: number;
}

const KINDS: readonly PatternKind[] = ["skirt", "shirt", "dress", "custom"];

const clamp = (n: number, a: number, b: number): number => Math.min(b, Math.max(a, n));
const num = (
  raw: unknown,
  fallback: number,
  a = Number.NEGATIVE_INFINITY,
  b = Number.POSITIVE_INFINITY,
): number => (typeof raw === "number" && Number.isFinite(raw) ? clamp(raw, a, b) : fallback);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp = (a: IPoint2, b: IPoint2, t: number): IPoint2 => ({
  x: mix(a.x, b.x, t),
  y: mix(a.y, b.y, t),
});
const distance = (p: IPoint2, q: IPoint2): number => Math.hypot(p.x - q.x, p.y - q.y);
const control = (p: IPatternPoint): p is IPatternPoint & { cx: number; cy: number } =>
  typeof p.cx === "number" &&
  Number.isFinite(p.cx) &&
  typeof p.cy === "number" &&
  Number.isFinite(p.cy);
const validId = (id: unknown): id is string =>
  typeof id === "string" &&
  id.length > 0 &&
  id.length <= 80 &&
  !(id in Object.prototype) &&
  !["whole", "prototype"].includes(id);
const point = (
  x: number,
  y: number,
  cx: number | null = null,
  cy: number | null = null,
): IPatternPoint => (cx === null || cy === null ? { x, y } : { x, y, cx, cy });
const elastic = (): IPatternElastic => ({ enabled: true, ratio: 0.95, strength: 0.7 });

function at<T>(values: readonly T[], index: number, label: string): T {
  const value = values[index];
  if (value === undefined) throw new Error(`Pattern ${label} ${index} is missing.`);
  return value;
}

/** Build the default block for a garment kind. */
export function createPattern(kind: PatternKind = "skirt"): IPattern {
  const patternKind = KINDS.includes(kind) ? kind : "skirt";
  const skirt = patternKind === "skirt";
  const custom = patternKind === "custom";
  const dress = patternKind === "dress";
  const pattern: IPattern = {
    kind: patternKind,
    panels: [],
    seams: [],
    pins: [],
    spacing: dress ? 34 : 30,
  };
  const ids = custom ? ["front"] : ["front", "back"];
  for (const id of ids) {
    const front = id === "front";
    const x = 365;
    const y = front ? 30 : dress ? 1055 : 660;
    const p = (a: number, b: number, c: number | null = null, d: number | null = null) =>
      point(x + a, y + b, c === null ? null : x + c, d === null ? null : y + d);
    const points: IPatternPoint[] = skirt
      ? [
          { ...p(-180, 0), pin: true, elastic: elastic() },
          p(180, 0, 243, 74),
          p(250, 195),
          p(331, 488, 0, 524),
          p(-331, 488),
          p(-250, 195, -243, 74),
        ]
      : custom
        ? [{ ...p(-150, 0), pin: true }, p(150, 0), p(150, 320), p(-150, 320)]
        : [
            { ...p(-142, 18), pin: true },
            p(-79, 0, 0, front ? 160 : 108),
            { ...p(79, 0), pin: true },
            p(142, 18, 124, 147),
            p(225, 198, 215, 275),
            p(184, 363, 235, 430),
            ...(dress
              ? [p(254, 555), p(342, 905, 0, 938), p(-342, 905), p(-254, 555, -235, 430)]
              : [p(235, 519, 0, 543), p(-235, 519, -235, 430)]),
            p(-184, 363, -215, 275),
            p(-225, 198, -124, 147),
          ];
    pattern.panels.push({
      id,
      name: front ? "Front" : "Back",
      placement: front ? "front" : "back",
      grain: 0,
      points,
    });
  }
  // Back stays in anatomical x, as seen through the front. Both contours
  // therefore use the same edge direction even though their normals oppose.
  if (!custom)
    for (const edge of skirt
      ? [1, 2, 4, 5]
      : dress
        ? [0, 2, 4, 5, 6, 8, 9, 10]
        : [0, 2, 4, 5, 7, 8]) {
      const span = (panel: string): IPatternSpan => ({ panel, edge, start: 0, end: 1 });
      pattern.seams.push({ a: span("front"), b: span("back") });
    }
  return pattern;
}

/** One point on a panel edge (a straight line, or the quadratic Bézier when the edge has a handle). */
export function sampleEdge(panel: IPatternPanel, edge: number, t: number): IPoint2 {
  const points = panel.points;
  const a = at(points, edge, "point");
  const b = at(points, (edge + 1) % points.length, "point");
  if (!control(a)) return lerp(a, b, t);
  const s = 1 - t;
  return {
    x: s * s * a.x + 2 * t * s * a.cx + t * t * b.x,
    y: s * s * a.y + 2 * t * s * a.cy + t * t * b.y,
  };
}

/** Length in millimetres of an edge span. */
export function edgeLength(panel: IPatternPanel, edge: number, start = 0, end = 1): number {
  let p = sampleEdge(panel, edge, start);
  let sum = 0;
  const n = control(at(panel.points, edge, "point")) ? 32 : 1;
  for (let i = 1; i <= n; i += 1) {
    const q = sampleEdge(panel, edge, mix(start, end, i / n));
    sum += distance(p, q);
    p = q;
  }
  return sum;
}

/** Tesselated outline of a panel, starting at point 0. */
export function outline(panel: IPatternPanel, steps = 10): IPoint2[] {
  const path: IPoint2[] = [];
  panel.points.forEach((p, i) => {
    const n = control(p) ? steps : 1;
    for (let j = 0; j < n; j += 1) path.push(sampleEdge(panel, i, j / n));
  });
  return path;
}

/** True when a millimetre point lies inside the panel outline. */
export function insidePanel(panel: IPatternPanel, p: IPoint2): boolean {
  const path = outline(panel);
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i, i += 1) {
    const a = at(path, i, "outline");
    const b = at(path, j, "outline");
    if (a.y > p.y !== b.y > p.y && p.x < a.x + ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y))
      inside = !inside;
  }
  return inside;
}

/** Millimetres from a point to the closest edge of the outline. */
function outlineDistance(panel: IPatternPanel, p: IPoint2): number {
  const path = outline(panel);
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < path.length; i += 1) {
    const a = at(path, i, "outline");
    const b = at(path, (i + 1) % path.length, "outline");
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    best = Math.min(best, distance(p, lerp(a, b, t)));
  }
  return best;
}

const cross = (a: IPoint2, b: IPoint2, c: IPoint2): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function crosses(a: IPoint2, b: IPoint2, c: IPoint2, d: IPoint2): boolean {
  if (
    Math.min(a.x, b.x) > Math.max(c.x, d.x) ||
    Math.min(c.x, d.x) > Math.max(a.x, b.x) ||
    Math.min(a.y, b.y) > Math.max(c.y, d.y) ||
    Math.min(c.y, d.y) > Math.max(a.y, b.y)
  )
    return false;
  return cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0;
}

/** Validate an untrusted pattern document; throws with a readable reason. */
export function validatePattern(pattern: unknown): true {
  const bad = (message: string): never => {
    throw new Error(message);
  };
  const value = pattern as Partial<IPattern> | null | undefined;
  if (!Array.isArray(value?.panels) || value.panels.length === 0 || value.panels.length > 64)
    bad("A pattern needs 1–64 panels.");
  const sizes = new Map<string, number>();
  for (const raw of value?.panels ?? []) {
    const panel = raw as Partial<IPatternPanel>;
    if (!validId(panel?.id) || sizes.has(panel.id)) bad("Each panel needs its own unique ID.");
    const id = panel.id as string;
    const points = panel.points;
    if (!Array.isArray(points) || points.length < 3 || points.length > 256)
      bad("Use 3–256 points per panel.");
    const valid = (n: unknown): boolean =>
      typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 50_000;
    for (let i = 0; i < (points as IPatternPoint[]).length; i += 1) {
      const list = points as IPatternPoint[];
      const p = at(list, i, "point");
      const q = list[(i + 1) % list.length];
      if (
        !valid(p?.x) ||
        !valid(p?.y) ||
        ((p.cx != null || p.cy != null) && (!valid(p.cx) || !valid(p.cy)))
      )
        bad("Invalid pattern coordinates.");
      if (!q || distance(p, q) < 0.1) bad("Separate adjacent points by at least 0.1 mm.");
    }
    sizes.set(id, (points as IPatternPoint[]).length);
    const path = outline(panel as IPatternPanel);
    const n = path.length;
    let area = 0;
    for (let i = 0; i < n; i += 1) {
      const a = at(path, i, "outline");
      const b = at(path, (i + 1) % n, "outline");
      area += a.x * b.y - a.y * b.x;
      for (let j = i + 2; j < n - (i === 0 ? 1 : 0); j += 1) {
        if (crosses(a, b, at(path, j, "outline"), at(path, (j + 1) % n, "outline")))
          bad("Panel outline crosses itself.");
      }
    }
    if (Math.abs(area) < 2) bad("Panel area must be at least 1 mm².");
  }
  const seams = value?.seams;
  if (!Array.isArray(seams) || seams.length > 1024) bad("Invalid seam list.");
  for (const seam of seams ?? []) {
    for (const e of [seam?.a, seam?.b]) {
      if (
        e == null ||
        !sizes.has(e.panel) ||
        !Number.isInteger(e.edge) ||
        e.edge < 0 ||
        e.edge >= (sizes.get(e.panel) as number) ||
        ![e.start ?? 0, e.end ?? 1].every((t) => Number.isFinite(t) && t >= 0 && t <= 1) ||
        Math.abs((e.start ?? 0) - (e.end ?? 1)) < 1e-6
      )
        bad("Seam span is missing or empty.");
    }
  }
  const pins = value?.pins;
  if (
    !Array.isArray(pins) ||
    pins.length > 4096 ||
    pins.some(
      (p) =>
        p == null ||
        !sizes.has(p.panel) ||
        typeof p.x !== "number" ||
        !Number.isFinite(p.x) ||
        typeof p.y !== "number" ||
        !Number.isFinite(p.y),
    )
  )
    bad("Invalid pattern pin.");
  return true;
}

/** An explicit allowlist keeps transient triangulation buffers out of saves. */
export function normalizePattern(
  value: unknown,
  kind: PatternKind = "skirt",
  strict = false,
): IPattern {
  try {
    validatePattern(value);
    const source = value as IPattern;
    const panels = source.panels.map((p): IPatternPanel => {
      const panel: IPatternPanel = {
        id: p.id,
        name: String(p.name || p.id).slice(0, 96),
        placement: p.placement === "back" ? "back" : "front",
        grain: num(p.grain, 0, -360, 360),
        points: p.points.map((q): IPatternPoint => {
          const v: IPatternPoint = point(q.x, q.y, q.cx ?? null, q.cy ?? null);
          if (q.pin) v.pin = true;
          if (q.elastic)
            v.elastic = {
              enabled: Boolean(q.elastic.enabled),
              ratio: num(q.elastic.ratio, 0.95, 0.1, 2),
              strength: num(q.elastic.strength, 0.7, 0, 1),
            };
          return v;
        }),
      };
      for (const key of ["offsetX", "offsetY", "offsetZ", "rotation"] as const) {
        const raw = p[key];
        if (typeof raw === "number" && Number.isFinite(raw)) panel[key] = num(raw, 0, -5000, 5000);
      }
      if (p.layout) panel.layout = { x: num(p.layout.x, 0), y: num(p.layout.y, 0) };
      return panel;
    });
    const span = (e: IPatternSpan): IPatternSpan => ({
      panel: e.panel,
      edge: e.edge,
      start: e.start ?? 0,
      end: e.end ?? 1,
    });
    const seams = source.seams.map((s): IPatternSeam => {
      const seam: IPatternSeam = { a: span(s.a), b: span(s.b) };
      if (s.strength != null) seam.strength = num(s.strength, 1, 0, 1);
      if (s.tear != null) seam.tear = num(s.tear, 1.5, 1, 10);
      return seam;
    });
    const pattern: IPattern = {
      kind: KINDS.includes(source.kind) ? source.kind : kind,
      panels,
      seams,
      pins: source.pins.map((p) => ({ panel: p.panel, x: num(p.x, 0), y: num(p.y, 0) })),
      spacing: num(source.spacing, 30, 5, 100),
    };
    if (pattern.kind === "skirt" && source.block === "knife") pattern.block = "knife";
    if (pattern.kind === "skirt" && source.pleats) {
      const p = source.pleats;
      pattern.pleats = {
        count: 2 * Math.round(num(p.count, 16, 8, 32) / 2),
        depth: num(p.depth, 28, 3, 45),
        press: num(p.press, 85, 0, 100),
        stitch: num(p.stitch, 105, 0, 250),
        hem: num(p.hem, 22, 0, 60),
      };
    }
    return pattern;
  } catch (error) {
    if (strict) throw error;
    return createPattern(kind);
  }
}

/** Mirror a panel around its vertical centre line, as for the other side of a symmetric cut. */
export function mirrorPanel(panel: IPatternPanel, id: string): IPatternPanel {
  const copy = structuredClone(panel);
  const xs = copy.points.map((p) => p.x);
  const axis = Math.min(...xs) + Math.max(...xs);
  copy.id = id;
  copy.name = `${copy.name || panel.id} mirror`;
  if (copy.layout) copy.layout.x = axis - copy.layout.x;
  copy.grain = copy.grain ? -copy.grain : 0;
  if (copy.offsetX) copy.offsetX = -copy.offsetX;
  if (copy.rotation) copy.rotation = -copy.rotation;
  for (const p of copy.points) {
    p.x = axis - p.x;
    if (control(p)) p.cx = axis - p.cx;
  }
  return copy;
}

function getPanel(pattern: IPattern, id: string): IPatternPanel {
  const panel = pattern.panels.find((p) => p.id === id);
  if (!panel) throw new Error("Unknown panel.");
  return panel;
}

// Split a directed seam into as many directed seam pairs as the edit requires;
// the opposite edge keeps its original arc, including reversed sewing.
function outOfSpan(span: IPatternSpan, t: number): boolean {
  const start = span.start ?? 0;
  const end = span.end ?? 1;
  return t <= Math.min(start, end) || t >= Math.max(start, end);
}

function splitSeams(pattern: IPattern, id: string, edge: number, t: number): void {
  const all: IPatternSeam[] = [];
  for (const seam of pattern.seams) {
    const cuts = new Set<number>([0, 1]);
    for (const s of [seam.a, seam.b])
      if (s.panel === id && s.edge === edge && !outOfSpan(s, t))
        cuts.add((t - (s.start ?? 0)) / ((s.end ?? 1) - (s.start ?? 0)));
    const times = [...cuts].sort((a, b) => a - b);
    const span = (s: IPatternSpan, l: number, r: number): IPatternSpan => {
      const start = mix(s.start ?? 0, s.end ?? 1, l);
      const end = mix(s.start ?? 0, s.end ?? 1, r);
      const e: IPatternSpan = { ...s, start, end };
      if (s.panel !== id || s.edge < edge) return e;
      if (s.edge > edge) return { ...e, edge: s.edge + 1 };
      const first = (start + end) * 0.5 < t;
      const remap = (v: number): number => clamp(first ? v / t : (v - t) / (1 - t), 0, 1);
      return { ...e, edge: edge + Number(!first), start: remap(start), end: remap(end) };
    };
    for (let i = 1; i < times.length; i += 1) {
      const l = at(times, i - 1, "cut");
      const r = at(times, i, "cut");
      if (r - l > 1e-7) all.push({ ...seam, a: span(seam.a, l, r), b: span(seam.b, l, r) });
    }
  }
  pattern.seams = all;
}

/** Insert a point along an edge, keeping seam spans on the two new edges. */
export function splitEdge(pattern: IPattern, panelId: string, edge: number, t = 0.5): number {
  const panel = getPanel(pattern, panelId);
  const points = panel.points;
  if (!(t > 0 && t < 1 && points[edge])) throw new Error("Split inside an existing edge.");
  const a = at(points, edge, "point");
  const b = at(points, (edge + 1) % points.length, "point");
  const sampled = sampleEdge(panel, edge, t);
  const p: IPatternPoint = { ...structuredClone(a), ...sampled };
  if (distance(a, p) < 0.1 || distance(p, b) < 0.1)
    throw new Error("Too close to an existing point.");
  if (control(a)) {
    p.cx = mix(a.cx, b.x, t);
    p.cy = mix(a.cy, b.y, t);
    a.cx = mix(a.x, a.cx, t);
    a.cy = mix(a.y, a.cy, t);
  }
  points.splice(edge + 1, 0, p);
  splitSeams(pattern, panelId, edge, t);
  return edge + 1;
}

/** Remove a panel corner, re-parameterising the seams of its two edges onto the merged edge. */
export function removePoint(pattern: IPattern, panelId: string, index: number): void {
  const panel = getPanel(pattern, panelId);
  const points = panel.points;
  if (!points[index] || points.length <= 3) throw new Error("Keep at least three points.");
  const prev = (index + points.length - 1) % points.length;
  const a = edgeLength(panel, prev);
  const b = edgeLength(panel, index);
  const split = a / (a + b);
  const previous = at(points, prev, "point");
  previous.cx = undefined;
  previous.cy = undefined;
  for (const seam of pattern.seams)
    for (const s of [seam.a, seam.b]) {
      if (s.panel !== panelId) continue;
      if (s.edge === prev || s.edge === index) {
        const t = s.edge === prev ? 0 : split;
        const r = s.edge === prev ? split : 1;
        s.start = mix(t, r, s.start ?? 0);
        s.end = mix(t, r, s.end ?? 1);
        s.edge = prev;
      }
      if (s.edge > index) s.edge -= 1;
    }
  points.splice(index, 1);
}

/** Cut a panel along the line between two edge points, returning the new panel's ID. */
export function cutPanel(
  pattern: IPattern,
  panelId: string,
  a: { edge: number; t: number },
  b: { edge: number; t: number },
): string {
  if (a.edge === b.edge) throw new Error("Choose two different edges for the cut.");
  const draft = structuredClone(pattern);
  const panel = getPanel(draft, panelId);
  const cuts = [a, b]
    .sort((u, v) => v.edge - u.edge)
    .map(({ edge, t }) => {
      const i =
        t <= 1e-6
          ? edge
          : t >= 1 - 1e-6
            ? (edge + 1) % panel.points.length
            : splitEdge(draft, panelId, edge, t);
      return at(panel.points, i, "point");
    });
  const all = panel.points;
  const [i, j] = cuts.map((p) => all.indexOf(p)).sort((u, v) => u - v) as [number, number];
  if (j - i < 2 || all.length - j + i < 2) throw new Error("Cut across the inside of the panel.");
  const midpoint = lerp(at(all, i, "point"), at(all, j, "point"), 0.5);
  if (!insidePanel(panel, midpoint)) throw new Error("The cut must stay inside the panel.");
  let n = 2;
  while (draft.panels.some((p) => p.id === `${panelId}-${n}`)) n += 1;
  const other: IPatternPanel = { ...panel, id: `${panelId}-${n}`, name: `${panel.name} ${n}` };
  // Retain the original arrangement frame on both pieces.
  const center = {
    x: (Math.min(...all.map((p) => p.x)) + Math.max(...all.map((p) => p.x))) / 2,
    y: Math.min(...all.map((p) => p.y)),
  };
  panel.layout = other.layout = panel.layout || center;
  panel.points = [...all.slice(i, j), point(at(all, j, "point").x, at(all, j, "point").y)];
  other.points = [
    ...all.slice(j),
    ...all.slice(0, i),
    point(at(all, i, "point").x, at(all, i, "point").y),
  ];
  draft.panels.push(other);
  for (const s of draft.seams)
    for (const span of [s.a, s.b]) {
      if (span.panel !== panelId) continue;
      if (span.edge >= i && span.edge < j) span.edge -= i;
      else {
        span.panel = other.id;
        span.edge = (span.edge + all.length - j) % all.length;
      }
    }
  // insidePanel() excludes pins on some edges and corners. Keep those with
  // the piece whose outline they touch.
  for (const pin of draft.pins)
    if (
      pin.panel === panelId &&
      !insidePanel(panel, pin) &&
      outlineDistance(other, pin) < outlineDistance(panel, pin) + 1e-6
    )
      pin.panel = other.id;
  validatePattern(draft);
  Object.assign(pattern, draft);
  return other.id;
}
