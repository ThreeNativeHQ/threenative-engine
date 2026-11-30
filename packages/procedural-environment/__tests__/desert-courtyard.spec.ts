import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bakeDesertCourtyard, environmentElements } from "../src/index.js";

async function glb(file: string) {
  const bytes = await readFile(file);
  const length = bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, 20 + length).toString()) as {
    accessors: { bufferView: number }[];
    images?: { bufferView: number; mimeType: string }[];
    bufferViews: { byteOffset: number; byteLength: number }[];
    materials: {
      name: string;
      pbrMetallicRoughness: { baseColorTexture?: object; roughnessFactor: number };
    }[];
    meshes: { primitives: { attributes: { POSITION: number; COLOR_0?: number } }[] }[];
    nodes: { name: string; matrix?: number[]; translation?: number[] }[];
  };
  const bin = bytes.subarray(28 + length);
  const data = (index: number) => {
    const view = doc.bufferViews[index];
    if (!view) throw new Error("Missing GLB buffer view");
    return bin.subarray(view.byteOffset, view.byteOffset + view.byteLength);
  };
  const socket = (name: string) => {
    const node = doc.nodes.find((node) => node.name === name);
    return node?.translation ?? node?.matrix?.slice(12, 15);
  };
  return { ...doc, data, socket };
}

