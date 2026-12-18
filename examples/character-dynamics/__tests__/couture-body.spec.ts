import { describe, expect, it } from "vitest";
import { bodyPenetrations, createClothCrossings, poseAt } from "../src/couture-body.js";

describe("couture measurements", () => {
  it("counts a triangle pair that crosses and ignores neighbours and parallel layers", () => {
    // Triangle 0 lies in z = 0; triangle 1 stands across it; triangle 2 shares an edge with 0;
    // triangle 3 floats 1 cm above 2, clear of 1.
    const positions = Float32Array.from([
      0, 0, 0, 0.1, 0, 0, 0, 0.1, 0, 0.03, 0.03, -0.05, 0.03, 0.03, 0.05, 0.05, 0.08, 0, 0.1, 0, 0,
      0, 0.1, 0, 0.1, 0.1, 0, 0.1, 0.05, 0.01, 0.1, 0.1, 0.01, 0.05, 0.1, 0.01,
    ]);
    const crossings = createClothCrossings([
      { positions, indices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
    ]);
    expect(crossings()).toBe(1);
    // Move the standing triangle clear: the same counter reads the new positions.
    for (const i of [9, 12, 15]) positions[i] = (positions[i] as number) + 1;
    expect(crossings()).toBe(0);
  });

  it("counts cloth points inside the dress form and none outside it", () => {
    const pose = poseAt(0);
    const inside = bodyPenetrations(pose, [0, 1.1, 0, 0.09, 0.7, 0.005]);
    expect(inside.count).toBe(2);
    expect(inside.depth).toBeGreaterThan(0.03);
    expect(bodyPenetrations(pose, [0, 1.1, 0.4, 1, 1, 1]).count).toBe(0);
  });
});
