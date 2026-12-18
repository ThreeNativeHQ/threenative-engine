/**
 * CLO3D / Marvelous Designer `.zmod` modular block importer (PRD-1014).
 *
 * Ported from Humanoit `src/clothing/wardrobe-zmod.js` (MIT): a `.zmod` zip carries a `.blo` editor
 * block whose `listPattern` parts hold native 2D lines with saved metric boundary samples. Each line
 * is fitted with successive quadratic Bézier segments, grainlines and rubber-band elastics carry
 * over, P2P joins become parametric seam pairs, and parts are packed in a row with top-edge pins.
 * Malformed buffers fail with `MetaHumanAssetError`.
 */
import { MetaHumanAssetError } from "../../errors.js";
import type { IPattern, IPatternPanel, IPatternSeam, IPatternSpan } from "./pattern.js";
import { validatePattern } from "./pattern.js";
import {
  type CloField,
  type CloMap,
  type IPhysicalPreview,
  type IZfabFabric,
  type IZfabRegion,
  extractRecord,
  fieldList,
  fields,
  physicalPreview,
  physicalRecord,
} from "./zfab.js";

const text = new TextDecoder();
const view = (bytes: unknown): DataView => {
  check(bytes instanceof Uint8Array, "Expected a binary record.");
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
};

function check(
  condition: unknown,
  message: string,
  code: "TN_MH_SCHEMA" | "TN_MH_LENGTH" | "TN_MH_INDEX_RANGE" = "TN_MH_SCHEMA",
): asserts condition {
  if (!condition) throw new MetaHumanAssetError(code, message);
}

function recordField(row: CloMap, key: string): Uint8Array {
  const value = row.get(key);
  check(value instanceof Uint8Array, `Missing map field ${key}.`);
  return value;
}

const map = (row: CloMap, key: string): CloMap => fields(recordField(row, key));
const list = (row: CloMap, key: string, max = 512): CloMap[] =>
  fieldList(recordField(row, key), max);
