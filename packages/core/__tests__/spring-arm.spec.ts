import { PerspectiveCamera, Vector3 } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FollowCamera3D, SpringArm3D, type SpringArmProbe } from "../src/spring-arm.js";

/** A wall across the arm: a plane at `z = wallZ`, hit by any ray that runs toward +z. */
function wallAt(wallZ: number): SpringArmProbe {
  return (origin, direction, far) => {
    if (direction.z <= 0) return undefined;
    const hit = (wallZ - origin.z) / direction.z;
    return hit >= 0 && hit <= far ? hit : undefined;
  };
}

const none: SpringArmProbe = () => undefined;

function camera(): PerspectiveCamera {
  return new PerspectiveCamera(60, 16 / 9, 0.1, 500);
}

afterEach(() => vi.restoreAllMocks());

describe("SpringArm3D", () => {
  it("pulls the lens in front of a wall between it and the pivot", () => {
    const arm = new SpringArm3D({ probe: wallAt(3), margin: 0.25 });
    const out = new Vector3();
    const length = arm.resolve(new Vector3(0, 1, 0), new Vector3(0, 1, 8), out);
    expect(length).toBeCloseTo(2.75, 6);
    expect(out.toArray()).toEqual([0, 1, expect.closeTo(2.75, 6)]);
    expect(arm.pulled).toBe(true);
  });

  it("holds the minimum length when the wall is closer than it", () => {
    const arm = new SpringArm3D({ probe: wallAt(0.5), margin: 0.25, minLength: 1.5 });
    const out = new Vector3();
    expect(arm.resolve(new Vector3(0, 1, 0), new Vector3(0, 1, 8), out)).toBe(1.5);
  });

  it("leaves a clear arm at full length", () => {
    const arm = new SpringArm3D({ probe: wallAt(20) });
    const out = new Vector3();
    expect(arm.resolve(new Vector3(), new Vector3(0, 0, 8), out)).toBe(8);
    expect(arm.pulled).toBe(false);
  });

  it("takes ctx.raycast as its probe, with the subject excluded", () => {
    const subject = { name: "subject" };
    const raycast = vi.fn(() => ({ distance: 2 }));
    const arm = new SpringArm3D({ probe: { raycast }, exclude: subject as never, margin: 0 });
    const out = new Vector3();
    expect(arm.resolve(new Vector3(), new Vector3(0, 0, 8), out)).toBe(2);
    expect(raycast).toHaveBeenCalledWith(expect.objectContaining({ exclude: subject, far: 8 }));
  });

  it("fails closed when collision is on and nothing can be probed", () => {
    expect(() => new SpringArm3D()).toThrow(/needs a probe/u);
  });

  it("reports `collision: false` once and lets the lens pass through walls", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const probe = vi.fn(wallAt(3));
    const arm = new SpringArm3D({ probe, collision: false });
    new SpringArm3D({ collision: false });
    const out = new Vector3();
    expect(arm.resolve(new Vector3(), new Vector3(0, 0, 8), out)).toBe(8);
    expect(probe).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(/^TN_SPRING_ARM: collision: false/u);
  });
});

