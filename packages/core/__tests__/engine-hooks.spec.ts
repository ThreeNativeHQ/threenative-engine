import { readFileSync } from "node:fs";
import path from "node:path";

import { Matrix4, Object3D } from "three";
import { describe, expect, it, vi } from "vitest";

import {
  BILLBOARD_FACE_HOOK,
  COPY_MATRIX_WORLD_HOOK,
  FILL_SPRITES_HOOK,
  GROUND_SNAP_APPLY_HOOK,
  LOCAL_TRS_HOOK,
  MERGE_UPDATE_RANGE_HOOK,
  SIGHT_BOXES_HOOK,
  SIGHT_CLEAR_HOOK,
  SIGHT_GROUND_HOOK,
  SIGHT_GROUPS_HOOK,
  SPHERE_BOUNDS_BUILD_HOOK,
  WORLD_POSITIONS_ATTACH_HOOK,
  WORLD_POSITIONS_HOOK,
  billboardFace,
  copyMatrixWorld,
  engineHook,
  fillSprites,
  hasCopyMatrixWorldHook,
  localTrs,
} from "../src/engine-hooks.js";

const RUNTIME = path.resolve(import.meta.dirname, "..", "..", "runtime-native", "src");

describe("the engine's world-matrix hook", () => {
  it("should be defined by the host and probed by its adapter under the name core reads", () => {
    const definition = readFileSync(path.join(RUNTIME, "engine/abi/bindings_scene.cpp"), "utf8");
    expect(definition).toContain(`b.methods["${COPY_MATRIX_WORLD_HOOK}"]`);
    expect(definition).toContain(`b.methods["${LOCAL_TRS_HOOK}"]`);
    expect(definition).toContain(`b.methods["${BILLBOARD_FACE_HOOK}"]`);
    expect(definition).toContain(`b.methods["${SPHERE_BOUNDS_BUILD_HOOK}"]`);
    expect(definition).toContain(`b.methods["${GROUND_SNAP_APPLY_HOOK}"]`);
    expect(definition).toContain(`b.methods["${WORLD_POSITIONS_HOOK}"]`);
    expect(definition).toContain(`b.methods["${WORLD_POSITIONS_ATTACH_HOOK}"]`);
    for (const hook of [SIGHT_BOXES_HOOK, SIGHT_GROUPS_HOOK, SIGHT_GROUND_HOOK, SIGHT_CLEAR_HOOK])
      expect(definition).toContain(`b.methods["${hook}"]`);
    expect(definition).toContain(`b.methods["${FILL_SPRITES_HOOK}"]`);
    const adapter = readFileSync(path.join(RUNTIME, "adapters/v8/math/entry.js"), "utf8");
    expect(adapter).toContain(`prototype?.${COPY_MATRIX_WORLD_HOOK}`);
  });

  it("should name the instance range hook as the geometry binding defines it", () => {
    const geometry = readFileSync(path.join(RUNTIME, "engine/abi/bindings_geometry.cpp"), "utf8");
    expect(geometry).toContain(`b.methods["${MERGE_UPDATE_RANGE_HOOK}"]`);
  });

  it("should leave an object without the hook to read matrixWorld itself", () => {
    const plain = new Object3D();
    expect(hasCopyMatrixWorldHook(plain)).toBe(false);
    expect(copyMatrixWorld(plain, new Matrix4())).toBe(false);
    expect(billboardFace(plain, new Object3D(), 0)).toBe(false);
  });

  it("should report one error when the engine runs without a method, and none on plain three.js", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(engineHook(new Object3D(), SIGHT_CLEAR_HOOK)).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
    const owned = Object.assign(new Object3D(), { [COPY_MATRIX_WORLD_HOOK]: () => {} });
    engineHook(owned, SIGHT_CLEAR_HOOK);
    engineHook(owned, SIGHT_CLEAR_HOOK);
    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0]?.[0]).toContain(`TN_ENGINE_HOOK_MISSING ${SIGHT_CLEAR_HOOK}`);
    error.mockRestore();
  });

  it("should call the hook with the object as receiver", () => {
    const owner = new Object3D();
    let receiver: unknown;
    Object.assign(owner, {
      [COPY_MATRIX_WORLD_HOOK](this: unknown, target: Matrix4) {
        receiver = this;
        target.makeTranslation(1, 2, 3);
      },
    });
    const target = new Matrix4();
    expect(hasCopyMatrixWorldHook(owner)).toBe(true);
    expect(copyMatrixWorld(owner, target)).toBe(true);
    expect(receiver).toBe(owner);
    expect(target.elements.slice(12, 15)).toEqual([1, 2, 3]);
  });

  it("should invoke __tnFillSprites with the receiver and its arguments", () => {
    const mesh = new Object3D();
    const seen: unknown[] = [];
    const records = new Float32Array(9);
    const camera = new Float64Array(12);
    const light = new Float64Array(2);
    const cell = {};
    const lightAttribute = {};
    Object.assign(mesh, {
      [FILL_SPRITES_HOOK](this: unknown, ...args: unknown[]) {
        seen.push(this, ...args);
      },
    });
    expect(
      fillSprites(
        mesh,
        records,
        1,
        2,
        3,
        true,
        camera,
        light,
        cell as never,
        lightAttribute as never,
      ),
    ).toBe(true);
    expect(seen).toEqual([mesh, records, 1, 2, 3, true, camera, light, cell, lightAttribute]);
    expect(
      fillSprites(
        new Object3D(),
        records,
        1,
        2,
        3,
        true,
        camera,
        light,
        cell as never,
        lightAttribute as never,
      ),
    ).toBe(false);
  });

  it("should invoke __tnBillboardFace with receiver, camera, and lock axis", () => {
    const label = new Object3D();
    const camera = new Object3D();
    const seen: unknown[] = [];
    Object.assign(label, {
      [BILLBOARD_FACE_HOOK](this: unknown, cam: unknown, lock: number) {
        seen.push(this, cam, lock);
      },
    });
    expect(billboardFace(label, camera, 2)).toBe(true);
    expect(seen).toEqual([label, camera, 2]);
  });

  it("should invoke __tnLocalTrs with receiver and return undefined on plain objects", () => {
    const plain = new Object3D();
    expect(localTrs(plain)).toBeUndefined();

    const hooked = new Object3D();
    let receiver: unknown;
    const expected = [1, 2, 3, 0, 0, 0, 1, 2, 2, 2];
    Object.assign(hooked, {
      [LOCAL_TRS_HOOK](this: unknown) {
        receiver = this;
        return expected;
      },
    });
    expect(localTrs(hooked)).toEqual(expected);
    expect(receiver).toBe(hooked);
  });
});