const numeric = (row: CloMap, key: string): number => {
  const value = row.get(key);
  check(typeof value === "number" && Number.isFinite(value), `Missing numeric field ${key}.`);
  return value;
};
const label = (row: CloMap, key: string): string => {
  const value = row.get(key);
  check(value instanceof Uint8Array, `Missing label field ${key}.`);
  return text.decode(value).trim().slice(0, 80);
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.hypot(a.x - b.x, a.y - b.y);
const edgeKey = (a: number, b: number): number => a * 1e7 + b;

/** Import report for diagnostics: line counts, fit error and seam statistics. */
export interface IZmodStats {
  lines: number;
  maxEndpointError: number;
  maxFitError: number;
  skippedParts: number;
  joinPairs: number;
  omittedJoins: number;
}

/** A garment item that can hold a `.zmod` block's pattern and regions. */
export interface IZmodItem {
  type: string;
  name?: string;
  pattern?: IPattern;
  regions: Record<string, IZfabRegion>;
  region?: string;
}

/** The result of reading a `.zmod` modular block. */
export interface IZmodGarment extends IZmodItem {
  type: "custom";
  name: string;
  pattern: IPattern;
}

interface IMeshSample {
  id: number;
  x: number;
  y: number;
}

const zeroPhysical = (): IPhysicalPreview => ({
  weight: 0,
  weft: 0,
  warp: 0,
  shear: 0,
  bend: 0,
  friction: 0,
});

// A single native line may have many interpolation handles. Fit successive
// quadratic segments to its saved metric boundary samples. The contour uses
// the same coordinates as the original 2D rest mesh, with Y flipped for SVG.
function fitLine(
  samples: IMeshSample[],
  line: CloMap,
  panel: IPatternPanel,
  refs: Map<number, IPatternSpan>,
  stats: IZmodStats,
): void {
  const arc = [0];
  for (let i = 1; i < samples.length; i += 1)
    arc.push(
      (arc[i - 1] as number) + dist(samples[i] as IMeshSample, samples[i - 1] as IMeshSample),
    );
  function fit(start: number, end: number): void {
    const a = samples[start] as IMeshSample;
    const b = samples[end] as IMeshSample;
    const length = (arc[end] as number) - (arc[start] as number);
    check(length > 0 && panel.points.length < 256, "Invalid boundary arc length.");
    const at = (i: number): number => ((arc[i] as number) - (arc[start] as number)) / length;
    let sum = 0;
    let x = 0;
    let y = 0;
    for (let i = start + 1; i < end; i += 1) {
      const t = at(i);
      const s = 1 - t;
      const w = 2 * s * t;
      const p = samples[i] as IMeshSample;
      sum += w * w;
      x += w * (p.x - s * s * a.x - t * t * b.x);
      y += w * (p.y - s * s * a.y - t * t * b.y);
    }
    const cx = sum ? x / sum : 0.5 * (a.x + b.x);
    const cy = sum ? y / sum : 0.5 * (a.y + b.y);
    let peak = 0;
    for (let i = start + 1; i < end; i += 1) {
      const t = at(i);
      const s = 1 - t;
      const w = 2 * s * t;
      const p = samples[i] as IMeshSample;
      peak = Math.max(
        peak,
        Math.hypot(
          p.x - (s * s * a.x + w * cx + t * t * b.x),
          p.y - (s * s * a.y + w * cy + t * t * b.y),
        ),
      );
    }
    if (peak > 0.25) {
      const mid = (start + end) >> 1;
      fit(start, mid);
      fit(mid, end);
      return;
    }
    stats.maxFitError = Math.max(stats.maxFitError, peak);
    const p: IPatternPanel["points"][number] = { x: a.x, y: a.y };
    if (sum && Math.hypot(cx - 0.5 * (a.x + b.x), cy - 0.5 * (a.y + b.y)) > 0.001) {
      p.cx = cx;
      p.cy = cy;
    }
    if (line.get("bRubberBand")) {
      const ratio = line.get("fRubberBandRatio");
      const k = line.get("fRubberBandK");
      check(
        typeof ratio === "number" &&
          Number.isFinite(ratio) &&
          typeof k === "number" &&
          Number.isFinite(k),
        "Invalid rubber-band line.",
      );
      p.elastic = { enabled: true, ratio, strength: Math.max(0, Math.min(1, k / 1e7)) };
    }
    const edge = panel.points.length;
    panel.points.push(p);
    for (let i = start; i < end; i += 1) {
      const j = (samples[i] as IMeshSample).id;
      const k = (samples[i + 1] as IMeshSample).id;
      const span: IPatternSpan = { panel: panel.id, edge, start: at(i), end: at(i + 1) };
      refs.set(edgeKey(j, k), span);
      refs.set(edgeKey(k, j), { ...span, start: span.end, end: span.start });
    }
  }
  check(samples.length >= 2, "A line needs at least two samples.");
  fit(0, samples.length - 1);
}

function outline(
  raw: CloMap,
  id: string,
  refs: Map<number, IPatternSpan>,
  stats: IZmodStats,
  blockName: string,
): { panel: IPatternPanel; fabric: number } {
  const shape = map(raw, "mapShape2D");
  const cloth = map(raw, "mapFabricShape2D");
  const rest = view(map(cloth, "mapMesh2D").get("baRest"));
  const transform = view(map(shape, "mapTransformer2D").get("m3Matrix"));
  const c = (k: number): number => transform.getFloat32(k * 4, true);
  const nodes = list(shape, "listPoint").map((point) => {
    const xy = view(point.get("v2Position"));
    const x = xy.getFloat32(0, true);
    const y = xy.getFloat32(4, true);
    return { x: x * c(0) + y * c(3) + c(6), y: -(x * c(1) + y * c(4) + c(7)) };
  });
  const name = label(map(raw, "mapElement"), "qsNameUTF8") || id;
  const anchor = raw.has("mapArrange") ? label(map(raw, "mapArrange"), "qsNameUTF8") : "";
  const grain = (list(cloth, "listGrainLineInfo")[0]?.get("fAngle") as number | undefined) ?? 0;
  check(Number.isFinite(grain), "Invalid grainline angle.");
  const back = /back/i.test(anchor || name) || /back body/i.test(blockName);
  const panel: IPatternPanel = {
    id,
    name,
    placement: back ? "back" : "front",
    grain: grain ? -grain : 0,
    points: [],
  };
  const lines = list(shape, "listLine");
  check(
    nodes.length === lines.length && lines.length >= 3,
    "A panel needs matching points and lines.",
  );
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] as CloMap;
    const next = lines[(i + 1) % lines.length] as CloMap;
    const samples = list(line, "listMeshPoint", 4096).map((mark): IMeshSample => {
      const j = mark.get("uiMeshPointIndex");
      check(
        typeof j === "number" && Number.isInteger(j) && j >= 0,
        "Invalid mesh point index.",
        "TN_MH_INDEX_RANGE",
      );
      check(
        8 * j + 8 <= rest.byteLength,
        "Mesh point is outside the rest buffer.",
        "TN_MH_INDEX_RANGE",
      );
      return { id: j, x: rest.getFloat32(j * 8, true), y: -rest.getFloat32(j * 8 + 4, true) };
    });
    check(samples.length > 0, "A boundary line has no samples.");
    const startIndex = line.get("uiStartPointIndex");
    const endIndex = line.get("uiEndPointIndex");
    const nextStartIndex = next.get("uiStartPointIndex");
    check(
      typeof startIndex === "number" &&
        typeof endIndex === "number" &&
        typeof nextStartIndex === "number",
      "Missing line endpoint index.",
    );
    check(endIndex === nextStartIndex, "Line endpoints do not join.");
    const startNode = nodes[startIndex];
    const endNode = nodes[endIndex];
    check(
      startNode !== undefined && endNode !== undefined,
      "Line endpoint is outside the point list.",
      "TN_MH_INDEX_RANGE",
    );
    const error = Math.max(
      dist(samples[0] as IMeshSample, startNode),
      dist(samples[samples.length - 1] as IMeshSample, endNode),
    );
    check(error < 0.05, "Boundary samples disagree with their points.");
    stats.maxEndpointError = Math.max(error, stats.maxEndpointError);
    stats.lines += 1;
    fitLine(samples, line, panel, refs, stats);
  }
  const fabric = cloth.get("iFabricIndex");
  check(typeof fabric === "number" && Number.isInteger(fabric), "Missing fabric index.");
  return { panel, fabric };
}

