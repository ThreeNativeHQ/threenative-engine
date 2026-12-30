import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { proceduralEnvironmentSource } from "../src/asset-library.js";
import { type IGroundMaps, REPEAT_MARGIN, evenGround, repeatGround } from "../src/ground-repeat.js";
import { GROUND_SCAN, compileGround } from "../src/ground-shader.js";
import { GROUNDS_REVISION, groundBiomes, groundModules } from "../src/ground.js";
import {
  type IBakeGroundOptions,
  bakeGround,
  bakeGroundTexture,
  environmentBiomes,
  environmentElements,
} from "../src/index.js";
import { HASH_GLSL, hash4, readRecipe } from "../vendor/groundsjs/bake-api.js";

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const small = { resolution: 128, size: [1, 1] } as const;

async function bake(options: Omit<IBakeGroundOptions, "out">) {
  const out = await makeTempDir("tn-ground-");
  const entries = await bakeGround({ ...options, out });
  const read = async (index = 0) => {
    const file = entries[index]?.path ?? "";
    const bytes = await readFile(file);
    const root = (await io.readBinary(new Uint8Array(bytes))).getRoot();
    const mesh = (name: string) =>
      root
        .listNodes()
        .find((node) => node.getName() === name)
        ?.getMesh();
    const material = (slot: string) => {
      const primitive = mesh(slot)?.listPrimitives()[0];
      const found = primitive?.getMaterial();
      if (!primitive || !found) throw new Error(`no ${slot} in ${file}`);
      return found;
    };
    const image = async (kind: "color" | "normal" | "surface") => {
      const ground = material("ground");
      const texture = {
        color: ground.getBaseColorTexture(),
        normal: ground.getNormalTexture(),
        surface: ground.getMetallicRoughnessTexture(),
      }[kind];
      const pixels = await sharp(Buffer.from(texture?.getImage() ?? []))
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      return { data: pixels.data, height: pixels.info.height, width: pixels.info.width };
    };
    return { bytes, file, image, material, mesh, root };
  };
  return { entries, read };
}

const mean = (data: Buffer, channel: number) => {
  let sum = 0;
  for (let i = channel; i < data.length; i += 3) sum += data[i] as number;
  return sum / (data.length / 3);
};
const difference = (a: Buffer, b: Buffer) =>
  a.reduce((sum, v, i) => sum + Math.abs(v - (b[i] as number)), 0) / a.length;

afterEach(() => vi.unstubAllGlobals());

describe("the shader compiler", () => {
  it("runs the donor's integer hash exactly as its own JavaScript does", () => {
    const recipe = readRecipe(
      `${HASH_GLSL}\nvoid main(){ value = hash4(ivec2(int(at.x), int(at.y)), 22u); }`,
      {},
    );
    const program = compileGround(
      recipe,
      (recipe.functions.get("main") as { body: readonly { op: string }[] }).body,
      [
        { name: "at", type: "vec2" },
        { name: "value", type: "vec4" },
      ],
      [{ name: "value", type: "vec4" }],
      new Map(),
      {},
      1,
    );
    const out = new Float64Array(5);
    for (const [x, y] of [
      [0, 0],
      [-3, 7],
      [-40, -9],
      [812, -77],
    ] as const) {
      program.run(Float64Array.of(x, y, 0, 0, 0, 0), out);
      expect([...out.subarray(0, 4)]).toEqual(hash4(x, y, 22));
    }
  });

  it("reads texture2D at the mip its texel spans, so fine grain does not alias", () => {
    const recipe = readRecipe(
      "uniform sampler2D grain;\nvoid main(){ value = texture2D(grain, at).r; }",
      {},
    );
    const fill = (width: number, value: (x: number) => number) => ({
      data: Float32Array.from({ length: width * width * 4 }, (_, i) =>
        value(Math.floor(i / 4) % width),
      ),
      height: width,
      width,
    });
    const program = compileGround(
      recipe,
      (recipe.functions.get("main") as { body: readonly { op: string }[] }).body,
      [
        { name: "at", type: "vec2" },
        { name: "value", type: "float" },
      ],
      [{ name: "value", type: "float" }],
      new Map(),
      { grain: { levels: [fill(4, (x) => x % 2), fill(2, () => 0.5)], repeat: true } },
      8,
    );
    const out = new Float64Array(1);
    const row = [0, 1, 2, 3].map((column) => {
      program.at(GROUND_SCAN, column, 0, 1, 1);
      // Two texels of the 4 px grain for each texel baked.
      program.run(Float64Array.of(column / 2 + 0.125, 0.125, 0), out);
      return out[0];
    });
    expect(row.slice(1)).toEqual([0.5, 0.5, 0.5]);
  });
});

