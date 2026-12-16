// PRD-961: a write to a material, texture or render-target field the renderer ignores warns once.
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  defineUnsupportedFieldWarnings,
  resetUnsupportedFieldWarnings,
} from "../src/unsupported-fields.js";
import { unsupportedFieldTable } from "../tests/compatibility/sweep.js";

const api = (file: string) => path.join(process.cwd(), "packages/three-native", file);

describe("defineUnsupportedFieldWarnings", () => {
  beforeEach(resetUnsupportedFieldWarnings);

  // One class per group: a material, a texture and a render target.
  const table = {
    CubeRenderTarget: ["samples"],
    DataTexture: ["premultiplyAlpha"],
    MeshBasicMaterial: ["wireframe", "alphaMap"],
  };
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
    expect(defineUnsupportedFieldWarnings({ Nope: ["x"] }, {}, vi.fn())).toEqual([]);
  });
});

describe("api/unsupported-fields.json", () => {
  it("matches the sweep baseline, so a fixed field leaves the table", () => {
    const baseline = JSON.parse(
      readFileSync(api("tests/compatibility/sweep-baseline.json"), "utf8"),
    ) as string[];
    const table = JSON.parse(readFileSync(api("api/unsupported-fields.json"), "utf8")) as unknown;
    expect(table).toEqual(unsupportedFieldTable(baseline));
  });
});
