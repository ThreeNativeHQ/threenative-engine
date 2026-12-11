import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { compileAssetsInternal } from "../src/compile.js";
import { compileAssets } from "../src/index.js";
import { modelPass } from "../src/passes/model.js";

/** A one-triangle GLB whose JSON the test edits before packing, so it can hold what no writer emits. */
function triangleGlb(edit: (json: Record<string, unknown>) => void): Buffer {
  const bin = Buffer.concat([
    Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer),
    Buffer.from(new Uint16Array([0, 1, 2, 0]).buffer),
  ]);
  const json: Record<string, unknown> = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
      { bufferView: 1, componentType: 5123, count: 3, type: "SCALAR" },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 6 },
    ],
    buffers: [{ byteLength: bin.length }],
  };
  edit(json);
  const text = Buffer.from(JSON.stringify(json));
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
  const chunk = (data: Buffer, type: number): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  };
  const body = Buffer.concat([chunk(jsonChunk, 0x4e4f534a), chunk(bin, 0x004e4942)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([header, body]);
}

describe("model pass on a glTF property written as null", () => {
  // Prod 2026-12-07 (Studio game 5b30eb1e): an agent-baked sentry.glb failed the model pass with a
  // bare "Cannot read properties of null (reading '0')". The reader keeps `"translation": null`
  // because it tests `!== undefined`; the world-matrix compose then indexes the null.
  type Edit = (json: Record<string, unknown>) => void;
  const node =
    (fields: Record<string, unknown>): Edit =>
    (json) => {
      json.nodes = [{ mesh: 0, ...fields }];
    };
  it.each<[string, Edit]>([
    ["nodes[0].translation", node({ translation: null })],
    ["nodes[0].rotation", node({ rotation: null })],
    ["nodes[0].scale", node({ scale: null })],
    [
      "materials[0].pbrMetallicRoughness.baseColorFactor",
      (json) => {
        json.materials = [{ pbrMetallicRoughness: { baseColorFactor: null } }];
        json.meshes = [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }];
      },
    ],
  ])("names %s as the null property instead of throwing a TypeError", async (where, edit) => {
    await expect(modelPass({}).apply(triangleGlb(edit), "models/sentry.glb")).rejects.toThrow(
      `TN_ASSETS_MODEL_UNREADABLE: could not parse 'models/sentry.glb' for the model pass: '${where}' is null`,
    );
  });

  it("still cooks a null array element (JSON's NaN) and null inside extras", async () => {
    const nan = triangleGlb(node({ translation: [null, 0, 0] }));
    await expect(modelPass({}).apply(nan, "models/sentry.glb")).resolves.toBeDefined();
  });

  it("still cooks null inside extras, which is free-form application data", async () => {
    const input = triangleGlb(node({ extras: { note: null } }));
    await expect(modelPass({}).apply(input, "models/sentry.glb")).resolves.toBeDefined();
  });
});

describe("an isolating cook with one null-property model", () => {
  it("cooks the good model in a worker, names the broken one, and a build still fails", async () => {
    const root = await makeTempDir("threenative-null-property-");
    await mkdir(path.join(root, "assets", "models"), { recursive: true });
    await writeFile(
      path.join(root, "assets", "models", "crate.glb"),
      triangleGlb(() => {}),
    );
    await writeFile(
      path.join(root, "assets", "models", "sentry.glb"),
      triangleGlb((json) => {
        json.nodes = [{ mesh: 0, translation: null }];
      }),
    );
    const options = { cwd: root, runtimeDecoders: { ktx2: false, meshopt: false } } as const;

    const result = await compileAssetsInternal({
      ...options,
      isolateFailures: true,
      offloadPasses: true,
    });

    expect(result.failed).toEqual([
      {
        logical: "models/sentry.glb",
        message: expect.stringMatching(
          /^TN_ASSETS_PASS_FAILED: pass 'model' failed for 'models\/sentry\.glb': TN_ASSETS_MODEL_UNREADABLE: .*'nodes\[0\]\.translation' is null/u,
        ),
      },
    ]);
    const manifest = JSON.parse(
      await readFile(path.join(root, "public", "assets.manifest.json"), "utf8"),
    ) as { entries: Record<string, unknown> };
    expect(Object.keys(manifest.entries)).toEqual(["models/crate.glb"]);
    await expect(compileAssets(options)).rejects.toThrow(
      /TN_ASSETS_PASS_FAILED: pass 'model' failed for 'models\/sentry\.glb'/u,
    );
  }, 60_000);
});
