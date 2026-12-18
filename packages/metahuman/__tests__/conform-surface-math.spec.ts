import { describe, expect, it, vi } from "vitest";

// The owned web engine binds three's math classes with per-call overhead: a head conform that took
// 2.6 s on upstream three took 101 s there. Scan queries run millions of times, so they use plain
// numbers and must not construct a three math object.
vi.mock("three", () => {
  const refuse = (name: string) =>
    class {
      constructor() {
        throw new Error(`conform surface built a three ${name}`);
      }
    };
  return { Box3: refuse("Box3"), Triangle: refuse("Triangle"), Vector3: refuse("Vector3") };
});

const { foldGuard, nearestSurface } = await import("../src/conform/surface.js");

// A unit square in z = 0 and a tilted triangle beside it.
const mesh = {
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 2, 0, 0, 3, 0, 1, 2, 1, 1),
  triangles: Uint32Array.of(0, 1, 2, 0, 2, 3, 4, 5, 6),
};

describe("conform surface math", () => {
  it("finds the nearest face point, edge and vertex without three math objects", () => {
    const nearest = nearestSurface(mesh);
    const out = { x: 0, y: 0, z: 0 };
    expect(nearest({ x: 0.25, y: 0.5, z: 0.3 }, out)).toBeCloseTo(0.09);
    expect(out).toEqual({ x: 0.25, y: 0.5, z: 0 });
    expect(nearest({ x: -1, y: -1, z: 0 }, out)).toBeCloseTo(2);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
    expect(nearest({ x: 0.5, y: 2, z: 0 }, out)).toBeCloseTo(1);
    expect(out).toEqual({ x: 0.5, y: 1, z: 0 });
    expect(nearest({ x: 3, y: 0, z: 1.5 }, out)).toBeCloseTo(0.25);
    expect(out).toEqual({ x: 3, y: 0, z: 1 });
  });

  it("rejects a flipped triangle and accepts the reference", () => {
    const unfolded = foldGuard(mesh);
    expect(unfolded(mesh.positions)).toBe(true);
    const flipped = mesh.positions.slice();
    flipped[2 * 3 + 1] = -1;
    expect(unfolded(flipped)).toBe(false);
  });
});
