import { describe, expect, it } from "vitest";
import { type ICorridorPoint, SceneryPlacer, clearOfCorridor } from "../src/scenery.js";

/**
 * A building's footprint against a road corridor.
 *
 * The straight corridor runs along +x with a 10 m half width, so a footprint whose nearest edge is
 * at z = 18 keeps an 8 m gap. Every expectation below is hand-computed from that geometry: a test
 * that only asserts "not clear" would pass for a helper that rejected everything.
 */
const STRAIGHT: readonly ICorridorPoint[] = [
  { x: 0, z: 0 },
  { x: 100, z: 0 },
];
const ROAD = { closed: false, halfWidth: 10 } as const;

describe("clearOfCorridor", () => {
  it("measures the footprint's outline, not its centre", () => {
    const clear = clearOfCorridor(
      { center: { x: 50, z: 20 }, halfExtents: { x: 2, z: 2 } },
      STRAIGHT,
      ROAD,
    );
    expect(clear.clear).toBe(true);
    expect(clear.clearance).toBeCloseTo(8, 6);

    const overlapping = clearOfCorridor(
      { center: { x: 50, z: 8 }, halfExtents: { x: 2, z: 2 } },
      STRAIGHT,
      ROAD,
    );
    expect(overlapping.clear).toBe(false);
    expect(overlapping.clearance).toBeCloseTo(-4, 6);
    // The push points away from the road, on the footprint's own side of it.
    expect(overlapping.push.z).toBeCloseTo(1, 6);
    expect(overlapping.push.x).toBeCloseTo(0, 6);
  });

  it("fails a rotated footprint a centre-point check would pass", () => {
    const centre = { x: 50, z: 13 };
    const halfExtents = { x: 20, z: 2 };
    // 13 m from the centreline: a centre-point check against a 10 m half width says "clear".
    expect(clearOfCorridor({ center: centre, halfExtents }, STRAIGHT, ROAD).clear).toBe(true);
    // Turned a quarter turn the same footprint spans z = -7 … 33 and swallows the centreline, so
    // there is no gap left to measure and the clearance floors at the corridor's own width.
    const rotated = clearOfCorridor(
      { center: centre, halfExtents, rotationY: Math.PI / 2 },
      STRAIGHT,
      ROAD,
    );
    expect(rotated.clear).toBe(false);
    expect(rotated.gap).toBe(0);
    expect(rotated.clearance).toBeCloseTo(-10, 6);
  });

  it("measures a circle by its radius and a margin by adding to the corridor", () => {
    expect(
      clearOfCorridor({ center: { x: 50, z: 14 }, radius: 3 }, STRAIGHT, ROAD).clearance,
    ).toBeCloseTo(1, 6);
    expect(
      clearOfCorridor({ center: { x: 50, z: 14 }, radius: 3 }, STRAIGHT, { ...ROAD, margin: 2 })
        .clear,
    ).toBe(false);
  });

  it("joins the last point to the first only when the corridor is closed", () => {
    const triangle: readonly ICorridorPoint[] = [
      { x: 0, z: 0 },
      { x: 100, z: 0 },
      { x: 100, z: 100 },
    ];
    const footprint = { center: { x: 50, z: 50 }, radius: 2 };
    // Open, the nearest segment is 50 m away; closed, the closing edge runs through the footprint.
    expect(clearOfCorridor(footprint, triangle, { closed: false, halfWidth: 10 }).clear).toBe(true);
    const closed = clearOfCorridor(footprint, triangle, { closed: true, halfWidth: 10 });
    expect(closed.clear).toBe(false);
    // The closing edge passes through the footprint, so again there is no gap to measure.
    expect(closed.gap).toBe(0);
    expect(closed.clearance).toBeCloseTo(-10, 6);
  });

  it("refuses a corridor it cannot measure", () => {
    expect(() =>
      clearOfCorridor({ center: { x: 0, z: 0 }, radius: 1 }, [{ x: 0, z: 0 }], { halfWidth: 1 }),
    ).toThrow(/TN_SCENERY_CORRIDOR_INVALID/u);
    expect(() =>
      clearOfCorridor({ center: { x: 0, z: 0 }, radius: 1 }, STRAIGHT, { halfWidth: -1 }),
    ).toThrow(/TN_SCENERY_CORRIDOR_INVALID/u);
  });
});

describe("SceneryPlacer", () => {
  it("slides a footprint out along the corridor's normal and reports how far", () => {
    const placer = new SceneryPlacer(STRAIGHT, { closed: false, halfWidth: 10 });
    const placed = placer.place({ center: { x: 50, z: 5 }, halfExtents: { x: 2, z: 2 } });
    expect(placed.clearance.clear).toBe(true);
    expect(placed.position.x).toBeCloseTo(50, 6);
    // 5 → 12.001: one step past the 7 m overlap, so the next measurement starts clear.
    expect(placed.position.z).toBeCloseTo(12.001, 3);
    expect(placed.offset).toBeCloseTo(7.001, 3);
  });

  it("puts a building across the road beyond the corridor in one move", () => {
    const placer = new SceneryPlacer(STRAIGHT, { closed: false, halfWidth: 10, margin: 2 });
    const placed = placer.place({
      center: { x: 50, z: 0 },
      halfExtents: { x: 20, z: 2 },
      rotationY: Math.PI / 2,
    });
    expect(placed.clearance.clear).toBe(true);
    // Reach 20.1, corridor 10, margin 2: the whole footprint is stepped clear of the edge at once.
    expect(placed.offset).toBeCloseTo(32.1, 2);
    expect(placed.position.z).toBeGreaterThan(30);
  });

  it("leaves a clear footprint where the game put it", () => {
    const placer = new SceneryPlacer(STRAIGHT, { closed: false, halfWidth: 10, margin: 1 });
    const placed = placer.place({ center: { x: 50, z: 20 }, radius: 2 });
    expect(placed.offset).toBe(0);
    expect(placed.position).toEqual({ x: 50, z: 20 });
  });

  it("answers the reject half of a scatter", () => {
    const placer = new SceneryPlacer(STRAIGHT, { closed: false, halfWidth: 10 });
    expect(placer.rejects({ center: { x: 50, z: 8 }, radius: 2 })).toBe(true);
    expect(placer.rejects({ center: { x: 50, z: 30 }, radius: 2 })).toBe(false);
  });
});
