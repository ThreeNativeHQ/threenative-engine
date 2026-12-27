import {
  BoxGeometry,
  InstancedBufferAttribute,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
} from "three";
import { expect, it } from "vitest";
import { InstancedBatch } from "../src/instanced-batch.js";
function fixture() {
  const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 8);
  const turns = new InstancedBufferAttribute(new Float32Array(24), 3);
  return { mesh, turns };
}
it("composes the same local quaternion turns without a scene node", () => {
  const ref = new Object3D();
  const pose = InstancedBatch.pose();
  ref.rotation.set(0.4, -1, 0.2);
  pose.setRotation(0.4, -1, 0.2);
  for (const x of [ref, pose]) {
    x.position.set(-2, 3, 1);
    x.scale.set(2, -1, 4);
    x.rotateY(0.2);
    x.rotateZ(-2);
    x.updateMatrix();
  }
  expect(pose.matrix.elements).toEqual(ref.matrix.elements);
  expect(InstancedBatch.pose().matrix).not.toBe(pose.matrix);
});
it("replaces all rewritten streams across catch-up ticks including empty ones", () => {
  const { mesh, turns } = fixture();
  mesh.visible = false;
  for (const n of [7, 3, 0, 5]) {
    mesh.count = n;
    InstancedBatch.uploadPrefix(mesh, turns);
    for (const a of [mesh.instanceMatrix, turns])
      expect(a.updateRanges).toEqual(n ? [{ start: 0, count: n * a.itemSize }] : []);
    expect(mesh.visible).toBe(false);
  }
  expect(turns.version).toBe(3);
});
it("keeps sparse pending edits across wraparound and renderer consumption", () => {
  const { mesh, turns } = fixture();
  for (const i of [6, 7, 0, 3, 2]) {
    turns.setXYZ(i, i + 1, 2, 3);
    InstancedBatch.uploadAt(mesh, i, turns);
  }
  for (const a of [mesh.instanceMatrix, turns]) {
    const s = a.itemSize;
    expect(a.updateRanges).toEqual([
      { start: 6 * s, count: 2 * s },
      { start: 0, count: s },
      { start: 2 * s, count: 2 * s },
    ]);
    a.clearUpdateRanges();
  }
  const gpu = new Float32Array(24).fill(-1);
  InstancedBatch.uploadAt(mesh, 3, turns);
  for (const { start, count } of turns.updateRanges)
    gpu.set(turns.array.subarray(start, start + count), start);
  expect(gpu.slice(8, 13)).toEqual(new Float32Array([-1, 4, 2, 3, -1]));
});
it("validates all streams before mutating queued updates", () => {
  const { mesh, turns } = fixture();
  mesh.count = 3;
  InstancedBatch.uploadPrefix(mesh, turns);
  expect(() => InstancedBatch.uploadAt(mesh, 8)).toThrow(RangeError);
  expect(() =>
    InstancedBatch.uploadPrefix(mesh, new InstancedBufferAttribute(new Float32Array(2), 1)),
  ).toThrow(RangeError);
  expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 48 }]);
});
