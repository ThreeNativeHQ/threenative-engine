import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { pow } from "../src/core/pow.js";
import { landform } from "../src/index.js";

const digest = (values: ArrayLike<number>): string => {
  const copy = Float64Array.from(values);
  return createHash("sha256")
    .update(Buffer.from(copy.buffer, copy.byteOffset, copy.byteLength))
    .digest("hex");
};

// The seeded generator's numbers are part of the baked goldens, so its powers are pinned to the
// fdlibm rounding V8 used up to Node 22. V8's Math.pow changed in Node 24: a 1-ulp move in the
// fluvial erosion's A^m table flips D8 flow routes and bakes a different mountain backdrop.
describe("the pinned pow", () => {
  it("rounds like the fdlibm Math.pow the goldens were baked with", () => {
    // Inputs where Node 24's Math.pow returns the other neighbour; these are the Node 22 results.
    expect(pow(66.9097263375984, 0.45)).toBe(6.62933802789901);
    expect(pow(35.837223731050024, 0.45)).toBe(5.005534523717531);
    expect(pow(12.576287799583508, 0.45)).toBe(3.1246300872860306);
    expect(pow(62.035846292109916, 1.65)).toBe(907.5289201416686);
    expect(pow(26.9356056359352, 1.65)).toBe(229.10740649722982);
    expect(pow(55.5459673060791, 1.65)).toBe(756.2696664314067);
    expect(pow(0.5, 2.4)).toBe(0.18946457081379978);
    expect(pow(0.25, 2.4)).toBe(0.03589682359365735);
    expect(pow(0.75, 2.4)).toBe(0.5013569413029385);
  });

  it("keeps Math.pow's special cases", () => {
    expect(pow(0, 0)).toBe(1);
    expect(pow(2, 0)).toBe(1);
    expect(pow(Number.NaN, 0)).toBe(1);
    expect(pow(1, Number.NaN)).toBeNaN();
    expect(pow(-2, 3)).toBe(-8);
    expect(pow(-2, 4)).toBe(16);
    expect(pow(-2, 0.5)).toBeNaN();
    expect(pow(4, 0.5)).toBe(2);
    expect(pow(0, -1)).toBe(Number.POSITIVE_INFINITY);
    expect(pow(2, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(pow(0.5, Number.NEGATIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(pow(-1, Number.POSITIVE_INFINITY)).toBeNaN();
    expect(Object.is(pow(-0, 3), -0)).toBe(true);
  });

  it("pins the fluvial erosion's A^m table across runtimes", () => {
    // Node 24's Math.pow hashes 5ee014f8e5020f01... for this table; the goldens used this one.
    const spacing = 5000 / 128;
    const table = Array.from({ length: 129 ** 2 + 1 }, (_, c) => pow(c * spacing * spacing, 0.45));
    expect(digest(table)).toBe("e8d1d40aab43b2d7bffc4f1df75d4e1f60be7a00d56c1c51743fbd4d5cea99c7");
  });

  it("evaluates a seeded landform to the same heights on every runtime", () => {
    const heights = landform("temperateMountains", {
      size: 5000,
      resolution: 129,
      seed: 23,
      relief: 865,
    }).evaluate().height;
    expect(digest(heights)).toBe(
      "6a6c487bc0250803ddd740a4f3efa714201f448f594e74191992cd7a79f4ab59",
    );
  });
});
