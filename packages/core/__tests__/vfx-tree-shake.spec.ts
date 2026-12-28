import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import { describe, expect, it } from "vitest";
import * as presets from "../src/vfx/presets.js";

const VFX_ENTRY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/vfx/index.ts");

/** The layer ids each recipe writes: unique strings that only that recipe's data carries. */
function layerIds(recipe: (position: presets.ArchiveVec3) => presets.ArchiveLayer[]): string[] {
  return recipe([0, 0, 0]).map((layer) => layer.id.replace(/-\d+$/u, ""));
}

function bundle(symbol: string): string {
  const result = buildSync({
    stdin: {
      contents: `export { ${symbol} } from ${JSON.stringify(VFX_ENTRY)};`,
      resolveDir: path.dirname(VFX_ENTRY),
      loader: "ts",
    },
    bundle: true,
    external: ["three", "three/*"],
    format: "esm",
    platform: "neutral",
    treeShaking: true,
    write: false,
  });
  return result.outputFiles[0]?.text ?? "";
}

/** One class or kernel that only that volume family needs. */
const VOLUME_MARKS = {
  createWoodFire: "FuelField",
  createAfterburner: "ExhaustEffect",
  createLavaFlow: "ChannelBed",
  createPyroclasticFlow: "AshField",
  createSpreadingFire: "FireSpread",
};

describe("@threenative/core/vfx tree shaking", () => {
  it("keeps the volumes out of a particle effect, and each volume family out of the others", () => {
    const particles = bundle("createHealingAura");
    for (const mark of Object.values(VOLUME_MARKS)) expect(particles).not.toContain(mark);
    const lava = bundle("createLavaFlow");
    expect(lava).toContain("ChannelBed");
    for (const mark of ["FuelField", "ExhaustEffect", "AshField", "FireSpread"])
      expect(lava).not.toContain(mark);
    for (const [symbol, mark] of Object.entries(VOLUME_MARKS))
      expect(bundle(symbol)).toContain(mark);
  });

  it("keeps the spell effects out of the others, and each donor module out of its neighbours", () => {
    const particles = bundle("createHealingAura");
    expect(particles).not.toContain("TN_VFX_GLSL");
    expect(particles).not.toContain("TN_VFX_LIBRARY");
    const shield = bundle("createEnergyShield");
    expect(shield).toContain("hexArmorBack");
    expect(shield).toContain("TN_VFX_GLSL");
    const plasma = bundle("createPlasmaDart");
    expect(plasma).toContain("railgunCaliperStages");
    expect(plasma).not.toContain("hexArmorBack");
    expect(shield).not.toContain("railgunCaliperStages");
    // Two effects of the shared donor module: the crystal shield needs a part that the bolt does not.
    expect(bundle("createPrismGuard")).toContain("utility-body");
    expect(bundle("createPlasmaBolt")).not.toContain("utility-body");
  });

  it("ships only the imported effect's recipe", () => {
    const output = bundle("createHealingAura");
    for (const id of layerIds(presets.healingAuraLayers)) expect(output).toContain(id);

    const others = Object.entries(presets).filter(
      ([name, value]) =>
        name.endsWith("Layers") && name !== "healingAuraLayers" && typeof value === "function",
    );
    expect(others).toHaveLength(45);
    const leaked = others.flatMap(([name, recipe]) =>
      layerIds(recipe as Parameters<typeof layerIds>[0])
        .filter((id) => output.includes(`"${id}`) || output.includes(`\`${id}`))
        .map((id) => `${name}:${id}`),
    );
    expect(leaked).toEqual([]);
  });
});
