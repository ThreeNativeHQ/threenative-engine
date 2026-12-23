import path from "node:path";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../src/index.js";

const manifest = path.resolve("packages/core/capabilities.json");
const found = (query: string) =>
  searchCapabilities(query, manifest).results.map(({ symbol }) => symbol);

describe("fire discovery", () => {
  it.each([
    ["campfire", "createWoodFire"],
    ["add a campfire to my camp", "createWoodFire"],
    ["a campfire the player can walk around", "createWoodFire"],
    ["campfire in the woods at night", "createWoodFire"],
    ["torch", "createWoodFire"],
    ["torch on a dungeon wall", "createWoodFire"],
    ["wildfire", "createSpreadingFire"],
    ["burning house", "createSpreadingFire"],
    ["burning building", "createSpreadingFire"],
    ["forest fire that spreads with the wind", "createSpreadingFire"],
  ])("answers %j with the volumetric %s first", (query, symbol) => {
    expect(found(query)[0]).toBe(symbol);
  });

  it.each(["build a house", "put up a building", "camp"])(
    "does not answer %j with a wildfire",
    (query) => {
      expect(found(query)).not.toContain("createSpreadingFire");
    },
  );

  it("keeps the cheap sprite fire in reach", () => {
    expect(found("campfire")).toEqual(expect.arrayContaining(["createBonfire", "createFire"]));
    expect(found("many small distant campfires")).toContain("createFire");
    expect(found("wildfire")).toContain("FireSpread");
  });
});
