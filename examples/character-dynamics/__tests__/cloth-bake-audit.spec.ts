import { bakeClothMotion, readDrape } from "@threenative/metahuman/clothing/bake";
import { Matrix4, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  type IWearerCapsule,
  capsuleContact,
  clothCuts,
  toWearer,
} from "../src/cloth-bake-audit.js";

// One vertical capsule: axis x = z = 0 from y = 0.9 to y = 1.1, radius 0.1.
const capsule: IWearerCapsule = { start: [0, 0.9, 0], end: [0, 1.1, 0], radius: 0.1 };
const triangle = Uint32Array.of(0, 1, 2);

describe("cloth bake wearer audit", () => {
  it("measures signed vertex gaps outside and inside the capsules", () => {
    const outside = Float32Array.of(0.13, 1, 0, 0.3, 1, 0, 0.3, 1.1, 0);
    expect(capsuleContact(outside, triangle, [capsule]).minGap).toBeCloseTo(0.03, 6);
    const cap = Float32Array.of(0, 1.25, 0, 0.3, 1.3, 0, 0.3, 1.4, 0);
    expect(capsuleContact(cap, triangle, [capsule]).minGap).toBeCloseTo(0.05, 6);
    const inside = Float32Array.of(0.09, 1, 0, 0.3, 1, 0, 0.3, 1.1, 0);
    expect(capsuleContact(inside, triangle, [capsule]).minGap).toBeCloseTo(-0.01, 6);
  });

  it("counts a triangle whose edge or face passes through a capsule", () => {
    // Every vertex outside; the y = 1 edge runs through the axis.
    const spanning = Float32Array.of(-0.2, 1, 0, 0.2, 1, 0, 0.2, 1, 0.3);
    expect(capsuleContact(spanning, triangle, [capsule])).toEqual({
      minGap: expect.closeTo(0.1, 6),
      crossings: 1,
    });
    // A wide triangle in the plane z = 0.09 cuts the capsule's side: its vertices and edges stay
    // clear of the capsule, its face passes 0.09 m from the axis.
    const face = Float32Array.of(-0.4, 0.6, 0.09, 0.4, 0.6, 0.09, 0, 1.6, 0.09);
    const audit = capsuleContact(face, triangle, [capsule]);
    expect(audit.minGap).toBeGreaterThan(0);
    expect(audit.crossings).toBe(1);
    // The same face resting on the capsule (z = radius) is contact, not a crossing.
    const resting = face.map((value, i) => (i % 3 === 2 ? 0.1 : value));
    expect(capsuleContact(resting, triangle, [capsule]).crossings).toBe(0);
  });

  it("recovers the wearer's yaw and translation from its pinned vertices", () => {
    const rest = Float32Array.of(0.2, 1.3, 0.1, -0.2, 1.3, 0.1, 0, 1.4, -0.1, 0.1, 1.0, 0.05);
    const motion = new Matrix4().makeRotationY(0.4).setPosition(0.7, 0.01, -0.03);
    const moved = rest.slice();
    const p = new Vector3();
    for (let i = 0; i < moved.length; i += 3)
      p.fromArray(rest, i).applyMatrix4(motion).toArray(moved, i);
    const local = toWearer(rest, moved, [0, 1, 2]);
    // Vertex 3 is not a pin: it still maps back through the recovered frame.
    local.positions.forEach((value, i) => expect(value).toBeCloseTo(rest[i] as number, 6));
    expect(local.pinError).toBeLessThan(1e-6);
  });

  it.each(["pullover", "skirt"] as const)(
    "builds a welded single-wall %s cut with pins that clears its wearer",
    (name) => {
      const cut = clothCuts()[name];
      const vertices = cut.positions.length / 3;
      const keys = new Set<string>();
      for (let i = 0; i < vertices; i++)
        keys.add(Array.from(cut.positions.subarray(i * 3, i * 3 + 3)).join());
      expect(keys.size).toBe(vertices);
      expect(cut.pinned.length).toBeGreaterThan(0);
      expect(cut.pinned.length).toBeLessThan(vertices);
      expect(cut.triangles.every((index) => index < vertices)).toBe(true);
      expect(cut.capsules).toHaveLength(2);
      const audit = capsuleContact(cut.positions, cut.triangles, cut.capsules);
      expect(audit.crossings).toBe(0);
      expect(audit.minGap).toBeGreaterThanOrEqual(0.015);
      // The rest cut certifies as a still loop and replays within half a 0.01 mm step.
      const packed = bakeClothMotion({
        poses: [cut.positions, cut.positions],
        solved: [cut.positions, cut.positions],
        triangles: cut.triangles,
        contact: (positions, triangles) => capsuleContact(positions, triangles, cut.capsules),
      });
      const replay = readDrape(cut.positions, packed[0] as Int16Array);
      expect(
        replay.every((value, i) => Math.abs(value - (cut.positions[i] as number)) < 1e-7),
      ).toBe(true);
    },
  );
});