function meshPath(
  line: CloMap,
  refs: ReadonlyMap<number, Map<number, IPatternSpan>>,
): IPatternSpan[] | null {
  const span = map(line, "mapParamLine");
  if (span.get("uiDepth") !== 1) return null;
  const self = span.get("uiSelfIndex");
  check(typeof self === "number", "Missing parametrized line index.");
  const lookup = refs.get(self);
  if (!lookup) return null;
  const packed = view(line.get("arrMeshPointIndex"));
  const n = packed.getUint32(0, true);
  check(n > 1 && n <= 8192 && packed.byteLength === 5 + 4 * n, "Invalid mesh point path.");
  const segments: IPatternSpan[] = [];
  for (let i = 1; i < n; i += 1) {
    const a = packed.getUint32(1 + 4 * i, true);
    const b = packed.getUint32(5 + 4 * i, true);
    const edge = lookup.get(edgeKey(a, b));
    if (!edge) return null;
    segments.push(edge);
  }
  return segments;
}

// Follow the paired boundary sample indices, never assume that two joins
// with equal numbers of sides share the same orientation or break points.
function sewing(
  block: CloMap,
  refs: ReadonlyMap<number, Map<number, IPatternSpan>>,
  stats: IZmodStats,
): IPatternSeam[] {
  const seams: IPatternSeam[] = [];
  for (const group of list(map(block, "mapP2P"), "listSeamLinePairGroup", 1024)) {
    if (!map(group, "mapSeamLinePairProperty").get("bActive")) continue;
    for (const pair of list(map(group, "mapSeamLinePairList"), "listSeamLinePair")) {
      if (!pair.get("bActive")) continue;
      const a = meshPath(map(pair, "mapSeamLine0"), refs);
      const b = meshPath(map(pair, "mapSeamLine1"), refs);
      if (!a || !b || a.length !== b.length) {
        stats.omittedJoins += 1;
        continue;
      }
      stats.joinPairs += 1;
      let prev: IPatternSeam | undefined;
      for (let i = 0; i < a.length; i += 1) {
        const left = a[i] as IPatternSpan;
        const right = b[i] as IPatternSpan;
        if (
          prev &&
          prev.a.edge === left.edge &&
          prev.b.edge === right.edge &&
          prev.a.end === left.start &&
          prev.b.end === right.start
        ) {
          prev.a.end = left.end;
          prev.b.end = right.end;
        } else {
          prev = { a: { ...left }, b: { ...right } };
          seams.push(prev);
          check(seams.length <= 1024, "Too many seams.");
        }
      }
    }
  }
  return seams;
}

