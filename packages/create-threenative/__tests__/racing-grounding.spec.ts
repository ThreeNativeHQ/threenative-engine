import { describe, expect, it } from "vitest";
import { HALF, ROAD_LIFT, tarmacPlaneHeight } from "../templates/racing/src/track/circuit.js";

/**
 * The racing kit's road surface: one plane for the drawn asphalt and for the collider the tyres
 * stand on.
 *
 * The kit shipped these 11.6 cm apart — the drivable trimesh at the centreline's own height and the
 * asphalt 0.116 m below it — so every tire floated over the road, which no gate caught because the
 * car still drove. What pins the fix here is the arithmetic both the collider and the drawn strips
 * go through, and the budget the tyres have to stay inside.
 */

/** Four millimetres of tarmac above the collider; the bumper is five. */
const SURFACE_BUDGET = 0.005;

describe("the racing kit's tarmac plane", () => {
  it("puts the collider on the drawn road, not a centreline-height above it", () => {
    // `lift: 0` is the asphalt. The centreline itself is one ROAD_LIFT higher, and that gap is
    // exactly the 11.6 cm a wheel used to hang above the road by.
    const centrelineY = 12;
    const collider = tarmacPlaneHeight(centrelineY, 0, 0);
    const asphalt = tarmacPlaneHeight(centrelineY, 0, 0.004);
    const gap = Math.abs(collider - asphalt);
    expect(gap).toBeLessThanOrEqual(SURFACE_BUDGET);
    expect(collider).toBeCloseTo(centrelineY - ROAD_LIFT, 9);
  });

  it("keeps every drawn marking above the collider and inside the budget", () => {
    // The kit's lifts, as `Track.ts` passes them: collider 0, run-off 0.002, tarmac 0.004,
    // edge lines 0.012, finish checker 0.014, kerbs 0.004 and up.
    for (const lift of [0, 0.002, 0.004, 0.012, 0.014]) {
      expect(tarmacPlaneHeight(12, 0, 0, lift)).toBeGreaterThanOrEqual(tarmacPlaneHeight(12, 0, 0));
    }
    // A tire's contact is the collider, so its own surface sits this far under the drawn tarmac.
    expect(
      Math.abs(tarmacPlaneHeight(12, 0, 0, 0) - tarmacPlaneHeight(12, 0, 0, 0.004)),
    ).toBeLessThanOrEqual(SURFACE_BUDGET);
  });

  it("banks away from the crown by the offset, on the side the banking names", () => {
    const bank = 0.08;
    const outer = tarmacPlaneHeight(12, bank, HALF);
    const inner = tarmacPlaneHeight(12, bank, -HALF);
    expect(outer).toBeCloseTo(12 - ROAD_LIFT - HALF * bank, 9);
    expect(inner).toBeCloseTo(12 - ROAD_LIFT + HALF * bank, 9);
    expect(outer).toBeLessThan(inner);
  });
});
