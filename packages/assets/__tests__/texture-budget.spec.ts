import type { Document } from "@gltf-transform/core";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { buildFixtureDocument } from "../../../test-support/generate-fixture-model.js";
import { rgbaPng } from "../../../test-support/png.js";
import { embeddedTextureRow } from "../src/compile-rows.js";
import { EMBEDDED_TEXTURE_BUDGET, compressEmbeddedTextures } from "../src/passes/model-textures.js";
import { formatTextureBudget } from "../src/report.js";

/**
 * The cook's texture budget: a prop carrying a dozen 2048 px maps is what turned a software
 * preview into a 55 s wait, and nothing in the pipeline said so.
 *
 * The fixtures are small on purpose — one 2048×64 base colour proves the cap by its own longest
 * edge, and the rest are 8×8 — so what these cases measure is the decision and the pixels it
 * produced, not the encoder's speed.
 */

/** A model with `count` textures: the base colour at `width`, everything else tiny. */
function modelWithTextures(count: number, width = 64): Document {
  const document = buildFixtureDocument();
  const textures = document.getRoot().listTextures();
  textures[0]?.setImage(
    rgbaPng({
      blue: (x) => 90 + (x % 7),
      height: Math.max(8, Math.round(width / 32)),
      red: (x, y) => 90 + ((x * 13 + y * 7) % 31),
      width,
    }),
  );
  textures[0]?.setMimeType("image/png");
  textures[1]?.setImage(
    // A flat normal map would be pruned; this one is data, so the stage keeps it.
    rgbaPng({
      blue: () => 255,
      green: (x) => 96 + (x % 31),
      height: 8,
      red: (y) => 96 + y * 3,
      width: 8,
    }),
  );
  textures[1]?.setMimeType("image/png");
  for (let index = textures.length; index < count; index += 1) {
    document
      .createTexture(`extra-${String(index)}`)
      .setImage(rgbaPng({ height: 8, width: 8 }))
      .setMimeType("image/png");
  }
  return document;
}

/** The base colour's size as the cook left it, read from the image it wrote. */
function colourSize(document: Document): readonly [number, number] {
  const texture = document
    .getRoot()
    .listMaterials()
    .find((material) => material.getName() === "cloth")
    ?.getBaseColorTexture();
  const png = PNG.sync.read(Buffer.from(texture?.getImage() ?? new Uint8Array()));
  return [png.width, png.height];
}

/** The loose 2048 px image's width as the cook left it. */
function looseSize(document: Document): number {
  const image = document.getRoot().listTextures()[2]?.getImage();
  return PNG.sync.read(Buffer.from(image ?? new Uint8Array())).width;
}

describe("the embedded texture budget", () => {
  it("caps a model over the budget at 1024 px", async () => {
    const document = modelWithTextures(13, 2048);
    const summary = await compressEmbeddedTextures(document, "city/building.glb", {
      decoderFree: true,
      measureQuality: false,
    });
    expect(summary?.budget).toEqual({
      cappedSize: EMBEDDED_TEXTURE_BUDGET.maxSize,
      maxTextures: EMBEDDED_TEXTURE_BUDGET.maxTextures,
      textures: 13,
    });
    expect(summary?.resized).toBeGreaterThan(0);
    const [width, height] = colourSize(document);
    expect(width).toBe(1024);
    expect(height).toBe(32);
  });

  it("leaves a model within the budget alone, without recording a budget", async () => {
    const document = modelWithTextures(EMBEDDED_TEXTURE_BUDGET.maxTextures, 2048);
    const summary = await compressEmbeddedTextures(document, "city/bench.glb", {
      decoderFree: true,
      measureQuality: false,
    });
    expect(summary?.budget).toBeUndefined();
    // No cap of the cook's, so the authored 2048 survives.
    expect(colourSize(document)[0]).toBe(2048);
  });

  it("fills in around a per-slot cap the project declared", async () => {
    const document = modelWithTextures(13, 2048);
    // A second 2048 px image on no material slot: the record below names only the base colour.
    const loose = document.getRoot().listTextures()[2];
    loose?.setImage(rgbaPng({ height: 64, width: 2048 }));
    loose?.setMimeType("image/png");
    const summary = await compressEmbeddedTextures(document, "props/crate-stack.glb", {
      decoderFree: true,
      maxSize: { baseColorTexture: 4096 },
      measureQuality: false,
    });
    // The declared slot keeps the project's size; the slot the project did not name is capped.
    expect(colourSize(document)[0]).toBe(2048);
    expect(looseSize(document)).toBe(EMBEDDED_TEXTURE_BUDGET.maxSize);
    expect(summary?.budget).toEqual({
      cappedSize: EMBEDDED_TEXTURE_BUDGET.maxSize,
      maxTextures: EMBEDDED_TEXTURE_BUDGET.maxTextures,
      textures: 13,
    });
  });

  it("steps aside for a project that declared its own maxSize", async () => {
    const document = modelWithTextures(13, 2048);
    const summary = await compressEmbeddedTextures(document, "city/hero-tower.glb", {
      decoderFree: true,
      maxSize: 4096,
      measureQuality: false,
    });
    // Still reported as over budget — the count is a fact — but the cook capped nothing.
    expect(summary?.budget).toEqual({
      maxTextures: EMBEDDED_TEXTURE_BUDGET.maxTextures,
      textures: 13,
    });
    expect(colourSize(document)[0]).toBe(2048);
  });
});

describe("the manifest row", () => {
  it("carries the budget into the entry the size report reads", () => {
    const row = embeddedTextureRow({
      bytesAfter: 10,
      bytesBefore: 10,
      budget: { cappedSize: 1024, maxTextures: 12, textures: 13 },
      count: 13,
      formats: { checker: "etc1s" },
      gpuBytesAfter: 10,
      gpuBytesBefore: 10,
      resized: 13,
    });
    expect(row?.budget).toEqual({ cappedSize: 1024, maxTextures: 12, textures: 13 });
    // A malformed budget is dropped whole rather than half-recorded into the manifest.
    expect(
      embeddedTextureRow({
        bytesAfter: 10,
        bytesBefore: 10,
        budget: { maxTextures: "twelve" },
        count: 13,
        gpuBytesAfter: 10,
        gpuBytesBefore: 10,
        resized: 0,
      })?.budget,
    ).toBeUndefined();
  });
});

describe("formatTextureBudget", () => {
  it("names the model, its count and the cap, and stays quiet under budget", () => {
    const lines = formatTextureBudget([
      {
        embeddedTextures: {
          bytesAfter: 1,
          bytesBefore: 1,
          budget: { cappedSize: 1024, maxTextures: 12, textures: 16 },
          count: 16,
          gpuBytesAfter: 1,
          gpuBytesBefore: 1,
          resized: 16,
        },
        logicalPath: "city/tower.glb",
      },
      {
        embeddedTextures: {
          bytesAfter: 1,
          bytesBefore: 1,
          count: 2,
          gpuBytesAfter: 1,
          gpuBytesBefore: 1,
          resized: 0,
        },
        logicalPath: "city/bench.glb",
      },
    ]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("TN_ASSET_TEXTURE_BUDGET");
    expect(lines[0]).toContain("city/tower.glb");
    expect(lines[0]).toContain("16 embedded texture(s)");
    expect(lines[0]).toContain("capped to 1024 px");
  });
});
