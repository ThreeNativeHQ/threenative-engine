import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import {
  type IMomentumBody,
  type IMomentumBodyFrame,
  MOMENTUM_CONTROLS,
  MOMENTUM_DEFAULTS,
  MOMENTUM_POSES,
  type MomentumBodyValues,
  type MomentumPoseName,
  loadMomentumBody,
} from "../src/body/index.js";
import { type IMomentumArchive, readMomentumArchive } from "../src/body/momentum/archive.js";
import { makeFairing } from "../src/body/momentum/creases.js";
import { makeForefoot } from "../src/body/momentum/forefoot.js";
import { normalizeMomentumValues } from "../src/body/momentum/parameters.js";
import { makeRegions, smooth } from "../src/body/momentum/regions.js";
import { sculpt } from "../src/body/momentum/shape.js";

const fixtureBytes = new Uint8Array(
  readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url)),
);
const POSES = Object.keys(MOMENTUM_POSES) as MomentumPoseName[];

interface ITopology {
  readonly vertices: number;
  readonly edges: number;
  readonly faces: number;
  readonly euler: number;
  readonly nonManifoldEdges: number;
  readonly reversedEdges: number;
  readonly degenerateFaces: number;
  readonly unusedVertices: number;
}

let archive: IMomentumArchive;
let body: IMomentumBody;
let welded: Uint32Array;

beforeAll(async () => {
  archive = await readMomentumArchive({ bytes: fixtureBytes });
  body = await loadMomentumBody({ bytes: fixtureBytes });
  welded = Uint32Array.from(body.indices, (index) => body.baseIndex[index] as number);
});

function topologyOf(triangles: Uint32Array, weldedVertices: number): ITopology {
  const edges = new Map<string, number>();
  const directed = new Map<string, number>();
  const used = new Uint8Array(weldedVertices);
  let degenerateFaces = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const tri = [triangles[i] as number, triangles[i + 1] as number, triangles[i + 2] as number];
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) degenerateFaces += 1;
    for (const vertex of tri) used[vertex] = 1;
    for (let j = 0; j < 3; j += 1) {
      const a = tri[j] as number;
      const b = tri[(j + 1) % 3] as number;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
      const forward = `${a}>${b}`;
      directed.set(forward, (directed.get(forward) ?? 0) + 1);
    }
  }
  let nonManifoldEdges = 0;
  for (const count of edges.values()) if (count !== 2) nonManifoldEdges += 1;
  let reversedEdges = 0;
  for (const count of directed.values()) if (count !== 1) reversedEdges += 1;
  const faces = triangles.length / 3;
  return {
    vertices: weldedVertices,
    edges: edges.size,
    faces,
    euler: weldedVertices - edges.size + faces,
    nonManifoldEdges,
    reversedEdges,
    degenerateFaces,
    unusedVertices: used.includes(0) ? 1 : 0,
  };
}

function expectClosedManifold(): ITopology {
  const topology = topologyOf(welded, (archive.base.length / 3) | 0);
  expect(topology).toEqual({
    vertices: 72,
    edges: 210,
    faces: 140,
    euler: 2,
    nonManifoldEdges: 0,
    reversedEdges: 0,
    degenerateFaces: 0,
    unusedVertices: 0,
  });
  return topology;
}

function maxDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let worst = 0;
  for (let i = 0; i < a.length; i += 1)
    worst = Math.max(worst, Math.abs((a[i] as number) - (b[i] as number)));
  return worst;
}

function grounded(frame: IMomentumBodyFrame): { minY: number; lowest: number; crown: number } {
  let minY = Number.POSITIVE_INFINITY;
  let lowest = -1;
  let crown = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < body.vertexCount; i += 1) {
    const y = frame.positions[3 * i + 1] as number;
    if (y < minY) {
      minY = y;
      lowest = i;
    }
    crown = Math.max(crown, y);
  }
  return { minY, lowest, crown };
}

function expectFiniteFrame(frame: IMomentumBodyFrame, label: string): void {
  expect(frame.positions.every(Number.isFinite), `${label} positions`).toBe(true);
  expect(frame.normals.every(Number.isFinite), `${label} normals`).toBe(true);
  expect(frame.joints.every(Number.isFinite), `${label} joints`).toBe(true);
  expect(frame.rotations.every(Number.isFinite), `${label} rotations`).toBe(true);
  expect(frame.scales.every(Number.isFinite), `${label} scales`).toBe(true);
}

