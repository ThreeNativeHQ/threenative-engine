import { Matrix4, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import {
  buildDentition,
  dentalPresets,
  fitTongue,
  slidingContact,
  trackDentalJaws,
} from "../src/head/dentition/index.js";
import { headIndex } from "../src/head/indexed.js";

const contact = (x: number, y: number, z: number) => new Matrix4().makeTranslation(x, y, z);

describe("procedural dentition", () => {
  it("keeps finite, fixed crown and tissue topology across all six deterministic presets", () => {
    const baseline = buildDentition();
    expect(Object.keys(dentalPresets)).toHaveLength(6);
    expect(baseline.crowns).toHaveLength(28);
    expect(baseline.positions.length / 3).toBe(82756);
    expect(baseline.indices.length % 3).toBe(0);
    for (const preset of Object.values(dentalPresets)) {
      const result = buildDentition(preset);
      const reset = buildDentition(preset);
      expect(result.indices.every((value, i) => value === baseline.indices[i])).toBe(true);
      expect(result.positions.every(Number.isFinite)).toBe(true);
      expect(result.positions.every((value, i) => value === reset.positions[i])).toBe(true);
      expect(result.tissue.every((value, i) => value === reset.tissue[i])).toBe(true);
      const distances = result.tissue.filter(
        (_, at) => at % 4 === 3 && result.tissue[at - 3] === 0,
      );
      expect(distances.every((d) => d >= 0 && d <= 1.350001)).toBe(true);
      expect(distances.some((d) => d < 0.15)).toBe(true);
      expect(slidingContact(result, new Matrix4())).toBe(0);
    }
  }, 30_000);

  it("finds clearance on crossing bite-plane edges even when no vertex falls inside", () => {
    const positions = new Float32Array([
      -0.004, 1.536, 0.091, 0.004, 1.536, 0.091, 0, 1.536, 0.093, -0.001, 1.537, 0.089, 0.001,
      1.537, 0.089, 0, 1.537, 0.095,
    ]);
    const shape = {
      positions,
      indices: new Uint32Array([0, 1, 2, 3, 5, 4]),
      crowns: Array.from({ length: 28 }, (_, i) =>
        i < 14 ? { start: 0, end: 3, first: 0, last: 3 } : { start: 3, end: 6, first: 3, last: 6 },
      ),
      arches: [
        { start: 0, gums: 3, wall: 3, end: 3 },
        { start: 3, gums: 6, wall: 6, end: 6 },
      ] as const,
      tissue: new Float32Array(24),
      colors: new Float32Array(18),
      relief: [],
    };
    const drop = slidingContact(shape, new Matrix4());
    expect(drop).toBeCloseTo(headIndex(positions, 10) - headIndex(positions, 1) + 0.000035, 12);
    expect(slidingContact(shape, contact(0, -drop - 1e-8, 0))).toBe(0);
  });

  it("tracks rigid jaw pins and keeps a synthetic animated tongue inside the bite", () => {
    const shape = buildDentition({ ...dentalPresets.Uneven, overbite: 1, length: 0.85 });
    const rest = new Float32Array([
      -0.024, 1.55, 0.079, 0.024, 1.55, 0.079, 0, 1.55, 0.114, -0.024, 1.526, 0.079, 0.024, 1.526,
      0.079, 0, 1.526, 0.114,
    ]);
    const jaws = trackDentalJaws(rest, [
      [0, 1, 2],
      [3, 4, 5],
    ]);
    const tongue = new Float32Array([
      -0.04, 1.532, 0.118, 0.04, 1.532, 0.118, 0, 1.53, 0.139, 0, 1.528, 0.065,
    ]);
    const topology = {
      indices: new Uint32Array([0, 1, 2, 1, 2, 3]),
      toothUV: new Float32Array([0, 0.4, 0, 0.4, 0, 0.4, 0, 0.29]),
    };
    for (const amount of [0, 0.25, 0.5, 0.7, 1]) {
      const motion = contact(0.004 * (1 - amount), 1.526, 0.079 + 0.004)
        .multiply(new Matrix4().makeRotationX(0.6 * amount))
        .multiply(contact(0, -1.526, -0.079));
      const posed = rest.slice();
      for (let at = 9; at < posed.length; at += 3)
        new Vector3().fromArray(rest, at).applyMatrix4(motion).toArray(posed, at);
      const raw = jaws.pose(posed);
      const probe = new Vector3(0, 1.52, 0.11);
      expect(
        probe.clone().applyMatrix4(raw[1]).distanceTo(probe.applyMatrix4(motion)),
      ).toBeLessThan(2e-7);
      const solved = jaws.pose(posed, shape);
      expect(slidingContact(shape, solved[0].clone().invert().multiply(solved[1]))).toBeLessThan(
        1e-10,
      );
      const animated = tongue.slice();
      for (let at = 0; at < animated.length; at += 3)
        new Vector3().fromArray(tongue, at).applyMatrix4(motion).toArray(animated, at);
      const fitted = fitTongue(shape, topology, animated, raw[1], solved);
      expect(fitted.slice(9)).toEqual(animated.slice(9));
      for (let at = 0; at < 9; at += 3) {
        const local = new Vector3().fromArray(fitted, at).applyMatrix4(solved[1].clone().invert());
        expect(Math.abs(local.x)).toBeLessThan(0.025);
        expect(local.z).toBeLessThan(0.112);
      }
    }
  });

  it("rejects invalid controls and collinear jaw pins", () => {
    expect(() => buildDentition({ length: Number.NaN })).toThrow();
    expect(() =>
      trackDentalJaws(new Float32Array(18), [
        [0, 1, 2],
        [3, 4, 5],
      ]),
    ).toThrow();
  });
});
