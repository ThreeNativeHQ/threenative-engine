import { BufferAttribute, BufferGeometry, InstancedMesh, Matrix4, Mesh } from "three";
import { expect, it, vi } from "vitest";
import { bindGroundOffsets } from "../src/ground-offsets.js";

it("samples a group once per edit, keeps partial masks and skips unchanged uploads", async () => {
  const heights = vi.fn((_x: number, _z: number) => 0);
  const geometry = new BufferGeometry();
  const p = new BufferAttribute(
    new Float32Array([0, 1, 0, 1, 2, 0, 2, 3, 0, 9, 5, 0, 10, 6, 0, 11, 7, 0]),
    3,
  );
  geometry.setAttribute("position", p);
  const update = await bindGroundOffsets([new Mesh(geometry)], heights, {
    radius: 3,
    verticesPerPart: () => 3,
    include: (x) => x !== 1,
  });
  expect(heights).toHaveBeenCalledTimes(2);
  heights.mockClear().mockReturnValue(-2);
  update([
    { x: 0, z: 0 },
    { x: 1, z: 0 },
  ]);
  expect(heights).toHaveBeenCalledOnce();
  expect(Array.from(p.array)).toEqual([0, -1, 0, 1, 2, 0, 2, 1, 0, 9, 5, 0, 10, 6, 0, 11, 7, 0]);
  expect(p.updateRanges).toEqual([{ start: 0, count: 9 }]);
  update([{ x: 0, z: 0 }]);
  expect(p.version).toBe(1);
  heights.mockReturnValue(0);
  update();
  expect(p.getY(0)).toBe(1);
  expect(p.getY(2)).toBe(3);
});
it("tilts only live instances from the original basis and restores on retry", async () => {
  const mesh = new InstancedMesh(undefined, undefined, 2);
  mesh.count = 1;
  mesh.setMatrixAt(0, new Matrix4().makeTranslation(-1, 3, 0));
  let changed = false;
  const update = await bindGroundOffsets([mesh], (x) => (changed ? x : 0), {
    radius: 1,
    tiltSpan: () => 0.3,
  });
  changed = true;
  update([{ x: 0, z: 0 }]);
  expect(mesh.instanceMatrix.version).toBe(0);
  update([{ x: -1, z: 0 }]);
  expect(mesh.instanceMatrix.array[13]).toBe(2);
  expect(mesh.instanceMatrix.array[1]).not.toBe(0);
  expect(mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 16 }]);
  changed = false;
  update();
  expect(mesh.instanceMatrix.array[13]).toBe(3);
  expect(mesh.instanceMatrix.array[1]).toBeCloseTo(0);
});
it("keeps distant edits in separate GPU ranges", async () => {
  const mesh = new InstancedMesh(undefined, undefined, 300);
  for (let i = 1; i < 299; i++) mesh.setMatrixAt(i, new Matrix4().makeTranslation(0, 0, 10));
  let y = 0;
  const update = await bindGroundOffsets([mesh], () => y, {
    radius: 1,
    include: (_, z) => z === 0,
  });
  y = 1;
  update([{ x: 0, z: 0 }]);
  expect(mesh.instanceMatrix.updateRanges).toEqual([
    { start: 0, count: 16 },
    { start: 4784, count: 16 },
  ]);
});
