import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import {
  type IBakeVegetationOptions,
  bakeVegetation,
  environmentElements,
  vegetationPresets,
} from "../src/index.js";

/** The donor's whole notice, as a GLB that travels without this package must carry it. */
const PROVENANCE = {
  license: "MIT",
  licenseText: readFileSync(new URL("../LICENSES/ProcThreeTree-MIT.txt", import.meta.url), "utf8"),
  revision: "2bb8c3a6348533b3d3d4b739ebeff6338530f264",
  source: "https://github.com/SamG-Coder/ProcThreeTree",
};

const FUNGI = ["flyagaric", "porcini", "chanterelle", "morel", "inkcap", "puffball"];

interface IGltf {
  accessors: { bufferView: number; count: number; componentType: number }[];
  asset: { copyright?: string; extras?: unknown };
  bufferViews: { byteOffset: number }[];
  materials: {
    name: string;
    alphaMode?: string;
    pbrMetallicRoughness: { baseColorFactor: number[] };
  }[];
  meshes: { primitives: { attributes: Record<string, number>; indices: number }[] }[];
}

async function bake(options: Partial<IBakeVegetationOptions>) {
  const out = await makeTempDir("tn-fungi-");
  const [entry] = await bakeVegetation({ preset: "flyagaric", seed: 7, out, ...options });
  if (entry === undefined) throw new Error("no bake");
  const bytes = await readFile(entry.path);
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString("utf8")) as IGltf;
  const bin = bytes.subarray(28 + jsonLength);
  const primitive = gltf.meshes[0]?.primitives[0];
  const read = (index: number, size: number, integer = false) => {
    const accessor = gltf.accessors[index];
    const start = gltf.bufferViews[accessor?.bufferView ?? -1]?.byteOffset ?? -1;
    return Array.from({ length: (accessor?.count ?? 0) * size }, (_, i) =>
      integer ? bin.readUInt32LE(start + i * 4) : bin.readFloatLE(start + i * 4),
    );
  };
  return {
    color: read(primitive?.attributes.COLOR_0 ?? -1, 3),
    entry,
    file: path.basename(entry.path),
    gltf,
    index: read(primitive?.indices ?? -1, 1, true),
    normal: read(primitive?.attributes.NORMAL ?? -1, 3),
    position: read(primitive?.attributes.POSITION ?? -1, 3),
    sha: createHash("sha256").update(bytes).digest("hex"),
  };
}

describe("woodland fungi", () => {
  it("lists six ground species, found by the word mushroom and placed in the forest", () => {
    const listed = vegetationPresets().filter(({ id }) => FUNGI.includes(id));
    expect(listed.map(({ id }) => id)).toEqual(FUNGI);
    expect(listed.every(({ latin }) => latin !== undefined)).toBe(true);
    const found = environmentElements({ biome: "forest", search: "mushroom" });
    expect(found.map(({ id }) => id).sort()).toEqual([...FUNGI].sort());
  });

  it.each(FUNGI)("bakes %s at hand size on the ground with outward faces", async (preset) => {
    const { entry, gltf, index, normal, position } = await bake({ preset });
    expect(gltf.materials.map(({ name }) => name)).toEqual(["fungus"]);
    expect(gltf.materials[0]?.alphaMode).toBeUndefined();
    expect(gltf.materials[0]?.pbrMetallicRoughness.baseColorFactor).toEqual([1, 1, 1, 1]);
    expect(gltf.asset.copyright).toContain("SamG-Coder");
    expect(gltf.asset.extras).toEqual(PROVENANCE);
    expect(entry.bounds.min[1]).toBeCloseTo(0, 5);
    expect(entry.bounds.max[1]).toBeGreaterThan(0.04);
    expect(entry.bounds.max[1]).toBeLessThan(0.3);
    expect(entry.triangles).toBeLessThan(12_000);
    let agree = 0;
    let volume = 0;
    let faces = 0;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (index[i + k] as number) * 3) as [
        number,
        number,
        number,
      ];
      const at = (v: number, k: number) => position[v + k] as number;
      const u = [0, 1, 2].map((k) => at(b, k) - at(a, k)) as [number, number, number];
      const w = [0, 1, 2].map((k) => at(c, k) - at(a, k)) as [number, number, number];
      const face = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ];
      // Normals and winding come from one grid, so the enclosed volume is what shows an inside-out cap.
      volume += face.reduce((sum, v, k) => sum + v * at(a, k), 0) / 6;
      if (Math.hypot(...face) < 1e-12) continue;
      faces++;
      if (face.reduce((sum, v, k) => sum + v * (normal[a + k] as number), 0) > 0) agree++;
    }
    expect(agree / faces).toBeGreaterThan(0.97);
    expect(volume).toBeGreaterThan(0);
  });

  it("repeats its bytes, changes with the seed and thins with each lod", async () => {
    const [first, again, other] = [await bake({}), await bake({}), await bake({ seed: 8 })];
    expect(first.sha).toBe(again.sha);
    expect(first.sha).not.toBe(other.sha);
    const mid = await bake({ lods: [1] });
    const far = await bake({ lods: [2] });
    expect(mid.entry.triangles).toBeLessThan(first.entry.triangles / 2);
    expect(far.entry.triangles).toBeLessThan(mid.entry.triangles / 2);
    // The cluster stands where it stood, or a level change would show as mushrooms jumping.
    for (const k of [0, 1, 2]) {
      const span = (b: typeof first) => (b.entry.bounds.max[k] ?? 0) - (b.entry.bounds.min[k] ?? 0);
      expect(span(far) / span(first)).toBeCloseTo(1, 1);
    }
  });

  it("takes a cluster size and a cap colour, each in its own file", async () => {
    const stock = await bake({});
    const one = await bake({ fungi: { count: 1 } });
    const blue = await bake({ fungi: { capColor: "#2040c0" } });
    expect(one.entry.triangles).toBeLessThan(stock.entry.triangles / 2);
    expect(new Set([stock.file, one.file, blue.file]).size).toBe(3);
    // Red over blue of the whole mesh; the pale flesh and spots keep either from reaching the cap's.
    const warmth = ({ color }: typeof stock) => {
      const sum = (k: number) => color.reduce((all, v, at) => (at % 3 === k ? all + v : all), 0);
      return sum(0) / sum(2);
    };
    expect(warmth(stock)).toBeGreaterThan(1.5);
    expect(warmth(blue)).toBeLessThan(warmth(stock) * 0.6);
  });

  it("fails closed on a wrong option or preset", async () => {
    const wrong = (options: object) => bake(options as Partial<IBakeVegetationOptions>);
    for (const count of [0, 13, 1.5, Number.NaN])
      await expect(wrong({ fungi: { count } })).rejects.toThrow(
        /count must be an integer 1 to 12/u,
      );
    await expect(wrong({ fungi: { capColor: "red" } })).rejects.toThrow(/#rrggbb/u);
    await expect(wrong({ fungi: { caps: 2 } })).rejects.toThrow(/fungi key "caps"/u);
    await expect(wrong({ preset: "oak", fungi: { count: 2 } })).rejects.toThrow(/not a fungus/u);
    await expect(wrong({ preset: "log", fungi: { count: 2 } })).rejects.toThrow(/not a fungus/u);
  });
});