describe("FollowCamera3D", () => {
  const offset = { y: 3, z: 6 } as const;

  it("keeps the lens in front of a wall behind the subject by default", () => {
    const rig = new FollowCamera3D({ offset, arm: { probe: wallAt(2), margin: 0.2 } });
    const cam = camera();
    rig.update(cam, { target: new Vector3(), heading: { x: 0, z: -1 } }, 1 / 60);
    // The lens sits behind (+z) and above; the wall at z = 2 stops it short.
    expect(cam.position.z).toBeLessThan(2);
    expect(rig.arm.pulled).toBe(true);
    // The near plane's corners reach further than the authored 0.2 m margin, so the lens keeps them clear.
    expect(cam.position.z).toBeLessThanOrEqual(2 - 0.1);
  });

  it("damps the lens the same at 30 and 60 Hz", () => {
    const run = (hz: number): Vector3 => {
      const rig = new FollowCamera3D({ offset, arm: { probe: none }, positionLag: 4 });
      const cam = camera();
      const target = new Vector3();
      rig.update(cam, { target, heading: { x: 0, z: -1 } }, 0);
      target.set(10, 0, 0);
      for (let step = 0; step < hz; step += 1)
        rig.update(cam, { target, heading: { x: 0, z: -1 } }, 1 / hz);
      return cam.position.clone();
    };
    const at30 = run(30);
    const at60 = run(60);
    expect(at30.distanceTo(at60)).toBeLessThan(1e-9);
    // Lagged, not rigid: after one second at rate 4 the lens has closed 1 - e^-4 of the gap.
    expect(at60.x).toBeCloseTo(10 * (1 - Math.exp(-4)), 6);
  });

  it("eases the heading the same at 30 and 60 Hz", () => {
    const run = (hz: number): number => {
      const rig = new FollowCamera3D({ offset, arm: { probe: none }, rotationLag: 3 });
      const cam = camera();
      rig.update(cam, { target: new Vector3(), heading: { x: 1, z: 0 } }, 0);
      for (let step = 0; step < hz; step += 1)
        rig.update(cam, { target: new Vector3(), heading: { x: 0, z: 1 } }, 1 / hz);
      return rig.yaw;
    };
    expect(Math.abs(run(30) - run(60))).toBeLessThan(1e-9);
    expect(run(60)).toBeCloseTo((Math.PI / 2) * (1 - Math.exp(-3)), 6);
  });

  it("follows the nose when slow and the velocity when moving", () => {
    const rig = new FollowCamera3D({ offset, arm: { probe: none } });
    const cam = camera();
    const nose = { x: 0, z: -1 };
    rig.update(cam, { target: new Vector3(), heading: nose, velocity: { x: 0.3, z: 0 } }, 1 / 60);
    expect(rig.yaw).toBeCloseTo(-Math.PI / 2, 9);
    rig.update(cam, { target: new Vector3(), heading: nose, velocity: { x: 5, z: 0 } }, 1 / 60);
    expect(rig.yaw).toBeCloseTo(0, 9);
    // Behind the travel direction: the lens sits at -x of a car sliding toward +x.
    expect(cam.position.x).toBeCloseTo(-6, 6);
  });

  it("eases the look-ahead at the heading's rate, so a one-tick velocity spike does not jerk the aim", () => {
    const rig = new FollowCamera3D({
      offset,
      arm: { probe: none },
      leadPerMps: 0.4,
      rotationLag: 7.7,
    });
    const cam = camera();
    const target = new Vector3();
    const forward = { x: 0, z: -20 };
    rig.update(cam, { target, velocity: forward }, 0);
    const before = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    // A kerb strike: one tick of sideways velocity as large as the forward speed.
    const yaw = rig.yaw;
    rig.update(cam, { target, velocity: { x: 20, z: -20 } }, 1 / 60);
    const after = new Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    // The aim turns no further than the eased heading does (12% of the 45-degree swing); the raw
    // lead turned it 31 degrees.
    expect(before.angleTo(after)).toBeLessThan(Math.abs(rig.yaw - yaw) * 1.25);
  });

  it("clamps the orbit pitch at its limits", () => {
    const rig = new FollowCamera3D({ offset, arm: { probe: none }, minPitch: 0, maxPitch: 1 });
    rig.orbit(0, 10);
    expect(Math.atan2(3, 6) + rig.orbitPitch).toBeCloseTo(1, 9);
    rig.orbit(0, -10);
    expect(Math.atan2(3, 6) + rig.orbitPitch).toBeCloseTo(0, 9);
    const yawLimited = new FollowCamera3D({ offset, arm: { probe: none }, maxYaw: 0.5 });
    yawLimited.orbit(2, 0);
    expect(yawLimited.orbitYaw).toBe(0.5);
  });

  it("kicks the FOV in a boost and lets it fall back", () => {
    const rig = new FollowCamera3D({ offset, arm: { probe: none }, fov: 56, boostFov: 10 });
    const cam = camera();
    const input = { target: new Vector3(), heading: { x: 0, z: -1 } };
    rig.update(cam, input, 0);
    expect(cam.fov).toBe(56);
    let peak = 56;
    for (let step = 0; step < 60; step += 1) {
      rig.update(cam, { ...input, boosting: true }, 1 / 60);
      peak = Math.max(peak, cam.fov);
    }
    expect(peak).toBeGreaterThan(65);
    expect(peak).toBeLessThanOrEqual(66);
    for (let step = 0; step < 240; step += 1) rig.update(cam, input, 1 / 60);
    expect(cam.fov).toBeLessThan(56.1);
  });

  it("keeps all state on the instance: reset and snap touch one rig only", () => {
    const options = { offset, arm: { probe: none }, positionLag: 2, rotationLag: 2 } as const;
    const a = new FollowCamera3D(options);
    const b = new FollowCamera3D(options);
    const camA = camera();
    const camB = camera();
    a.update(camA, { target: new Vector3(), heading: { x: 1, z: 0 } }, 0);
    b.update(camB, { target: new Vector3(), heading: { x: 1, z: 0 } }, 0);
    a.orbit(0.4, 0.2);
    a.update(camA, { target: new Vector3(50, 0, 0), heading: { x: 1, z: 0 }, boosting: true }, 0.1);
    expect(b.orbitYaw).toBe(0);
    expect(b.surge).toBe(0);
    a.reset();
    expect([a.orbitYaw, a.orbitPitch, a.surge]).toEqual([0, 0, 0]);
    // After reset the next update cuts: no lag toward the new target.
    a.update(camA, { target: new Vector3(50, 0, 0), heading: { x: 1, z: 0 } }, 1 / 60);
    expect(camA.position.x).toBeCloseTo(44, 6);
    // snap() cuts once; the update after it is damped again.
    a.snap();
    a.update(camA, { target: new Vector3(80, 0, 0), heading: { x: 1, z: 0 } }, 1 / 60);
    expect(camA.position.x).toBeCloseTo(74, 6);
    a.update(camA, { target: new Vector3(90, 0, 0), heading: { x: 1, z: 0 } }, 1 / 60);
    expect(camA.position.x).toBeLessThan(84 - 1);
  });

  it("rejects a dt that is not seconds", () => {
    const rig = new FollowCamera3D({ offset, arm: { probe: none } });
    expect(() => rig.update(camera(), { target: new Vector3() }, Number.NaN)).toThrow(/dt/u);
  });
});