describe("the ground catalog", () => {
  it("lists every donor surface, preset and stone field, found by kind, biome and words", () => {
    const modules = groundModules();
    const count = (type: string) => modules.filter((entry) => entry.type === type).length;
    expect([count("surface"), count("preset"), count("stones")]).toEqual([58, 14, 8]);
    const elements = environmentElements({ kind: "ground" });
    expect(elements).toHaveLength(80);
    expect(new Set(elements.map(({ id }) => id)).size).toBe(80);
    const ids = new Set(modules.map(({ id }) => id));
    expect(Object.keys(groundBiomes).filter((id) => !ids.has(id))).toEqual([]);
    const biomes = new Set(environmentBiomes().map(({ id }) => id));
    expect(
      Object.values(groundBiomes)
        .flat()
        .filter((id) => !biomes.has(id)),
    ).toEqual([]);
    expect(environmentElements({ biome: "volcano", kind: "ground" }).map(({ id }) => id)).toContain(
      "ground-lava-rafts",
    );
    expect(environmentElements({ search: "cobble ground" })[0]?.bake).toBe(
      'bakeGround({ ground: "cobbles", seed: 1, out: "assets/ground" })',
    );
  });
});

describe("bakeGround writes a standard PBR tile", () => {
  it("writes the same bytes twice, with three maps, metres and the donor's credit", async () => {
    const [first, again] = await Promise.all([
      bake({ ground: "cobbles", ...small, size: [2, 1] }),
      bake({ ground: "ground-cobbles", ...small, size: [2, 1] }),
    ]);
    const tile = await first.read();
    expect(tile.bytes.equals((await again.read()).bytes)).toBe(true);
    const [entry] = first.entries;
    expect(entry).toMatchObject({ lod: 0, materialSlots: ["ground"] });
    expect(entry?.bounds.min[0]).toBeCloseTo(-1);
    expect(entry?.bounds.max[2]).toBeCloseTo(0.5);
    for (const kind of ["color", "normal", "surface"] as const)
      expect(await tile.image(kind)).toMatchObject({ height: 64, width: 128 });
    const normal = await tile.image("normal");
    expect(mean(normal.data, 2)).toBeGreaterThan(200);
    expect(mean(normal.data, 0)).toBeCloseTo(127.5, -1);
    const extras = JSON.stringify(tile.root.listNodes().map((node) => node.getExtras()));
    expect(extras).toContain(GROUNDS_REVISION);
    expect(extras).toContain("GroundsJS by Max Liebscher, Apache-2.0");
  });

  it("continues the pattern across tiles one size apart", async () => {
    const [left, right] = await Promise.all([
      bake({ ground: "slabs", ...small, offset: [0, 0] }),
      bake({ ground: "slabs", ...small, offset: [1, 0] }),
    ]);
    const [a, b] = await Promise.all([left.read(), right.read()]);
    const [one, two] = [await a.image("color"), await b.image("color")];
    const column = ({ data, height, width }: typeof one, x: number) =>
      Buffer.from(
        Array.from(
          { length: height * 3 },
          (_, i) => data[(Math.floor(i / 3) * width + x) * 3 + (i % 3)] as number,
        ),
      );
    const seam = difference(column(one, one.width - 1), column(two, 0));
    const step = difference(column(one, 60), column(one, 61));
    expect(seam).toBeLessThan(step * 2 + 4);
    expect(difference(one.data, two.data)).toBeGreaterThan(2);
  });

  it("carries laid stones as meshes near and as texture far, all inside the tile", async () => {
    const stones = await bake({ ground: "stones-river", lods: [0, 1, 2], resolution: 256 });
    expect(stones.entries.map(({ materialSlots }) => materialSlots?.includes("stones"))).toEqual([
      true,
      false,
      false,
    ]);
    for (const { bounds } of stones.entries) {
      // A slot the donor reserved but never filled once stood here as a stone one metre high.
      expect(bounds.max[1]).toBeLessThan(0.2);
      expect(Math.max(...bounds.max, ...bounds.min.map(Math.abs))).toBeLessThan(2.2);
    }
    const triangles = stones.entries.map((entry) => entry.triangles);
    expect(triangles[1]).toBeLessThan((triangles[0] ?? 0) / 4);
    expect(triangles[2]).toBeLessThan(triangles[1] ?? 0);
    const [near, far] = [await stones.read(0), await stones.read(1)];
    expect(near.mesh("stones")?.listPrimitives()[0]?.getAttribute("TEXCOORD_0")).toBeTruthy();
    const [n, f] = [await near.image("color"), await far.image("color")];
    expect(Math.abs(mean(n.data, 0) - mean(f.data, 0))).toBeLessThan(12);
  });

  it("keeps the two-sided leaves that lie on laid stones", async () => {
    const lane = await bake({
      dressing: 0.3,
      ground: "stones-lanes",
      lods: [0, 1],
      resolution: 128,
    });
    expect(lane.entries[0]?.materialSlots).toEqual(["fragments", "ground", "litter", "stones"]);
    expect(lane.entries[1]?.materialSlots).toEqual(["fragments", "ground", "litter"]);
    expect((await lane.read()).material("litter").getDoubleSided()).toBe(true);
  });

  it("holds the triangle limit for rubble that the donor merges into one mesh", async () => {
    const road = await bake({ ground: "broken-asphalt", lods: [0, 1, 2], resolution: 128 });
    const loose = road.entries.map(
      ({ triangles }, lod) => triangles - ([32768, 4608, 512][lod] ?? 0),
    );
    expect(loose[0]).toBeGreaterThan(40_000);
    expect(loose[0]).toBeLessThanOrEqual(60_000);
    expect(loose[1]).toBeGreaterThan(1_000);
    expect(loose[1]).toBeLessThanOrEqual(18_000);
    expect(loose[2]).toBe(0);
  });

  it("lays a chosen litter bed in place of the forest's own leaves", async () => {
    const options = { dressing: 1, litter: "verge", resolution: 128, size: [2, 2] } as const;
    const bed = await bake({ ...options, ground: "forest-floor" });
    const bare = await bake({ ...options, ground: "forest-floor", weather: { litter: 0 } });
    expect(bed.entries[0]?.triangles).toBe(bare.entries[0]?.triangles);
  });

  it("keeps a preset's own leaves under a chosen bed", async () => {
    const options = { dressing: 1, litter: "verge", resolution: 128, size: [2, 2] } as const;
    const bed = await bake({ ...options, ground: "garden-path" });
    const bare = await bake({ ...options, ground: "garden-path", weather: { litter: 0 } });
    expect(bed.entries[0]?.triangles).toBeGreaterThan(bare.entries[0]?.triangles as number);
  });

  it("gives every slot one mesh, and keeps the large pieces at the middle level", async () => {
    const tile = await bake({ ground: "slate-scree", lods: [1], resolution: 512, size: [2, 2] });
    expect(tile.entries[0]?.materialSlots).toEqual(["fragments", "ground", "stones"]);
    const clay = await (await bake({ ...small, ground: "washed-silt" })).read();
    const names = clay.root.listNodes().flatMap((node) => (node.getMesh() ? [node.getName()] : []));
    expect(new Set(names).size).toBe(names.length);
  });

  /** Bakes dug soil: the height of each grid node, and how far the middle clod corner is above it. */
  const dig = async (options: Partial<IBakeGroundOptions> = {}) => {
    const tile = await (await bake({ ...small, ...options, ground: "tilth" })).read();
    const at = (slot: string) => tile.mesh(slot)?.listPrimitives()[0]?.getAttribute("POSITION");
    const [ground, stones] = [at("ground"), at("stones")];
    const heights = Array.from(
      { length: ground?.getCount() ?? 0 },
      (_, i) => ground?.getElement(i, [0, 0, 0])[1] ?? 0,
    );
    const cells = Math.sqrt(heights.length) - 1;
    const gaps = Array.from({ length: stones?.getCount() ?? 0 }, (_, i) => {
      const [x = 0, y = 0, z = 0] = stones?.getElement(i, [0, 0, 0]) ?? [];
      const [column, row] = [x, z].map((v) =>
        Math.min(cells, Math.max(0, Math.round((v / small.size[0] + 0.5) * cells))),
      ) as [number, number];
      return y - (heights[row * (cells + 1) + column] as number);
    }).sort((a, b) => a - b);
    expect(gaps.length).toBeGreaterThan(1000);
    return { gap: gaps[Math.floor(gaps.length / 2)] as number, heights };
  };
  /** How much of the bare soil's relief a tile keeps: the slope of its heights over the bare ones. */
  const kept = (bare: readonly number[], heights: readonly number[]) => {
    const middle = bare.reduce((sum, v) => sum + v, 0) / bare.length;
    const spread = bare.reduce((sum, v) => sum + (v - middle) ** 2, 0);
    return bare.reduce((sum, v, i) => sum + (v - middle) * (heights[i] as number), 0) / spread;
  };
  const expectClodsOnGround = ({ gap }: { gap: number }) => {
    expect(gap).toBeLessThan(0.008);
    expect(gap).toBeGreaterThan(-0.008);
  };

  it("lays the pieces of dug soil on its lowered ground", async () => {
    expectClodsOnGround(await dig());
  });

  it.each(["moss", "mud", "sand", "snow", "soil"] as const)(
    "flattens dug soil in step with the %s that covers it",
    async (cover) => {
      const { heights } = await dig();
      const none = await dig({ weather: { [cover]: 0 } });
      const trace = await dig({ weather: { [cover]: 0.05 } });
      const half = await dig({ weather: { [cover]: 0.5 } });
      const full = await dig({ weather: { [cover]: 1 } });
      expect(none.heights).toEqual(heights);
      expect(kept(heights, trace.heights)).toBeGreaterThan(0.9);
      expect(kept(heights, half.heights)).toBeLessThan(0.9);
      expect(kept(heights, half.heights)).toBeGreaterThan(kept(heights, full.heights) + 0.1);
      expect(kept(heights, full.heights)).toBeLessThan(0.65);
      for (const tile of [none, trace, half, full]) expectClodsOnGround(tile);
    },
  );

  it("flattens dug soil by its deepest cover, and not at all under frost", async () => {
    const { heights } = await dig();
    const sand = await dig({ weather: { sand: 0.5 } });
    const mixed = await dig({ weather: { moss: 0.25, sand: 0.5 } });
    const buried = await dig({ weather: { moss: 0.5, snow: 1 } });
    const frost = await dig({ weather: { frost: 0.5 } });
    expect(kept(heights, mixed.heights)).toBeCloseTo(kept(heights, sand.heights), 1);
    expect(kept(heights, buried.heights)).toBeLessThan(0.65);
    expect(kept(heights, frost.heights)).toBeGreaterThan(0.9);
    for (const tile of [mixed, buried, frost]) expectClodsOnGround(tile);
  });

  it("does not draw a kept piece twice when it thins the others", async () => {
    const options = { ground: "slate-scree", resolution: 512, size: [2, 2] } as const;
    const all = await (await bake({ ...options, dressing: 1 })).read();
    const most = await (await bake({ ...options, dressing: 0.95 })).read();
    const [a, b] = await Promise.all([all.image("normal"), most.image("normal")]);
    let changed = 0;
    for (let i = 0; i < a.data.length; i += 3)
      if (difference(a.data.subarray(i, i + 3), b.data.subarray(i, i + 3)) > 8) changed++;
    // The few crumbs left out are under 1 percent. Drawing the kept stones again changes 21 percent.
    expect(changed / (a.width * a.height)).toBeLessThan(0.03);
  });

  it("holds a tile's edge, so a piece that leans over it does not show the far side", async () => {
    const tile = await (await bake({ ...small, ground: "slate-scree" })).read();
    const wrap = tile.material("fragments").getBaseColorTextureInfo();
    expect([wrap?.getWrapS(), wrap?.getWrapT()]).toEqual([33071, 33071]);
  });

  it("raises the clods of dug soil in the mesh, not only in the texture", async () => {
    const tile = await (await bake({ ground: "tilth", resolution: 128, size: [2, 2] })).read();
    const at = tile.mesh("ground")?.listPrimitives()[0]?.getAttribute("POSITION");
    // Two neighbours along a row are 16 mm apart. The donor's own mesh rolls by under 2 mm there.
    const height = (i: number) => at?.getElement(i, [0, 0, 0])[1] ?? 0;
    const steps = Array.from({ length: 128 }, (_, i) => Math.abs(height(i + 1) - height(i)));
    expect(Math.max(...steps)).toBeGreaterThan(0.005);
  });

  it("lets a large piece wear the tile's texture, because it has too few corners for its grain", async () => {
    const tile = await (
      await bake({ ground: "slate-scree", resolution: 1024, size: [1, 1] })
    ).read();
    const slate = tile.mesh("fragments")?.listPrimitives()[0];
    expect(slate?.getMaterial()?.getBaseColorTexture()).toBe(
      tile.material("ground").getBaseColorTexture(),
    );
    expect(slate?.getAttribute("TEXCOORD_0")).toBeTruthy();
  });

  it("draws every fallen leaf into the ground, so a far level without loose leaves keeps them", async () => {
    // The strongest orange in the ground's own texture. Slabs are grey.
    const orange = async (options: Partial<IBakeGroundOptions>) => {
      const tile = await bake({
        ground: "slabs",
        lods: [2],
        resolution: 1024,
        size: [2, 2],
        ...options,
      });
      expect(tile.entries[0]?.materialSlots).toEqual(["ground"]);
      const { data } = await (await tile.read()).image("color");
      let most = 0;
      for (let i = 0; i < data.length; i += 3)
        most = Math.max(most, (data[i] as number) - (data[i + 2] as number));
      return most;
    };
    expect(await orange({})).toBeLessThan(60);
    expect(await orange({ litter: "autumn" })).toBeGreaterThan(110);
  });

  it("bakes a detail level the same in any order", async () => {
    const options = { ground: "forest-floor", resolution: 128, size: [2, 2] } as const;
    const alone = await bake({ ...options, lods: [0] });
    const after = await bake({ ...options, lods: [1, 0] });
    expect(after.entries.find(({ lod }) => lod === 0)?.triangles).toBe(alone.entries[0]?.triangles);
  });

  it.each([
    ["forest-floor", { wear: 1 }],
    ["forest-floor", { seed: 7 }],
    ["wild-cobbles", { wear: 0 }],
    ["road-slabs", { seed: 7 }],
    ["cobbles", { wetness: 1 }],
  ])("%s changes with %o", async (ground, change) => {
    const options = { ground, lods: [1], resolution: 128, size: [1.5, 1.5] } as const;
    const [plain, changed] = [await bake(options), await bake({ ...options, ...change })];
    // The binary chunk alone: the names in the JSON always differ.
    const content = async (tile: typeof plain) => {
      const { bytes } = await tile.read();
      return createHash("sha256")
        .update(bytes.subarray(20 + bytes.readUInt32LE(12)))
        .digest("hex");
    };
    expect(await content(changed)).not.toBe(await content(plain));
  });

  it.each([
    ["terrazzo", { wear: 1 }, "no worn state"],
    ["terrazzo", { wear: 1, weather: {} }, "no worn state"],
    ["gravel", { wetness: 1 }, "own wetness"],
    ["rainy-cobbles", { wetness: 1 }, "own wetness"],
  ])("%s rejects %o, which it cannot show", async (ground, change, message) => {
    await expect(bakeGround({ ground, out: "unused", ...change })).rejects.toThrow(message);
  });

  it("gives each blade a back face, so a one-sided material shows no dark half", async () => {
    const lawn = await bake({
      ground: "garden-path",
      resolution: 128,
      size: [2, 2],
      dressing: 0.1,
    });
    const grass = (await lawn.read()).mesh("grass")?.listPrimitives()[0];
    const index = grass?.getIndices()?.getArray() ?? [];
    expect(index.length).toBeGreaterThan(60);
    for (let i = 0; i < 60; i += 6)
      expect([index[i + 3], index[i + 5], index[i + 4]]).toEqual([
        index[i],
        index[i + 1],
        index[i + 2],
      ]);
  });
});

