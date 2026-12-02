import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeNarva } from "../src/index.js";

async function document(file: string) {
  const bytes = await readFile(file);
  return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
}

describe("Narva sandbag stack", () => {
  it("exports fabric PBR maps, bounded stacked sacks and stable finish overrides", async () => {
    const out = await makeTempDir("tn-narva-sandbags");
    const options = {
      module: "narva-sandbags",
      width: 2.9,
      height: 0.76,
      depth: 0.53,
      seed: 19,
      out,
    } as const;
    const [stock] = await bakeNarva(options);
    const [repeat] = await bakeNarva({
      ...options,
      out: await makeTempDir("tn-narva-sandbags-repeat"),
    });
    const [painted] = await bakeNarva({ ...options, materials: { canvas: { color: "#827359" } } });
    if (!stock || !repeat || !painted) throw new Error("Missing sandbag bake");
    const a = await document(stock.path);
    const b = await document(painted.path);
    const material = a.materials.find((entry: { name: string }) => entry.name === "canvas");
    expect(material.pbrMetallicRoughness.metallicRoughnessTexture).toBeDefined();
    expect(material.normalTexture).toBeDefined();
    expect(a.images).toHaveLength(3);
    expect(stock.bounds.min[1]).toBeGreaterThanOrEqual(-0.003);
    expect(stock.bounds.max[1]).toBeLessThanOrEqual(options.height + 0.025);
    expect(a.nodes).toEqual(b.nodes);
    expect(a.accessors).toEqual(b.accessors);
    expect(await readFile(stock.path)).toEqual(await readFile(repeat.path));
    expect(stock.materialSlots).toEqual(["canvas"]);
  });
});
