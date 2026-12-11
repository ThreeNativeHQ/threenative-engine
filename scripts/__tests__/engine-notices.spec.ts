import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain .mjs build script without a declaration file
import { engineThirdParty } from "../../packages/threenative/scripts/engine-notices.mjs";

// PRD-967: the full-engine folder's notices come from its real graph, and fail closed.
const root = path.resolve(__dirname, "../../packages/threenative");
const noCargo = () => [];

describe("engineThirdParty (full-engine folder notices)", () => {
  it("names every component inside the engine Wasm, with its license text", () => {
    const items = engineThirdParty({
      moduleIds: [],
      assets: ["tn-native-engine-web-x.wasm"],
      root,
      cargo: noCargo,
    });
    const names = items.map((item: { name: string }) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "stb",
        "cgltf",
        "basis_universal",
        "zstd",
        "libwebp",
        "emscripten",
        "musl",
        "libc++",
      ]),
    );
    for (const item of items) expect(item.text.trim().length).toBeGreaterThan(100);
    expect(items.find((item: { name: string }) => item.name === "cgltf").version).toBe("1.15");
  });

  it("refuses an emitted asset that no component pattern names", () => {
    expect(() =>
      engineThirdParty({ moduleIds: [], assets: ["mystery-codec-x.wasm"], root, cargo: noCargo }),
    ).toThrow("TN_ENGINE_NOTICE_MISSING: mystery-codec-x.wasm");
  });

  it("passes the vendored Apache text to the crate walk for the physics Wasm", () => {
    let apache = "";
    engineThirdParty({
      moduleIds: [],
      assets: ["threenative_native_physics-x.wasm"],
      root,
      cargo: (_dir: string, text: string) => {
        apache = text;
        return [];
      },
    });
    expect(apache).toMatch(/Apache License\s+Version 2\.0/u);
  });
});
