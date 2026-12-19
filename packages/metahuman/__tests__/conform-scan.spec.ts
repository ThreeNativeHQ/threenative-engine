import { describe, expect, it } from "vitest";
import { conformLinearScan, conformScan } from "../src/conform/index.js";
import { normalStep, solveRegional } from "../src/conform/normal.js";
import { solvePositiveDefinite } from "../src/dna/identity.js";

const positions = Float32Array.of(0, 0, 0, 0.1, 0, 0, 0.1, 0.1, 0, 0, 0.1, 0, 0.05, 0.05, 0);
const triangles = Uint32Array.of(0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4);
const mesh = { positions, triangles };

describe("scan conform", () => {
  it.each([false, true])("round-trips all 581 controls (regional solve: %s)", (regional) => {
    const points = Float32Array.from({ length: 600 }, (_, i) => {
      const vertex = Math.floor(i / 3);
      return i % 3 === 0 ? (vertex % 20) * 0.01 : i % 3 === 1 ? Math.floor(vertex / 20) * 0.01 : 0;
    });
    const indices = Uint32Array.from(
      Array.from({ length: 171 }, (_, i) => {
        const a = i + Math.floor(i / 19);
        return [a, a + 1, a + 20, a + 1, a + 21, a + 20];
      }).flat(),
    );
    const evaluate = (controls: Float64Array) =>
      points.map((x, row) => x + (controls[row] ?? 0) + (controls[row - 1] ?? 0) * 0.2);
    const truth = Float64Array.from({ length: 581 }, (_, i) => Math.sin(i + 1) * 0.002);
    const result = conformScan({
      mode: "template",
      template: { positions: points, triangles: indices },
      scan: { positions: evaluate(truth), triangles: indices },
      initial: new Float64Array(581),
      evaluate,
      regions: regional ? Array.from({ length: 581 }, (_, i) => i % 22) : undefined,
    });
    const maxError = result.controls.reduce(
      (error, value, i) => Math.max(error, Math.abs(value - (truth[i] as number))),
      0,
    );
    expect(result.rmsMetres).toBeLessThan(0.0005);
    expect(maxError).toBeLessThan(0.00001);
    expect(result.inversions).toBe(0);
  });

  it("registers arbitrary triangulation and fits the non-rigid remainder with a 2D joint", () => {
    const scan = {
      positions: Float32Array.of(
        0,
        0,
        0.01,
        0,
        0.2,
        0.01,
        -0.2,
        0.2,
        0.01,
        -0.2,
        0,
        0.01,
        -0.1,
        0.1,
        0.018,
        -0.1,
        0,
        0.01,
      ),
      triangles: Uint32Array.of(0, 5, 4, 5, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4),
    };
    const result = conformScan({
      mode: "custom",
      template: mesh,
      scan,
      anchors: [0, 1, 2, 3].map((i) => ({ scan: i, template: i })),
      initial: new Float64Array(1),
      evaluate: ([rise]) => positions.map((x, i) => (i === 14 ? (rise as number) : x)),
      joint2D: [{ vertex: 4, project: (_x, _y, z) => [z, 0], target: [0.004, 0], weight: 1 }],
    });
    expect(result.anchorRmsMetres).toBeLessThan(0.009);
    expect(result.rmsMetres).toBeLessThan(0.0005);
    expect(result.controls[0]).toBeCloseTo(0.004, 5);
    expect(result.inversions).toBe(0);
  });

  it("keeps a pinned head vertex fixed and improves the fixed 20% holdout", () => {
    const scan = { positions: positions.map((x, i) => (i % 3 === 2 ? 0.003 : x)), triangles };
    const result = conformScan({
      mode: "head",
      template: mesh,
      scan,
      pins: [0],
      initial: new Float64Array(1),
      evaluate: ([rise]) =>
        positions.map((x, i) => (i % 3 === 2 && i !== 2 ? (rise as number) : x)),
    });
    expect(result.holdoutSamples).toBe(1);
    expect(result.holdoutRmsMetres).toBeLessThan(result.initialHoldoutRmsMetres);
    expect(result.positions[2]).toBe(0);
    expect(result.inversions).toBe(0);
  });

  it("keeps training pins out of the head holdout and includes them in surface RMS", () => {
    const scan = { positions: positions.map((x, i) => (i % 3 === 2 ? 0.003 : x)), triangles };
    const result = conformScan({
      mode: "head",
      template: mesh,
      scan,
      pins: [2],
      initial: new Float64Array(1),
      evaluate: ([rise]) =>
        positions.map((x, i) => (i % 3 === 2 && i !== 8 ? (rise as number) : x)),
    });
    expect(result.initialHoldoutRmsMetres).toBeCloseTo(0.003, 7);
    expect(result.holdoutRmsMetres).toBeLessThan(0.00001);
    expect(result.rmsMetres).toBeCloseTo(0.003 / Math.sqrt(5), 7);
  });

  it("fits a projected head contour through the serializable CPU path", async () => {
    const basis = new Float64Array(positions.length);
    basis[14] = 1;
    const result = await conformLinearScan({
      mode: "head",
      template: mesh,
      scan: mesh,
      initial: new Float64Array(1),
      basis: [basis],
      contours: [
        {
          vertex: 4,
          projection: [
            [1, 0, 0, 0],
            [0, 0, 1, 0],
          ],
          outline: [
            [0.02, 0.003],
            [0.08, 0.003],
          ],
          weight: 30,
        },
      ],
    });
    expect(result.controls[0]).toBeCloseTo(0.003, 3);
  });

  it("unskins residuals and blends only into unobserved seam neighbors", () => {
    const scan = { positions: positions.map((x, i) => (i % 3 === 2 ? 0.006 : x)), triangles };
    const matrices = Float32Array.from({ length: 45 }, (_, i) => ((i % 9) % 4 === 0 ? 2 : 0));
    const result = conformScan({
      mode: "template",
      template: mesh,
      scan,
      initial: new Float64Array(1),
      evaluate: () => positions,
      detail: { bindToPosed: () => matrices, observed: Uint8Array.of(1, 1, 1, 1, 0) },
    });
    expect(result.bindResiduals?.[2]).toBeCloseTo(0.003, 7);
    expect(result.bindResiduals?.[14]).toBeCloseTo(0.003, 7);
  });

  it("rejects a fold even if the flipped geometry matches the target", () => {
    const evaluate = ([v]: Float64Array) => positions.map((x, i) => (i === 12 ? (v as number) : x));
    const result = conformScan({
      mode: "template",
      template: mesh,
      scan: { positions: evaluate(Float64Array.of(0.2)), triangles },
      initial: Float64Array.of(0.05),
      evaluate,
    });
    expect(result.positions[12]).toBeLessThan(0.1);
    expect(result.inversions).toBe(0);
  });

  it.each([false, true])(
    "hands the assembled normal system to the native conform hook when present (regional: %s)",
    (regional) => {
      const columns = [Float64Array.of(1, 0.5, 0, 2), Float64Array.of(0, 1, 3, 0.25)];
      const residuals = Float64Array.of(0.4, -0.2, 0.1, 0.3);
      const weights = Float64Array.of(1, 2, 0, 0.5);
      const regions = regional ? [0, 1] : undefined;
      const runtime = globalThis as { __THREENATIVE_NATIVE__?: unknown };
      const calls: [Float64Array, Float64Array, Float64Array, string][] = [];
      try {
        runtime.__THREENATIVE_NATIVE__ = {};
        const reference = normalStep(columns, residuals, weights, regions);
        runtime.__THREENATIVE_NATIVE__ = {
          metahuman: {
            conform: {
              cuda: false,
              solve(matrix: Float64Array, rhs: Float64Array, ids: Float64Array, device: string) {
                calls.push([matrix.slice(), rhs.slice(), ids.slice(), device]);
                return Float64Array.of(7, 8).buffer;
              },
            },
          },
        };
        expect(Array.from(normalStep(columns, residuals, weights, regions))).toEqual([7, 8]);
        expect(calls).toHaveLength(1);
        const [matrix, rhs, ids, device] = calls[0] as (typeof calls)[0];
        expect([matrix.length, rhs.length, Array.from(ids), device]).toEqual([
          4,
          2,
          regional ? [0, 1] : [],
          "auto",
        ]);
        const solved = regional
          ? solveRegional(matrix, rhs, [0, 1])
          : solvePositiveDefinite(matrix, rhs);
        expect(Array.from(solved)).toEqual(Array.from(reference));
      } finally {
        runtime.__THREENATIVE_NATIVE__ = undefined;
      }
    },
  );
});
