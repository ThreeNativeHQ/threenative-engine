import { readFile } from "node:fs/promises";
import { Color, Group } from "three";
import { float, mat4, uint, vec4 } from "three/tsl";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { proceduralEnvironmentSource } from "../src/asset-library.js";
import { bakeMeadowPlant, environmentElements } from "../src/index.js";
import {
  buildMeadowPlant,
  growMeadowPlant,
  meadowPlants,
  readMeadowPlant,
} from "../src/meadow-plants.js";
import {
  FOLIAGE_STYLES,
  LEAF_STYLE,
  MEADOW_STYLES,
  STYLE,
  mergeMeadowStyle,
  packFoliageStyle,
  packMeadowStyle,
} from "../src/meadow-style.js";
import { meadowFoliage, meadowGrass } from "../src/meadow.js";

const pack = (style: Parameters<typeof packMeadowStyle>[0]): Float32Array => {
  const out = new Float32Array(STYLE.size * 4);
  packMeadowStyle(style, out);
  return out;
};
const row = (rows: Float32Array, at: number): number[] => [...rows.subarray(at * 4, at * 4 + 4)];

describe("meadow draws", () => {
  it("asks for the depth prepass on near blades only: farther rungs cost more than they save", () => {
    const view = { clip: mat4(), eye: vec4(0), height: float(1), pixels: float(1) };
    const asked = meadowGrass().groups.map(
      (group) => "depthPrepass" in group.material(() => uint(0) as never, view as never),
    );
    expect(asked).toEqual([true, false, false, false]);
  });
});

describe("meadow styles", () => {
  it("packs the reference meadow when nothing is asked", () => {
    const rows = pack({});
    expect(row(rows, STYLE.short).map((v) => +v.toFixed(4))).toEqual([0.128, 0.15, 0.054, 0]);
    expect(row(rows, STYLE.weights)).toEqual([1, 1, 1, 1]);
    expect(row(rows, STYLE.scale)).toEqual([1, 1, 0, 1]);
    expect(row(rows, STYLE.blooms).map((v) => +v.toFixed(4))).toEqual([0.5, 0.8, 0, 1]);
    for (let kind = 0; kind < 8; kind += 1)
      expect(row(rows, STYLE.shapes + kind)).toEqual([1, 1, 1, 1]);
  });

  it("gives every ready style its own finite rows", () => {
    const all = Object.values(MEADOW_STYLES).map((style) => pack(style));
    for (const rows of all) expect(rows.every(Number.isFinite)).toBe(true);
    expect(new Set(all.map((rows) => rows.join())).size).toBe(all.length);
  });

  it("merges a change entry by entry and leaves the rest", () => {
    const style = mergeMeadowStyle(MEADOW_STYLES.wheat, {
      blooms: { cup: { color: "#0000ff" } },
      colors: { dry: "#ffffff" },
      kinds: { foxtail: { height: 2 } },
    });
    expect(style.kinds?.foxtail).toEqual({ amount: 60, height: 2, width: 1.5 });
    expect(style.blooms?.cup).toEqual({ amount: 1, color: "#0000ff" });
    expect(style.colors?.tall).toBe(MEADOW_STYLES.wheat.colors.tall);
    expect(style.colors?.dry).toBe("#ffffff");
  });

  it("names the value that is out of range and keeps the look that was in force", () => {
    const look = meadowGrass({ style: { height: 0.5 } });
    look.set({ flowers: 3 });
    expect(look.style).toMatchObject({ flowers: 3, height: 0.5 });
    expect(() => look.set({ kinds: { rush: { width: -1 } } })).toThrow("kinds.rush.width");
    expect(() => look.set({ variety: 2 })).toThrow("variety must be 0 to 1");
    expect(look.style).toMatchObject({ flowers: 3, height: 0.5 });
    expect(look.style.variety).toBeUndefined();
  });

  it("styles one plant or all of them, and tells the ground shade", () => {
    const model = buildMeadowPlant("low-bramble");
    const look = meadowFoliage({ plants: [model, { model, style: FOLIAGE_STYLES.autumn }] });
    expect(look.prototypes[0]).toBe(look.prototypes[1]);
    look.set({ cover: 0.5 }, 0);
    expect(look.styles.map(({ cover }) => cover)).toEqual([0.5, 0.8]);
    expect(look.version).toBe(1);
    expect(() => look.set({ cover: 2 })).toThrow("cover must be 0 to 1");
    expect(look.styles.map(({ cover }) => cover)).toEqual([0.5, 0.8]);
    expect(() => look.set({}, 7)).toThrow("no plant 7");
    const rows = new Float32Array(LEAF_STYLE.size * 8);
    packFoliageStyle({ bark: "#ffffff", cover: 0.25 }, rows, 1);
    expect(row(rows, LEAF_STYLE.size + LEAF_STYLE.bark)).toEqual([1, 1, 1, 0.25]);
    expect(row(rows, LEAF_STYLE.bark)).toEqual([0, 0, 0, 0]);
  });
});

