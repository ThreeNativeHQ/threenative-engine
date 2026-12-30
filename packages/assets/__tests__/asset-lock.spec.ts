import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { checkAssetLock } from "../src/asset-lock.js";
import { compileAssets } from "../src/compile.js";

const SIZE = 128;
type Paint = (x: number, y: number) => readonly [number, number, number];
const noise = (x: number, y: number): number => ((x * 73 + y * 151 + x * y * 7) % 61) - 30;
const BUMPS: Paint = (x, y) => [127 + noise(x, y), 127 - noise(y, x), 240];
const FLAT: Paint = () => [127, 127, 255];
const WORN: Paint = (x, y) => [255, 160 + noise(x, y), 0];

function png(paint: Paint): Uint8Array {
  const image = new PNG({ height: SIZE, width: SIZE });
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      image.data.set([...paint(x, y), 255], (y * SIZE + x) * 4);
    }
  }
  return PNG.sync.write(image);
}

interface ISoldier {
  readonly clips?: readonly string[];
  readonly relief?: Paint;
  readonly rows?: number;
  readonly shine?: Paint;
}

/** One sheet over a grid of quads, as a soldier's uniform and helmet share one. */
async function soldier({
  clips = ["Run"],
  relief,
  rows = 8,
  shine,
}: ISoldier = {}): Promise<Buffer> {
  const document = new Document();
  const buffer = document.createBuffer();
  const points: number[] = [];
  const uvs: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < 8; column += 1) {
      for (const [x, y] of [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 0],
        [1, 1],
        [0, 1],
      ] as const) {
        points.push(column + x, row + y, 0);
        uvs.push((column + x) / 8, (row + y) / rows);
      }
    }
  }
  const accessor = (type: "SCALAR" | "VEC2" | "VEC3", values: readonly number[]) =>
    document.createAccessor().setBuffer(buffer).setType(type).setArray(new Float32Array(values));
  const picture = (paint: Paint) =>
    document.createTexture().setImage(png(paint)).setMimeType("image/png");
  const material = document
    .createMaterial("Uniform")
    .setBaseColorTexture(picture((x, y) => [90 + noise(x, y), 90, 60]));
  if (relief) material.setNormalTexture(picture(relief));
  if (shine) material.setMetallicRoughnessTexture(picture(shine));
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", points))
    .setAttribute("TEXCOORD_0", accessor("VEC2", uvs))
    .setMaterial(material);
  const node = document.createNode("Man").setMesh(document.createMesh().addPrimitive(primitive));
  document.createScene().addChild(node);
  for (const clip of clips) {
    const sampler = document
      .createAnimationSampler()
      .setInput(accessor("SCALAR", [0, 1]))
      .setOutput(accessor("VEC3", [0, 0, 0, 0, 1, 0]));
    const channel = document
      .createAnimationChannel()
      .setTargetNode(node)
      .setTargetPath("translation")
      .setSampler(sampler);
    document.createAnimation(clip).addSampler(sampler).addChannel(channel);
  }
  return Buffer.from(await new NodeIO().writeBinary(document));
}

const good = { relief: BUMPS, shine: WORN };

async function lostAfter(first: ISoldier, second: ISoldier): Promise<readonly string[]> {
  const lock = path.join(await makeTempDir("asset-lock-"), "assets.lock.json");
  expect(
    await checkAssetLock([{ data: await soldier(first), logicalPath: "man.glb" }], lock),
  ).toEqual([]);
  const recorded = await readFile(lock, "utf8");
  const findings = await checkAssetLock(
    [{ data: await soldier(second), logicalPath: "man.glb" }],
    lock,
  );
  if (findings.length > 0) expect(await readFile(lock, "utf8")).toBe(recorded);
  return findings.map((finding) => finding.message.split(". ")[0] ?? "");
}

describe("the asset lock", () => {
  it("names a normal map that a new version dropped", async () => {
    expect(await lostAfter(good, { shine: WORN })).toEqual([
      "material 'Uniform' had relief (normal map) on 100% of its area, now 0%",
    ]);
  });

  it("sees a part of a shared sheet go flat beside parts that stay good", async () => {
    const [lost, ...others] = await lostAfter(good, {
      ...good,
      relief: (x, y) => (y < SIZE / 2 ? FLAT(x, y) : BUMPS(x, y)),
    });
    expect(lost).toMatch(/relief \(normal map\) on 100% of its area, now 50%/u);
    expect(others).toEqual([]);
  });

  it("names shine that became one value", async () => {
    expect(await lostAfter(good, { ...good, shine: () => [255, 204, 0] })).toEqual([
      "material 'Uniform' had varying shine (roughness map) on 100% of its area, now 0%",
    ]);
  });

  it("names lost geometry and clips", async () => {
    expect(await lostAfter({ ...good, clips: ["Run", "Fall"] }, { ...good, rows: 2 })).toEqual([
      "128 triangles became 32",
      "missing clip(s): Fall",
    ]);
  });

  it("accepts a flat model that never had more, and a model that gets better", async () => {
    expect(await lostAfter({}, { clips: ["Run", "Fall"] })).toEqual([]);
    expect(await lostAfter({}, good)).toEqual([]);
  });

  it("keeps the record of a model that one build left out", async () => {
    const lock = path.join(await makeTempDir("asset-lock-"), "assets.lock.json");
    await checkAssetLock([{ data: await soldier(good), logicalPath: "man.glb" }], lock);
    await checkAssetLock([{ data: await soldier(), logicalPath: "other.glb" }], lock);
    const findings = await checkAssetLock(
      [{ data: await soldier(), logicalPath: "man.glb" }],
      lock,
    );
    expect(findings).toHaveLength(2);
  });

  it("refuses a lock that is damaged", async () => {
    const lock = path.join(await makeTempDir("asset-lock-"), "assets.lock.json");
    await writeFile(lock, "{ broken");
    await expect(
      checkAssetLock([{ data: await soldier(), logicalPath: "man.glb" }], lock),
    ).rejects.toThrow("TN_ASSETS_LOCK_INVALID");
  });
});

describe("compileAssets with the asset lock", () => {
  const compile = async (cwd: string, man: Buffer, surfaceLock?: boolean) => {
    await mkdir(path.join(cwd, "assets"), { recursive: true });
    await writeFile(path.join(cwd, "assets/man.glb"), man);
    return compileAssets({
      config: {
        models: "none",
        textures: "none",
        ...(surfaceLock === undefined ? {} : { surfaceLock }),
      },
      cwd,
    });
  };

  it("stops the build by default, and leaves the last good manifest in place", async () => {
    const cwd = await makeTempDir("asset-lock-compile-");
    await compile(cwd, await soldier(good));
    const manifest = await readFile(path.join(cwd, "public/assets.manifest.json"), "utf8");
    await expect(compile(cwd, await soldier())).rejects.toThrow(
      /TN_ASSETS_LOST: man\.glb: material 'Uniform' had relief/u,
    );
    expect(await readFile(path.join(cwd, "public/assets.manifest.json"), "utf8")).toBe(manifest);
  });

  it("writes no lock when the project turns it off", async () => {
    const cwd = await makeTempDir("asset-lock-compile-");
    await compile(cwd, await soldier(good), false);
    await compile(cwd, await soldier(), false);
    await expect(access(path.join(cwd, "assets.lock.json"))).rejects.toThrow();
  });
});