describe("ground controls change the result", () => {
  it("answers every condition, pattern and dressing option with another file and look", async () => {
    const base = { ground: "rammed-earth", ...small, size: [2, 2] } as const;
    const cases = {
      angle: { angle: 30 },
      growth: { growth: "rust" },
      litter: { litter: "autumn", dressing: 0.05 },
      scale: { scale: 2 },
      snow: { weather: { snow: 1 } },
      wear: { wear: 1 },
      wetness: { wetness: 1 },
    } as const;
    const [plain, ...others] = await Promise.all(
      [{}, ...Object.values(cases)].map((extra) => bake({ ...base, ...extra })),
    );
    const names = [plain, ...others].map((made) => path.basename(made?.entries[0]?.path ?? ""));
    expect(names[0]).toMatch(/^ground-rammed-earth-1-[0-9a-f]{8}-lod0\.glb$/u);
    expect(new Set(names).size).toBe(names.length);
    const dry = await (plain as NonNullable<typeof plain>).read();
    const [color, surface] = [await dry.image("color"), await dry.image("surface")];
    const by = Object.fromEntries(
      await Promise.all(
        Object.keys(cases).map(async (name, i) => {
          const tile = await (others[i] as NonNullable<typeof plain>).read();
          return [
            name,
            { ...tile, color: await tile.image("color"), surface: await tile.image("surface") },
          ] as const;
        }),
      ),
    );
    for (const [name, tile] of Object.entries(by))
      if (name !== "litter")
        expect(difference(color.data, tile.color.data), name).toBeGreaterThan(1);
    expect(mean(by.wetness?.surface.data ?? color.data, 1)).toBeLessThan(
      mean(surface.data, 1) - 20,
    );
    expect(mean(by.snow?.color.data ?? color.data, 2)).toBeGreaterThan(mean(color.data, 2) + 20);
    expect(others[2]?.entries[0]?.materialSlots).toContain("litter");
  });

  it("moves growth with the seed", async () => {
    const wet = {
      ground: "asphalt",
      ...small,
      size: [2, 2],
      growth: "gold",
      weather: { moss: 0.8 },
    } as const;
    const [one, two] = await Promise.all([bake({ ...wet, seed: 1 }), bake({ ...wet, seed: 2 })]);
    const [a, b] = [
      await (await one.read()).image("color"),
      await (await two.read()).image("color"),
    ];
    expect(difference(a.data, b.data)).toBeGreaterThan(0.5);
  });

  it("applies material overrides after export, on the levels that have the slot", async () => {
    const map = await sharp({ create: { background: "#3366cc", channels: 3, height: 8, width: 8 } })
      .png()
      .toBuffer();
    const made = await bake({
      dressing: 0.05,
      ground: "tractor-track",
      lods: [0, 2],
      materials: { ground: { map, roughness: 0.4 }, stones: { color: "#ff0000" } },
      resolution: 128,
      size: [1.5, 1.5],
    });
    const [near, far] = [await made.read(0), await made.read(1)];
    expect(near.material("stones").getBaseColorFactor().slice(0, 3)).toEqual([1, 0, 0]);
    expect(near.material("ground").getRoughnessFactor()).toBeCloseTo(0.4);
    expect((await far.image("color")).data.subarray(0, 3)[2]).toBeGreaterThan(150);
    expect(far.mesh("stones")).toBeUndefined();
    expect(made.entries[0]?.path.replace("-lod0", "")).toBe(
      made.entries[1]?.path.replace("-lod2", ""),
    );
    await expect(
      bake({ ground: "cobbles", ...small, materials: { grass: { color: "#ff0000" } } }),
    ).rejects.toThrow(/no material slot "grass". Choose ground/u);
  });
});

