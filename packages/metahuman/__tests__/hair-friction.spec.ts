import { Bone, Scene, Vector3 } from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { HairStrands3D } from "../../core/src/hair-strands.js";
import type { IRendererLike } from "../../core/src/renderer.js";
import { WindField3D, windAt } from "../../core/src/wind-field.js";
import {
  HairGroom3D,
  createDenseGroomMotion,
  createLockField,
  createLockMotion,
  lockFriction,
  packDenseFollowers,
  packLockMotion,
  prepareHairGroom,
  unpackLockMotion,
} from "../src/hair/index.js";

describe("groom motion", () => {
  it("sticks to fabric, slips on skin, and only fans loose locks", () => {
    const sample = {
      displacement: new Vector3(0.0014, 0, 0),
      normal: new Vector3(0, 1, 0),
      tangent: new Vector3(0, 0, 1),
      indentation: 0,
      gap: 0,
      friction: 1,
    };
    expect(lockFriction({ ...sample, kind: "straight", fabric: false }).sliding).toBe(true);
    const fabric = lockFriction({ ...sample, kind: "straight", fabric: true });
    expect(fabric.sliding).toBe(false);
    expect(fabric.fan).toBeGreaterThan(0);
    expect(lockFriction({ ...sample, kind: "braid", fabric: true }).fan).toBe(0);
    expect(lockFriction({ ...sample, kind: "straight", fabric: true, sliding: true }).sliding).toBe(
      true,
    );
    expect(
      lockFriction({
        ...sample,
        kind: "straight",
        fabric: false,
        displacement: new Vector3(0, 0, 0.0014),
      }).sliding,
    ).toBe(false);
  });

  it("round-trips sparse, shared and oversize L1 rows, rejecting truncation", () => {
    const motion = new Float32Array(4 * 96);
    motion.set([0.001234, -0.002345, 0.003456, 0.123456], 4);
    motion.copyWithin(96, 0, 96);
    motion.set([2, 0, 0, 9], 3 * 96);
    const packet = packLockMotion(motion, [1, 1, 2, 3]);
    expect(packet[0] as number).toBe(0x4c31);
    expect(packet[2] as number).toBe(-2);
    const decoded = unpackLockMotion(packet);
    for (let i = 0; i < motion.length; i += 4) {
      expect(
        Math.hypot(
          (decoded[i] as number) - (motion[i] as number),
          (decoded[i + 1] as number) - (motion[i + 1] as number),
          (decoded[i + 2] as number) - (motion[i + 2] as number),
        ),
      ).toBeLessThan(0.00002);
      expect(Math.abs((decoded[i + 3] as number) - (motion[i + 3] as number))).toBeLessThan(0.0001);
    }
    expect(() => unpackLockMotion(packet.slice(0, -1))).toThrow();
    motion[0] = Number.NaN;
    expect(() => packLockMotion(motion)).toThrow();
  });
});

it("moves garment material along an unchanged plane and clears invalid correspondence", () => {
  const field = createLockField();
  const positions = new Float32Array([-0.05, 1.35, 0.04, 0.05, 1.35, 0.04, 0, 1.45, 0.04]);
  const index = new Uint32Array([0, 1, 2]);
  const layer = { id: "collar", positions, index, fabric: true };
  const displacement = new Vector3();
  expect(field.update([layer]).motion(0, 1.38, 0.04, displacement)).toBe(2);
  expect(displacement.lengthSq()).toBe(0);
  for (let i = 0; i < positions.length; i += 3) positions[i] = (positions[i] as number) + 0.002;
  const moved = field.update([layer]);
  expect(moved.support).toHaveLength(81 * 97 * 4);
  expect(moved.motion(0, 1.38, 0.04, displacement)).toBe(2);
  expect(displacement.x).toBeCloseTo(0.002, 6);
  expect(
    field
      .update([{ ...layer, index: new Uint32Array([1, 0, 2]) }])
      .motion(0, 1.38, 0.04, displacement),
  ).toBe(2);
  expect(displacement.lengthSq()).toBe(0);
});

it("uses core's fixed guide solver and scene wind, with capsule clearance in lock motion", async () => {
  const scene = new Scene();
  const bone = new Bone();
  scene.add(bone, new WindField3D([4, 0, 0]));
  const fibers = new Float32Array(72);
  for (let p = 0; p < 24; p++) fibers.set([0.035, 0.1 - p * 0.009, 0], p * 3);
  const groom = prepareHairGroom(fibers);
  const colliders = [{ bone, end: new Vector3(0, -0.14, 0), radius: 0.05 }];
  const bridge = createDenseGroomMotion(groom, HairStrands3D, { bone, colliders });
  scene.add(bridge.solver);
  const dispatches: unknown[] = [];
  const landed = new Float32Array(24 * 4);
  for (let j = 0; j < 24; j++) landed.set(fibers.subarray(j * 3, j * 3 + 3), j * 4);
  bridge.solver.process({
    compute: (node: unknown) => dispatches.push(node),
    readback: async () => landed.buffer,
  } as unknown as IRendererLike);
  await Promise.resolve();
  const rendered = new HairGroom3D(groom, () => new MeshBasicNodeMaterial());
  expect(bridge.applySample(rendered)).toBe(true);
  rendered.dispose();
  expect(bridge.solver.wind.x).toBe(4);
  expect(bridge.solver.debug().substeps).toBe(2);
  expect(dispatches).toHaveLength(2);
  const motion = createLockMotion(groom, { colliders, wind: () => windAt(scene, new Vector3()) });
  motion.settle();
  const frame = motion.frames()[0] as ReturnType<typeof motion.frames>[number];
  const position = new Vector3();
  expect(position.fromArray(frame.centers).distanceTo(new Vector3().fromArray(fibers))).toBe(0);
  for (let j = 1; j < 24; j++) {
    position.fromArray(frame.centers, j * 3);
    const axis = new Vector3(0, Math.max(-0.14, Math.min(0, position.y)), 0);
    expect(position.distanceTo(axis)).toBeGreaterThanOrEqual(0.055 - 1e-7);
  }
  const followers = packDenseFollowers(groom);
  expect(followers.slotMap.internalFormat).toBe("R32UI");
  expect(followers.slotMap.image.data?.[23]).toBe(23);
  followers.slotMap.dispose();
  followers.followerOffsets.dispose();
  scene.remove(bridge.solver);
});
