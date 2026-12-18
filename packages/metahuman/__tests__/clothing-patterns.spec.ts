import { zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createSurfaceQuery } from "../src/clothing/patterns/fit.js";
import {
  type IPattern,
  type IPatternBody,
  type IPatternFrame,
  type IPatternMesh,
  type IPatternPanel,
  appendBlock,
  applyKnifePleats,
  applyZfab,
  constrainLap,
  createPattern,
  createSkirt,
  displayMesh,
  makeFit,
  meshPattern,
  normalizePattern,
  patternSurface,
  physicalPreview,
  pleatAngle,
  pleatedMesh,
  readZfab,
  readZmod,
  validatePattern,
} from "../src/clothing/patterns/index.js";
import { MetaHumanAssetError } from "../src/errors.js";

const encoder = new TextEncoder();

interface IBodyFixture {
  readonly body: IPatternBody & {
    anchor: Float32Array;
    triangles: Uint32Array;
    jointNames: string[];
  };
  readonly frame: IPatternFrame;
  readonly seated: IPatternFrame;
  readonly joints: Float32Array;
  readonly seatedJoints: Float32Array;
}

function buildBodyFixture(): IBodyFixture {
  const positions: number[] = [];
  const triangles: number[] = [];
  const ring = (
    cx: number,
    y: number,
    rx: number,
    rz: number,
    segments: number,
    rows: number,
  ): void => {
    const base = positions.length / 3;
    for (let r = 0; r <= rows; r += 1) {
      const fy = r / rows;
      const yy = y - fy * 0.6 + (r === 0 ? 0.04 : 0);
      for (let s = 0; s < segments; s += 1) {
        const angle = (s / segments) * Math.PI * 2;
        positions.push(cx + Math.sin(angle) * rx, yy, Math.cos(angle) * rz);
      }
    }
    for (let r = 0; r < rows; r += 1)
      for (let s = 0; s < segments; s += 1) {
        const a = base + r * segments + s;
        const b = base + r * segments + ((s + 1) % segments);
        const c = base + (r + 1) * segments + s;
        const d = base + (r + 1) * segments + ((s + 1) % segments);
        triangles.push(a, c, b, b, c, d);
      }
  };
  // Elliptical torso from the waist down to the seat, and two thigh capsules.
  ring(0, 1.15, 0.16, 0.11, 24, 5);
  ring(0.09, 0.95, 0.075, 0.075, 16, 7);
  ring(-0.09, 0.95, 0.075, 0.075, 16, 7);
  const array = new Float32Array(positions);
  const jointNames = [
    "pelvis",
    "spine_03",
    "neck_01",
    "thigh_l",
    "thigh_r",
    "calf_l",
    "calf_r",
    "foot_l",
    "foot_r",
  ];
  const joints = new Float32Array([
    0, 1.02, 0, 0, 1.25, 0, 0, 1.48, 0, 0.09, 0.94, 0, -0.09, 0.94, 0, 0.09, 0.52, 0, -0.09, 0.52,
    0, 0.09, 0.1, 0.02, -0.09, 0.1, 0.02,
  ]);
  const seatedJoints = new Float32Array(joints);
  // Knees forward and slightly up: a seated lap.
  seatedJoints.set([0.09, 0.82, 0.46, -0.09, 0.82, 0.46], 15);
  seatedJoints.set([0.09, 0.22, 0.46, -0.09, 0.22, 0.46], 21);
  const body = {
    anchor: array.slice(),
    positions: array.slice(),
    triangles: Uint32Array.from(triangles),
    jointNames,
    regions: {},
  };
  const frame: IPatternFrame = {
    stature: 170,
    positions: array.slice(),
    restPositions: array.slice(),
    joints,
    values: [0, 0, 0, 0, 70],
    samples: [],
  };
  const seated: IPatternFrame = {
    ...frame,
    joints: seatedJoints,
    seated: true,
  };
  return { body, frame, seated, joints, seatedJoints };
}