function arrange(panels: IPatternPanel[]): void {
  // Pack the 2D pieces in a row and leave room between overlapping pieces
  // in the 3D preview. The temporary top-edge pin can be removed in Draft.
  let left = 40;
  for (const [i, panel] of panels.entries()) {
    const xs = panel.points.map((p) => p.x);
    const ys = panel.points.map((p) => p.y);
    const dx = left - Math.min(...xs);
    const dy = 40 - Math.min(...ys);
    left = Math.max(...xs) + dx + 60;
    const levels = ys.map((y, k) => (y + (ys[(k + 1) % ys.length] as number)) * 0.5);
    const highest = Math.min(...levels);
    for (const [k, p] of panel.points.entries()) {
      // Matching shoulders share the load instead of hanging from one side.
      if ((levels[k] as number) <= highest + 1) p.pin = true;
      p.x += dx;
      p.y += dy;
      if (p.cx != null) {
        p.cx += dx;
        p.cy = (p.cy as number) + dy;
      }
    }
    panel.offsetZ = i !== 0 && panel.placement === "back" ? -8 * i : 8 * i;
  }
}

function parse(
  input: Uint8Array | ArrayBuffer,
  report?: (stats: IZmodStats) => void,
): IZmodGarment {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const file = fields(extractRecord(bytes, ".blo"));
  const editor = map(file, "mapPatternEditor");
  const block = map(editor, "mapPatternBlock");
  const records = list(map(block, "mapPatterns"), "listPattern");
  const blockInfo = editor.has("mapBlockInfo")
    ? map(editor, "mapBlockInfo")
    : new Map<string, CloField>();
  const name =
    (blockInfo.has("strFileName") ? label(blockInfo, "strFileName") : "") || "Imported block";
  const stats: IZmodStats = {
    lines: 0,
    maxEndpointError: 0,
    maxFitError: 0,
    skippedParts: 0,
    joinPairs: 0,
    omittedJoins: 0,
  };
  const parts: Array<{ panel: IPatternPanel; fabric: number }> = [];
  const refs = new Map<number, Map<number, IPatternSpan>>();
  for (const [i, raw] of records.entries()) {
    if (!raw.has("mapFabricShape2D")) {
      stats.skippedParts += 1;
      continue;
    }
    const links = new Map<number, IPatternSpan>();
    refs.set(i, links);
    parts.push(outline(raw, `part-${i + 1}`, links, stats, name));
  }
  check(parts.length > 0 && parts.length <= 64, "The block contains no usable garment parts.");
  const panels = parts.map((p) => p.panel);
  arrange(panels);
  const seams = sewing(block, refs, stats);
  const pattern: IPattern = { kind: "custom", panels, seams, pins: [], spacing: 30 };
  const regions: Record<string, IZfabRegion> = {};
  for (const panel of panels) regions[panel.id] = { physical: zeroPhysical() };
  regions.whole = { physical: zeroPhysical() };
  const item: IZmodGarment = {
    type: "custom",
    name,
    pattern,
    regions,
    region: panels[0]?.id as string,
  };
  const materials = list(file, "listFabric").map(physicalRecord);
  for (const { panel, fabric } of parts) {
    const source = materials[fabric];
    if (!source) continue;
    const region = item.regions[panel.id] as IZfabRegion;
    region.zfab = structuredClone(source);
    Object.assign(region.physical, physicalPreview(source));
  }
  if (materials.length === 1) {
    const whole = item.regions.whole as IZfabRegion;
    whole.zfab = materials[0] as IZfabFabric;
    Object.assign(whole.physical, physicalPreview(materials[0] as IZfabFabric));
  }
  report?.(stats);
  return item;
}