describe("Meadow Kit", () => {
  it("lists five plants with their controls in the Asset Library", async () => {
    const root = await makeTempDir("tn-meadow-catalog-");
    const ids = meadowPlants.map(({ id }) => `meadow-${id}`);
    expect(environmentElements({ kind: "meadow" }).map(({ id }) => id)).toEqual(ids);
    const catalog = (await proceduralEnvironmentSource({ root }).catalog()) as {
      elements: { id: string; kind: string }[];
    };
    expect(catalog.elements.filter(({ kind }) => kind === "meadow").map(({ id }) => id)).toEqual(
      ids,
    );
  });

  it("grows the same plant from the same seed and another from another", () => {
    const one = growMeadowPlant("broadleaf-shrub", 1);
    expect(growMeadowPlant("broadleaf-shrub", 1)).toEqual(one);
    expect(growMeadowPlant("broadleaf-shrub", 2).leaves[0]).not.toEqual(one.leaves[0]);
    expect(() => growMeadowPlant("cactus")).toThrow('No meadow plant "cactus"');
  });

  it("reads the leaves back out of the model where they grew", () => {
    const shape = growMeadowPlant("low-bramble");
    const read = readMeadowPlant(buildMeadowPlant("low-bramble"));
    expect(read.leaves.length / 4).toBe(shape.leaves.length);
    expect(read.stems.length / 8).toBe(shape.stems.length);
    shape.leaves.slice(0, 200).forEach((leaf, at) => {
      leaf.at.forEach((value, axis) => expect(read.leaves[at * 4 + axis]).toBeCloseTo(value, 3));
      expect(read.leaves[at * 4 + 3]).toBeCloseTo(leaf.size, 3);
    });
    shape.stems.slice(0, 200).forEach((piece, at) => {
      piece.forEach((value, word) => expect(read.stems[at * 8 + word]).toBeCloseTo(value, 3));
    });
    expect(() => readMeadowPlant(new Group())).toThrow("not a bakeMeadowPlant GLB");
  });

  it("bakes two material slots, separate files a variant, and holds a finish off the shape", async () => {
    const out = await makeTempDir("tn-meadow-bake-");
    const bake = async (extra: object) => {
      const [made] = await bakeMeadowPlant({ module: "meadow-low-bramble", out, ...extra });
      if (!made) throw new Error("no bake");
      const bytes = await readFile(made.path);
      const doc = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString());
      return { doc, made };
    };
    const stock = await bake({});
    const painted = await bake({ materials: { leaf: { color: "#c05020" } } });
    const thin = await bake({ fullness: 0.5 });
    const bare = await bake({ bare: true });
    expect(new Set([stock, painted, thin, bare].map(({ made }) => made.path)).size).toBe(4);
    expect(stock.doc.materials.map(({ name }: { name: string }) => name).sort()).toEqual([
      "bark",
      "leaf",
    ]);
    // The pivot is the root collar; the lowest shoots of a bramble dip into the grass.
    expect(stock.made.bounds.min[1]).toBeGreaterThan(-0.3);
    expect(painted.made.bounds).toEqual(stock.made.bounds);
    const leaf = painted.doc.materials.find(({ name }: { name: string }) => name === "leaf");
    const wanted = new Color("#c05020").toArray();
    leaf.pbrMetallicRoughness.baseColorFactor
      .slice(0, 3)
      .forEach((value: number, at: number) => expect(value).toBeCloseTo(wanted[at] as number, 3));
    expect(bare.doc.meshes).toHaveLength(1);
    await expect(bake({ fullness: 0 })).rejects.toThrow("fullness must be between");
  });
});