describe("bakeGround fails closed", () => {
  it.each([
    [{ ground: "cobles" }, /unknown ground "cobles". Closest: .*cobbles/u],
    [{ ground: "cobbles", size: [0, 4] }, /size must be 0.5 to 12/u],
    [{ ground: "cobbles", size: 4 as never }, /size must be \[x, z\]/u],
    [{ ground: "cobbles", resolution: 4096 }, /resolution must be 128 to 2048/u],
    [{ ground: "cobbles", wetness: Number.NaN }, /wetness must be 0 to 1/u],
    [{ ground: "cobbles", weather: { fog: 1 } as never }, /unknown weather "fog"/u],
    [{ ground: "cobbles", growth: "ferns" as never }, /unknown growth "ferns"/u],
    [{ ground: "cobbles", litter: "toString" as never }, /unknown litter/u],
    [{ ground: "garden-path", scale: 2 }, /its own layout/u],
    [{ ground: "stones-fan", offset: [4, 0] }, /do not apply/u],
    [{ ground: "cobbles", lods: [3] }, /lods must be/u],
    [{ ground: "cobbles", seed: 0.5 }, /seed must be an integer/u],
  ] as [Omit<IBakeGroundOptions, "out">, RegExp][])("rejects %j", async (options, message) => {
    const out = await makeTempDir("tn-ground-bad-");
    await expect(bakeGround({ ...options, out })).rejects.toThrow(message);
    expect(await readdir(out)).toEqual([]);
  });

  it("refuses a donor map whose bytes are not the pinned ones", async () => {
    vi.resetModules();
    vi.stubGlobal("fetch", async () => new Response("not the map"));
    const fresh = await import("../src/index.js");
    const out = await makeTempDir("tn-ground-map-");
    await expect(fresh.bakeGround({ ground: "gravel", ...small, out })).rejects.toThrow(
      /checksum/u,
    );
  });
});

