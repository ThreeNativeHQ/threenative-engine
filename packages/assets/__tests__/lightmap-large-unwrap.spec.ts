import { createHash } from "node:crypto";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRLightsPunctual } from "@gltf-transform/extensions";
import { describe, expect, it } from "vitest";
import type { IAssetPassOutput } from "../src/compile.js";
import { createLightmapPass } from "../src/passes/lightmap.js";

/** A seeded bumpy grid of (n + 1)² vertices: large enough that the unwrap threads grow memory. */
async function gridGlb(n: number): Promise<Uint8Array> {
  const positions = new Float32Array((n + 1) * (n + 1) * 3);
  let state = 7;
  for (let y = 0; y <= n; y += 1)
    for (let x = 0; x <= n; x += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const offset = (y * (n + 1) + x) * 3;
      positions[offset] = x * 0.1;
      positions[offset + 1] = Math.sin(x * 0.3) * Math.cos(y * 0.2) * 3 + (state / 2 ** 32) * 0.4;
      positions[offset + 2] = y * 0.1;
    }
  const indices = new Uint16Array(n * n * 6);
  for (let y = 0, k = 0; y < n; y += 1)
    for (let x = 0; x < n; x += 1, k += 6) {
      const a = y * (n + 1) + x;
      indices.set([a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2], k);
    }
  const document = new Document();
  const buffer = document.createBuffer();
  const primitive = document
    .createPrimitive()
    .setAttribute(
      "POSITION",
      document.createAccessor().setType("VEC3").setArray(positions).setBuffer(buffer),
    )
    .setIndices(document.createAccessor().setType("SCALAR").setArray(indices).setBuffer(buffer));
  const mesh = document.createMesh("grid").addPrimitive(primitive);
  const sun = document.createExtension(KHRLightsPunctual).createLight("sun").setType("directional");
  document
    .createScene()
    .addChild(document.createNode("grid").setMesh(mesh))
    .addChild(
      document
        .createNode("sun")
        .setRotation([-0.3535534, 0.3535534, 0.1464466, 0.8535534])
        .setExtension("KHR_lights_punctual", sun),
    );
  return await new NodeIO().registerExtensions(ALL_EXTENSIONS).writeBinary(document);
}

// PRD-983 review: an unwrap thread grew the shared Wasm memory, this thread's heap views kept the
// old length, and the 33k-vertex grid came back with no indices. This file runs first in its own
// module, so the xatlas heap starts at its initial 16 MB.
describe("threaded lightmap UV unwrap on a large mesh", () => {
  it("should keep every triangle of a 33k-vertex grid", async () => {
    const cooked = (await createLightmapPass({
      atlasSize: 2048,
      backend: "cpu",
      bounces: 0,
      padding: 2,
    }).apply(Buffer.from(await gridGlb(150)), "grid.glb")) as IAssetPassOutput;
    const document = await new NodeIO()
      .registerExtensions(ALL_EXTENSIONS)
      .readBinary(cooked.buffer);
    const [primitive] = document.getRoot().listMeshes()[0]?.listPrimitives() ?? [];
    expect(primitive?.getIndices()?.getCount()).toBe(150 * 150 * 6);
    expect(primitive?.getAttribute("TEXCOORD_1")?.getCount()).toBeGreaterThanOrEqual(151 * 151);
    // HEAD's bytes, from npm xatlasjs on one thread and the single-threaded encoder.
    const hash = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
    expect(hash(cooked.buffer)).toBe(
      "3f72c773e0a9c87ff62b31157139495cac43b222708560b4a8cd928943b75cce",
    );
    expect(cooked.auxiliaryOutputs?.map((output) => hash(output.buffer))).toEqual([
      "f83cc970e6472c5faa97cc8004f12f5dfe3ec6e2c993ed0bd79873c1e7cb776d",
    ]);
  }, 120_000);

  // Found with the test above: xatlasjs returns 16-bit indices, so a 63k-vertex grid unwrapped to
  // 91k vertices wrapped its indices into garbage, and the bake ran on it for over 30 minutes.
  it("should reject an unwrap that needs more than 65,536 vertices", async () => {
    const pass = createLightmapPass({ atlasSize: 512, backend: "cpu", bounces: 0, padding: 2 });
    await expect(pass.apply(Buffer.from(await gridGlb(215)), "grid.glb")).rejects.toThrow(
      /TN_ASSETS_LIGHTMAP_GEOMETRY_UNSUPPORTED: the unwrap of '0:0' needs \d+ vertices/u,
    );
  }, 120_000);
});
