import { BufferAttribute, BufferGeometry, Group, Mesh, PerspectiveCamera } from "three";
import { afterEach, expect, it, vi } from "vitest";

// PRD-1026: the desktop player's C++ loader reads a model's baked detail chain, and core-assets hands it
// to core's plugin with the policy the package carries.
vi.mock("../src/engine/player/core-audio.mjs", () => ({ audio: {} }));
const { createAssetLoader } = await import("../src/engine/player/core-assets.mjs");
const { lodChainOf, updateModelLods } = await import("../../core/src/model-lod.ts");

afterEach(() => vi.unstubAllGlobals());

function host({ indices = [1], policy } = {}) {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const mesh = new Mesh(geometry);
  const scene = new Group();
  scene.add(mesh);
  const def = JSON.stringify({ absoluteErrors: [0.5], counts: [3], errors: [0.1], indices, lod0Triangles: 2, schemaVersion: 1 });
  vi.stubGlobal("tn", {
    loadAsset(kind, path) {
      if (kind === "buffer") {
        if (policy === undefined) throw new Error(`TN_NATIVE_ASSET_MISSING: ${path}`);
        expect(path).toBe("hero.glb#lod");
        return { value: new TextEncoder().encode(JSON.stringify(policy)).buffer };
      }
      return { bytes: 1, url: path, value: { lodIndices: new Map([[1, new Uint32Array([0, 1, 3])]]), lods: [{ def, mesh }], scene } };
    },
  });
  return mesh;
}

const near = (scene) => {
  const camera = new PerspectiveCamera(60, 1, 0.1, 100);
  camera.position.z = 3;
  camera.updateMatrixWorld(true);
  scene.updateMatrixWorld(true);
  return updateModelLods(scene, camera, 1000);
};

it("registers the chain the C++ loader read and keeps it off the model", async () => {
  const mesh = host();
  const model = await createAssetLoader().model("hero.glb");
  expect(lodChainOf(mesh.geometry)?.levels.map((level) => level.index.count)).toEqual([6, 3]);
  expect(model).not.toHaveProperty("lods");
  expect(model).not.toHaveProperty("lodIndices");
  expect(near(model.scene)).toBe(2);
});

it("applies the pixel budget the package carries", async () => {
  host({ policy: { hysteresis: 0, maxPixelError: 5000 } });
  const model = await createAssetLoader().model("hero.glb");
  expect(near(model.scene)).toBe(1);
});

it("rejects a model whose chain names an index list the file does not have", async () => {
  host({ indices: [9] });
  await expect(createAssetLoader().model("hero.glb")).rejects.toThrow("TN_DISCRETE_LOD_INVALID");
});
