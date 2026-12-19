// PRD-961: a write to a material, texture or render-target field the renderer ignores warns once.
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { UNSUPPORTED_FIELDS } from "../src/unsupported-field-table.js";
import {
  defineLightingModelOverrides,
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
    expect(table.MeshBasicMaterial).toMatchObject({ wireframe: false, alphaMap: null });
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

// PRD-1011: the portrait skin replaces setupLightingModel to add d'Eon diffusion and backlight. The owned engine builds
// its lighting in C++ and never calls it: the replacement must not crash (`setupLightingModel.bind`) or pass silently.
describe("defineLightingModelOverrides", () => {
  beforeEach(resetUnsupportedFieldWarnings);

  it("answers a bindable base, warns once on a replacement and keeps it", () => {
    const warn = vi.fn();
    const classes = { MeshPhysicalNodeMaterial: class {}, MeshBasicNodeMaterial: class {} };
    expect(defineLightingModelOverrides(classes, warn)).toEqual([
      "MeshPhysicalNodeMaterial.setupLightingModel",
    ]);
    const material = new classes.MeshPhysicalNodeMaterial() as {
      setupLightingModel: (builder: unknown) => unknown;
    };
    const base = material.setupLightingModel.bind(material);
    expect(() => base({})).toThrow(/TN_NATIVE_LIGHTING_MODEL/);
    const replacement = (builder: unknown) => base(builder);
    material.setupLightingModel = replacement;
    material.setupLightingModel = replacement;
    expect(material.setupLightingModel).toBe(replacement);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /TN_NATIVE_FIELD_UNSUPPORTED: MeshPhysicalNodeMaterial\.setupLightingModel .*engine: "threejs"/,
    );
    // Another instance keeps the base.
    const other = new classes.MeshPhysicalNodeMaterial() as { setupLightingModel: unknown };
    expect(other.setupLightingModel).not.toBe(replacement);
  });

  it("keeps a class-wide hook silent: core's rough diffuse and foliage, which the engine shades in C++", () => {
    const warn = vi.fn();
    const classes = { MeshStandardNodeMaterial: class {} };
    defineLightingModelOverrides(classes, warn);
    const prototype = classes.MeshStandardNodeMaterial.prototype as {
      setupLightingModel: (builder: unknown) => unknown;
    };
    const base = prototype.setupLightingModel;
    const hook = function (this: unknown, builder: unknown) {
      return base.call(this, builder);
    };
    prototype.setupLightingModel = hook;
    expect(warn).not.toHaveBeenCalled();
    expect((new classes.MeshStandardNodeMaterial() as typeof prototype).setupLightingModel).toBe(
      hook,
    );
  });

  it("captures a replacement's direct term into the engine's per-light slots (PRD-1008)", () => {
    const warn = vi.fn();
    // A node stub that records its operation chain.
    const node = (
      label: string,
    ): { label: string; add: (o: unknown) => unknown; mul: (o: unknown) => unknown } => ({
      label,
      add: (o: unknown) => node(`(${label}+${(o as { label: string }).label})`),
      mul: (o: unknown) =>
        node(`${label}*${typeof o === "number" ? o : (o as { label: string }).label}`),
    });
    class MeshPhysicalNodeMaterial {
      __tnDirectLightColorNode: unknown = null;
      __tnDirectDiffuseNode: unknown = null;
      __tnDirectSpecularNode: unknown = null;
      roughDiffuse = true;
    }
    const classes = {
      MeshPhysicalNodeMaterial,
      tsl: { tnLightDirection: node("L"), tnLightColor: node("C") },
    };
    defineLightingModelOverrides(classes, warn);
    // core's rough diffuse hook on the prototype: the engine shades it in C++, so the capture leaves it out.
    const prototype = MeshPhysicalNodeMaterial.prototype as unknown as {
      setupLightingModel: (this: { roughDiffuse?: boolean }, builder: unknown) => ILightModel;
    };
    const classWide = prototype.setupLightingModel;
    prototype.setupLightingModel = function (builder) {
      const model = classWide.call(this, builder);
      if (this.roughDiffuse !== true) return model;
      const direct = model.direct;
      model.direct = (input) => {
        direct.call(model, input);
        input.reflectedLight.directDiffuse.addAssign(node("eon"));
      };
      return model;
    };
    interface ILightModel {
      direct: (input: {
        lightDirection: ReturnType<typeof node>;
        lightColor: ReturnType<typeof node>;
        reflectedLight: { directDiffuse: { addAssign(v: unknown): void } };
      }) => void;
    }
    const material = new MeshPhysicalNodeMaterial() as MeshPhysicalNodeMaterial & {
      setupLightingModel: (builder: unknown) => ILightModel;
    };
    const setup = material.setupLightingModel.bind(material);
    // The teeth's shape: a scaled light colour into the base term, plus an added diffuse term.
    material.setupLightingModel = (builder) => {
      const model = setup(builder);
      const direct = model.direct;
      model.direct = function (input) {
        direct.call(this, {
          ...input,
          lightColor: input.lightColor.mul(input.lightDirection) as ReturnType<typeof node>,
        });
        input.reflectedLight.directDiffuse.addAssign(input.lightColor.mul(0.2));
        input.reflectedLight.directDiffuse.addAssign(node("extra"));
      };
      return model;
    };
    expect(warn).not.toHaveBeenCalled();
    expect(material.__tnDirectLightColorNode).toMatchObject({ label: "C*L" });
    expect(material.__tnDirectDiffuseNode).toMatchObject({ label: "(C*0.2+extra)" });
    expect(material.__tnDirectSpecularNode).toBeNull();
    expect(material.roughDiffuse).toBe(true);
  });

  it("warns when the engine has no per-light slots or the replacement fails to capture", () => {
    const warn = vi.fn();
    class MeshPhysicalNodeMaterial {
      __tnDirectLightColorNode: unknown = null;
    }
    defineLightingModelOverrides({ MeshPhysicalNodeMaterial, tsl: {} }, warn);
    const material = new MeshPhysicalNodeMaterial() as unknown as {
      setupLightingModel: (b: unknown) => unknown;
    };
    material.setupLightingModel = () => ({});
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /TN_NATIVE_FIELD_UNSUPPORTED: MeshPhysicalNodeMaterial\.setupLightingModel/,
    );
  });

  it("falls back to the warning when the engine refuses a captured term", () => {
    const warn = vi.fn();
    const node = { add: () => node, mul: () => node };
    let diffuseSlot: unknown = null;
    class MeshPhysicalNodeMaterial {
      __tnDirectLightColorNode: unknown = null;
      __tnDirectSpecularNode: unknown = null;
      get __tnDirectDiffuseNode() {
        return diffuseSlot;
      }
      set __tnDirectDiffuseNode(value: unknown) {
        if (value !== null)
          throw new Error(
            "TN_BROWSER_NOT_ENGINE_OBJECT: called on an object the engine does not own",
          );
        diffuseSlot = value;
      }
    }
    defineLightingModelOverrides(
      { MeshPhysicalNodeMaterial, tsl: { tnLightDirection: node, tnLightColor: node } },
      warn,
    );
    const material = new MeshPhysicalNodeMaterial() as MeshPhysicalNodeMaterial & {
      setupLightingModel: (b: unknown) => { direct: (input: never) => void };
    };
    const setup = material.setupLightingModel.bind(material);
    material.setupLightingModel = (builder) => {
      const model = setup(builder);
      const direct = model.direct;
      model.direct = (input: never) => {
        direct.call(model, { ...(input as object), lightColor: node } as never);
        (
          input as { reflectedLight: { directDiffuse: { addAssign(v: unknown): void } } }
        ).reflectedLight.directDiffuse.addAssign(node);
      };
      return model;
    };
    expect(warn.mock.calls[0]?.[0]).toMatch(
      /TN_NATIVE_FIELD_UNSUPPORTED: MeshPhysicalNodeMaterial\.setupLightingModel/,
    );
    expect(material.__tnDirectLightColorNode).toBeNull();
    expect(material.__tnDirectDiffuseNode).toBeNull();
  });

  it("keeps a subclass prototype write class-wide (core's foliage patch on the physical class)", () => {
    const warn = vi.fn();
    class MeshStandardNodeMaterial {}
    class MeshPhysicalNodeMaterial extends MeshStandardNodeMaterial {
      set __tnDirectLightColorNode(_value: unknown) {
        throw new Error(
          "TN_BROWSER_NOT_ENGINE_OBJECT: called on an object the engine does not own",
        );
      }
    }
    const node = { add: () => node, mul: () => node };
    defineLightingModelOverrides(
      {
        MeshStandardNodeMaterial,
        MeshPhysicalNodeMaterial,
        tsl: { tnLightDirection: node, tnLightColor: node },
      },
      warn,
    );
    const patched = () => ({ direct() {} });
    const prototype = MeshPhysicalNodeMaterial.prototype as { setupLightingModel?: unknown };
    prototype.setupLightingModel = patched;
    expect(warn).not.toHaveBeenCalled();
    expect(
      (new MeshPhysicalNodeMaterial() as { setupLightingModel?: unknown }).setupLightingModel,
    ).toBe(patched);
    expect(
      (new MeshStandardNodeMaterial() as { setupLightingModel?: unknown }).setupLightingModel,
    ).not.toBe(patched);
  });

  it("leaves a class that binds the method alone", () => {
    const own = () => "engine";
    class MeshStandardNodeMaterial {
      setupLightingModel() {
        return own();
      }
    }
    expect(defineLightingModelOverrides({ MeshStandardNodeMaterial }, vi.fn())).toEqual([]);
  });
});
