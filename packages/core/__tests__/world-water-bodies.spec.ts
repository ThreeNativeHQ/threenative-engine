import { describe, expect, it } from "vitest";
import { Heightfield, WATER_RIBBON_REACH, WaterBodies } from "../src/world.js";

/** A straight river running north to south through (0, -50): surface 10 m, 2 m wide, 3 m/s. */
const RIVER = {
  flow: 3,
  points: [
    [0, 10, 0],
    [0, 10, -100],
  ] as const,
  width: 2,
};

/** A ground that rises `rise` metres per metre away from `centre`: a cone to measure a basin in. */
function cone(centre: readonly [number, number], rise: number): Heightfield {
  return Heightfield.fromSampler({
    columns: 81,
    depth: 400,
    origin: { x: 0, z: 0 },
    rows: 81,
    sampleHeight: (x, z) => Math.hypot(x - centre[0], z - centre[1]) * rise,
    width: 400,
  });
}

describe("WaterBodies", () => {
  it("stands a river across `WATER_RIBBON_REACH` widths of its own bed, and stops there", () => {
    const bodies = new WaterBodies({ ribbons: [RIVER] });
    const reach = RIVER.width * WATER_RIBBON_REACH;
    expect(bodies.surfaceAt(0, -50)).toBe(10);
    expect(bodies.surfaceAt(reach - 0.1, -50)).toBe(10);
    expect(bodies.surfaceAt(reach + 0.1, -50)).toBeUndefined();
    expect(bodies.footprintAt(reach, -50)).toEqual({ kind: "river", level: 10 });
    expect(bodies.footprintAt(reach + 0.1, -50)).toBeUndefined();
  });

  it("carries a swimmer downstream at the ribbon's flow, writing into the caller's object", () => {
    const bodies = new WaterBodies({ ribbons: [RIVER] });
    const out = { x: Number.NaN, z: Number.NaN };
    const current = bodies.currentAt(0, -50, out);
    expect(current).toBe(out);
    expect(out).toEqual({ x: 0, z: -3 });
    expect(bodies.currentAt(40, -50, out)).toBeUndefined();
  });

  it("lets a lake's higher surface beat the river at its last station, and stands still there", () => {
    const bodies = new WaterBodies({
      field: cone([0, -100], 0.1),
      lakes: [{ at: [0, -100], level: 12, margin: 1.12, radius: 30 }],
      ribbons: [RIVER],
    });
    expect(bodies.footprintAt(0, -100)).toEqual({ kind: "lake", level: 12 });
    expect(bodies.surfaceAt(0, -100)).toBe(12);
    expect(bodies.currentAt(0, -100)).toEqual({ x: 0, z: 0 });
    // Upstream of the lake the river still flows at its own height.
    expect(bodies.footprintAt(0, -50)).toEqual({ kind: "river", level: 10 });
  });

  it("caps a lake's footprint at the radius its row names", () => {
    const bodies = new WaterBodies({
      field: cone([0, -100], 0.1),
      lakes: [{ at: [0, -100], level: 12, margin: 1.12, radius: 30 }],
    });
    expect(bodies.surfaceAt(0, -130)).toBe(12);
    expect(bodies.surfaceAt(0, -130.1)).toBeUndefined();
  });

  it("measures a lake's footprint from its basin when the cap is further out", () => {
    // The cone crosses 12 m at 120 m out, so the water reaches 120 * 1.12 = 134.4 m, under a cap of 200.
    const bodies = new WaterBodies({
      field: cone([0, -100], 0.1),
      lakes: [{ at: [0, -100], level: 12, margin: 1.12, radius: 200 }],
    });
    expect(bodies.surfaceAt(0, -234)).toBe(12);
    expect(bodies.surfaceAt(0, -234.5)).toBeUndefined();
  });

  it("stands a sea still at its level, and stops it at its extent", () => {
    const bodies = new WaterBodies({ ocean: { extent: 100, level: 1.5 } });
    expect(bodies.surfaceAt(99, -99)).toBe(1.5);
    expect(bodies.currentAt(0, 0)).toEqual({ x: 0, z: 0 });
    expect(bodies.footprintAt(-100, 100)).toEqual({ kind: "ocean", level: 1.5 });
    expect(bodies.surfaceAt(100.5, 0)).toBeUndefined();
    expect(bodies.footprintAt(0, -100.5)).toBeUndefined();
  });

  it("throws on a row it cannot answer from", () => {
    const rows = (patch: Record<string, unknown>): WaterBodies =>
      new WaterBodies({ ribbons: [RIVER], ...patch });
    expect(() => rows({ ribbons: [{ ...RIVER, points: [[0, 10, 0]] }] })).toThrow();
    expect(() => rows({ ribbons: [{ ...RIVER, width: 0 }] })).toThrow();
    expect(() => rows({ ribbons: [{ ...RIVER, flow: Number.NaN }] })).toThrow();
    expect(() =>
      rows({
        ribbons: [
          {
            ...RIVER,
            points: [
              [0, 10, 0],
              [Number.NaN, 10, -100],
            ],
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      rows({ lakes: [{ at: [0, -100], level: 12, margin: 1.12, radius: 30 }] }),
    ).toThrow();
    expect(() =>
      rows({
        field: cone([0, -100], 0.1),
        lakes: [{ at: [0, -100], level: 12, margin: 1.12, radius: 0 }],
      }),
    ).toThrow();
    expect(() =>
      rows({
        field: cone([0, -100], 0.1),
        lakes: [{ at: [0, -100], level: Number.NaN, margin: 1.12, radius: 30 }],
      }),
    ).toThrow();
    expect(() => rows({ ocean: { extent: 0, level: 1.5 } })).toThrow();
    expect(() => rows({ ocean: { extent: 100, level: Number.NaN } })).toThrow();
  });
});

describe("WaterBodies current around rocks", () => {
  /** A straight stream along -z, 4 m wide at 10 m, 0.6 m/s, with a 0.4 m rock on its centreline at z = -50. */
  const STREAM = {
    flow: 0.6,
    points: [
      [0, 10, 0],
      [0, 10, -100],
    ] as const,
    width: 4,
  };
  const ROCK = { radius: 0.4, x: 0, z: -50 };

  /** The downstream flux through a row at `z`: the current's -z part summed across the channel. */
  function flux(bodies: WaterBodies, z: number): number {
    let sum = 0;
    const step = 0.02;
    for (let x = -STREAM.width / 2 + step / 2; x < STREAM.width / 2; x += step)
      sum -= (bodies.currentAt(x, z)?.z ?? 0) * step;
    return sum;
  }

  it("keeps the uniform tangent flow when no rock stands in the river", () => {
    const bodies = new WaterBodies({
      obstacles: [{ radius: 0.4, x: 30, z: -50 }],
      ribbons: [STREAM],
    });
    expect(bodies.currentAt(0.5, -50)).toEqual({ x: 0, z: -0.6 });
    expect(bodies.foamAt(0.5, -50)).toBe(0);
  });

  it("slows the water in a rock's lee and speeds it through the gaps beside it", () => {
    const bodies = new WaterBodies({ obstacles: [ROCK], ribbons: [STREAM] });
    const upstream = bodies.currentAt(0, -40)?.z as number;
    const lee = bodies.currentAt(0, -51.2)?.z as number;
    const gap = bodies.currentAt(0.9, -50)?.z as number;
    expect(upstream).toBeLessThan(0);
    expect(lee).toBeLessThan(0);
    expect(Math.abs(lee)).toBeLessThan(Math.abs(upstream) * 0.8);
    expect(Math.abs(gap)).toBeGreaterThan(Math.abs(upstream));
  });

  it("carries the same water past the rock as above it", () => {
    const bodies = new WaterBodies({ obstacles: [ROCK], ribbons: [STREAM] });
    const above = flux(bodies, -40);
    expect(above).toBeGreaterThan(0);
    expect(flux(bodies, -50)).toBeCloseTo(above, 1);
    expect(flux(bodies, -51.5)).toBeCloseTo(above, 1);
  });

  it("sheds foam behind the rock and none above it", () => {
    const bodies = new WaterBodies({ obstacles: [ROCK], ribbons: [STREAM] });
    expect(bodies.foamAt(0, -45)).toBe(0);
    const wake = Math.max(...[-0.3, -0.2, 0, 0.2, 0.3].map((x) => bodies.foamAt(x, -51) as number));
    expect(wake).toBeGreaterThan(0.3);
    expect(bodies.foamAt(40, -50)).toBeUndefined();
  });

  it("turns the current with the river: a stream running east carries east", () => {
    const east = {
      ...STREAM,
      points: [
        [0, 10, 0],
        [100, 10, 0],
      ] as const,
    };
    const bodies = new WaterBodies({ obstacles: [{ radius: 0.4, x: 50, z: 0 }], ribbons: [east] });
    const current = bodies.currentAt(40, 0.3) as { x: number; z: number };
    expect(current.x).toBeGreaterThan(0.4);
    expect(Math.abs(current.z)).toBeLessThan(0.05);
  });

  it("reads the bed from the ground: the deep middle of a valley runs faster than its shallow edge", () => {
    // A V valley along -z whose floor sits 1.5 m under the 10 m surface and rises 1 m per metre.
    const valley = Heightfield.fromSampler({
      columns: 201,
      depth: 200,
      origin: { x: 0, z: -50 },
      rows: 101,
      sampleHeight: (x) => 8.5 + Math.abs(x),
      width: 40,
    });
    const bodies = new WaterBodies({ field: valley, obstacles: [ROCK], ribbons: [STREAM] });
    const middle = Math.abs(bodies.currentAt(0, -30)?.z as number);
    const edge = Math.abs(bodies.currentAt(1.2, -30)?.z as number);
    expect(middle).toBeGreaterThan(edge * 1.2);
    // Past the waterline the ground is dry, so nothing carries the swimmer there.
    expect(bodies.currentAt(2, -30)?.z).toBeCloseTo(0, 5);
  });

  it("fails closed on a malformed rock", () => {
    const rows = (rock: object) =>
      new WaterBodies({ obstacles: [rock as never], ribbons: [STREAM] });
    expect(() => rows({ radius: 0, x: 0, z: -50 })).toThrow(/TN_WATER_BODIES_INVALID/);
    expect(() => rows({ radius: 0.4, x: Number.NaN, z: -50 })).toThrow(/TN_WATER_BODIES_INVALID/);
    expect(() => rows({ radius: 0.4, resistance: 2, x: 0, z: -50 })).toThrow(
      /TN_WATER_BODIES_INVALID/,
    );
  });
});
