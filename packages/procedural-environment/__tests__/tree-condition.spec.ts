import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { type IBakeVegetationOptions, bakeVegetation } from "../src/index.js";
import { conditionedTree, conditionedTrees } from "../src/tree-condition.js";
import Arbor, { type IArborPreset } from "../vendor/arbor.js";

interface IGltf {
  accessors: { bufferView: number; count: number }[];
  asset: { copyright?: string };
  bufferViews: { byteLength: number; byteOffset: number }[];
  images?: { bufferView: number }[];
  materials: { name: string }[];
  meshes: { primitives: { attributes: Record<string, number>; material: number }[] }[];
}

/** The bark image's mean brightness and how far its red stands above its blue, 0 to 255. */
async function barkTone(bin: Buffer, gltf: IGltf): Promise<{ chroma: number; mean: number }> {
  const view = gltf.bufferViews[gltf.images?.[0]?.bufferView ?? -1];
  if (view === undefined) throw new Error("no bark image");
  const image = bin.subarray(view.byteOffset, view.byteOffset + view.byteLength);
  const [r, g, b] = (await sharp(image).stats()).channels.map(({ mean }) => mean);
  if (r === undefined || g === undefined || b === undefined) throw new Error("bark is not RGB");
  return { chroma: (r - b) / r, mean: (r + g + b) / 3 };
}

async function bake(options: Partial<IBakeVegetationOptions>) {
  const out = await makeTempDir("tn-condition-");
  const [entry] = await bakeVegetation({ preset: "oak", seed: 7, out, ...options });
  if (entry === undefined) throw new Error("no bake");
  const bytes = await readFile(entry.path);
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8")) as IGltf;
  const bin = bytes.subarray(28 + jsonLength);
  const color = gltf.accessors[gltf.meshes[0]?.primitives[0]?.attributes.COLOR_0 ?? -1];
  const offset = gltf.bufferViews[color?.bufferView ?? -1]?.byteOffset ?? -1;
  let sum = 0;
  const floats = (color?.count ?? 0) * 3;
  for (let i = 0; i < floats; i++) sum += bin.readFloatLE(offset + i * 4);
  return {
    bark: await barkTone(bin, gltf),
    entry,
    file: path.basename(entry.path),
    gltf,
    height: entry.bounds.max[1],
    sha: createHash("sha256").update(bytes).digest("hex"),
    shade: sum / floats,
    slots: gltf.materials.map((material) => material.name),
  };
}

describe("bakeVegetation condition", () => {
  it("strips every leaf and keeps the living tree's own skeleton", async () => {
    const [alive, winter] = [await bake({}), await bake({ condition: "winter" })];
    expect(alive.slots).toEqual(["bark", "foliage"]);
    expect(winter.slots).toEqual(["bark"]);
    expect(winter.gltf.images).toHaveLength(2);
    expect(winter.height).toBeGreaterThan(alive.height * 0.85);
    expect(winter.file).toBe("oak-7-winter-lod0.glb");
    expect(winter.gltf.asset.copyright).toContain("SamG-Coder");
    expect(alive.gltf.asset.copyright).toBeUndefined();
  });

  it("snaps limbs on a dead tree, and burns, shortens and darkens a charred one", async () => {
    const winter = await bake({ condition: "winter" });
    const dead = await bake({ condition: "dead" });
    const charred = await bake({ condition: "charred" });
    expect(dead.entry.triangles).toBeLessThan(winter.entry.triangles * 0.8);
    expect(charred.entry.triangles).toBeLessThan(dead.entry.triangles);
    expect(charred.height).toBeLessThan(dead.height);
    expect(charred.shade).toBeLessThan(winter.shade * 0.8);
    // Living bark is brown; dead wood is grey and lighter, burnt wood is grey and nearly black.
    expect(winter.bark.chroma).toBeGreaterThan(dead.bark.chroma);
    expect(dead.bark.mean).toBeGreaterThan(80);
    expect(charred.bark.mean).toBeLessThan(55);
    expect(new Set([winter.sha, dead.sha, charred.sha]).size).toBe(3);
  });

  it("writes the same bytes twice and a distinct file for each breakage", async () => {
    const options = { condition: "dead", breakage: 0.25 } as const;
    const [first, again] = [await bake(options), await bake(options)];
    expect(first.sha).toBe(again.sha);
    expect(first.file).toBe("oak-7-dead-b0.25-lod0.glb");
    const whole = await bake({ condition: "dead", breakage: 0 });
    const wrecked = await bake({ condition: "dead", breakage: 1 });
    expect(whole.entry.triangles).toBeGreaterThan(first.entry.triangles);
    expect(first.entry.triangles).toBeGreaterThan(wrecked.entry.triangles);
  });

  it("keeps a bare crown's twigs at a distance, because no leaf card covers their loss", async () => {
    const near = await bake({ condition: "winter" });
    const mid = await bake({ condition: "winter", lods: [1] });
    const far = await bake({ condition: "winter", lods: [2] });
    expect(near.entry.triangles).toBeGreaterThan(mid.entry.triangles);
    expect(mid.entry.triangles).toBeGreaterThan(far.entry.triangles);
    const width = (b: typeof near) => b.entry.bounds.max[0] - b.entry.bounds.min[0];
    expect(width(mid)).toBeGreaterThan(width(near) * 0.93);
  });

  it("wears a game's own bark untouched", async () => {
    const out = await makeTempDir("tn-condition-bark-");
    const barkImage = path.join(out, "bark.png");
    await sharp({ create: { width: 8, height: 8, channels: 3, background: "#884422" } })
      .png()
      .toFile(barkImage);
    const charred = await bake({ condition: "charred", barkImage });
    const winter = await bake({ condition: "winter", barkImage });
    expect(charred.shade).toBeGreaterThan(winter.shade * 0.8);
    expect(charred.file).toMatch(/^oak-7-charred-f[0-9a-f]{8}-lod0\.glb$/u);
  });

  it("strips every branched tree in every condition to finite wood that still stands", () => {
    expect(conditionedTrees()).toHaveLength(22);
    for (const id of conditionedTrees())
      for (const condition of ["winter", "dead", "charred"] as const) {
        const tree = conditionedTree(Arbor.PRESETS[id] as IArborPreset, {
          breakage: undefined,
          condition,
          lod: 1,
          seed: 7,
          stockBark: true,
        });
        const arrays = [tree.bark.position, tree.bark.normal, tree.bark.color, tree.bark.wind];
        expect(
          arrays.every((array) => array.every(Number.isFinite)),
          `${id} ${condition}`,
        ).toBe(true);
        expect(tree.leaves.index, `${id} ${condition}`).toHaveLength(0);
        expect(tree.bounds.max[1], `${id} ${condition}`).toBeGreaterThan(1.5);
      }
  });

  it("fails closed on a wrong condition, breakage or plant", async () => {
    const wrong = (options: object) => bake(options as Partial<IBakeVegetationOptions>);
    await expect(wrong({ condition: "snowy" })).rejects.toThrow(/winter, dead, charred/u);
    await expect(wrong({ breakage: 0.5 })).rejects.toThrow(/breakage needs a condition/u);
    for (const breakage of [-0.1, 1.1, Number.NaN, "1"])
      await expect(wrong({ condition: "dead", breakage })).rejects.toThrow(/0 to 1/u);
    for (const preset of ["coconut", "saguaro", "joshua", "bamboo", "bluebell", "log"])
      await expect(wrong({ condition: "dead", preset })).rejects.toThrow(/no branches/u);
    await expect(wrong({ condition: "dead", leafSize: 256 })).rejects.toThrow(/no leaves/u);
  });
});