describe("grounds in the Asset Library", () => {
  it("offers grouped controls and records the exact call", async () => {
    const root = await makeTempDir("tn-ground-library-");
    const source = proceduralEnvironmentSource({ cache: path.join(root, "bakes"), root });
    const catalog = (await source.catalog()) as {
      controls: Record<string, { group?: string; key: string; only?: string[] }[]>;
      elements: { id: string; kind: string; settingTags: string[] }[];
      kinds: Record<string, unknown>;
    };
    expect(catalog.kinds.ground).toEqual({ lod: true, name: "Grounds and Floors" });
    expect(catalog.elements.filter(({ kind }) => kind === "ground")).toHaveLength(80);
    expect(catalog.elements.find(({ id }) => id === "ground-tread-plate")?.settingTags).toEqual([
      "industrial",
    ]);
    const controls = catalog.controls.ground ?? [];
    expect([...new Set(controls.map(({ group }) => group))]).toEqual([
      "Tile",
      "Pattern",
      "Condition",
      "Weather",
      "Dressing",
      "Materials",
    ]);
    expect(controls.find(({ key }) => key === "scale")?.only).not.toContain("ground-garden-path");
    let body = "";
    const res = {
      end: (data: string) => {
        body = data;
      },
      setHeader() {},
    } as unknown as ServerResponse;
    const url = new URL(
      "http://localhost/api/procedural/bake?kind=ground&id=ground-cobbles&seed=2&lod=1&width=1&depth=1" +
        "&resolution=256&moss=0.5&growth=none&bed=needles&dressing=0&groundTint=%23ff8800",
    );
    await source.handle("bake", url, {} as IncomingMessage, res);
    const made = JSON.parse(body) as { call: string; materialSlots: string[]; path: string };
    expect(made.call).toBe(
      'await bakeGround({"ground":"cobbles","seed":2,"lods":[1],"out":"assets/ground","size":[1,1],' +
        '"resolution":256,"weather":{"moss":0.5},"litter":"needles","dressing":0,"materials":{"ground":{"color":"#ff8800"}}});',
    );
    expect(made.materialSlots).toContain("ground");
    expect(made.path).toMatch(/-lod1\.glb$/u);
  });
});

