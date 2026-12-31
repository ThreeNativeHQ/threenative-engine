import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../test-support/temp-dir.js";
import { type AssetPipeline, cookModel } from "../lib/cook-model.js";
import {
  creditOf,
  isBranded,
  isStored,
  opaqueGlassMaterial,
  promptOf,
  simReadyItem,
  slugOf,
  tagsOf,
} from "../simready/seed.js";

const REVISION = "653d91e182011f357cf1644013cc94ddf194d349";
const PIPELINE_VERSION = 7;
const row = (
  facts: Record<string, string[]>,
  file = "kitchenware_kettle_p01/simready_usd/kettle.usd",
) => ({
  url: `https://huggingface.co/datasets/nvidia/simready-assets/blob/${REVISION}/${file}`,
  vision_generated_metadata: {
    plugin: Object.entries(facts).map(([name, value_text]) => ({ name, value_text })),
  },
});
const facts = {
  caption: ["Worn silver kettle (vintage)"],
  colors: ["silver", "brown"],
  environment: ["kitchen"],
  materials: ["metal", "wood"],
  object_type: ["kettle"],
  queries: ["tea kettle", "worn metal kettle"],
  state: ["worn"],
  tags: ["kettle", "curved spout"],
};
const kettle = simReadyItem(row(facts));
if (!kettle) throw new Error("the fixture row must parse");

