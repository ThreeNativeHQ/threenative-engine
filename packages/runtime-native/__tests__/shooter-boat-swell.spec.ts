import { Group, type Mesh, MeshStandardMaterial } from "three";
import { afterEach, expect, it, vi } from "vitest";
import type { TownMaterials } from "../../create-threenative/templates/shooter/src/render/townMaterials.js";
import { addFishingBoat } from "../../create-threenative/templates/shooter/src/render/vehicles.js";

afterEach(() => vi.restoreAllMocks());

// The owned engine (desktop V8 and Scriptw) updates matrices natively and never calls a JS
// `updateMatrixWorld` override, but it does run a drawn mesh's `onBeforeRender`. The boat must swell from there.
it("drives the boat swell from the hull's onBeforeRender, not an updateMatrixWorld override", () => {
  const steel = new MeshStandardMaterial();
  const town = { steel, deckWood: steel } as unknown as TownMaterials;
  const root = new Group();
  const boat = addFishingBoat(root, town, { x: 4, z: 6, yaw: 0, waterY: -1.1 });
  expect(Object.hasOwn(boat, "updateMatrixWorld")).toBe(false);
  const hull = boat.children.find((child): child is Mesh => (child as Mesh).isMesh === true);
  expect(typeof hull?.onBeforeRender).toBe("function");

  const now = vi.spyOn(performance, "now");
  const heights = [0, 600, 1300].map((ms) => {
    now.mockReturnValue(1e9 + ms);
    hull?.onBeforeRender(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return boat.position.y;
  });
  expect(new Set(heights.map((y) => y.toFixed(4))).size).toBe(3);
  for (const y of heights) expect(Math.abs(y + 1.1)).toBeLessThanOrEqual(0.035 + 1e-9);
});