/** Read a `.zmod` modular block as editable 2D pattern pieces with fabrics and joins. */
export function readZmod(
  input: Uint8Array | ArrayBuffer,
  report?: (stats: IZmodStats) => void,
): IZmodGarment {
  try {
    return parse(input, report);
  } catch (error) {
    if (error instanceof MetaHumanAssetError) throw error;
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `Cannot import this modular block. Choose a .zmod with saved 2D boundary samples. ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function bounds(panels: readonly IPatternPanel[]): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const panel of panels)
    for (const p of panel.points) {
      left = Math.min(left, p.x, p.cx ?? p.x);
      right = Math.max(right, p.x, p.cx ?? p.x);
      top = Math.min(top, p.y, p.cy ?? p.y);
      bottom = Math.max(bottom, p.y, p.cy ?? p.y);
    }
  return { left, top, right, bottom };
}

// Block IDs are local to their original files. Remap the entire reference
// graph before publishing any changes, including pins in drafting coordinates.
/** Append one imported block to another custom garment, remapping every panel ID and seam. */
export function appendBlock<T extends IZmodItem, N extends IZmodItem>(
  targetItem: T,
  newItem: N,
): T {
  if (
    targetItem?.type !== "custom" ||
    newItem?.type !== "custom" ||
    targetItem.pattern === undefined
  )
    throw new Error("Select a custom pattern before adding a block.");
  const target = targetItem.pattern;
  validatePattern(newItem.pattern);
  const { panels, seams, pins } = structuredClone(newItem.pattern as IPattern);
  const a = bounds(target.panels);
  const b = bounds(panels);
  // Include control handles in the bounds so even curved edges stay clear.
  const below = a.right + 60 + (b.right - b.left) > 50000;
  const dx = (below ? a.left : a.right + 60) - b.left;
  const dy = (below ? a.bottom + 60 : a.top) - b.top;
  const ids = new Map<string, string>();
  const regions: Record<string, IZfabRegion> = { ...targetItem.regions };
  let serial = 1;
  for (const panel of panels) {
    const source = panel.id;
    if (!Object.hasOwn(newItem.regions, source)) throw new Error("Missing panel fabric.");
    while (Object.hasOwn(regions, panel.id)) panel.id = `part-${serial++}`;
    ids.set(source, panel.id);
    regions[panel.id] = structuredClone(newItem.regions[source] as IZfabRegion);
    if (panel.layout) {
      panel.layout.x += dx;
      panel.layout.y += dy;
    }
    for (const p of panel.points) {
      p.x += dx;
      p.y += dy;
      if (p.cx != null) {
        p.cx += dx;
        p.cy = (p.cy as number) + dy;
      }
    }
  }
  for (const { a: left, b: right } of seams) {
    left.panel = ids.get(left.panel) as string;
    right.panel = ids.get(right.panel) as string;
  }
  for (const pin of pins) {
    pin.panel = ids.get(pin.panel) as string;
    pin.x += dx;
    pin.y += dy;
  }
  const pattern: IPattern = {
    ...target,
    panels: target.panels.concat(panels),
    seams: target.seams.concat(seams),
    pins: target.pins.concat(pins),
  };
  validatePattern(pattern);
  return Object.assign(targetItem, { pattern, regions, region: panels[0]?.id });
}