function expectGrounded(frame: IMomentumBodyFrame, label: string): void {
  const { minY, lowest } = grounded(frame);
  // Sole ground clearance: the lowest render vertex sits on y = 0 within 0.2 mm.
  expect(Math.abs(minY), `${label} ground clearance`).toBeLessThanOrEqual(0.0002);
  expect(body.regions.feet[lowest] as number, `${label} lowest vertex is a foot`).toBeGreaterThan(
    0.5,
  );
}

describe("Momentum body sculpt surface", () => {
  it("exposes the 28 body sliders plus height, seven poses and weld-consistent UV seams", async () => {
    const progress: number[] = [];
    const loaded = await loadMomentumBody({
      bytes: fixtureBytes,
      onProgress: (fraction) => progress.push(fraction),
    });
    expect(progress.at(-1)).toBe(1);
    expect(loaded.vertexCount).toBe(73);
    expect(loaded.jointCount).toBe(127);
    expect(loaded.baseIndex.length).toBe(73);
    expect(loaded.indices.length).toBe(420);
    expect(loaded.uv.length).toBe(73 * 2);
    expect(loaded.skinIndices.length).toBe(73 * 4);
    expect(loaded.skinWeights.length).toBe(73 * 4);
    const height = MOMENTUM_CONTROLS.find((control) => control.id === "height");
    expect(height?.min).toBe(145);
    expect(height?.max).toBe(210);
    expect(MOMENTUM_CONTROLS.length).toBe(29);
    expect(MOMENTUM_CONTROLS.filter((control) => control.id !== "height").length).toBe(28);
    for (const control of MOMENTUM_CONTROLS) {
      if (control.id === "height") continue;
      expect(control.min, control.id).toBe(-100);
      expect(control.max, control.id).toBe(100);
      expect(control.default, control.id).toBe(0);
      expect(control.step, control.id).toBe(1);
    }
    expect(MOMENTUM_DEFAULTS.height).toBe(173);
    expect(Object.keys(MOMENTUM_POSES)).toEqual([
      "a",
      "t",
      "relaxed",
      "contrapposto",
      "stride",
      "squat",
      "reach",
    ]);
    expect(loaded.poses).toEqual(POSES);
    expect(loaded.landmarks.crown).toBeGreaterThanOrEqual(0);
    expect(loaded.landmarks.crown).toBeLessThan(loaded.vertexCount);
    expect(loaded.landmarks.left.toeBig).toBeGreaterThanOrEqual(0);
    expect(loaded.landmarks.right.heel).toBeLessThan(loaded.vertexCount);
    expect(loaded.baseIndex[72]).toBe(5);
    for (const pose of ["a", "squat"] as const) {
      const frame = loaded.evaluate(MOMENTUM_DEFAULTS, pose);
      for (let component = 0; component < 3; component += 1) {
        expect(frame.positions[3 * 72 + component]).toBe(frame.positions[3 * 5 + component]);
        expect(frame.normals[3 * 72 + component]).toBe(frame.normals[3 * 5 + component]);
      }
    }
  });

  it("grounds every balanced pose within 0.2 mm and keeps the welded mesh manifold", () => {
    expectClosedManifold();
    for (const pose of POSES) {
      const frame = body.evaluate(MOMENTUM_DEFAULTS, pose);
      expectFiniteFrame(frame, pose);
      expectGrounded(frame, pose);
      const { crown } = grounded(frame);
      if (pose === "a") expect(Math.abs(crown - MOMENTUM_DEFAULTS.height / 100)).toBeLessThan(1e-5);
      for (let vertex = 0; vertex < body.vertexCount; vertex += 1) {
        const x = frame.normals[3 * vertex] as number;
        const y = frame.normals[3 * vertex + 1] as number;
        const z = frame.normals[3 * vertex + 2] as number;
        expect(Math.abs(Math.hypot(x, y, z) - 1), `${pose} normal ${vertex}`).toBeLessThan(1e-3);
      }
    }
    expectClosedManifold();
  });

  it("holds manifold invariants and ground clearance across height, proportion and slider sweeps", () => {
    const defaults = Float32Array.from(body.evaluate(MOMENTUM_DEFAULTS).positions);
    const sweeps: MomentumBodyValues[] = [
      {},
      { height: 145 },
      { height: 154 },
      { height: 185 },
      { height: 210 },
      { fullness: 35 },
      { muscle: 60 },
      { frame: -45 },
      { hips: 48 },
      { legLength: -20 },
    ];
    for (const [index, values] of sweeps.entries()) {
      const height = values.height ?? MOMENTUM_DEFAULTS.height;
      for (const pose of POSES) {
        const frame = body.evaluate(values, pose);
        const label = `sweep ${index} / ${pose}`;
        expectFiniteFrame(frame, label);
        expectGrounded(frame, label);
        if (pose === "a")
          expect(Math.abs(grounded(frame).crown - height / 100), label).toBeLessThan(1e-5);
      }
    }
    expectClosedManifold();
    for (const control of MOMENTUM_CONTROLS) {
      for (const value of [control.min, control.max]) {
        const frame = body.evaluate({ ...MOMENTUM_DEFAULTS, [control.id]: value });
        const label = `${control.id} = ${value}`;
        expectFiniteFrame(frame, label);
        expectGrounded(frame, label);
        expect(maxDifference(frame.positions, defaults), label).toBeGreaterThan(1e-4);
        const height = control.id === "height" ? value : MOMENTUM_DEFAULTS.height;
        expect(Math.abs(grounded(frame).crown - height / 100), label).toBeLessThan(1e-5);
      }
    }
    expectClosedManifold();
  });
});