describe("GroundsJS provenance", () => {
  it("keeps the vendored source unmodified, with its headers, license and notice", async () => {
    const root = path.join(import.meta.dirname, "..");
    const source = path.join(root, "vendor/groundsjs/src");
    const files = (await readdir(source, { recursive: true }))
      .filter((file) => file.endsWith(".js"))
      .sort();
    expect(files).toHaveLength(87);
    const digest = createHash("sha256");
    for (const file of files) {
      const text = await readFile(path.join(source, file), "utf8");
      expect(text.slice(0, 200), file).toContain("SPDX-License-Identifier: Apache-2.0");
      digest.update(`${file.split(path.sep).join("/")}\n${text}`);
    }
    expect(digest.digest("hex")).toBe(
      "70c697717bed30585bd29513643e1db80fd6a9769b90cb584688fb4ea31a3541",
    );
    const read = (file: string) => readFile(path.join(root, file), "utf8");
    expect(await read("LICENSES/GroundsJS-Apache-2.0.txt")).toBe(
      await read("vendor/groundsjs/LICENSE"),
    );
    const record = await read("LICENSES/groundsjs.md");
    expect(record).toContain(GROUNDS_REVISION);
    expect(record).toContain("Copyright 2026 Max Liebscher");
  });
});

describe("bakeGroundTexture repeats without a seam", () => {
  /** Mean step between two columns or rows of an image, as a share of the mean step inside it. */
  const seam = (data: Buffer, width: number, height: number, down: boolean) => {
    const [lines, length] = down ? [width, height] : [height, width];
    const at = (line: number, i: number, c: number) =>
      data[(down ? i * width + line : line * width + i) * 3 + c] as number;
    const steps = Array.from({ length }, (_, i) => {
      let sum = 0;
      for (let line = 0; line < lines; line++)
        for (let c = 0; c < 3; c++) sum += Math.abs(at(line, i, c) - at(line, (i + 1) % length, c));
      return sum;
    });
    const inside = steps.slice(0, -1).reduce((sum, v) => sum + v, 0) / (length - 1);
    return (steps[length - 1] as number) / inside;
  };
  const read = async (file: string) => {
    const { data, info } = await sharp(file)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { data, height: info.height, width: info.width };
  };
  const stripes = (width: number, height: number, every: number): IGroundMaps => {
    const color = Buffer.alloc(width * height * 3);
    for (let i = 0; i < width * height; i++)
      color.fill((i % width) % every < 4 ? 20 : 200, i * 3, i * 3 + 3);
    return { color, height, normal: Buffer.alloc(color.length, 128), surface: color, width };
  };

  it.each(["cobbles", "forest-floor", "tilth"])(
    "joins %s to itself on all four edges",
    async (ground) => {
      const out = await makeTempDir("tn-ground-repeat-");
      const made = await bakeGroundTexture({ ground, out, resolution: 256, size: [2, 2] });
      for (const file of [made.color, made.normal]) {
        const { data, height, width } = await read(file);
        expect([width, height]).toEqual([256, 256]);
        expect(seam(data, width, height, false)).toBeLessThan(1.5);
        expect(seam(data, width, height, true)).toBeLessThan(1.5);
      }
      for (const metres of made.size) {
        expect(metres).toBeGreaterThanOrEqual(1.79);
        expect(metres).toBeLessThanOrEqual(2.21);
      }
    },
  );

  it("needs the cut: a plain tile of the same ground shows its edge", async () => {
    const tile = await (await bake({ ground: "cobbles", resolution: 256, size: [2, 2] })).read();
    const { data, height, width } = await tile.image("color");
    expect(seam(data, width, height, false)).toBeGreaterThan(1.5);
  });

  it("snaps the repeat to a whole number of slabs", () => {
    const { size } = repeatGround(stripes(270, 270, 37), [200, 200], 200);
    // 185 is five slabs. 200 would cut one.
    expect(size[0]).toBeCloseTo(185, 0);
    expect(REPEAT_MARGIN * 200).toBe(270);
  });

  it("fades wide patches and keeps the grain", () => {
    const maps = stripes(128, 128, 8);
    for (let y = 0; y < 128; y++)
      for (let x = 0; x < 64; x++)
        for (let c = 0; c < 3; c++) {
          const at = (y * 128 + x) * 3 + c;
          maps.color[at] = (maps.color[at] as number) * 0.6;
        }
    const halves = ({ color }: IGroundMaps) => {
      const sums = [0, 0];
      color.forEach((v, i) => {
        const half = Math.floor(i / 3) % 128 < 64 ? 0 : 1;
        sums[half] = (sums[half] as number) + v / (color.length / 2);
      });
      return Math.abs((sums[0] as number) - (sums[1] as number));
    };
    const step = ({ color }: IGroundMaps) =>
      Math.abs((color[96 * 3] as number) - (color[101 * 3] as number));
    const flat = evenGround(maps, 8, 1);
    expect(halves(flat)).toBeLessThan(halves(maps) * 0.35);
    expect(step(flat)).toBeGreaterThan(step(maps) * 0.9);
    expect(evenGround(maps, 8, 0)).toBe(maps);
  });

  it.each([
    [{ size: [9, 9] }, /size must be 0.5 to 8/u],
    [{ even: 2 }, /even must be 0 to 1/u],
    [{ lods: [0] }, /lods belongs to bakeGround/u],
    [{ ground: "cobble" }, /unknown ground "cobble"/u],
  ])("rejects %j", async (wrong, message) => {
    const options = { ground: "cobbles", out: "unused", ...wrong } as never;
    await expect(bakeGroundTexture(options)).rejects.toThrow(message);
  });
});
