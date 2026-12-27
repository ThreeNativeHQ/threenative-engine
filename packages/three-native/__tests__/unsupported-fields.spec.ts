// PRD-961: a write to a material, texture or render-target field the renderer ignores warns once.
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { UNSUPPORTED_FIELDS } from "../src/unsupported-field-table.js";
import {
  defineUnsupportedFieldWarnings,
  resetUnsupportedFieldWarnings,
} from "../src/unsupported-fields.js";
import { unsupportedFieldTable } from "../tests/compatibility/sweep.js";

const api = (file: string) => path.join(process.cwd(), "packages/three-native", file);

describe("defineUnsupportedFieldWarnings", () => {
  beforeEach(resetUnsupportedFieldWarnings);

  // One class per group: a material, a texture and a render target.
  const table = [
    ["CubeRenderTarget", { samples: null }],
    ["DataTexture", { premultiplyAlpha: false }],
    ["MeshBasicMaterial", { alphaMap: null, wireframe: false }],
  ] as const;
  const classes = () => ({
    CubeRenderTarget: class {},
    DataTexture: class {},
    MeshBasicMaterial: class {
      // The engine binds this one, so the table entry must leave it alone.
      get alphaMap() {
        return "bound";
      }
    },
  });

  it.each([
    ["material", "MeshBasicMaterial", "wireframe"],
    ["texture", "DataTexture", "premultiplyAlpha"],
    ["render target", "CubeRenderTarget", "samples"],
  ] as const)("a %s write warns once, names the field and keeps the value", (_, name, field) => {
    const warn = vi.fn();
    const made = classes();
    defineUnsupportedFieldWarnings(table, made, warn);
    const first = new made[name]() as Record<string, unknown>;
    const second = new made[name]() as Record<string, unknown>;
    first[field] = 4;
    second[field] = 5;
    first[field] = 6;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain(`TN_NATIVE_FIELD_UNSUPPORTED: ${name}.${field}`);
    expect([first[field], second[field]]).toEqual([6, 5]);
  });

  it("stays silent for undefined and upstream's own default, which feature detection writes", () => {
    const warn = vi.fn();
    const made = classes();
    defineUnsupportedFieldWarnings(table, made, warn);
    const material = new made.MeshBasicMaterial() as unknown as Record<string, unknown>;
    // `if ("wireframe" in material) material.wireframe = wire` is true on any instance now.
    expect("wireframe" in material).toBe(true);
    material.wireframe = undefined;
    material.wireframe = false;
    expect(warn).not.toHaveBeenCalled();
    material.wireframe = true;
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("reads undefined before a write and leaves an engine-bound field alone", () => {
    const warn = vi.fn();
    const made = classes();
    const covered = defineUnsupportedFieldWarnings(table, made, warn);
    expect(covered).toEqual([
      "CubeRenderTarget.samples",
      "DataTexture.premultiplyAlpha",
      "MeshBasicMaterial.wireframe",
    ]);
    const material = new made.MeshBasicMaterial() as unknown as Record<string, unknown>;
    expect(material.wireframe).toBeUndefined();
    expect(material.alphaMap).toBe("bound");
    expect(warn).not.toHaveBeenCalled();
  });

  it("skips a class the engine does not bind", () => {
    expect(defineUnsupportedFieldWarnings([["Nope", { x: null }]], {}, vi.fn())).toEqual([]);
  });
});

describe("src/unsupported-field-table.ts", () => {
  const baseline = new Set(
    JSON.parse(readFileSync(api("tests/compatibility/sweep-baseline.json"), "utf8")) as string[],
  );
  const table: Record<string, Record<string, unknown>> = Object.fromEntries(UNSUPPORTED_FIELDS);

  it("lists only gaps the baseline holds, so a fixed field leaves the table", () => {
    for (const [name, fields] of Object.entries(table))
      for (const field of Object.keys(fields))
        expect(baseline).toContain(`${name}.${field} (read)`);
  });

  it("leaves out a field three/webgpu never reads, which it ignores too", () => {
    expect(Object.values(table).some((fields) => "unpackAlignment" in fields)).toBe(false);
    expect(table.MeshBasicMaterial).toMatchObject({ reflectivity: 1, alphaMap: null });
    expect(table.MeshBasicMaterial).not.toHaveProperty("wireframe");
  });

  it("builds from a gap list: keeps the upstream default, drops unread and is* fields", () => {
    const gaps = [
      { id: "MeshBasicMaterial.wireframe (read)", detail: "three false, engine undefined" },
      { id: "MeshBasicMaterial.unread (read)", detail: "three 1, engine undefined" },
      { id: "DataTexture.isFlag (read)", detail: "three true, engine undefined" },
      { id: "Mesh.wireframe (read)", detail: "three false, engine undefined" },
    ];
    expect(unsupportedFieldTable(gaps, (field) => field === "wireframe")).toEqual({
      MeshBasicMaterial: { wireframe: false },
    });
  });
});
