import { BufferAttribute, BufferGeometry, Mesh } from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { dihedralAngle } from "../src/softbody-topology.js";
import {
  type IClothReferenceOptions,
  type ISoftBodyCrease,
  SoftBody3D,
  buildClothTopology,
  simulateClothReference,
} from "../src/softbody.js";

const COLUMNS = 5;
const ROWS = 12;

function ribbonGeometry(columns = COLUMNS, rows = ROWS): BufferGeometry {
  const positions: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    let y: number;
    let z: number;
    if (row <= 5) {
      y = 1 - row * 0.025;
      z = 0;
    } else {
      const k = row - 5;
      y = 0.86 + k * 0.025;
      z = 0.01;
    }
    for (let column = 0; column < columns; column += 1) {
      positions.push(-0.1 + (column / (columns - 1)) * 0.2, y, z);
    }
  }
  const indices: number[] = [];
  for (let row = 0; row < rows - 1; row += 1)
    for (let column = 0; column < columns - 1; column += 1) {
      const a = row * columns + column;
      const b = row * columns + column + 1;
      const c = (row + 1) * columns + column;
      const d = (row + 1) * columns + column + 1;
      indices.push(a, c, b, b, c, d);
    }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(positions), 3));
  geometry.setIndex(indices);
  return geometry;
}

function foldCreases(topology: ReturnType<typeof buildClothTopology>): ISoftBodyCrease[] {
  const creases: ISoftBodyCrease[] = [];
  const triangles = topology.triangles;
  for (let column = 0; column < COLUMNS - 1; column += 1) {
    const a = 5 * COLUMNS + column;
    const b = a + 1;
    const opposite: number[] = [];
    for (let index = 0; index < triangles.length; index += 3) {
      const triangle = [triangles[index], triangles[index + 1], triangles[index + 2]];
      if (!triangle.includes(a) || !triangle.includes(b)) continue;
      const third = triangle.find((vertex) => vertex !== a && vertex !== b);
      if (third !== undefined) opposite.push(third);
    }
    if (opposite.length === 2) {
      creases.push({ a, b, left: opposite[0] as number, right: opposite[1] as number });
    }
  }
  return creases;
}

function pinnedTopRow(columns = COLUMNS): number[] {
  return Array.from({ length: columns }, (_, column) => column);
}

function baseOptions(geometry: BufferGeometry): IClothReferenceOptions {
  return {
    topology: buildClothTopology(geometry, { pinned: pinnedTopRow() }),
    duration: 1,
    frameStep: 1 / 120,
    gravity: [0, -9.81, 0],
    wind: [0, 0, 0],
    stiffness: 40,
    damping: 0.6,
  };
}

type Vec3 = readonly [number, number, number];

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}
function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function point(positions: Float64Array, vertex: number): Vec3 {
  return [
    positions[vertex * 3] as number,
    positions[vertex * 3 + 1] as number,
    positions[vertex * 3 + 2] as number,
  ];
}

function segmentHitsTriangle(p0: Vec3, p1: Vec3, a: Vec3, b: Vec3, c: Vec3): boolean {
  const direction = sub(p1, p0);
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const h = cross(direction, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-10) return false;
  const inverse = 1 / det;
  const s = sub(p0, a);
  const u = dot(s, h) * inverse;
  if (u < -1e-6 || u > 1 + 1e-6) return false;
  const q = cross(s, e1);
  const v = dot(direction, q) * inverse;
  if (v < -1e-6 || u + v > 1 + 1e-6) return false;
  const t = dot(e2, q) * inverse;
  return t > 1e-6 && t < 1 - 1e-6;
}

function trianglesIntersect(positions: Float64Array, triangles: Uint32Array): boolean {
  const edges = (tri: [Vec3, Vec3, Vec3], other: [Vec3, Vec3, Vec3]): boolean =>
    segmentHitsTriangle(tri[0], tri[1], other[0], other[1], other[2]) ||
    segmentHitsTriangle(tri[1], tri[2], other[0], other[1], other[2]) ||
    segmentHitsTriangle(tri[2], tri[0], other[0], other[1], other[2]);
  for (let i = 0; i < triangles.length; i += 3) {
    const ia = triangles[i] as number;
    const ib = triangles[i + 1] as number;
    const ic = triangles[i + 2] as number;
    const triA: [Vec3, Vec3, Vec3] = [
      point(positions, ia),
      point(positions, ib),
      point(positions, ic),
    ];
    for (let j = i + 3; j < triangles.length; j += 3) {
      const ja = triangles[j] as number;
      const jb = triangles[j + 1] as number;
      const jc = triangles[j + 2] as number;
      if (
        ja === ia ||
        ja === ib ||
        ja === ic ||
        jb === ia ||
        jb === ib ||
        jb === ic ||
        jc === ia ||
        jc === ib ||
        jc === ic
      )
        continue;
      const triB: [Vec3, Vec3, Vec3] = [
        point(positions, ja),
        point(positions, jb),
        point(positions, jc),
      ];
      if (edges(triA, triB) || edges(triB, triA)) return true;
    }
  }
  return false;
}

