import { Quaternion, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { evaluateBodyShape } from "../src/body/pipeline.js";
import { normals } from "../src/dna/mesh.js";
import { toeContact } from "../src/extremities/contact.js";
import {
  applyWristRelief,
  capturedToeControls,
  createLocalNormals,
  digitAngles,
  digitControls,
  evaluateExtremities,
  measureDigitSections,
  previewFootLift,
  sculptExtremityRegions,
  solveMeasurement,
} from "../src/extremities/index.js";

function toes(source: "FRMA" | "FMR1") {
  const neutral = Float32Array.of(
    -0.002,
    0,
    0.01,
    -0.002,
    0.004,
    0.01,
    -0.002,
    0.004,
    0.03,
    -0.002,
    0,
    0.03,
    -0.001,
    0,
    0.01,
    -0.001,
    0.004,
    0.01,
    -0.001,
    0.004,
    0.03,
    -0.001,
    0,
    0.03,
  );
  const triangles = Uint32Array.of(0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6);
  const digits = [0, 1].map((i) => ({
    id: i === 0 ? ("bigtoe" as const) : ("indextoe" as const),
    side: "left" as const,
    vertices: Uint32Array.of(4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 3),
    joints: [
      new Vector3(-0.002 + 0.001 * i, 0.002, 0.01),
      new Vector3(-0.002 + 0.001 * i, 0.002, 0.021),
      new Vector3(-0.002 + 0.001 * i, 0.002, 0.03),
    ],
    dorsal: new Vector3(0, 1, 0),
  }));
  return {
    topology: {
      source,
      vertexCount: 8,
      neutral,
      triangles,
      tapes: [],
      weld: (p: Float32Array) => p,
    },
    digits,
  };
}

describe("welded extremity articulation and contact", () => {
  it("resolves adjacent sides during curl and gather, preserves floor and virtual DIP on both topologies", () => {
    for (const source of ["FRMA", "FMR1"] as const) {
      const { topology, digits } = toes(source);
      const pose = { toeCurl: 85, toeGather: 100, indextoeDip: 24 };
      const before = evaluateExtremities(topology, topology.neutral, digits, pose);
      const after = evaluateExtremities(
        topology,
        topology.neutral,
        digits,
        { ...pose, toeCompliance: 100, padCompression: 100 },
        0,
      );
      expect(before.positions[9]).not.toBe(topology.neutral[9]);
      expect(before.positions[20]).not.toBe(topology.neutral[20]);
      expect(Math.min(...after.positions.filter((_, i) => i % 3 === 1))).toBe(0);
      expect(after.positions[12]).toBeGreaterThan(after.positions[0] as number);
      expect(after.positions[18]).toBeGreaterThan(after.positions[6] as number);
      expect(after.positions).toHaveLength(topology.neutral.length);
      expect([...topology.triangles]).toEqual([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
    }
  });

  it("inverts a length on a six-station chart and exposes neighbor support", () => {
    const {
      topology,
      digits: [digit],
    } = toes("FMR1");
    expect(digitControls.length).toBeGreaterThanOrEqual(170);
    expect(digitAngles({ indexSpread: -12 }).middle_01_l?.[1]).toBeLessThan(0);
    const metric = { id: "bigtoeLength", min: -22, max: 24 };
    const result = solveMeasurement(metric, 22, (value) => {
      const mesh = evaluateExtremities(
        topology,
        topology.neutral,
        [
          digit as {
            id: "bigtoe" | "indextoe";
            side: "left";
            vertices: Uint32Array<ArrayBuffer>;
            joints: Vector3[];
            dorsal: Vector3;
          },
        ],
        {
          bigtoeLength: value,
        },
      );
      expect(
        measureDigitSections(
          mesh.positions,
          topology.triangles,
          digit as {
            id: "bigtoe" | "indextoe";
            side: "left";
            vertices: Uint32Array<ArrayBuffer>;
            joints: Vector3[];
            dorsal: Vector3;
          },
        ),
      ).toHaveLength(6);
      return 1000 * ((mesh.positions[8] as number) - (mesh.positions[2] as number));
    });
    expect(result.limited).toBe(false);
    expect(Math.abs(result.mm - 22)).toBeLessThanOrEqual(0.012);
  });

  it("recomputes every face contributing to a changed one-ring corner", () => {
    const triangles = Uint32Array.of(0, 1, 2, 2, 1, 3, 2, 3, 4);
    const p = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0.5, 0, 2, 0);
    const source = normals(p, triangles);
    p[2] = 0.4;
    const expected = normals(p, triangles);
    const actual = createLocalNormals(5, triangles, [0])(p, source);
    for (let i = 0; i < expected.length; i++)
      expect(Math.abs((actual[i] as number) - (expected[i] as number))).toBeLessThanOrEqual(1e-5);
  });
});

it("projects a penetrating adjacent patch along the unilateral shell while keeping its nail pins", () => {
  const { topology, digits } = toes("FRMA");
  const p = topology.neutral.slice();
  for (const i of (
    digits[1] as {
      id: "bigtoe" | "indextoe";
      side: "left";
      vertices: Uint32Array<ArrayBuffer>;
      joints: Vector3[];
      dorsal: Vector3;
    }
  ).vertices)
    p[i * 3] = -0.0025;
  const before = p.slice();
  toeContact(
    p,
    [
      {
        vertices: (
          digits[0] as {
            id: "bigtoe" | "indextoe";
            side: "left";
            vertices: Uint32Array<ArrayBuffer>;
            joints: Vector3[];
            dorsal: Vector3;
          }
        ).vertices,
        triangles: topology.triangles.slice(0, 6),
      },
      {
        vertices: (
          digits[1] as {
            id: "bigtoe" | "indextoe";
            side: "left";
            vertices: Uint32Array<ArrayBuffer>;
            joints: Vector3[];
            dorsal: Vector3;
          }
        ).vertices,
        triangles: topology.triangles.slice(6),
      },
    ],
    1,
    undefined,
    Uint8Array.of(1, 1, 1, 1, 0, 0, 0, 0),
  );
  expect(p.slice(0, 12)).toEqual(before.slice(0, 12));
  for (const i of (
    digits[1] as {
      id: "bigtoe" | "indextoe";
      side: "left";
      vertices: Uint32Array<ArrayBuffer>;
      joints: Vector3[];
      dorsal: Vector3;
    }
  ).vertices)
    expect(p[i * 3] as number).toBeCloseTo(-0.002 + 0.00054, 7);
});

it("runs digit sculpt and contact through the body bind and pose hooks", () => {
  const { topology, digits } = toes("FMR1");
  const skin = evaluateBodyShape(
    topology,
    { positions: topology.neutral, joints: new Float32Array() },
    {
      cleanBind(frame) {
        frame.positions.set(
          evaluateExtremities(topology, frame.positions, digits, { bigtoeLength: 15 }).positions,
        );
      },
      pose(frame) {
        return {
          ...frame,
          positions: evaluateExtremities(
            topology,
            frame.positions,
            digits,
            { indextoeDip: 24 },
            { floor: 0 },
          ).positions,
        };
      },
    },
  );
  expect(skin.restPositions[8]).toBeGreaterThan(topology.neutral[8] as number);
  expect(skin.positions[20]).not.toBe(skin.restPositions[20]);
  expect(skin.normals).toEqual(normals(skin.positions, topology.triangles));
});

it("retargets capture and keeps preview IK segment lengths", () => {
  const channels = new Float32Array(30);
  channels[15] = 30;
  expect(capturedToeControls(channels).indextoeDip).toBeCloseTo(9.6, 5);
  const hip = new Vector3(0, 0.9, 0);
  const knee = new Vector3(0, 0.49, 0.03);
  const ankle = new Vector3(0, 0.07, 0);
  const preview = previewFootLift(hip, knee, ankle, 1);
  expect(preview.ankle.y).toBeCloseTo(0.128, 8);
  expect(preview.ankle.z).toBeCloseTo(0.038, 8);
  expect(preview.knee.distanceTo(hip)).toBeCloseTo(knee.distanceTo(hip), 8);
  expect(preview.knee.distanceTo(preview.ankle)).toBeCloseTo(knee.distanceTo(ankle), 8);
});

it("fans the index and pinky, and the first and fifth toes, outward on both sides", () => {
  for (const side of ["left", "right"] as const) {
    const sign = side === "left" ? 1 : -1;
    for (const area of ["hand", "foot"] as const) {
      const hand = area === "hand";
      const ids = hand ? (["index", "pinky"] as const) : (["bigtoe", "littletoe"] as const);
      const forward = hand ? new Vector3(sign, 0, 0) : new Vector3(0, 0, 1);
      const outward = hand ? new Vector3(0, 0, 1) : new Vector3(-sign, 0, 0);
      const digits = ids.map((id, i) => {
        const root = new Vector3(sign * 0.2, 0.8, 0).addScaledVector(
          outward,
          i === 0 ? 0.015 : -0.015,
        );
        return {
          id,
          side,
          vertices: Uint32Array.of(i),
          joints: [
            root,
            root.clone().addScaledVector(forward, 0.02),
            root.clone().addScaledVector(forward, 0.04),
          ],
          dorsal: new Vector3(0, 1, 0),
        };
      });
      const neutral = Float32Array.from(
        digits.flatMap((digit) => (digit.joints[2] as Vector3).toArray()),
      );
      const topology = {
        neutral,
        source: "FRMA" as const,
        vertexCount: 2,
        triangles: new Uint32Array(),
        tapes: [],
        weld: (p: Float32Array) => p,
      };
      const { positions } = evaluateExtremities(
        topology,
        neutral,
        digits,
        hand ? { fingerSpread: 100 } : { toeFan: 100 },
      );
      const motion = (i: number) =>
        new Vector3()
          .fromArray(positions, 3 * i)
          .sub(new Vector3().fromArray(neutral, 3 * i))
          .dot(outward);
      expect(motion(0), side + area).toBeGreaterThan(0.001);
      expect(motion(1), side + area).toBeLessThan(-0.001);
    }
  }
});

it("sculpts the anatomical thumb and little-finger pads bilaterally", () => {
  for (const side of ["left", "right"] as const) {
    const sign = side === "left" ? 1 : -1;
    const origin = new Vector3(sign * 0.5, 0.8, 0);
    const end = origin.clone().add(new Vector3(sign * 0.08, 0, 0));
    const neutral = Float32Array.from([
      ...origin
        .clone()
        .add(new Vector3(sign * 0.04, -0.015, 0.022))
        .toArray(),
      ...origin
        .clone()
        .add(new Vector3(sign * 0.04, -0.015, -0.025))
        .toArray(),
    ]);
    const chart = {
      area: "hand" as const,
      side,
      origin,
      end,
      normal: new Vector3(0, -1, 0),
      vertices: Uint32Array.of(0, 1),
    };
    const thumb = sculptExtremityRegions(neutral, [chart], { thenar: 5 });
    const little = sculptExtremityRegions(neutral, [chart], { hypothenar: 5 });
    const drop = (positions: Float32Array, i: number) =>
      (neutral[3 * i + 1] as number) - (positions[3 * i + 1] as number);
    expect(drop(thumb, 0)).toBeGreaterThan(drop(thumb, 1) + 0.002);
    expect(drop(little, 1)).toBeGreaterThan(drop(little, 0) + 0.002);
  }
});

it("sculpts the medial metatarsal on both feet", () => {
  for (const side of ["left", "right"] as const) {
    const sign = side === "left" ? 1 : -1;
    const origin = new Vector3(sign * 0.13, 0.06, 0);
    const neutral = Float32Array.of(sign * 0.087, 0.015, 0.08, sign * 0.173, 0.015, 0.08);
    const chart = {
      area: "foot" as const,
      side,
      origin,
      end: new Vector3(sign * 0.13, 0, 0.1),
      normal: new Vector3(0, 1, 0),
      vertices: Uint32Array.of(0, 1),
    };
    const p = sculptExtremityRegions(neutral, [chart], { innerBall: 5 });
    expect(sign * ((neutral[0] as number) - (p[0] as number))).toBeGreaterThan(0.003);
    expect(p[3]).toBe(neutral[3]);
  }
});

it("raises the ulnar head only when the posed wrist compresses it", () => {
  const base = {
    origin: new Vector3(),
    rotation: new Quaternion(),
    forearm: new Vector3(-0.25, 0, 0),
  };
  const pose = { ...base, forearm: new Vector3(-0.2, -0.16, 0.14) };
  const rest = Float32Array.of(0, -0.01, 0.03, 0.6, 0.6, 0.6);
  const held = rest.slice();
  applyWristRelief(held, rest, base, base, 1, 100);
  expect(held).toEqual(rest);
  applyWristRelief(held, rest, base, pose, 1, 100);
  expect(held[2]).toBeGreaterThan(rest[2] as number);
  expect(held.slice(3)).toEqual(rest.slice(3));
});
