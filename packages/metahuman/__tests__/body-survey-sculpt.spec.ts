import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BODY_EVALUATION_STAGES,
  aistBodySurvey,
  blendBodyRegions,
  bodySectionField,
  createBodySlicer,
  evaluateBodyShape,
  extractBodyRelief,
  fitBodyStance,
  measureBodyClearance,
  momentumBodyTopology,
  readBodyBlendMasks,
  readBodyResiduals,
  readBodySnapshot,
  shinDisplacement,
  surveyBodyTargets,
  unpackFrmaTopology,
} from "../src/body/index.js";
import { readMomentumArchive } from "../src/body/momentum/archive.js";
import { createMomentumBody } from "../src/body/momentum/index.js";
import { squareFrma } from "./body-topology-fixture.js";

function mix1() {
  const rows = Object.fromEntries(
    Array.from({ length: 27 }, (_, i) => [
      i === 0 ? "head" : `region-${i}`,
      { offset: i, count: 1, shape: [0], skeleton: [1] },
    ]),
  );
  const header = new TextEncoder().encode(JSON.stringify(rows));
  const start = 12 + Math.ceil(header.length / 4) * 4;
  const bytes = new Uint8Array(start + 27 * 6);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x4d495831);
  view.setUint32(4, header.length, true);
  view.setUint32(8, 27, true);
  bytes.set(header, 12);
  for (let i = 0; i < 27; i++) {
    view.setFloat32(start + 4 * i, 1, true);
    view.setUint16(start + 108 + 2 * i, i % 4, true);
  }
  return bytes;
}

