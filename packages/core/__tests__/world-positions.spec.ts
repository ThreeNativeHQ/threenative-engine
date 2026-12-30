import { Bone, Group, Object3D, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { WORLD_POSITIONS_ATTACH_HOOK, WORLD_POSITIONS_HOOK } from "../src/engine-hooks.js";
import { worldPositions } from "../src/world-positions.js";

function installHooks(
  attach: (this: Object3D, objects: readonly Object3D[]) => void,
  read: (this: Object3D) => ArrayLike<number>,
): () => void {
  const proto = Object3D.prototype as unknown as Record<string, unknown>;
  const savedAttach = Object.getOwnPropertyDescriptor(proto, WORLD_POSITIONS_ATTACH_HOOK);
  const savedRead = Object.getOwnPropertyDescriptor(proto, WORLD_POSITIONS_HOOK);
  Object.defineProperty(proto, WORLD_POSITIONS_ATTACH_HOOK, {
    configurable: true,
    writable: true,
    value: attach,
  });
  Object.defineProperty(proto, WORLD_POSITIONS_HOOK, {
    configurable: true,
    writable: true,
    value: read,
  });
  return () => {
    if (savedAttach) Object.defineProperty(proto, WORLD_POSITIONS_ATTACH_HOOK, savedAttach);
    else delete proto[WORLD_POSITIONS_ATTACH_HOOK];
    if (savedRead) Object.defineProperty(proto, WORLD_POSITIONS_HOOK, savedRead);
    else delete proto[WORLD_POSITIONS_HOOK];
  };
}

describe("worldPositions", () => {
  it("equals getWorldPosition for a nested, rotated, scaled tree after moves", () => {
    const root = new Group();
    root.position.set(2, 1, -3);
    root.rotation.set(0.2, 0.6, -0.1);
    root.scale.set(1.5, 2, 0.75);

    const branch = new Group();
    branch.position.set(1, 0.5, -2);
    branch.rotation.set(-0.3, 0.4, 0.2);
    branch.scale.set(0.5, 1.25, 2);
    root.add(branch);

    const first = new Group();
    first.position.set(0.25, 1, -0.5);
    branch.add(first);

    const second = new Group();
    second.position.set(-1, 0.75, 2);
    second.rotation.set(0.1, -0.5, 0.3);
    branch.add(second);

    const bone = new Bone();
    bone.position.set(0, 0.5, 0);
    first.add(bone);

    const loose = new Object3D();
    loose.position.set(9, -4, 6);
    loose.rotation.set(0.5, 0.25, -0.75);
    loose.scale.set(2, 0.5, 1.5);

    root.updateMatrixWorld(true);
    const objects = [first, second, loose, bone];
    const reader = worldPositions(objects);
    root.position.set(-1, 3, 2);
    root.rotation.y += 0.75;
    branch.position.y += 1.5;
    second.rotation.z -= 0.4;
    loose.position.z += 2;

    const packed = Array.from(reader.read());
    objects.forEach((object, index) => {
      const expected = object.getWorldPosition(new Vector3());
      expect(packed[index * 3]).toBeCloseTo(expected.x, 12);
      expect(packed[index * 3 + 1]).toBeCloseTo(expected.y, 12);
      expect(packed[index * 3 + 2]).toBeCloseTo(expected.z, 12);
    });
  });

  it("updates each shared ancestor once on the plain path", () => {
    const root = new Group();
    const first = new Group();
    const second = new Group();
    root.add(first, second);
    const reader = worldPositions([first, second]);
    const rootUpdate = vi.spyOn(root, "updateWorldMatrix");
    const firstUpdate = vi.spyOn(first, "updateWorldMatrix");
    const secondUpdate = vi.spyOn(second, "updateWorldMatrix");

    reader.read();

    expect(rootUpdate).toHaveBeenCalledTimes(1);
    expect(firstUpdate).toHaveBeenCalledTimes(1);
    expect(secondUpdate).toHaveBeenCalledTimes(1);
  });

  it("attaches once and reads through the engine hook", () => {
    const receivers: Object3D[] = [];
    const read = vi.fn(function (this: Object3D) {
      receivers.push(this);
      return [1, 2, 3];
    });
    const attach = vi.fn(function (this: Object3D, _objects: readonly Object3D[]) {
      receivers.push(this);
    });
    const restore = installHooks(attach, read);
    try {
      const first = new Group();
      const second = new Bone();
      const objects = [first, second];
      const reader = worldPositions(objects);

      expect(attach).toHaveBeenCalledTimes(1);
      expect(attach.mock.calls[0]?.[0]).toBe(objects);
      expect(read).not.toHaveBeenCalled();
      expect(reader.read()).toEqual([1, 2, 3]);
      expect(reader.read()).toEqual([1, 2, 3]);
      expect(read).toHaveBeenCalledTimes(2);
      expect(receivers[0]).toBeInstanceOf(Object3D);
      expect(receivers.every((receiver) => receiver === receivers[0])).toBe(true);
    } finally {
      restore();
    }
  });

  it("answers an empty set without a call", () => {
    const attach = vi.fn();
    const read = vi.fn(() => []);
    const restore = installHooks(attach, read);
    try {
      const reader = worldPositions([]);
      expect(reader.read().length).toBe(0);
      expect(attach).not.toHaveBeenCalled();
      expect(read).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});