describe("Desert Courtyard modules", () => {
  it("grounds the loading cart and keeps its axle pivots clear of the bed", async () => {
    const out = await makeTempDir("tn-courtyard-cart-");
    const [stock, longer] = await Promise.all([
      bakeDesertCourtyard({ module: "desert-courtyard-handcart", out }),
      bakeDesertCourtyard({ module: "desert-courtyard-handcart", depth: 2, out }),
    ]);
    if (!stock[0] || !longer[0]) throw new Error("Missing handcart bake");
    const [a, b] = await Promise.all([glb(stock[0].path), glb(longer[0].path)]);
    expect(a.socket("wheel-left")).toEqual(b.socket("wheel-left"));
    expect(a.socket("wheel-right")).toEqual(b.socket("wheel-right"));
    expect(a.socket("cart-bed")).toEqual(b.socket("cart-bed"));
    expect(stock[0].bounds.min[1]).toBeCloseTo(0, 5);
    expect(longer[0].bounds.max[2]).toBeGreaterThan(stock[0].bounds.max[2]);
  });
  it("seats resized bays, roof and landings on compatible sockets", async () => {
    const out = await makeTempDir("tn-courtyard-sockets-");
    const [wall] = await bakeDesertCourtyard({ module: "desert-courtyard-wall", width: 5, out });
    const [arch] = await bakeDesertCourtyard({
      module: "desert-courtyard-arch",
      width: 4.5,
      height: 4.4,
      opening: 2.55,
      out,
    });
    const [roof] = await bakeDesertCourtyard({
      module: "desert-courtyard-parapet",
      width: 4.5,
      out,
    });
    const [stairs] = await bakeDesertCourtyard({
      module: "desert-courtyard-stairs",
      depth: 4,
      height: 2.4,
      steps: 13,
      rail: "right",
      out,
    });
    const [paving] = await bakeDesertCourtyard({ module: "desert-courtyard-paving", out });
    if (!wall || !arch || !roof || !stairs || !paving) throw new Error("Missing module bake");

    const [wallDoc, archDoc, roofDoc, stairDoc, pavingDoc] = await Promise.all(
      [wall, arch, roof, stairs, paving].map((entry) => glb(entry.path)),
    );
    expect(wallDoc?.socket("snap-right")).toEqual([2.5, 0, 0]);
    expect(archDoc?.socket("snap-left")).toEqual([-2.25, 0, 0]);
    expect(archDoc?.socket("snap-top")).toEqual([0, 4.4, 0]);
    expect(roofDoc?.socket("snap-left")).toEqual([-2.25, 0, 0]);
    expect(stairDoc?.socket("snap-back")).toEqual([0, 2.4, -2]);
    expect(pavingDoc?.socket("snap-front")).toEqual([0, 0, 2]);
    expect(paving.bounds.max[1]).toBeCloseTo(0, 6);
    expect(stairs.bounds.min[0]).toBeCloseTo(-0.825);
    expect(stairs.bounds.max[0]).toBeGreaterThan(1.12);
    expect(environmentElements({ biome: "desert", kind: "desert-courtyard" })).toHaveLength(31);
  });

  it("exports joinable waterworks and separately bakeable court markings", async () => {
    const out = await makeTempDir("tn-market-landmarks-");
    const [[canal], [bridge], [a], [b]] = await Promise.all([
      bakeDesertCourtyard({ module: "desert-courtyard-canal", depth: 6, out }),
      bakeDesertCourtyard({ module: "desert-courtyard-canal-bridge", width: 5, out }),
      bakeDesertCourtyard({ module: "desert-courtyard-court-marker", mark: "A", out }),
      bakeDesertCourtyard({ module: "desert-courtyard-court-marker", mark: "B", out }),
    ]);
    if (!canal || !bridge || !a || !b) throw new Error("Missing landmark bake");
    const [water, span, roundelA, roundelB] = await Promise.all([
      glb(canal.path),
      glb(bridge.path),
      glb(a.path),
      glb(b.path),
    ]);
    expect(water.socket("snap-front")).toEqual([0, 0, 3]);
    expect(water.socket("snap-back")).toEqual([0, 0, -3]);
    expect(water.socket("waterline")).toEqual([0, -0.48, 0]);
    expect(span.socket("snap-left")).toEqual([-2.5, 0.035, 0]);
    expect(span.socket("snap-right")).toEqual([2.5, 0.035, 0]);
    expect(roundelA.materials.map(({ name }) => name)).toContain("paint");
    expect(roundelB.nodes).toEqual(roundelA.nodes);
    expect(await readFile(a.path)).not.toEqual(await readFile(b.path));
  });

  it("varies the flagstone layout without moving its snaps and textures the stair treads", async () => {
    const out = await makeTempDir("tn-courtyard-stone-");
    const [paving, variant, stairs] = await Promise.all([
      bakeDesertCourtyard({ module: "desert-courtyard-paving", out }),
      bakeDesertCourtyard({ module: "desert-courtyard-paving", seed: 9, out }),
      bakeDesertCourtyard({ module: "desert-courtyard-stairs", out }),
    ]);
    if (!paving[0] || !variant[0] || !stairs[0]) throw new Error("Missing stone bake");
    const [stock, changed, stair] = await Promise.all([
      glb(paving[0].path),
      glb(variant[0].path),
      glb(stairs[0].path),
    ]);
    const stonePositions = (doc: typeof stock) => {
      const primitive = doc.meshes
        .flatMap(({ primitives }) => primitives)
        .find(({ attributes }) => attributes.COLOR_0 !== undefined);
      const position = primitive && doc.accessors[primitive.attributes.POSITION];
      if (!position) throw new Error("Missing individually shaded stones");
      return doc.data(position.bufferView);
    };
    expect(Buffer.compare(stonePositions(stock), stonePositions(changed))).not.toBe(0);
    expect(paving[0].bounds).toEqual(variant[0].bounds);
    expect(stock.nodes.filter(({ name }) => name.startsWith("snap-"))).toEqual(
      changed.nodes.filter(({ name }) => name.startsWith("snap-")),
    );
    expect(stair.materials.find(({ name }) => name === "tread")).toMatchObject({
      pbrMetallicRoughness: { baseColorTexture: { index: expect.any(Number) } },
    });
  });

  it("bakes compressed finishes and custom maps with identical geometry and sockets", async () => {
    const out = await makeTempDir("tn-courtyard-finish-");
    const options = { module: "desert-courtyard-arch", opening: 2.5, out } as const;
    const [scanned] = await bakeDesertCourtyard(options);
    const [solid] = await bakeDesertCourtyard({ ...options, finish: "solid" });
    const map = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#a88362" },
    })
      .png()
      .toBuffer();
    const [custom] = await bakeDesertCourtyard({
      ...options,
      finish: "solid",
      materials: { sandstone: { map, roughness: 0.42 } },
    });
    if (!scanned || !solid || !custom) throw new Error("Missing finish bake");
    const base = await glb(scanned.path);
    expect(base.images?.length).toBe(9);
    expect(base.images?.every(({ mimeType }) => mimeType === "image/webp")).toBe(true);
    for (const image of base.images ?? []) {
      expect(await sharp(base.data(image.bufferView)).metadata()).toMatchObject({
        width: 512,
        height: 512,
        format: "webp",
      });
    }
    expect((await glb(solid.path)).images).toBeUndefined();
    const override = await glb(custom.path);
    expect(override.nodes).toEqual(base.nodes);
    expect(override.accessors.map(({ bufferView }) => override.data(bufferView))).toEqual(
      base.accessors.map(({ bufferView }) => base.data(bufferView)),
    );
    expect(override.materials.find(({ name }) => name === "sandstone")).toMatchObject({
      pbrMetallicRoughness: { baseColorTexture: { index: 0 }, roughnessFactor: 0.42 },
    });
    expect(new Set([scanned.path, solid.path, custom.path]).size).toBe(3);
  });

  it("rejects settings that cannot apply to a module", async () => {
    const out = await makeTempDir("tn-courtyard-invalid-");
    await expect(
      bakeDesertCourtyard({ module: "desert-courtyard-wall", opening: 1, out }),
    ).rejects.toThrow("opening does not apply");
    await expect(
      bakeDesertCourtyard({ module: "desert-courtyard-stairs", steps: 6.5, out }),
    ).rejects.toThrow("steps must be an integer");
  });

  it("exports mountable awnings and separately bakeable stocked and empty baskets", async () => {
    const out = await makeTempDir("tn-market-props-");
    const [[stockAwning], [dyedAwning], [stockBasket], [emptyBasket]] = await Promise.all([
      bakeDesertCourtyard({ module: "desert-courtyard-awning", out, width: 3.6, depth: 1.2 }),
      bakeDesertCourtyard({
        module: "desert-courtyard-awning",
        out,
        width: 3.6,
        depth: 1.2,
        accent: "#3e6277",
      }),
      bakeDesertCourtyard({ module: "desert-courtyard-basket", out }),
      bakeDesertCourtyard({ module: "desert-courtyard-basket", out, filled: false }),
    ]);
    if (!stockAwning || !dyedAwning || !stockBasket || !emptyBasket)
      throw new Error("Missing Market prop bake");
    const [stock, dyed, filled, empty] = await Promise.all(
      [stockAwning, dyedAwning, stockBasket, emptyBasket].map(({ path }) => glb(path)),
    );
    expect(stock?.socket("mount-back")).toEqual([0, 0, 0]);
    expect(dyedAwning.bounds).toEqual(stockAwning.bounds);
    expect(dyed?.nodes).toEqual(stock?.nodes);
    expect(dyedAwning.path).not.toBe(stockAwning.path);
    expect(dyed?.materials.find(({ name }) => name === "canvas")?.pbrMetallicRoughness).not.toEqual(
      stock?.materials.find(({ name }) => name === "canvas")?.pbrMetallicRoughness,
    );
    expect(empty?.socket("rim")).toEqual(filled?.socket("rim"));
    expect(filled?.materials.map(({ name }) => name)).toContain("fruit");
    expect(empty?.materials.map(({ name }) => name)).not.toContain("fruit");
    expect(emptyBasket.path).not.toBe(stockBasket.path);
  });
});
