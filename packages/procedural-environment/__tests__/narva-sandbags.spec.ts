import { readFile } from "node:fs/promises";
import { Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeNarva } from "../src/index.js";
import { prop } from "../src/narva-dressing.js";
import { NarvaMesh } from "../src/narva-kit.js";

async function document(file: string) {
  const bytes = await readFile(file);
  return JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
}

describe("Narva sandbag stack", () => {
  it("keeps fabric texel density bounded across folded triangle faces", async () => {
    const kit = new NarvaMesh(19, "summer");
    const add = vi.spyOn(kit, "add");
    await prop(kit, { width: 1.2, height: 0.2, depth: 0.5, floors: 1 }, "sandbags");
    const ratios: number[] = [];
    for (const [, geometry] of add.mock.calls) {
      const p = geometry.getAttribute("position");
      const uv = geometry.getAttribute("uv");
      const index = geometry.index;
      for (let i = 0; i < (index?.count ?? p.count); i += 3) {
        const a = index?.getX(i) ?? i;
        const b = index?.getX(i + 1) ?? i + 1;
        const c = index?.getX(i + 2) ?? i + 2;
        const origin = new Vector3().fromBufferAttribute(p, a);
        const ab = new Vector3().fromBufferAttribute(p, b).sub(origin);
        const ac = new Vector3().fromBufferAttribute(p, c).sub(origin);
        const area = ab.cross(ac).length();
        if (area < 1e-9) continue;
        const uvArea = Math.abs(
          (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) -
            (uv.getY(b) - uv.getY(a)) * (uv.getX(c) - uv.getX(a)),
        );
        ratios.push((uvArea * 0.269 ** 2) / area);
      }
    }
    expect(ratios.length).toBeGreaterThan(1000);
    expect(Math.min(...ratios)).toBeGreaterThan(0.57);
    expect(Math.max(...ratios)).toBeLessThan(1.01);
  });
  it("gives loaded bags broad top and bottom contact patches", async () => {
    const kit = new NarvaMesh(19, "summer");
    const add = vi.spyOn(kit, "add");
    await prop(kit, { width: 1.2, height: 0.6, depth: 0.5, floors: 1 }, "sandbags");
    const geometry = add.mock.calls[0]?.[1];
    if (!geometry) throw new Error("Missing lower sack");
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox;
    if (!bounds) throw new Error("Missing sack bounds");
    const p = geometry.getAttribute("position");
    let top = 0;
    let bottom = 0;
    for (let i = 0; i < p.count; i += 3) {
      const area =
        Math.abs(
          (p.getX(i + 1) - p.getX(i)) * (p.getZ(i + 2) - p.getZ(i)) -
            (p.getZ(i + 1) - p.getZ(i)) * (p.getX(i + 2) - p.getX(i)),
        ) / 2;
      if ([0, 1, 2].every((n) => Math.abs(p.getY(i + n) - bounds.max.y) < 1e-5)) top += area;
      if ([0, 1, 2].every((n) => Math.abs(p.getY(i + n) - bounds.min.y) < 1e-5)) bottom += area;
    }
    const footprint = (bounds.max.x - bounds.min.x) * (bounds.max.z - bounds.min.z);
    expect(top / footprint).toBeGreaterThan(0.15);
    expect(bottom / footprint).toBeGreaterThan(0.15);
  });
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
  }, 180_000);
});