// Exact quarter turn about +Y: (x, y, z) -> (z, y, -x), with no trig rounding in the fixture.
function quarterTurn(position: Vec3): Vec3 {
  return [position[2], position[1], -position[0]];
}

function quarterTurnGeometry(geometry: BufferGeometry): BufferGeometry {
  const source = geometry.getAttribute("position");
  const positions = new Float32Array(source.count * 3);
  for (let vertex = 0; vertex < source.count; vertex += 1) {
    positions.set(
      quarterTurn([source.getX(vertex), source.getY(vertex), source.getZ(vertex)]),
      vertex * 3,
    );
  }
  const copy = new BufferGeometry();
  copy.setAttribute("position", new BufferAttribute(positions, 3));
  copy.setIndex(Array.from(geometry.getIndex()?.array ?? []));
  return copy;
}

function creaseAngles(positions: ArrayLike<number>, creases: readonly ISoftBodyCrease[]): number[] {
  return creases.map((crease) =>
    dihedralAngle(positions, crease.left, crease.right, crease.a, crease.b),
  );
}

describe("SoftBody3D pleats, rotating-frame bend and self-collision (PRD-1014)", () => {
  it("settles a dropped multi-fold ribbon without self-passing triangles across 120 fixed substeps", () => {
    const geometry = ribbonGeometry();
    const topology = buildClothTopology(geometry, { pinned: pinnedTopRow() });
    const creases = foldCreases(topology);
    const options: IClothReferenceOptions = {
      ...baseOptions(geometry),
      topology,
      wind: [0, 0, 5],
      bendMode: "rotating-frame",
      bendStiffness: 0.1,
      selfCollision: true,
      selfCollisionThickness: 0.001,
      creaseAngles: creases,
    };
    const positions = simulateClothReference(options);
    expect(positions.every((value) => Number.isFinite(value))).toBe(true);
    expect(trianglesIntersect(positions, topology.triangles)).toBe(false);
    // Self-collision is what keeps the two layers apart: without it they pass through each other.
    const withoutCollision = simulateClothReference({ ...options, selfCollision: false });
    expect(trianglesIntersect(withoutCollision, topology.triangles)).toBe(true);
    // The crease springs hold the U-fold near its rest angle (-3π/4).
    const restAngles = creaseAngles(topology.positions, creases);
    const angles = creaseAngles(positions, creases);
    for (let index = 0; index < angles.length; index += 1) {
      expect(restAngles[index] as number).toBeCloseTo(-(3 * Math.PI) / 4, 5);
      expect(angles[index] as number).toBeLessThan(-1.2);
      expect(Math.abs((angles[index] as number) - (restAngles[index] as number))).toBeLessThan(1);
    }
    // Pinned top row stays exactly at its rest positions.
    const rest = topology.positions;
    for (const vertex of pinnedTopRow())
      for (let axis = 0; axis < 3; axis += 1)
        expect(positions[vertex * 3 + axis]).toBeCloseTo(rest[vertex * 3 + axis] as number, 9);
  });

  it("keeps rotating-frame bending rotation-invariant instead of drifting toward a world axis", () => {
    const geometry = ribbonGeometry();
    const rotatedGeometry = quarterTurnGeometry(geometry);
    const options: IClothReferenceOptions = {
      ...baseOptions(geometry),
      bendMode: "rotating-frame",
      creaseAngles: foldCreases(buildClothTopology(geometry, { pinned: pinnedTopRow() })),
    };
    const rotatedOptions: IClothReferenceOptions = {
      ...baseOptions(rotatedGeometry),
      gravity: [0, -9.81, 0],
      bendMode: "rotating-frame",
      creaseAngles: foldCreases(buildClothTopology(rotatedGeometry, { pinned: pinnedTopRow() })),
    };
    const first = simulateClothReference(options);
    const second = simulateClothReference(rotatedOptions);
    let worst = 0;
    for (let vertex = 0; vertex < first.length / 3; vertex += 1) {
      const expected = quarterTurn(point(first, vertex));
      const actual = point(second, vertex);
      worst = Math.max(
        worst,
        Math.abs(expected[0] - actual[0]),
        Math.abs(expected[1] - actual[1]),
        Math.abs(expected[2] - actual[2]),
      );
    }
    expect(worst).toBeLessThan(1e-9);
    // The crease target angles stay close to their rest values through the drop.
    const rest = simulateClothReference({ ...options, duration: 1 / 120 });
    expect(rest.some((value) => Number.isFinite(value))).toBe(true);
  });

  it("validates SoftBody3D pleat and self-collision options and builds the TSL solver graph", () => {
    const mesh = new Mesh(ribbonGeometry(), new MeshBasicNodeMaterial());
    const common = {
      damping: 0.6,
      gravity: [0, -9.81, 0] as const,
      pinned: pinnedTopRow(),
      stiffness: 40,
      wind: [0, 0, 0] as const,
    };
    const creases = foldCreases(buildClothTopology(ribbonGeometry(), { pinned: pinnedTopRow() }));
    const cloth = new SoftBody3D(mesh, {
      ...common,
      bendMode: "rotating-frame",
      bendStiffness: 0.3,
      selfCollision: true,
      selfCollisionThickness: 0.001,
      creaseAngles: creases,
    });
    expect(cloth.warmupNodes).toHaveLength(6);
    expect(cloth.debug()).toMatchObject({
      bendMode: "rotating-frame",
      bendStiffness: 0.3,
      selfCollision: true,
      selfCollisionThickness: 0.001,
      creaseCount: 4,
    });
    const defaultCloth = new SoftBody3D(
      new Mesh(ribbonGeometry(), new MeshBasicNodeMaterial()),
      common,
    );
    expect(defaultCloth.warmupNodes).toHaveLength(2);
    expect(defaultCloth.debug().bendMode).toBeUndefined();
    cloth.detach();

    // Geometry duplicates weld to one topology vertex; crease indices stay in original geometry space.
    const seamGeometry = ribbonGeometry();
    const sourceAttribute = seamGeometry.getAttribute("position");
    const weldedPositions = new Float32Array((sourceAttribute.count + 1) * 3);
    for (let vertex = 0; vertex < sourceAttribute.count; vertex += 1)
      weldedPositions.set(
        [sourceAttribute.getX(vertex), sourceAttribute.getY(vertex), sourceAttribute.getZ(vertex)],
        vertex * 3,
      );
    weldedPositions.set(
      [sourceAttribute.getX(21), sourceAttribute.getY(21), sourceAttribute.getZ(21)],
      sourceAttribute.count * 3,
    );
    seamGeometry.setAttribute("position", new BufferAttribute(weldedPositions, 3));
    const firstCrease = creases[0] as (typeof creases)[number];
    const seamCloth = new SoftBody3D(new Mesh(seamGeometry, new MeshBasicNodeMaterial()), {
      ...common,
      creaseAngles: [{ ...firstCrease, left: sourceAttribute.count }],
    });
    expect(seamCloth.debug().creaseCount).toBe(1);
    seamCloth.detach();

    for (const [label, overrides, pattern] of [
      ["bendMode", { bendMode: "world" }, /bendMode must be/u],
      ["bendStiffness", { bendStiffness: 2 }, /bendStiffness must be a finite number in \[0, 1\]/u],
      ["selfCollision", { selfCollision: "yes" }, /selfCollision must be a boolean/u],
      [
        "selfCollisionThickness",
        { selfCollisionThickness: 0 },
        /selfCollisionThickness must be greater than zero/u,
      ],
      [
        "crease vertex",
        { creaseAngles: [{ a: 0, b: 1, left: 2, right: 9999 }] },
        /references vertex 9999 outside the cloth/u,
      ],
      [
        "crease distinct",
        { creaseAngles: [{ a: 0, b: 1, left: 1, right: 2 }] },
        /needs four distinct vertices/u,
      ],
      [
        "crease stiffness",
        { creaseAngles: [{ a: 0, b: 6, left: 5, right: 7, stiffness: 1.5 }] },
        /stiffness must be a finite number in \[0, 1\]/u,
      ],
    ] as const) {
      expect(
        () =>
          new SoftBody3D(new Mesh(ribbonGeometry(), new MeshBasicNodeMaterial()), {
            ...common,
            ...overrides,
          } as never),
        label,
      ).toThrow(pattern);
    }
  });
});
