import { describe, expect, it } from "vitest";
import {
  CLOTH_BONE_PATTERN,
  CLOTH_OPTIONS,
  CLOTH_PRESETS,
  blenderScript,
  clothExport,
  clothExportJson,
  defaultClothBones,
  nonDefaultOptions,
} from "../src/asset-library/cloth-lab.js";

const state = {
  model: "assets/hero-2guns.glb",
  mesh: "Cape",
  clothBones: ["CapeL0", "CapeC0"],
  clip: "Run",
  moveSpeed: 3.15,
  options: { bendStiffness: 0.4, density: 0.5, friction: 0.5, substeps: 6, tethers: true },
};

describe("Cloth Lab", () => {
  it("ticks the bones whose name says cloth, and only those", () => {
    const names = [
      "Hips",
      "Spine",
      "CapeL0",
      "cloak_01",
      "Skirt.003",
      "HemC1",
      "tail_end",
      "Scarf",
      "robe",
      "LeftHand",
      "Chest",
    ];
    expect(defaultClothBones(names)).toEqual([
      "CapeL0",
      "cloak_01",
      "Skirt.003",
      "HemC1",
      "tail_end",
      "Scarf",
      "robe",
    ]);
    expect(CLOTH_BONE_PATTERN.test("Spine")).toBe(false);
  });

  it("keeps only the options that differ from the engine default, vectors included", () => {
    expect(
      nonDefaultOptions({
        substeps: 6,
        bendStiffness: 0.25,
        tethers: true,
        gravity: [0, -9.81, 0],
      }),
    ).toEqual({});
    expect(
      nonDefaultOptions({
        substeps: 8,
        gravity: [0, -3, 0],
        tethers: false,
        wind: [0, 0, 0],
        unknown: 1,
      } as never),
    ).toEqual({ substeps: 8, gravity: [0, -3, 0], tethers: false });
  });

  it("lists every look-and-feel option once, with a default inside its own range", () => {
    expect(new Set(CLOTH_OPTIONS.map((o) => o.key)).size).toBe(CLOTH_OPTIONS.length);
    for (const o of CLOTH_OPTIONS.filter((o) => o.kind === "number")) {
      expect(o.default as number).toBeGreaterThanOrEqual(o.min as number);
      expect(o.default as number).toBeLessThanOrEqual(o.max as number);
    }
    expect(CLOTH_OPTIONS.map((o) => o.key)).toEqual(
      expect.arrayContaining([
        "substeps",
        "iterations",
        "stretchStiffness",
        "bendStiffness",
        "damping",
        "gravity",
        "wind",
        "drag",
        "lift",
        "fluidDensity",
        "density",
        "velocityScale",
        "angularVelocityScale",
        "colliderThickness",
        "friction",
        "tethers",
        "tetherSlack",
      ]),
    );
    expect(CLOTH_PRESETS.Cape).toEqual({ bendStiffness: 0.4, density: 0.5, friction: 0.5 });
    expect(CLOTH_PRESETS["Engine default"]).toEqual({});
  });

  it("exports the settings an agent can paste: model, mesh, cloth bones, clip, speed, non-default options", () => {
    const exported = clothExport(state);
    expect(exported).toEqual({
      model: "assets/hero-2guns.glb",
      mesh: "Cape",
      clothBones: ["CapeL0", "CapeC0"],
      clip: "Run",
      moveSpeed: 3.15,
      options: { bendStiffness: 0.4, density: 0.5, friction: 0.5 },
    });
    expect(Object.keys(JSON.parse(clothExportJson(state)))).toEqual([
      "model",
      "mesh",
      "clothBones",
      "clip",
      "moveSpeed",
      "options",
    ]);
  });

  it("writes a Blender script that stores the same JSON as the custom property tn_cloth on the mesh", () => {
    const script = blenderScript(state);
    expect(script).toContain("import bpy");
    expect(script).toContain('NAME = "Cape"');
    expect(script).toContain('obj["tn_cloth"] = TN_CLOTH');
    // The literal on the TN_CLOTH line is a JSON string that decodes to the export, verbatim.
    const literal = /^TN_CLOTH = (.*)$/mu.exec(script)?.[1] ?? "";
    expect(JSON.parse(JSON.parse(literal) as string)).toEqual(clothExport(state));
    // A quote or a backslash in a mesh name cannot break out of the string.
    expect(blenderScript({ ...state, mesh: 'a"b\\c' })).toContain(String.raw`NAME = "a\"b\\c"`);
  });
});
