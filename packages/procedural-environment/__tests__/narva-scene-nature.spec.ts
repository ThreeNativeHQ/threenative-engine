import { Box3, Mesh } from "three";
import { describe, expect, it } from "vitest";
import { buildNarvaSceneNature } from "../src/narva-scene-nature.js";

describe("Narva scene vegetation", () => {
  it.each([1, 7, 424242])(
    "uses shared geometry and keeps crossings open for seed %i",
    async (seed) => {
      const group = await buildNarvaSceneNature(seed, "thaw", "solid", "#ffffff");
      expect(group.children.length).toBeGreaterThan(150);
      const geometries = new Set();
      let meshes = 0;
      for (const instance of group.children) {
        const box = new Box3().setFromObject(instance);
        expect(box.min.x).toBeGreaterThan(-54);
        expect(box.max.x).toBeLessThan(54);
        expect(box.min.z).toBeGreaterThan(-180);
        expect(box.max.z).toBeLessThan(180);
        expect(instance.userData.source).toMatch(/Arbor|forest-kit/);
        for (let roadZ = -160; roadZ <= 160; roadZ += 40) {
          expect(box.max.z <= roadZ - 6 || box.min.z >= roadZ + 6).toBe(true);
        }
        instance.traverse((node) => {
          if (node instanceof Mesh) {
            geometries.add(node.geometry);
            meshes++;
            expect(node.geometry.getAttribute("position").count).toBeGreaterThan(0);
          }
        });
      }
      expect(geometries.size).toBeLessThan(16);
      expect(meshes).toBe(group.children.length);
    },
  );

  it("rejects nonfinite custom placement transforms", async () => {
    await expect(
      buildNarvaSceneNature(7, "winter", "solid", "#ffffff", [
        { preset: "oak", position: [0, 5, Number.NaN] },
      ]),
    ).rejects.toThrow("placement");
  });
});
