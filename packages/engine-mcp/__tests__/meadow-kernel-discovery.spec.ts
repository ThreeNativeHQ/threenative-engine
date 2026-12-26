// The 0.3.44 cohort added the GPU meadow (PRD-1031), C++ kernels (PRD-1029) and cross-platform
// physics determinism (PRD-1030), crowd posing (#1002) and merged scatter tiles (#1009). A game brief names the field or the slow loop, not the class.
import path from "node:path";
import { describe, expect, it } from "vitest";
import { searchCapabilities } from "../src/index.js";

const manifest = path.resolve("packages/core/capabilities.json");

function top(situation: string, count = 3): readonly string[] {
  const response = searchCapabilities(situation, manifest, "mechanic");
  expect(response.verdict, situation).toBe("matched");
  return response.results.slice(0, count).map((result) => result.symbol);
}

describe("0.3.44 capability discovery", () => {
  it.each([
    "tall grass",
    "meadow",
    "wild flowers",
    "a field of grass that sways in the wind",
    "dense GPU grass blades",
    "open grassy field",
    "lawn that covers the hills",
    "wheat field",
  ])("reaches the GPU meadow from %j", (situation) => {
    expect(top(situation).some((s) => s === "meadowGrass" || s === "MeadowGrass3D")).toBe(true);
  });

  it("puts the realistic meadow ahead of the field class its words happen to spell", () => {
    const ranked = top("realistic grass field with flowers and wind", 5);
    expect(["meadowGrass", "MeadowGrass3D"]).toContain(ranked[0]);
    expect(top("GrassField3D", 1)).toEqual(["GrassField3D"]);
    expect(top("grass field", 1)).toEqual(["GrassField3D"]);
  });

  it.each(["hedge", "autumn trees", "draw many trees with real leaves cheaply"])(
    "reaches the leaf foliage from %j",
    (situation) => {
      expect(top(situation).some((s) => s === "LeafFoliage3D" || s === "meadowFoliage")).toBe(true);
    },
  );

  it("reaches the meadow plant bake and the shared wind", () => {
    expect(top("bake an oak tree for a meadow")).toContain("bakeMeadowPlant");
    expect(top("change the wind strength in the grass")).toContain("MeadowSurroundings");
  });

  it.each([
    "C++",
    "write my own C++ code for a hot loop",
    "my simulation loop is too slow in TypeScript",
    "run custom WebAssembly in the game",
    "custom pathfinding over a large grid is too slow in JavaScript",
  ])("reaches C++ kernels from %j", (situation) => {
    expect(top(situation, 1)).toEqual(["C++ kernel"]);
  });

  it.each([
    "deterministic physics",
    "physics gives the same result on web and native",
    "replays and lockstep multiplayer need the same physics result",
  ])("reaches the physics plugin from %j", (situation) => {
    expect(top(situation, 1)).toEqual(["rapier"]);
  });

  it.each([
    "crowd of zombies",
    "animate a crowd of soldiers",
    "pose a hundred characters at once",
    "many animated characters are slow",
    "update many AnimationMixers in one call",
  ])("reaches the crowd pose call from %j", (situation) => {
    expect(top(situation)).toContain("poseMixers");
  });

  it.each([
    "too many draw calls from small scattered objects",
    "scatter small rocks and debris over the ground",
  ])("reaches the merged scatter tiles from %j", (situation) => {
    expect(top(situation, 1)).toEqual(["ScatterField3D"]);
  });
});