function edgeMap(indices: Uint32Array): Map<string, number> {
  const edges = new Map<string, number>();
  for (let k = 0; k < indices.length; k += 3) {
    const tri = [indices[k] as number, indices[k + 1] as number, indices[k + 2] as number];
    expect(new Set(tri).size).toBe(3);
    for (let e = 0; e < 3; e += 1) {
      const a = tri[e] as number;
      const b = tri[(e + 1) % 3] as number;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  return edges;
}

function expectManifoldSheet(mesh: IPatternMesh, panelCount: number): void {
  const edges = edgeMap(mesh.indices);
  const vertices = mesh.positions.length / 3;
  const faces = mesh.indices.length / 3;
  let boundary = 0;
  for (const count of edges.values()) {
    expect(count).toBeLessThanOrEqual(2);
    if (count === 1) boundary += 1;
  }
  expect(boundary).toBeGreaterThan(0);
  // Each panel is an open disc: V - E + F = 1, summed over the panels.
  expect(vertices - edges.size + faces).toBe(panelCount);
  for (const value of mesh.positions) expect(Number.isFinite(value)).toBe(true);
  for (const value of mesh.uv) expect(Number.isFinite(value)).toBe(true);
}

function expectOutsideBody(mesh: IPatternMesh, body: IPatternBody, frame: IPatternFrame): void {
  const query = createSurfaceQuery(body.triangles as Uint32Array, frame.positions as Float32Array);
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const insideReach = query.closest(
      mesh.positions[i] as number,
      mesh.positions[i + 1] as number,
      mesh.positions[i + 2] as number,
      0.2,
    );
    if (!insideReach) continue;
    const gap = query.dx * query.nx + query.dy * query.ny + query.dz * query.nz;
    expect(gap).toBeGreaterThan(-0.0005);
  }
}

function knifePanel(id: string, placement: "front" | "back", x: number, y: number): IPatternPanel {
  const p = (a: number, b: number, c: number | null = null, d: number | null = null) =>
    c === null || d === null
      ? { x: x + a, y: y + b }
      : { x: x + a, y: y + b, cx: x + c, cy: y + d };
  return {
    id,
    name: id,
    placement,
    grain: 0,
    points: [
      { ...p(-180, 0), pin: true, elastic: { enabled: true, ratio: 0.95, strength: 0.7 } },
      p(180, 0, 238, 72),
      p(250, 180),
      p(366, 342, 0, 352),
      p(-366, 342),
      p(-250, 180, -238, 72),
    ],
  };
}

function sixPanelKnifeSkirt(): IPattern {
  const panels: IPatternPanel[] = [];
  for (let i = 0; i < 6; i += 1)
    panels.push(knifePanel(`p${i}`, i < 3 ? "front" : "back", 900 * i, i < 3 ? 30 : 445));
  const seams = panels.map((panel, i) => {
    const next = panels[(i + 1) % panels.length] as IPatternPanel;
    return { a: { panel: panel.id, edge: 0 }, b: { panel: next.id, edge: 0 }, strength: 1 };
  });
  return {
    kind: "skirt",
    panels,
    seams,
    pins: [],
    spacing: 27,
    block: "knife",
    pleats: { count: 18, depth: 28, press: 85, stitch: 105, hem: 22 },
  };
}

function sixPanelDelaunaySkirt(): IPattern {
  const panels: IPatternPanel[] = [];
  for (let i = 0; i < 6; i += 1) {
    const x = 400 * i;
    panels.push({
      id: `part-${i + 1}`,
      name: `Part ${i + 1}`,
      placement: i < 3 ? "front" : "back",
      grain: 0,
      points: [
        { x, y: 0, pin: i === 0 },
        { x: x + 220, y: 0 },
        { x: x + 220, y: 320 },
        { x, y: 320 },
      ],
    });
  }
  const seams = panels.flatMap((panel, i) => {
    const next = panels[(i + 1) % panels.length] as IPatternPanel;
    return [
      { a: { panel: panel.id, edge: 0 }, b: { panel: next.id, edge: 0 } },
      { a: { panel: panel.id, edge: 2 }, b: { panel: next.id, edge: 2 } },
    ];
  });
  return { kind: "skirt", panels, seams, pins: [{ panel: "part-1", x: 110, y: 160 }], spacing: 32 };
}

// --- CLO binary fixtures ---------------------------------------------------------------

type FieldSpec =
  | { readonly name: string; readonly type: 6; readonly value: number }
  | { readonly name: string; readonly type: 4 | 5; readonly value: number }
  | { readonly name: string; readonly type: 1; readonly value: boolean }
  | { readonly name: string; readonly type: 2; readonly value: Uint8Array };

function encodeFields(entries: readonly FieldSpec[]): Uint8Array {
  const n = entries.length;
  const keys = entries.map((entry) => encoder.encode(entry.name));
  const values: Uint8Array[] = entries.map((entry) => {
    if (entry.type === 6) {
      const buffer = new Uint8Array(4);
      new DataView(buffer.buffer).setFloat32(0, entry.value as number, true);
      return buffer;
    }
    if (entry.type === 4 || entry.type === 5) {
      const buffer = new Uint8Array(4);
      new DataView(buffer.buffer).setInt32(0, entry.value as number, true);
      return buffer;
    }
    if (entry.type === 1) return Uint8Array.of(entry.value ? 1 : 0);
    return entry.value as Uint8Array;
  });
  const total =
    1 + 6 * n + keys.reduce((a, k) => a + k.length, 0) + values.reduce((a, v) => a + v.length, 0);
  const out = new Uint8Array(total);
  const data = new DataView(out.buffer);
  out[0] = n;
  for (let i = 0; i < n; i += 1) {
    out[1 + i] = (keys[i] as Uint8Array).length;
    out[1 + n + i] = entries[i]?.type as number;
    data.setUint32(1 + 2 * n + 4 * i, (values[i] as Uint8Array).length, true);
  }
  let at = 1 + 6 * n;
  for (let i = 0; i < n; i += 1) {
    out.set(keys[i] as Uint8Array, at);
    at += (keys[i] as Uint8Array).length;
    out.set(values[i] as Uint8Array, at);
    at += (values[i] as Uint8Array).length;
  }
  return out;
}

function encodeFieldList(items: readonly Uint8Array[]): Uint8Array {
  if (items.length === 0) {
    const empty = new Uint8Array(4);
    new DataView(empty.buffer).setUint32(0, 0, true);
    return empty;
  }
  const total = 5 + 4 * items.length + items.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  const data = new DataView(out.buffer);
  data.setUint32(0, items.length, true);
  out[4] = 22;
  for (let i = 0; i < items.length; i += 1)
    data.setUint32(5 + 4 * i, (items[i] as Uint8Array).length, true);
  let at = 5 + 4 * items.length;
  for (const item of items) {
    out.set(item, at);
    at += item.length;
  }
  return out;
}

function floatBytes(values: readonly number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const data = new DataView(out.buffer);
  values.forEach((value, i) => data.setFloat32(i * 4, value, true));
  return out;
}

function fabricFixture(): Uint8Array {
  const curve = encodeFieldList([
    encodeFields([
      { name: "fLengthRatio", type: 6, value: 1 },
      { name: "fStiffnessRatio", type: 6, value: 1 },
    ]),
    encodeFields([
      { name: "fLengthRatio", type: 6, value: 2 },
      { name: "fStiffnessRatio", type: 6, value: 1.6 },
    ]),
  ]);
  const physical = encodeFields([
    { name: "fSuK", type: 6, value: 100000 },
    { name: "fSvK", type: 6, value: 100000 },
    { name: "fHK", type: 6, value: 10000 },
    { name: "fBuK", type: 6, value: 2000 },
    { name: "fBvK", type: 6, value: 2000 },
    { name: "fDensity", type: 6, value: 0.0002 },
    { name: "fThickness", type: 6, value: 1.5 },
    { name: "fFriction", type: 6, value: 0.44 },
    { name: "listNonlinearSuK", type: 2, value: curve },
  ]);
  const fab = encodeFields([
    { name: "mapPhysical", type: 2, value: physical },
    { name: "qsFabricNameUTF8", type: 2, value: encoder.encode("Silk Satin") },
  ]);
  return zipSync({ "silk.fab": fab });
}

function zmodFixture(): Uint8Array {
  const panelRecord = (name: string, seed: number): Uint8Array => {
    const rest = floatBytes([0, 0, 100, 0, 100, 100, 0, 100]);
    const transform = encodeFields([
      { name: "m3Matrix", type: 2, value: floatBytes([1, 0, 0, 0, 1, 0, 0, 0, 1]) },
    ]);
    const points = encodeFieldList(
      [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ].map(([x, y]) =>
        encodeFields([
          { name: "v2Position", type: 2, value: floatBytes([x as number, y as number]) },
        ]),
      ),
    );
    const lines = encodeFieldList(
      [0, 1, 2, 3].map((corner) => {
        const samples = encodeFieldList(
          [corner, (corner + 1) % 4].map((index) =>
            encodeFields([{ name: "uiMeshPointIndex", type: 4, value: index }]),
          ),
        );
        const fields: FieldSpec[] = [
          { name: "listMeshPoint", type: 2, value: samples },
          { name: "uiStartPointIndex", type: 4, value: corner },
          { name: "uiEndPointIndex", type: 4, value: (corner + 1) % 4 },
          { name: "uiSelfIndex", type: 4, value: seed },
        ];
        if (corner === 0)
          fields.push(
            { name: "bRubberBand", type: 1, value: true },
            { name: "fRubberBandRatio", type: 6, value: 0.9 },
            { name: "fRubberBandK", type: 6, value: 7_000_000 },
          );
        return encodeFields(fields);
      }),
    );
    const shape = encodeFields([
      { name: "mapTransformer2D", type: 2, value: transform },
      { name: "listPoint", type: 2, value: points },
      { name: "listLine", type: 2, value: lines },
    ]);
    const cloth = encodeFields([
      {
        name: "mapMesh2D",
        type: 2,
        value: encodeFields([{ name: "baRest", type: 2, value: rest }]),
      },
      { name: "listGrainLineInfo", type: 2, value: encodeFieldList([]) },
      { name: "iFabricIndex", type: 4, value: 0 },
    ]);
    const element = encodeFields([{ name: "qsNameUTF8", type: 2, value: encoder.encode(name) }]);
    const arrange = encodeFields([
      { name: "qsNameUTF8", type: 2, value: encoder.encode(`${name} body`) },
    ]);
    return encodeFields([
      { name: "mapShape2D", type: 2, value: shape },
      { name: "mapFabricShape2D", type: 2, value: cloth },
      { name: "mapElement", type: 2, value: element },
      { name: "mapArrange", type: 2, value: arrange },
    ]);
  };
  const seamLine = (selfIndex: number): Uint8Array => {
    const packed = new Uint8Array(13);
    const data = new DataView(packed.buffer);
    data.setUint32(0, 2, true);
    data.setUint32(5, 0, true);
    data.setUint32(9, 1, true);
    return encodeFields([
      {
        name: "mapParamLine",
        type: 2,
        value: encodeFields([
          { name: "uiDepth", type: 4, value: 1 },
          { name: "uiSelfIndex", type: 4, value: selfIndex },
        ]),
      },
      { name: "arrMeshPointIndex", type: 2, value: packed },
    ]);
  };
  const pair = encodeFields([
    { name: "bActive", type: 1, value: true },
    { name: "mapSeamLine0", type: 2, value: seamLine(0) },
    { name: "mapSeamLine1", type: 2, value: seamLine(1) },
  ]);
  const group = encodeFields([
    {
      name: "mapSeamLinePairProperty",
      type: 2,
      value: encodeFields([{ name: "bActive", type: 1, value: true }]),
    },
    {
      name: "mapSeamLinePairList",
      type: 2,
      value: encodeFields([{ name: "listSeamLinePair", type: 2, value: encodeFieldList([pair]) }]),
    },
  ]);
  const p2p = encodeFields([
    { name: "listSeamLinePairGroup", type: 2, value: encodeFieldList([group]) },
  ]);
  const block = encodeFields([
    {
      name: "mapPatterns",
      type: 2,
      value: encodeFields([
        {
          name: "listPattern",
          type: 2,
          value: encodeFieldList([panelRecord("Front", 0), panelRecord("Back", 1)]),
        },
      ]),
    },
    { name: "mapP2P", type: 2, value: p2p },
  ]);
  const editor = encodeFields([
    { name: "mapPatternBlock", type: 2, value: block },
    {
      name: "mapBlockInfo",
      type: 2,
      value: encodeFields([{ name: "strFileName", type: 2, value: encoder.encode("Test block") }]),
    },
  ]);
  const physical = encodeFields([
    { name: "fSuK", type: 6, value: 100000 },
    { name: "fSvK", type: 6, value: 100000 },
    { name: "fHK", type: 6, value: 10000 },
    { name: "fBuK", type: 6, value: 2000 },
    { name: "fBvK", type: 6, value: 2000 },
    { name: "fDensity", type: 6, value: 0.0002 },
    { name: "fThickness", type: 6, value: 1.5 },
    { name: "fFriction", type: 6, value: 0.44 },
  ]);
  const fabric = encodeFields([
    { name: "mapPhysical", type: 2, value: physical },
    { name: "qsFabricNameUTF8", type: 2, value: encoder.encode("Cotton poplin") },
  ]);
  const file = encodeFields([
    { name: "mapPatternEditor", type: 2, value: editor },
    { name: "listFabric", type: 2, value: encodeFieldList([fabric]) },
  ]);
  return zipSync({ "block.blo": file });
}

describe("2D patterns, Delaunay meshing, knife pleats and CLO import (PRD-1014)", () => {
  const fixture = buildBodyFixture();

  it("drafts, validates, edits and normalizes mm pattern blocks", () => {
    const skirt = createPattern("skirt");
    expect(validatePattern(skirt)).toBe(true);
    expect(skirt.panels).toHaveLength(2);
    expect(skirt.seams).toHaveLength(4);
    const normalized = normalizePattern(skirt, "skirt", true);
    expect(normalizePattern(normalized, "skirt", true)).toEqual(normalized);
    expect(normalizePattern({ broken: true })).toEqual(createPattern("skirt"));
    expect(() => normalizePattern({ broken: true }, "skirt", true)).toThrow();
    expect(() => validatePattern({ panels: [] })).toThrow(/1–64 panels/u);

    // Back-panel Bézier handles stay anchored to their own panel's y origin.
    expect(skirt.panels[1]?.points[1]?.cy).toBe(660 + 74);
    expect(createPattern("shirt").panels[1]?.points[1]?.cy).toBe(660 + 108);
    expect(validatePattern(createPattern("dress"))).toBe(true);

    const item = { type: "skirt", name: "Skirt" };
    applyKnifePleats(item);
    expect(item.name).toBe("Knife-pleated skirt");
    const pleated = normalizePattern((item as { pattern?: IPattern }).pattern, "skirt", true);
    expect(pleated.block).toBe("knife");
    expect(pleated.pleats?.count).toBe(16);
    expect(pleated.panels.every((panel) => panel.points.length === 6)).toBe(true);
    expect(pleated.panels[1]?.points[1]?.cy).toBe(445 + 72);
  });

  it("finds the exact closest point and barycentric coordinates on edges and triangle interiors", () => {
    const query = createSurfaceQuery([0, 1, 2], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect(query.closest(0.2, 0.3, 0.5)).toBe(true);
    expect(query.u).toBeCloseTo(0.2, 10);
    expect(query.v).toBeCloseTo(0.3, 10);
    expect(query.dx).toBeCloseTo(0, 10);
    expect(query.dy).toBeCloseTo(0, 10);
    expect(query.dz).toBeCloseTo(0.5, 10);
    expect(query.nz).toBeCloseTo(1, 10);

    expect(query.closest(0.4, 0, 0.5)).toBe(true);
    expect(query.u).toBeCloseTo(0.4, 10);
    expect(query.v).toBeCloseTo(0, 10);
    expect(query.dx).toBeCloseTo(0, 10);
    expect(query.dy).toBeCloseTo(0, 10);
    expect(query.dz).toBeCloseTo(0.5, 10);

    expect(query.closest(0, 0.4, 0.5)).toBe(true);
    expect(query.u).toBeCloseTo(0, 10);
    expect(query.v).toBeCloseTo(0.4, 10);
    expect(query.dx).toBeCloseTo(0, 10);
    expect(query.dy).toBeCloseTo(0, 10);
    expect(query.dz).toBeCloseTo(0.5, 10);
  });

  it("meshes six Delaunay pattern panels into manifold sewn surfaces clear of the body", () => {
    const pattern = sixPanelDelaunaySkirt();
    expect(validatePattern(pattern)).toBe(true);
    const mesh = meshPattern(pattern, { body: fixture.body, frame: fixture.frame, layer: 0 });
    expect(mesh.groups).toHaveLength(6);
    expectManifoldSheet(mesh, 6);
    expectOutsideBody(mesh, fixture.body, fixture.frame);
    expect(mesh.seams.length).toBeGreaterThan(0);
    expect(mesh.anchors?.length).toBeGreaterThan(0);
    // Delaunay interior fill: every panel gained interior vertices beyond its four corners.
    const boundaryVertices = 6 * 4;
    expect(mesh.positions.length / 3).toBeGreaterThan(boundaryVertices);
  });

  it("meshes a 6-panel 18-pleat knife skirt, wraps it clean and keeps sharp creases through constrainLap", () => {
    const pattern = sixPanelKnifeSkirt();
    expect(validatePattern(pattern)).toBe(true);
    const standingMesh = pleatedMesh(pattern, {
      body: fixture.body,
      frame: fixture.frame,
      item: { regions: { whole: { fit: { autoSize: true, offset: 3 } } } },
      layer: 0,
    });
    expectManifoldSheet(standingMesh, 6);
    expectOutsideBody(standingMesh, fixture.body, fixture.frame);
    const mesh = pleatedMesh(pattern, {
      body: fixture.body,
      frame: fixture.seated,
      item: { regions: { whole: { fit: { autoSize: true, offset: 3 } } } },
      layer: 0,
    });
    expectManifoldSheet(mesh, 6);
    expect(mesh.pleats?.count).toBe(18);
    expect(mesh.creases?.length).toBeGreaterThan(100);
    expect(mesh.lap).toBeDefined();
    const angles = (mesh.creases ?? []).slice(0, 40).map(([a, b]) => {
      const left = b - 1;
      const right = a + 1;
      return pleatAngle(mesh.positions, left, right, a, b);
    });
    expect(angles.some((angle) => Math.abs(angle) > 0.2)).toBe(true);
    const before = new Float32Array(mesh.positions);
    constrainLap(
      mesh as IPatternMesh & { lap: NonNullable<IPatternMesh["lap"]> },
      createSurfaceQuery(
        fixture.body.triangles as Uint32Array,
        fixture.seated.positions as Float32Array,
      ),
    );
    expect(mesh.positions.some((value, i) => Math.abs(value - (before[i] as number)) > 1e-5)).toBe(
      true,
    );

    const cloth = patternSurface(mesh, { regions: { whole: { physical: { thickness: 2 } } } });
    expect(cloth.thickness).toBeCloseTo(0.002, 6);
    const surface = displayMesh(cloth, mesh);
    surface.sync();
    expect(surface.indices.length).toBe(mesh.indices.length * 4);
    expect(surface.attrs.position.every((value) => Number.isFinite(value))).toBe(true);
    expect(surface.attrs.edgeDistance).toBeDefined();
    expect(surface.uv.length).toBe((surface.attrs.position.length / 3) * 2);
    expect(surface.attrs.normal.length).toBe(surface.attrs.position.length);
    for (let v = 0; v < surface.attrs.normal.length; v += 3) {
      const length = Math.hypot(
        surface.attrs.normal[v] as number,
        surface.attrs.normal[v + 1] as number,
        surface.attrs.normal[v + 2] as number,
      );
      expect(length).toBeCloseTo(1, 5);
    }

    // Sharp crease normals: split copies of a crease vertex carry different normals on either side.
    const p = surface.attrs.position;
    const idx = surface.indices;
    const accumulated = new Float32Array(p.length);
    for (let k = 0; k < idx.length; k += 3) {
      const a = (idx[k] as number) * 3;
      const b = (idx[k + 1] as number) * 3;
      const c = (idx[k + 2] as number) * 3;
      const abx = (p[b] as number) - (p[a] as number);
      const aby = (p[b + 1] as number) - (p[a + 1] as number);
      const abz = (p[b + 2] as number) - (p[a + 2] as number);
      const acx = (p[c] as number) - (p[a] as number);
      const acy = (p[c + 1] as number) - (p[a + 1] as number);
      const acz = (p[c + 2] as number) - (p[a + 2] as number);
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      for (const corner of [a, b, c]) {
        accumulated[corner] = (accumulated[corner] as number) + nx;
        accumulated[corner + 1] = (accumulated[corner + 1] as number) + ny;
        accumulated[corner + 2] = (accumulated[corner + 2] as number) + nz;
      }
    }
    const normalAt = (vertex: number): [number, number, number] => {
      const nx = accumulated[vertex * 3] as number;
      const ny = accumulated[vertex * 3 + 1] as number;
      const nz = accumulated[vertex * 3 + 2] as number;
      const length = Math.hypot(nx, ny, nz) || 1;
      return [nx / length, ny / length, nz / length];
    };
    const crease = mesh.creases?.[0] as [number, number];
    const creaseVertex = crease[0];
    const target = [
      mesh.positions[creaseVertex * 3] as number,
      mesh.positions[creaseVertex * 3 + 1] as number,
      mesh.positions[creaseVertex * 3 + 2] as number,
    ] as const;
    const copies: number[] = [];
    for (let v = 0; v < p.length / 3; v += 1) {
      if (
        Math.hypot(
          (p[v * 3] as number) - target[0],
          (p[v * 3 + 1] as number) - target[1],
          (p[v * 3 + 2] as number) - target[2],
        ) < 1e-5
      )
        copies.push(v);
    }
    expect(copies.length).toBeGreaterThanOrEqual(2);
    const first = normalAt(copies[0] as number);
    const sharp = copies.some((v) => {
      const n = normalAt(v);
      return n[0] * first[0] + n[1] * first[1] + n[2] * first[2] < 0.995;
    });
    expect(sharp).toBe(true);
    const attrsNormal = (vertex: number): [number, number, number] => [
      surface.attrs.normal[vertex * 3] as number,
      surface.attrs.normal[vertex * 3 + 1] as number,
      surface.attrs.normal[vertex * 3 + 2] as number,
    ];
    const firstAttrs = attrsNormal(copies[0] as number);
    const computedFirst = normalAt(copies[0] as number);
    expect(
      firstAttrs[0] * computedFirst[0] +
        firstAttrs[1] * computedFirst[1] +
        firstAttrs[2] * computedFirst[2],
    ).toBeGreaterThan(0.999);
    expect(
      copies.some((v) => {
        const n = attrsNormal(v);
        return n[0] * firstAttrs[0] + n[1] * firstAttrs[1] + n[2] * firstAttrs[2] < 0.995;
      }),
    ).toBe(true);
  });

  it("guides a skirt with the pencil-of-planes envelope through a deep squat and builds its geometry", () => {
    const body = { anchor: fixture.body.anchor, triangles: fixture.body.triangles };
    const bones = { thigh_l: 3, thigh_r: 4, calf_l: 5, calf_r: 6, foot_l: 7, foot_r: 8 };
    const fit = makeFit(body, bones, false);
    const standingFrame = {
      positions: fixture.body.positions as Float32Array,
      joints: fixture.joints,
      stature: 170,
      samples: waistSamples(),
    };
    const standing = fit.update(standingFrame, 0);
    expect(standing.span).toBeGreaterThan(0.2);
    for (let i = 0; i < 80; i += 1) {
      const radius = fit.radial(i / 79, (i / 80) * Math.PI * 2, 0);
      expect(Number.isFinite(radius)).toBe(true);
      expect(radius).toBeGreaterThanOrEqual(0.04);
    }
    const squatJoints = new Float32Array(fixture.joints);
    squatJoints.set([0.09, 0.8, 0.46, -0.09, 0.8, 0.46], 15);
    const squat = fit.update({ ...standingFrame, joints: squatJoints, stature: 174 }, 0.6, 0.4);
    expect(squat.flex).toBeGreaterThan(0.3);
    for (let t = 0; t <= 1.0001; t += 0.125)
      for (let i = 0; i < 80; i += 1) {
        const radius = fit.radial(t, (i / 80) * Math.PI * 2, 0.25);
        expect(Number.isFinite(radius)).toBe(true);
        expect(radius).toBeGreaterThanOrEqual(0.04);
      }
    const skirt = createSkirt({ ...fixture.body, jointNames: fixture.body.jointNames });
    skirt.update(standingFrame, 0);
    expect(skirt.positions.length).toBe(skirt.normals.length);
    expect(skirt.indices.length).toBeGreaterThan(0);
    for (const value of skirt.positions) expect(Number.isFinite(value)).toBe(true);
    const normalLength = Math.hypot(
      skirt.normals[0] as number,
      skirt.normals[1] as number,
      skirt.normals[2] as number,
    );
    expect(normalLength).toBeGreaterThan(0.5);
    for (let k = 0; k < skirt.skinIndices.length; k += 4)
      expect(skirt.skinIndices[k]).toBeGreaterThanOrEqual(0);
  });

  it("reads .zfab fabrics and .zmod blocks, round-trips their schemas and applies fabrics", () => {
    const fabBytes = fabricFixture();
    const fabric = readZfab(fabBytes);
    expect(fabric.name).toBe("Silk Satin");
    expect(fabric.values.fDensity).toBeCloseTo(0.0002, 8);
    const curve = fabric.values.listNonlinearSuK as [number, number][];
    expect(curve).toHaveLength(2);
    expect(curve[0]?.[0]).toBeCloseTo(1, 6);
    expect(curve[0]?.[1]).toBeCloseTo(1, 6);
    expect(curve[1]?.[0]).toBeCloseTo(2, 6);
    expect(curve[1]?.[1]).toBeCloseTo(1.6, 6);
    const sliders = physicalPreview(fabric);
    expect(sliders).toEqual({ weight: 200, weft: 75, warp: 85, shear: 35, bend: 25, friction: 44 });
    // The zip may carry a preview prefix before its first local header.
    const prefixed = new Uint8Array(37 + fabBytes.length);
    prefixed.set(fabBytes, 37);
    expect(readZfab(prefixed)).toEqual(fabric);
    const copy = new Uint8Array(fabBytes);
    expect(
      readZfab(
        copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer,
      ),
    ).toEqual(fabric);

    const modBytes = zmodFixture();
    const stats = { calls: 0 };
    const item = readZmod(modBytes, () => {
      stats.calls += 1;
    });
    expect(stats.calls).toBe(1);
    expect(item.name).toBe("Test block");
    expect(item.type).toBe("custom");
    expect(item.pattern.kind).toBe("custom");
    expect(item.pattern.panels).toHaveLength(2);
    expect(item.pattern.panels[0]?.points.length).toBe(4);
    const elastic = item.pattern.panels[0]?.points[0]?.elastic;
    expect(elastic?.enabled).toBe(true);
    expect(elastic?.ratio).toBeCloseTo(0.9, 6);
    expect(elastic?.strength).toBeCloseTo(0.7, 6);
    expect(item.pattern.seams.length).toBeGreaterThan(0);
    expect(validatePattern(item.pattern)).toBe(true);
    const normalized = normalizePattern(item.pattern, "custom", true);
    expect(normalizePattern(normalized, "custom", true)).toEqual(normalized);
    expect(item.regions["part-1"]?.zfab?.name).toBe("Cotton poplin");
    expect(item.regions["part-1"]?.physical.weight).toBe(200);
    expect(item.regions.whole?.physical.weft).toBe(75);

    applyZfab(item, "part-1", fabBytes);
    expect(item.regions["part-1"]?.zfab?.name).toBe("Silk Satin");
    expect(item.regions["part-1"]?.physical.bend).toBe(25);

    const appended = appendBlock(item, readZmod(modBytes));
    expect(appended.pattern.panels).toHaveLength(4);
    expect(validatePattern(appended.pattern)).toBe(true);
    applyZfab(appended, "whole", fabBytes);
    expect(
      Object.values(appended.regions).every((region) => region.zfab?.name === "Silk Satin"),
    ).toBe(true);
  });

  it("fails closed on malformed .zfab and .zmod buffers with typed MetaHumanAssetError codes", () => {
    const expectAssetError = (action: () => unknown, code?: string): void => {
      try {
        action();
        throw new Error("expected MetaHumanAssetError");
      } catch (error) {
        expect(error).toBeInstanceOf(MetaHumanAssetError);
        if (code !== undefined) expect((error as MetaHumanAssetError).code).toBe(code);
      }
    };
    expectAssetError(() => readZfab(new Uint8Array(8)), "TN_MH_LENGTH");
    expectAssetError(() => readZfab(new Uint8Array(64)), "TN_MH_LENGTH");
    expectAssetError(() => readZfab(zipSync({ "x.txt": encoder.encode("nope") })), "TN_MH_SCHEMA");
    const garbageFab = zipSync({ "bad.fab": Uint8Array.of(200, 0, 0, 0) });
    expectAssetError(() => readZfab(garbageFab), "TN_MH_LENGTH");
    expectAssetError(() => readZmod(new Uint8Array(12)), "TN_MH_LENGTH");
    expectAssetError(
      () => readZmod(zipSync({ "bad.txt": encoder.encode("nope") })),
      "TN_MH_SCHEMA",
    );
    const badBloLength = zipSync({
      "bad.blo": encodeFields([{ name: "mapPatternEditor", type: 2, value: Uint8Array.of(3, 0) }]),
    });
    expectAssetError(() => readZmod(badBloLength), "TN_MH_LENGTH");
    const badBlo = zipSync({
      "bad.blo": encodeFields([{ name: "mapPatternEditor", type: 2, value: Uint8Array.of(0, 0) }]),
    });
    expectAssetError(() => readZmod(badBlo), "TN_MH_SCHEMA");
    expectAssetError(
      () =>
        applyZfab(
          {
            pattern: {},
            regions: {
              whole: { physical: { weight: 0, weft: 0, warp: 0, shear: 0, bend: 0, friction: 0 } },
            },
          },
          "whole",
          new Uint8Array(6),
        ),
      "TN_MH_LENGTH",
    );
  });
});

function waistSamples(): number[][][] {
  const ring = Array.from({ length: 8 }, (_, i) => {
    const a = 24 + i * 3;
    const b = 24 + ((i * 3 + 3) % 24);
    return [a, b, a, 0.5, 0.5, 0];
  });
  return [[], [], [], [], ring];
}
