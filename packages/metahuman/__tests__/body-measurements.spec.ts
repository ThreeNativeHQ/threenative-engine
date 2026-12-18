import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  type IBodyMeasurementRange,
  adjustBodyFat,
  bodyMeasurementRanges,
  createBodyMeasurements,
  evaluateBodyShape,
  fitBodyMeasurements,
  momentumBodyTopology,
  unpackFrmaTopology,
} from "../src/body/index.js";
import { readMomentumArchive } from "../src/body/momentum/archive.js";
import { createMomentumBody } from "../src/body/momentum/index.js";

import { square, squareFrma } from "./body-topology-fixture.js";

describe("body measurement tapes", () => {
  it("requires the body ABI in a native runtime", () => {
    const topology = unpackFrmaTopology(squareFrma());
    vi.stubGlobal("__THREENATIVE_NATIVE__", { metahuman: {} });
    try {
      expect(() => createBodyMeasurements(topology).read(square)).toThrow("TN_NATIVE_BODY_MISSING");
      expect(() =>
        evaluateBodyShape(topology, { positions: square, joints: new Float32Array() }),
      ).toThrow("TN_NATIVE_BODY_MISSING");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("requires the body ABI in a native worker without the MetaHuman feature", () => {
    const topology = unpackFrmaTopology(squareFrma());
    vi.stubGlobal("__workerPostMessage", () => {});
    try {
      expect(() => createBodyMeasurements(topology).read(square)).toThrow("TN_NATIVE_BODY_MISSING");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reads welded FRMA tapes including a directed strip and semantic channel", () => {
    const topology = unpackFrmaTopology(squareFrma());
    expect(topology.neutral).toEqual(square);
    const measure = createBodyMeasurements(topology, [
      { type: "Circumference", vertices: [0, 1, 2, 3], normal: [0, 0, 1] },
      { type: "Axis", vertices: [0, 2] },
      { type: "IndexedLine", vertices: [0, 1, 2] },
      { type: "Geodesic", vertices: [0, 2], normal: [0, 0, 1] },
      { type: "Semantic", weights: [2, 3] },
    ]);
    const actual = measure.read(square, [4, 5]);
    [4, 1, 2, Math.SQRT2, 23].forEach((value, i) =>
      expect(Math.abs((actual[i] as number) - value)).toBeLessThan(0.00005),
    );
    expect(() => unpackFrmaTopology(squareFrma().subarray(0, -1))).toThrow();
  });

  it("measures a decoded MHR topology against independent stature and edge lengths", async () => {
    const archive = await readMomentumArchive({
      bytes: readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url)),
    });
    const body = createMomentumBody(archive);
    const topology = momentumBodyTopology(body);
    const frame = { positions: topology.weld(body.evaluate({ height: 172 }, "a").positions) };
    let floor = 0;
    let crown = 0;
    for (let i = 1; i < topology.vertexCount; i++) {
      if ((frame.positions[3 * i + 1] as number) < (frame.positions[3 * floor + 1] as number))
        floor = i;
      if ((frame.positions[3 * i + 1] as number) > (frame.positions[3 * crown + 1] as number))
        crown = i;
    }
    const a = topology.triangles[0] as number;
    const b = topology.triangles[1] as number;
    const measure = createBodyMeasurements(topology, [
      { type: "Axis", vertices: [floor, crown] },
      { type: "IndexedLine", vertices: [a, b] },
      { type: "Geodesic", vertices: [11, 18], normal: [0, 0, 1] },
      { type: "Circumference", vertices: [14, 15, 16, 17, 18, 19, 20, 21], normal: [0, 1, 0] },
    ]);
    const [height, edge, strip, girth] = measure.read(frame.positions);
    // Humanoit 577032e sampling.js and tapes.js, run independently on this fixture in centimetres.
    expect(Math.abs((strip as number) - 0.39877706939796115)).toBeLessThan(0.00005);
    expect(Math.abs((girth as number) - 1.0025233454439715)).toBeLessThan(0.00005);
    expect(Math.abs((height as number) - 1.72)).toBeLessThan(0.00005);
    expect(
      Math.abs(
        (edge as number) -
          Math.hypot(
            ...[0, 1, 2].map(
              (axis) =>
                (frame.positions[3 * a + axis] as number) -
                (frame.positions[3 * b + axis] as number),
            ),
          ),
      ),
    ).toBeLessThan(0.00005);
  });
});

describe("clean-room inverse fit", () => {
  const evaluate = (x: Float64Array) => [
    1 + (x[0] as number) + (x[2] as number),
    0.8 + (x[1] as number) - 0.5 * (x[2] as number),
    0.1 + (x[2] as number) + 0.1 * (x[0] as number),
  ];
  it("solves coupled targets, then varies fat along the pinned constraint surface", () => {
    const targets = [
      { index: 0, value: 1.05 },
      { index: 1, value: 0.82 },
    ];
    const fitted = fitBodyMeasurements(evaluate, [0, 0, 0], targets);
    expect(fitted.converged).toBe(true);
    const fat = adjustBodyFat(evaluate, fitted.channels, targets, { index: 2, value: 0.17 });
    expect(fat.converged).toBe(true);
    expect(fat.maxError).toBeLessThanOrEqual(0.00025);
    expect(evaluate(fat.channels)[2] as number).toBeCloseTo(0.17, 4);
  });

  it("fits real tape values through both installed topology adapters", async () => {
    const frma = unpackFrmaTopology(squareFrma(true));
    const frmaTape = createBodyMeasurements(frma);
    const frmaFit = fitBodyMeasurements(
      (channels) => frmaTape.read(frma.evaluateBind(channels).positions),
      [0, 0],
      [{ index: 0, value: 1.035 }],
    );
    expect(frma.evaluateBind([0, 1]).joints[1]).toBeCloseTo(0.1, 8);
    const vertices = new Float32Array(12);
    const seam = new Float32Array(12);
    vertices[7] = 2;
    seam[7] = 1;
    const reconstructed = frma.evaluateBind([0, 1], {
      scale: 2,
      residuals: { vertices, joints: new Float32Array([0, 5, 0]), seam },
    });
    expect(reconstructed.positions[7]).toBeCloseTo(2.06, 6);
    expect(reconstructed.joints[1]).toBeCloseTo(0.3, 7);
    expect(() => frmaTape.read(new Float32Array(12), [], [[]])).toThrow("sample");

    expect(frmaFit.converged).toBe(true);

    const body = createMomentumBody(
      await readMomentumArchive({
        bytes: readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url)),
      }),
    );
    const topology = momentumBodyTopology(body);
    const baseline = topology.weld(body.evaluate({ height: 170 }, "a").positions);
    let floor = 0;
    let crown = 0;
    for (let i = 1; i < topology.vertexCount; i++) {
      if ((baseline[i * 3 + 1] as number) < (baseline[floor * 3 + 1] as number)) floor = i;
      if ((baseline[i * 3 + 1] as number) > (baseline[crown * 3 + 1] as number)) crown = i;
    }
    const mhrTape = createBodyMeasurements(topology, [{ type: "Axis", vertices: [floor, crown] }]);
    const fitted = fitBodyMeasurements(
      (channels) => {
        const frame = body.evaluate({ height: 100 * (channels[0] as number) }, "a", {
          correctives: false,
          computeNormals: false,
        });
        return mhrTape.read(topology.weld(frame.positions));
      },
      [1.7],
      [{ index: 0, value: 1.76 }],
    );
    expect(fitted.converged).toBe(true);
    expect(fitted.maxError).toBeLessThan(0.00025);
  });

  it("reports an unreachable pin and validates targets", () => {
    expect(fitBodyMeasurements(() => [0], [0], [{ index: 0, value: 1 }]).converged).toBe(false);
    expect(() => fitBodyMeasurements(evaluate, [0, 0, 0], [{ index: 3, value: 1 }])).toThrow();
  });

  it("sweeps global channels and scales signed deviations around height-scaled neutral", () => {
    const evaluate = (x: Float64Array) => [
      0.8 + 0.1 * (x[0] as number) + 0.05 * (x[1] as number),
      x[0] as number,
    ];
    const sweep = [
      { index: 0, min: -1, max: 1 },
      { index: 1, min: -1, max: 1 },
    ];
    const bounds = (height: number, unlock: number) =>
      bodyMeasurementRanges(evaluate, [0, 0], sweep, {
        height,
        referenceHeight: 170,
        unlock,
        semantic: [1],
      });
    expect(bounds(170, 1)[0]?.min).toBeCloseTo(0.7);
    expect(bounds(170, 1)[0]?.max).toBeCloseTo(0.9);
    expect((bounds(145, 1)[0] as IBodyMeasurementRange).max).toBeLessThan(
      (bounds(210, 1)[0] as IBodyMeasurementRange).max,
    );
    expect((bounds(170, 5)[0] as IBodyMeasurementRange).min).toBeLessThan(
      (bounds(170, 1)[0] as IBodyMeasurementRange).min,
    );
    expect(bounds(210, 5)[1] as IBodyMeasurementRange).toEqual({ min: -5, neutral: 0, max: 5 });
    expect(() => bounds(170, 6)).toThrow();
    expect(() => bounds(Number.NaN, 1)).toThrow();
  });
});