describe("Momentum sculpt, creases and forefoot", () => {
  function sculpted(overrides: Record<string, number>): Float32Array {
    const shape = Float32Array.from(archive.base);
    const { map } = makeRegions(archive);
    sculpt(
      shape,
      archive.base,
      map,
      normalizeMomentumValues({ ...MOMENTUM_DEFAULTS, ...overrides }),
    );
    return shape;
  }

  it("sculpts the Catmull-Rom leg centerline and radial limb sliders in bind space", () => {
    const base = archive.base;
    const thighsHi = sculpted({ thighs: 100 });
    const thighsLo = sculpted({ thighs: -100 });
    expect(thighsHi[3 * 48]).toBeGreaterThan(thighsLo[3 * 48] as number);
    expect(thighsHi[3 * 48]).toBeGreaterThan(base[3 * 48] as number);
    expect(thighsLo[3 * 48]).toBeLessThan(base[3 * 48] as number);
    expect((thighsHi[3 * 48] as number) - (thighsLo[3 * 48] as number)).toBeGreaterThan(0.5);
    const calvesHi = sculpted({ calves: 100 });
    const calvesLo = sculpted({ calves: -100 });
    expect(calvesHi[3 * 50 + 2]).toBeGreaterThan(calvesLo[3 * 50 + 2] as number);
    expect((calvesHi[3 * 50 + 2] as number) - (calvesLo[3 * 50 + 2] as number)).toBeGreaterThan(
      0.5,
    );
    const archHi = sculpted({ arch: 100 });
    const archLo = sculpted({ arch: -100 });
    expect(archHi[3 * 54 + 1]).toBeGreaterThan(archLo[3 * 54 + 1] as number);
    const widthHi = sculpted({ footWidth: 100 });
    const widthLo = sculpted({ footWidth: -100 });
    expect(widthHi[3 * 54]).toBeGreaterThan(widthLo[3 * 54] as number);
    const neckHi = sculpted({ neckWidth: 100 });
    const neckLo = sculpted({ neckWidth: -100 });
    expect(neckHi[3 * 12 + 2]).toBeGreaterThan(neckLo[3 * 12 + 2] as number);
    // A head vertex outside every sculpt mask is left untouched by leg sculpting.
    for (const shape of [thighsHi, thighsLo, calvesHi, calvesLo]) {
      for (let component = 0; component < 3; component += 1)
        expect(shape[3 * 1 + component]).toBe(base[3 * 1 + component]);
    }
  });

  it("fairs creases over 18 passes, gates folds on flexion and separates the lips", () => {
    const base = archive.base;
    const fairing = makeFairing(archive, welded);
    const restParams = new Float32Array(204);
    const flexed = new Float32Array(204);
    flexed[53] = 1.2278;
    flexed[62] = 1.2278;

    const neighboursOf = (vertex: number): number[] => {
      const result: number[] = [];
      for (let i = 0; i < welded.length; i += 3)
        for (let j = 0; j < 3; j += 1)
          if (welded[i + j] === vertex) result.push(welded[i + ((j + 1) % 3)] as number);
      return result;
    };
    const meanOf = (source: Float32Array, vertex: number): number[] => {
      const neighbours = neighboursOf(vertex);
      return [0, 1, 2].map(
        (component) =>
          neighbours.reduce((sum, other) => sum + (source[3 * other + component] as number), 0) /
          neighbours.length,
      );
    };

    // Shoulder mesh 0.75 is never gated: one pass lands on the analytic neighbour blend.
    const shoulder = Float32Array.from(base);
    const shoulderMean = meanOf(base, 33);
    fairing.fair(shoulder, restParams, 1);
    for (let component = 0; component < 3; component += 1)
      expect(shoulder[3 * 33 + component] as number).toBeCloseTo(
        (base[3 * 33 + component] as number) * 0.25 + (shoulderMean[component] as number) * 0.75,
        4,
      );

    // A knee vertex is gated by its knee-bend parameter: flex 0 leaves it alone.
    const kneeRest = Float32Array.from(base);
    kneeRest[3 * 46] = (kneeRest[3 * 46] as number) + 3;
    fairing.fair(kneeRest, restParams);
    expect(kneeRest[3 * 46] as number).toBeCloseTo((base[3 * 46] as number) + 3, 5);
    expect(kneeRest[3 * 33] as number).not.toBe(base[3 * 33] as number);

    // Flexed, the knee mesh 0.57 blends toward its neighbours and keeps converging past one pass.
    const kneeMean = meanOf(base, 46);
    const onePass = Float32Array.from(base);
    onePass[3 * 46] = (onePass[3 * 46] as number) + 3;
    fairing.fair(onePass, flexed, 1);
    expect(onePass[3 * 46] as number).toBeCloseTo(
      ((base[3 * 46] as number) + 3) * 0.43 + (kneeMean[0] as number) * 0.57,
      3,
    );
    const eighteen = Float32Array.from(base);
    eighteen[3 * 46] = (eighteen[3 * 46] as number) + 3;
    fairing.fair(eighteen, flexed);
    expect(Math.abs((eighteen[3 * 46] as number) - (onePass[3 * 46] as number))).toBeGreaterThan(
      1e-3,
    );
    for (let component = 0; component < 3; component += 1)
      expect(eighteen[3 * 1 + component]).toBe(base[3 * 1 + component]);

    // Lips separate by the jaw weight tanh curve; the nose is untouched.
    const lips = Float32Array.from(base);
    fairing.alignLips(lips);
    const lipMask = smooth(10.8, 12.5, 11.8);
    const expectedShift = Math.tanh((0.5 - 1) * 24) * 0.086 * lipMask;
    expect(expectedShift).toBeLessThan(-0.01);
    expect((lips[3 * 4 + 1] as number) - (base[3 * 4 + 1] as number)).toBeCloseTo(expectedShift, 3);
    expect(lips[3 * 3 + 1] as number).toBe(base[3 * 3 + 1] as number);
  });

  it("carves the watertight forefoot: toe breaks recede, pads advance and heels stay untouched", () => {
    const base = archive.base;
    const forefoot = makeForefoot(base);
    expect(forefoot.groove.length).toBe(72);
    expect(forefoot.nail.length).toBe(72);
    expect(forefoot.groove[29] as number).toBeGreaterThan(0.9);
    expect(forefoot.nail[62] as number).toBeGreaterThan(0.1);
    expect(Math.max(...body.regions.toeGrooves)).toBeGreaterThan(0.9);
    expect(Math.max(...body.regions.toenails)).toBeGreaterThan(0.1);
    expect(body.regions.toeGrooves[72]).toBe(body.regions.toeGrooves[5]);
    expect(body.regions.toenails[72]).toBe(body.regions.toenails[5]);

    const shape = Float32Array.from(base);
    forefoot.refine(shape);
    expect(shape.every(Number.isFinite)).toBe(true);
    // Toe pad advances toward the tip and lifts; the medial toe break recedes.
    expect((shape[3 * 62 + 2] as number) - (base[3 * 62 + 2] as number)).toBeGreaterThan(0.05);
    expect((shape[3 * 29 + 2] as number) - (base[3 * 29 + 2] as number)).toBeLessThan(-0.5);
    expect(shape[3 * 29] as number).toBeLessThan(base[3 * 29] as number);
    // Heel, knee and head vertices lie outside the forefoot mask and stay bit-identical.
    for (const vertex of [59, 45, 1]) {
      for (let component = 0; component < 3; component += 1)
        expect(shape[3 * vertex + component]).toBe(base[3 * vertex + component]);
    }
    // Welded topology never changes: the carved mesh is the same manifold.
    expectClosedManifold();
  });
});
