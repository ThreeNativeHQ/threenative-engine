import { BufferGeometry, InstancedMesh, MeshBasicMaterial } from "three";
import { afterEach, expect, it, vi } from "vitest";
import { drainMeshPool, dropPooledFor, parkMesh } from "../src/render/mesh-pool.js";

afterEach(() => {
  vi.restoreAllMocks();
  drainMeshPool();
});

it("lets go of a released model's geometry once its last material is dropped", () => {
  const geometry = new BufferGeometry();
  const [bark, leaf] = [new MeshBasicMaterial(), new MeshBasicMaterial()];
  for (const material of [bark, leaf]) parkMesh(new InstancedMesh(geometry, material, 4));
  const deletes = vi.spyOn(Map.prototype, "delete");
  dropPooledFor(geometry, bark);
  expect(deletes.mock.calls.flat()).not.toContain(geometry);
  dropPooledFor(geometry, leaf);
  expect(deletes.mock.calls.flat()).toContain(geometry);
});
