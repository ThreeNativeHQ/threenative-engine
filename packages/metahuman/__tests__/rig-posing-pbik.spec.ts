import { Bone, Quaternion, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import {
  balanceShoulders,
  cleanupPoseFolds,
  createClearance,
  createCorrectives,
  createDnaCorrectives,
  createFBIK,
  createRetargeter,
  dragTorso,
  hipDrag,
  loadPoseSkin,
  prepareFootLock,
  prepareLegs,
  skinForShape,
  solveLimb,
} from "../src/rig/posing/index.js";

const metres = (x: number, y: number, z = 0) => new Vector3(x, y, z);

function leg(x: number) {
  const hip = new Bone();
  hip.position.set(x, 0.84, 0);
  const knee = new Bone();
  knee.position.set(0, -0.4, 0.035);
  hip.add(knee);
  const ankle = new Bone();
  ankle.position.set(0, -0.4, -0.035);
  knee.add(ankle);
  const sole = metres(0, -0.035, 0.06);
  return { hip, knee, ankle, sole, pole: metres(0, 0, 1) };
}

describe("TypeScript character posing", () => {
  it.each(["stride", "squat", "contrapposto", "sitting"] as const)(
    "levels both fitted soles in %s and repairs an interpolated ankle displacement",
    (stance) => {
      const pelvis = new Bone();
      const left = leg(0.09);
      const right = leg(-0.09);
      pelvis.add(left.hip, right.hip);
      const soles = () =>
        [left, right].map(({ ankle, sole }) => ankle.localToWorld(sole.clone()).y);
      prepareLegs(pelvis, left, right)(stance);
      expect(soles().every((height) => Math.abs(height) < 0.0002)).toBe(true);
      pelvis.updateWorldMatrix(true, true);
      left.hip.rotateX(0.08);
      const before = [left, right].map(({ ankle }) => ankle.getWorldQuaternion(new Quaternion()));
      expect(prepareFootLock(left, right)()).toBe(true);
      const [a, b] = soles() as [number, number];
      expect(Math.abs(a - b)).toBeLessThan(0.0002);
      for (const [i, { ankle }] of [left, right].entries()) {
        expect(
          ankle.getWorldQuaternion(new Quaternion()).angleTo(before[i] as Quaternion),
        ).toBeLessThan(1e-6);
      }
    },
  );

  it("converges on two goals in at most 20 corrections while keeping knee and elbow axes", () => {
    const root = new Bone();
    const left = leg(0.09);
    const right = leg(-0.09);
    root.add(left.hip, right.hip);
    const axis = metres(1, 0);
    const limits = { axis, min: -2.6, max: 0 };
    const targets = [
      { end: left.ankle, position: metres(0.09, 0.17, 0.14) },
      { end: right.ankle, position: metres(-0.09, 0.13, 0.07) },
    ];
    const solve = createFBIK(root, [
      { bone: left.knee, ...limits },
      { bone: right.knee, ...limits },
    ]);
    const result = solve(targets);
    expect(result.iterations).toBeLessThanOrEqual(20);
    expect(result.maxError).toBeLessThan(0.0002);
    for (const { knee } of [left, right]) {
      expect(Math.abs(knee.quaternion.y) + Math.abs(knee.quaternion.z)).toBeLessThan(1e-6);
      const angle = 2 * Math.atan2(knee.quaternion.x, knee.quaternion.w);
      expect(angle).toBeGreaterThanOrEqual(limits.min);
      expect(angle).toBeLessThanOrEqual(limits.max);
    }
  });

  it("balances coefficients while keeping bilateral corrective controls independent", () => {
    const raised = new Quaternion().setFromAxisAngle(metres(0, 0, 1), 0.7);
    const neutral = new Quaternion();
    const drivers = [0, 1].map((joint) => ({
      joint,
      radius: 0.55,
      kernel: "swing" as const,
      controls: [0, joint ? 214 : 1],
      targets: [neutral, raised],
    }));
    const correctives = createCorrectives(drivers);
    const result = correctives([raised, neutral]);
    expect(result).toHaveLength(215);
    expect(result[1]).toBeCloseTo(1, 5);
    expect(result[214]).toBeCloseTo(0, 5);
    expect([...balanceShoulders([0.02, -0.04], [[0, 1, -1]])]).toEqual([0.03, -0.03]);
    const twist = createCorrectives([
      { ...(drivers[0] as (typeof drivers)[number]), radius: 0.7, kernel: "z-twist" },
    ]);
    expect(twist([raised])[1]).toBeCloseTo(1, 5);
  });

  it("uses the Gaussian swing kernel between authored target poses", () => {
    const at = (angle: number) => new Quaternion().setFromAxisAngle(metres(0, 0, 1), angle);
    const radius = 0.55;
    const correctives = createCorrectives([
      { joint: 0, radius, kernel: "swing", controls: [0, 1], targets: [at(0), at(0.7)] },
    ]);
    const kernel = (distance: number) => Math.exp(-((distance / radius) ** 2));
    const neighbor = kernel(0.7);
    const expectedWeight = (kernel(0.5) - neighbor * kernel(0.2)) / (1 - neighbor ** 2);
    const neutralWeight = (kernel(0.2) - neighbor * kernel(0.5)) / (1 - neighbor ** 2);
    expect(correctives([at(0.2)])[1]).toBeCloseTo(
      expectedWeight / Math.max(1, neutralWeight + expectedWeight),
      5,
    );
  });

  it("rejects non-finite limb goals and poles before changing the pose", () => {
    const { hip, knee, ankle, pole } = leg(0);
    const before = knee.quaternion.clone();
    const target = metres(0, 0.25);
    expect(() => solveLimb(hip, knee, ankle, metres(Number.NaN, 0.25), pole)).toThrow(
      /limb target/u,
    );
    expect(() =>
      solveLimb(hip, knee, ankle, target, metres(0, 0, Number.POSITIVE_INFINITY)),
    ).toThrow(/limb target/u);
    expect(knee.quaternion.equals(before)).toBe(true);
  });

  it("relaxes an inverted welded triangle and leaves a correctly wound pose intact", () => {
    const bind = Float32Array.of(0, 0, 0, 1, 0, 0, 0, 1, 0);
    const folded = Float32Array.of(0, 0, 0, -1, 0, 0, 0, 1, 0);
    const triangles = [0, 1, 2];
    expect(cleanupPoseFolds(bind, bind, triangles)).toEqual(bind);
    const repaired = cleanupPoseFolds(bind, folded, triangles);
    expect(Math.abs(repaired[3] as number)).toBeLessThan(0.6);
    expect(folded[3]).toBe(-1);
  });

  it("loads little-endian SKN1 coefficients and normalizes at most twelve strongest influences", () => {
    const entries = 13;
    const buffer = new ArrayBuffer(24 + entries * 66);
    const view = new DataView(buffer);
    [0x314e4b53, 1, 342, entries, 0, entries].forEach((word, i) =>
      view.setUint32(4 * i, word, true),
    );
    for (let i = 0; i < entries; i++) {
      view.setUint16(24 + i * 2, i, true);
      view.setFloat32(24 + entries * 2 + i * 64, (i + 1) / 100, true);
    }
    const source = loadPoseSkin(new Uint8Array(buffer));
    const result = skinForShape(source, new Float32Array(15), {
      offsets: [0, 1],
      jointIds: [0],
      weights: [1],
    });
    expect(result.jointIds).toHaveLength(12);
    expect(result.jointIds[0]).toBe(12);
    expect(result.jointIds).not.toContain(0);
    expect(result.weights.reduce((sum, w) => sum + w, 0)).toBeCloseTo(1, 6);
    expect(() => loadPoseSkin(new Uint8Array(buffer, 0, 24))).toThrow(/SKN1/u);
  });

  it("retargets a Mixamo arm relative to its fitted bind frame", () => {
    const source = new Bone();
    source.name = "mixamorigLeftArm";
    const target = new Bone();
    target.name = "upperarm_l";
    target.rotateZ(-0.4);
    const retarget = createRetargeter([source], [target]);
    source.rotateZ(0.2);
    retarget();
    const expected = new Quaternion().setFromAxisAngle(metres(0, 0, 1), -0.2);
    expect(target.quaternion.angleTo(expected)).toBeLessThan(1e-6);
  });

  it("interpolates asymmetric swing targets through a late LU pivot", () => {
    const targets = [0, 0.1, 0.5].map((angle) =>
      new Quaternion().setFromAxisAngle(metres(0, 0, 1), angle),
    );
    const evaluate = createCorrectives([
      { joint: 0, radius: 1, kernel: "swing", controls: [0, 1, 2], targets },
    ]);
    expect(evaluate([targets[1] as Quaternion])[1]).toBeCloseTo(1, 5);
    expect(evaluate([targets[2] as Quaternion])[2]).toBeCloseTo(1, 5);
  });

  it("fails closed when a native host has no RBF/PBIK binding", () => {
    vi.stubGlobal("__THREENATIVE_NATIVE__", { metahuman: {} });
    try {
      expect(() =>
        createDnaCorrectives(
          {
            drivers: [],
            rows: new Uint16Array(),
            columns: new Uint16Array(),
            values: new Float64Array(),
          },
          [],
        ),
      ).toThrow(/TN_NATIVE_RIG_MISSING/u);
      expect(() => createFBIK(new Bone())).toThrow(/TN_NATIVE_RIG_MISSING/u);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("applies sparse DNA rotation and translation rows in independent local channels", () => {
    const neutral = new Quaternion();
    const bend = new Quaternion().setFromAxisAngle(metres(0, 0, 1), 0.65);
    const evaluate = createDnaCorrectives(
      {
        drivers: [
          {
            driver: 0,
            poses: Uint16Array.of(0, 214),
            quaternions: Float32Array.from([...neutral.toArray(), ...bend.toArray()]),
          },
        ],
        rows: Uint16Array.of(0, 5),
        columns: Uint16Array.of(214, 214),
        values: Float64Array.of(0.01, 0.2),
      },
      [{ radius: 0.65, kernel: "z-twist" }],
    );
    expect(evaluate([neutral], 1)[0]).toBeCloseTo(0, 7);
    const result = evaluate([bend], 1);
    expect(result[0]).toBeCloseTo(0.01, 7);
    expect(result[5]).toBeCloseTo(0.2, 7);
  });

  it("projects arm contacts out of the sagittal heightfield without moving the torso", () => {
    const anchor = Float32Array.of(
      0.16,
      0.8,
      0,
      0.16,
      0.9,
      0,
      0.16,
      0.8,
      0.1,
      0.3,
      0.8,
      0,
      0.31,
      0.9,
      0,
      0.32,
      0.8,
      0.1,
    );
    const posed = anchor.slice();
    posed[9] = 0.14;
    const clear = createClearance({ anchor, triangles: [0, 1, 2, 3, 4, 5] });
    const result = clear(posed);
    expect(result.slice(0, 9)).toEqual(anchor.slice(0, 9));
    expect(result[9]).toBeCloseTo(0.162, 6);
    expect(result[12]).toBeGreaterThan(posed[12] as number);
    expect(posed[9]).toBeCloseTo(0.14, 6);
  });

  it("keeps feet planted during a pelvis drag and distributes a torso drag across the spine", () => {
    const pelvis = new Bone();
    const left = leg(0.09);
    const right = leg(-0.09);
    pelvis.add(left.hip, right.hip);
    prepareLegs(pelvis, left, right)("squat");
    const anchors = [left, right].map((leg) => leg.ankle.getWorldPosition(new Vector3()));
    const goal = pelvis.getWorldPosition(new Vector3()).add(metres(0.01, -0.02));
    hipDrag(pelvis, goal, left, right);
    expect(pelvis.getWorldPosition(new Vector3()).distanceTo(goal)).toBeLessThan(1e-7);
    for (const [i, leg] of [left, right].entries()) {
      expect(
        leg.ankle.getWorldPosition(new Vector3()).distanceTo(anchors[i] as Vector3),
      ).toBeLessThan(0.0002);
    }
    const spine = [new Bone(), new Bone(), new Bone(), new Bone()] as const;
    const end = new Bone();
    pelvis.add(spine[0]);
    for (const [i, child] of [...spine.slice(1), end].entries()) {
      child.position.y = 0.1;
      (spine[i] as Bone).add(child);
    }
    const torsoGoal = end.getWorldPosition(new Vector3()).add(metres(0.06, -0.01));
    expect(dragTorso(spine, end, torsoGoal)).toBeLessThan(0.01);
    expect(
      spine.filter((bone) => bone.quaternion.angleTo(new Quaternion()) > 0.001).length,
    ).toBeGreaterThan(1);
  });
});
