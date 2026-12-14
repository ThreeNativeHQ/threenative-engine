import { Group, type Mesh, MeshStandardMaterial } from "three";
import { afterEach, expect, it, vi } from "vitest";
import type { TownMaterials } from "../../create-threenative/templates/shooter/src/render/townMaterials.js";
import { addFishingBoat } from "../../create-threenative/templates/shooter/src/render/vehicles.js";

afterEach(() => vi.restoreAllMocks());

it("keeps the rig moving when the lower hull is culled", () => {
  const steel = new MeshStandardMaterial();
  const town = { steel, deckWood: steel } as unknown as TownMaterials;
  const root = new Group();
  const update = addFishingBoat(root, town, { x: 4, z: 6, yaw: 0, waterY: -1.1 });
  const boat = root.getObjectByName("fishing-boat");
  if (!boat) throw new Error("Missing boat");
  expect(Object.hasOwn(boat, "updateMatrixWorld")).toBe(false);
  const hull = boat.children.find((child): child is Mesh => (child as Mesh).isMesh === true);
  if (!hull) throw new Error("Missing hull");
  hull.visible = false;

  const now = vi.spyOn(performance, "now");
  const heights = [0, 600, 1300].map((ms) => {
    now.mockReturnValue(1e9 + ms);
    update();
    root.updateMatrixWorld();
    return boat.matrixWorld.elements[13];
  });
  expect(new Set(heights.map((y) => y.toFixed(4))).size).toBe(3);
  for (const y of heights) expect(Math.abs(y + 1.1)).toBeLessThanOrEqual(0.035 + 1e-9);
});