describe("body survey and bind sculpt", () => {
  it("interpolates all 50 published items including the measured stature endpoints", () => {
    expect(aistBodySurvey).toHaveLength(50);
    expect(surveyBodyTargets({ percentile: 5 })[12]).toBeCloseTo(1511.6, 8);
    expect(surveyBodyTargets({ percentile: 50 })[12]).toBe(1581);
    expect(surveyBodyTargets({ height: 1668.1 })[12]).toBeCloseTo(1668.1, 8);
    expect(surveyBodyTargets({ height: 1546.3 })[62]).toBeCloseTo((736.3 + 825) / 2, 8);
    expect(surveyBodyTargets({ height: 1546.3 })[11]).toBe(null);
    expect(() => surveyBodyTargets({ height: 1740 })).toThrow();
  });

  it("sweeps a known square cross section and measures a real MHR fixture section", async () => {
    const topology = unpackFrmaTopology(squareFrma());
    const cut = createBodySlicer(topology, topology.neutral, { normal: [0, 0, 1] }).cut(0);
    expect(cut?.width).toBeCloseTo(1000);
    expect(cut?.depth).toBeCloseTo(1000);
    expect(cut?.girth).toBeCloseTo(4000);
    const archive = await readMomentumArchive({
      bytes: readFileSync(new URL("../fixtures/synthetic-mhr.fmr", import.meta.url)),
    });
    const body = createMomentumBody(archive);
    const mhr = momentumBodyTopology(body);
    const frame = mhr.weld(body.evaluate({ height: 170 }, "a").positions);
    const slicer = createBodySlicer(mhr, frame);
    const rows = slicer.sweep([1000, 600, 800]);
    expect(rows.map((row) => row.level)).toEqual([600, 800, 1000]);
    expect(rows.every((row) => row.width > 0 && row.depth > 0 && row.girth > row.width * 2)).toBe(
      true,
    );
    const right = new Set<number>();
    const left = new Set<number>();
    for (let i = 0; i < mhr.vertexCount; i++) {
      ((frame[i * 3] as number) < 0 ? right : left).add(i);
    }
    const poses = (angle: number) =>
      frame.map((value, i) =>
        i % 3 === 0 ? value + Math.sign(value) * (angle * 0.01 - 0.065) : value,
      );
    const gap = (positions: Float32Array) =>
      measureBodyClearance(mhr, positions, right, left, [780, 800]);
    expect(gap(poses(0))).toBeLessThan(0.00042);
    const stance = fitBodyStance(poses, gap, () => 0);
    expect(stance.converged).toBe(true);
    expect(stance.thighGap).toBeGreaterThanOrEqual(0.00042);
  });

  it("combines three weighted donors with 27 masks, separate channels and head attachments", () => {
    const masks = readBodyBlendMasks(mix1(), 4);
    expect(masks).toHaveLength(27);
    const state = (offset: number) => ({
      positions: new Float32Array(12).fill(offset),
      joints: new Float32Array(3).fill(2 * offset),
      channels: new Float32Array([offset, 2 * offset]),
      attachments: { teeth: new Float32Array([3 * offset]) },
    });
    const donors = [1, 2, 3].map((i) => ({ state: state(i), weight: 0.5 }));
    const shape = blendBodyRegions(state(0), donors, masks, { regions: ["head"], mode: "Shape" });
    expect(shape.positions[0]).toBe(2.125);
    expect(shape.positions[3]).toBe(0);
    expect(shape.channels).toEqual(new Float32Array([2.125, 0]));
    expect(shape.joints[0]).toBe(0);
    expect(shape.attachments?.teeth?.[0]).toBe(6.375);
    const both = blendBodyRegions(state(0), donors, masks);
    expect(both.channels).toEqual(new Float32Array([2.125, 4.25]));
    expect(both.joints[0]).toBe(4.25);
    expect(both.positions[3]).toBe(2.125);
    expect(() => readBodyBlendMasks(mix1().subarray(0, -1), 4)).toThrow();
  });

  it("reconstructs three ordered donors with overlapping masks without overshooting DLT1 fields", () => {
    const frma = unpackFrmaTopology(squareFrma(true));
    const masks = readBodyBlendMasks(mix1(), 4);
    const state = (offset: number) => {
      const channels = Float32Array.of(offset, 2 * offset);
      const residuals = {
        vertices: new Float32Array(12).fill(offset),
        joints: new Float32Array(3).fill(4 * offset),
        seam: new Float32Array(12).fill(2 * offset),
      };
      return { ...frma.evaluateBind(channels, { residuals }), channels, residuals };
    };
    const donors = [1, 2, 3].map((i) => ({ state: state(i), weight: 0.5 }));
    const both = blendBodyRegions(state(0), donors, masks, { evaluateBind: frma.evaluateBind });
    expect(both.residuals?.vertices).toEqual(new Float32Array(12).fill(2.125));
    expect(both.residuals?.seam).toEqual(new Float32Array(12).fill(4.25));
    expect(both.residuals?.joints).toEqual(new Float32Array(3).fill(8.5));
    expect(both.positions[0]).toBeCloseTo(0.06375, 7);
    expect(both.positions[7]).toBeCloseTo(1.48875, 6);
    expect(both.joints[1]).toBeCloseTo(0.51, 6);
  });

  it("treats forwarded undefined controls as omitted", () => {
    const topology = unpackFrmaTopology(squareFrma());
    const base = { positions: topology.neutral, joints: new Float32Array(0) };
    expect(
      evaluateBodyShape(topology, base, {
        sculpt: { contour: undefined },
        survey: { calfLength: undefined },
      }).positions,
    ).toEqual(base.positions);
  });

  it("decodes UEB1 bind values and DLT1 vertex, joint and seam residuals", () => {
    function archive(magic: number, values: number[]) {
      const bytes = new Uint8Array(4 + 4 * values.length);
      const view = new DataView(bytes.buffer);
      view.setUint32(0, magic);
      values.forEach((v, i) => view.setFloat32(4 + i * 4, v, true));
      return bytes;
    }
    const snapshot = readBodySnapshot(archive(0x55454231, [1, 2, 3, 100, 0, 0, 0, 0, 0, 1, 8, 9]), {
      vertexCount: 1,
      jointCount: 1,
      guiCount: 1,
      channelCount: 1,
    });
    expect(snapshot.positions).toEqual(new Float32Array([0.01, 0.02, 0.03]));
    expect(snapshot.joints).toEqual(new Float32Array([1, 0, 0]));
    expect(snapshot.channels[0]).toBe(9);
    const deltas = readBodyResiduals(archive(0x444c5431, [1, 2, 3, 4, 5, 6, 7, 8, 9]), 1, 1);
    expect(deltas.seam).toEqual(new Float32Array([7, 8, 9]));
  });

  it("sculpts without cumulative drift and solves a 0.42 mm thigh gap in pipeline order", () => {
    const topology = unpackFrmaTopology(squareFrma());
    const base = { positions: topology.neutral, joints: new Float32Array(0) };
    const sections = {
      units: 1000,
      rows: [
        [0, 10, 5, 0],
        [1000, 10, 5, 0],
      ] as const,
    };
    expect(bodySectionField(sections)).toHaveLength(2001 * 3);
    const relief = extractBodyRelief(
      topology,
      Float32Array.of(0, 0, 0, 0, 0, 0.002, 0, 0, 0, 0, 0, 0),
    );
    expect(Math.abs(relief[1] as number)).toBeGreaterThan(0);
    expect(shinDisplacement(0.235, 0.71, 0.7, 1)).toBeLessThan(0);
    const stages: string[] = [];
    const options = { sections, onStage: (stage: string) => stages.push(stage) };
    const out = evaluateBodyShape(topology, base, options);
    expect(stages).toEqual(BODY_EVALUATION_STAGES);
    expect(stages).toHaveLength(13);
    expect(out.positions[3]).toBeCloseTo(1.1, 5);
    expect(base.positions[3]).toBe(1);
    expect(evaluateBodyShape(topology, base, { sections }).positions).toEqual(out.positions);
    const stance = fitBodyStance(
      (legs, arms) => ({ legs, arms }),
      (p) => 0.002 * p.legs - 0.001,
      (p) => 0.004 * p.arms,
      { maxLegAngle: 3, maxArmAngle: 2, armGap: 0.002 },
    );
    expect(stance.thighGap).toBeGreaterThanOrEqual(0.00042);
    expect(stance.armGap).toBeGreaterThanOrEqual(0.002);
  });
});