describe("SimReady seed rows (PRD-1055)", () => {
  it("reads the package, its pinned revision and its stage from NVIDIA's index", () => {
    expect(kettle).toMatchObject({
      entry: "simready_usd/kettle.usd",
      package: "kitchenware_kettle_p01",
      revision: REVISION,
    });
    expect(slugOf(kettle)).toBe("simready-kitchenware-kettle-p01");
    expect(simReadyItem(row(facts, "a/../../b.usd"))).toBeUndefined();
    expect(simReadyItem(row({ tags: ["kettle"] }))).toBeUndefined();
  });

  it("puts size, triangles, materials, colors and setting in the searchable prompt", () => {
    const prompt = promptOf(kettle, [0.19983, 0.25158, 0.24988], 50328);
    expect(prompt).toBe(
      "Worn silver kettle (vintage) (Kitchenware; simready; 0.2 x 0.252 x 0.25 m; 50328 triangles; metal, wood; silver, brown; kitchen; worn; realistic)",
    );
    // Only the words the prompt does not already hold, so 200 characters go further.
    expect(tagsOf(kettle, prompt)).toBe("nvidia curved spout tea");
  });

  it("keeps the tags within the route's 200 characters", () => {
    const many = { ...kettle, facts: { tags: Array.from({ length: 80 }, (_, n) => `word${n}`) } };
    expect(tagsOf(many, "").length).toBeLessThanOrEqual(200);
  });

  it("credits NVIDIA with the license, the source and the changes, as CC BY 4.0 asks", () => {
    const credit = creditOf(kettle);
    for (const part of ["NVIDIA", "creativecommons.org/licenses/by/4.0", REVISION, "Modified"])
      expect(credit).toContain(part);
  });

  it("cooks one transcoder key when asked, so the seeder encodes each texture once", async () => {
    const asked: (number | undefined)[] = [];
    const compileAssets = async (options: { cwd?: string; modelTranscoderBytes?: number }) => {
      asked.push(options.modelTranscoderBytes);
      const key = String(asked.length).repeat(64);
      const root = path.join(options.cwd ?? "", "cache", String(PIPELINE_VERSION), key);
      await mkdir(path.join(root, "files/models"), { recursive: true });
      const metadata = { files: { "models/kettle.glb": key }, rawHash: key };
      await writeFile(path.join(root, "entry.json"), JSON.stringify(metadata));
      await writeFile(path.join(root, "files/models/kettle.glb"), key);
      return {};
    };
    const pipeline = {
      PIPELINE_VERSION,
      compileAssets,
      resolveBasisTranscoder: () => "",
    } as unknown as AssetPipeline;

    const both = await cookModel("kettle", new Uint8Array([1]), { pipeline });
    expect(asked).toEqual([undefined, 0]);
    expect(both).toHaveLength(2);
    asked.length = 0;

    const first = await cookModel("kettle", new Uint8Array([1]), { keys: "first", pipeline });
    expect(asked).toEqual([undefined]);
    expect(first).toHaveLength(1);
  });

  it("refuses a GLB whose NVIDIA glass material came out opaque", () => {
    const glbOf = (materials: object[]): Uint8Array => {
      const text = new TextEncoder().encode(
        JSON.stringify({ asset: { version: "2.0" }, materials }),
      );
      const padded = new Uint8Array((text.length + 3) & ~3).fill(0x20);
      padded.set(text);
      const out = new Uint8Array(20 + padded.length);
      const view = new DataView(out.buffer);
      view.setUint32(0, 0x46546c67, true); // glTF
      view.setUint32(4, 2, true);
      view.setUint32(8, out.length, true);
      view.setUint32(12, padded.length, true);
      view.setUint32(16, 0x4e4f534a, true); // JSON
      out.set(padded, 20);
      return out;
    };
    expect(opaqueGlassMaterial(glbOf([{ name: "m_trans__glass" }]))).toBe("m_trans__glass");
    expect(
      opaqueGlassMaterial(glbOf([{ name: "m_trans__glass", alphaMode: "BLEND" }])),
    ).toBeUndefined();
    expect(opaqueGlassMaterial(glbOf([{ name: "paint" }]))).toBeUndefined();
  });

  it("leaves out a prop that shows NVIDIA's own brand", () => {
    expect(isBranded(kettle)).toBe(false);
    expect(isBranded({ ...kettle, facts: { ...facts, visible_text: ["NVIDIA"] } })).toBe(true);
  });

  it("stores a slug only while its manifest's generation is complete and its converter current", async () => {
    const out = await makeTempDir("tn-simready-out-");
    const slug = "simready-kitchenware-kettle-p01";
    const text = new TextEncoder().encode(JSON.stringify({ materials: [{ name: "paint" }] }));
    const glb = new Uint8Array(20 + ((text.length + 3) & ~3)).fill(0x20);
    const view = new DataView(glb.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(12, glb.length - 20, true);
    view.setUint32(16, 0x4e4f534a, true);
    glb.set(text, 20);
    const generation = "0123456789abcdef";
    const current = createHash("sha256")
      .update(readFileSync(new URL("../simready/convert.py", import.meta.url)))
      .digest("hex");
    const files = async (prefix: string) => {
      await writeFile(path.join(out, `${prefix}.png`), "png");
      await writeFile(path.join(out, `${prefix}.glb`), glb);
      await writeFile(path.join(out, `${prefix}.cook.json`), "[]");
    };
    const manifest = async (converter: string, extra: object = { generation }) =>
      await writeFile(path.join(out, `${slug}.json`), JSON.stringify({ converter, ...extra }));
    // A legacy row (no generation) still reads its canonical files.
    await files(slug);
    await manifest("old-converter", {});
    expect(await isStored(out, slug)).toBe(true);
    expect(await isStored(out, slug, true)).toBe(false);
    // With a generation, the manifest's own files are the ones checked, never the legacy ones.
    await manifest("old-converter");
    expect(await isStored(out, slug)).toBe(false);
    await files(`${slug}.${generation}`);
    expect(await isStored(out, slug)).toBe(true);
    // An interrupted rebuild (cook missing) is not stored, though an old canonical cook exists.
    await rm(path.join(out, `${slug}.${generation}.cook.json`));
    expect(await isStored(out, slug)).toBe(false);
    // `--replace` refuses a generation from an older converter even when its glass looks fine.
    await files(`${slug}.${generation}`);
    await manifest(current);
    expect(await isStored(out, slug, true)).toBe(true);
    await manifest("old-converter");
    expect(await isStored(out, slug, true)).toBe(false);
  });
});
