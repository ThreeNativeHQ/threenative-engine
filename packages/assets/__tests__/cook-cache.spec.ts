import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { basisTranscoderPaths } from "../../../test-support/three-basis.js";
import { DEFAULT_OUTPUT, MANIFEST_NAME } from "../src/compile-rows.js";
import { compileAssets } from "../src/index.js";

const terrain = "../../terrain/starter-assets";
const fixtures = [
  "boulder_01/boulder-mid.glb",
  "celandine_01/celandine_01_a.glb",
  "dandelion_01/dandelion_01_a.glb",
  "dead_tree_trunk/dead_tree_trunk.glb",
  "desert_flora/agave-b.glb",
  "desert_flora/blackbrush.glb",
  "desert_flora/bunchgrass-a.glb",
  "desert_flora/creosote-b.glb",
  "desert_flora/drygrass.glb",
  "desert_flora/juniper-b-far.glb",
];

it("reuses ten cooked GLBs in a fresh game, then recooks only the one-byte edit", async () => {
  const racing = process.env.TN_RACING_GLBS;
  const sources = racing
    ? (await readdir(racing))
        .filter((file) => file.endsWith(".glb"))
        .map((file) => path.join(racing, file))
    : fixtures.map((file) => path.resolve(import.meta.dirname, terrain, file));
  expect(sources).toHaveLength(10);
  const root = await makeTempDir("tn-cook-cache");
  const cache = path.join(root, "cache");
  const game = async (name: string) => {
    const cwd = path.join(root, name);
    const models = path.join(cwd, "assets/models");
    await mkdir(models, { recursive: true });
    await Promise.all(
      sources.map((file) => copyFile(file, path.join(models, path.basename(file)))),
    );
    return cwd;
  };
  const compile = async (cwd: string) => {
    const start = performance.now();
    const result = await compileAssets({
      cwd,
      concurrency: 2,
      config: { models: { sharedImages: true, textures: { maxSize: 128 } } },
      transcoder: basisTranscoderPaths(),
    });
    return {
      ms: Math.round(performance.now() - start),
      model: result.passCosts.find((row) => row.pass === "model"),
    };
  };
  vi.stubEnv("THREENATIVE_COOK_CACHE_DIR", cache);
  try {
    expect((await compile(await game("cold"))).model).toMatchObject({ ranInputs: 10 });
    const warmGame = await game("warm");
    const warm = await compile(warmGame);
    console.log(`Fresh game cook: ${warm.ms} ms`);
    expect(warm.model).toMatchObject({ cachedInputs: 10, ranInputs: 0, status: "cached" });
    expect(warm.ms).toBeLessThan(10_000);
    expect(await readFile(path.join(warmGame, DEFAULT_OUTPUT, MANIFEST_NAME))).toEqual(
      await readFile(path.join(root, "cold", DEFAULT_OUTPUT, MANIFEST_NAME)),
    );

    const edited = await game("edited");
    const first = sources[0];
    if (first === undefined) throw new Error("No source fixture");
    const model = path.join(edited, "assets/models", path.basename(first));
    const bytes = await readFile(model);
    const generator = bytes.indexOf(Buffer.from('"generator"'), 20);
    expect(generator).toBeGreaterThan(0);
    const value = bytes.indexOf(34, bytes.indexOf(58, generator) + 1) + 1;
    bytes[value] = bytes[value] === 65 ? 66 : 65;
    await writeFile(model, bytes);
    expect((await compile(edited)).model).toMatchObject({ cachedInputs: 9, ranInputs: 1 });
  } finally {
    vi.unstubAllEnvs();
  }
}, 180_000);
