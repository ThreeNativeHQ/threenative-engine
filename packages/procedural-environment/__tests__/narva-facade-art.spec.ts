import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeNarva } from "../src/index.js";

const document = async (file: string) => {
  const bytes = await readFile(file);
  return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
};

describe("Narva civic mural", () => {
  it("exports a distinct editable mural slot and preserves geometry when its finish changes", async () => {
    const out = await makeTempDir("narva-facade-art");
    const [stock] = await bakeNarva({ module: "narva-civic", out });
    expect(stock?.materialSlots).toContain("civic-mural");
    const [painted] = await bakeNarva({
      module: "narva-civic",
      out,
      materials: { "civic-mural": { color: "#617b78", map: null, roughness: 0.8 } },
    });
    if (!stock || !painted) throw new Error("Civic bake missing");
    expect(stock.path).not.toBe(painted.path);
    expect(painted.bounds).toEqual(stock.bounds);
    const a = await document(stock.path);
    const b = await document(painted.path);
    expect(b.nodes).toEqual(a.nodes);
    expect(b.accessors).toEqual(a.accessors);
    const mural = a.materials.find((m: { name: string }) => m.name === "civic-mural");
    expect(mural?.pbrMetallicRoughness.baseColorTexture).toBeDefined();
    expect(
      b.materials.find((m: { name: string }) => m.name === "civic-mural")?.pbrMetallicRoughness
        .baseColorTexture,
    ).toBeUndefined();
  });
});
