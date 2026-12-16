import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Document, NodeIO } from "@gltf-transform/core";
import {
  NativeEntryKind,
  writeNativePackage,
} from "../../../packages/assets/src/native-package.js";

async function model(blue: number): Promise<Uint8Array> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const size = 64;
  const positions = new Float32Array(size * size * 3);
  const normals = new Float32Array(positions.length);
  const indices: number[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * size + x;
      positions.set([(2 * x) / (size - 1) - 1, (2 * y) / (size - 1) - 1, 0], at * 3);
      normals[at * 3 + 2] = 1;
      if (x + 1 < size && y + 1 < size)
        indices.push(at, at + 1, at + size, at + 1, at + size + 1, at + size);
    }
  }
  const position = doc.createAccessor().setType("VEC3").setArray(positions).setBuffer(buffer);
  const normal = doc.createAccessor().setType("VEC3").setArray(normals).setBuffer(buffer);
  const index = doc
    .createAccessor()
    .setType("SCALAR")
    .setArray(new Uint16Array(indices))
    .setBuffer(buffer);
  const material = doc
    .createMaterial()
    .setBaseColorFactor([0.15, 0.55, blue, 1])
    .setMetallicFactor(0);
  const surface = doc
    .createPrimitive()
    .setAttribute("POSITION", position)
    .setAttribute("NORMAL", normal)
    .setIndices(index)
    .setMaterial(material);
  const mesh = doc.createMesh().addPrimitive(surface);
  doc.createScene().addChild(doc.createNode().setMesh(mesh));
  return new NodeIO().writeBinary(doc);
}

const root = resolve(import.meta.dirname, "../dist/model-alias");
const first = await model(0.9);
const models = [
  ...Array.from({ length: 12 }, (_, i) => ({ data: first, name: `alias-${i}/mesh.glb` })),
  { data: await model(0.8), name: "unique-a/mesh.glb" },
  { data: await model(0.7), name: "unique-b/mesh.glb" },
];
await mkdir(resolve(root, "native"), { recursive: true });
const entries: Record<string, { bytes: number; kind: string; output: string }> = {};
for (const { data, name } of models) {
  const output = `mesh.${createHash("sha256").update(data).digest("hex").slice(0, 8)}.glb`;
  await writeFile(resolve(root, output), data);
  entries[name] = { bytes: data.length, kind: "model", output };
}
await writeFile(resolve(root, "assets.manifest.json"), JSON.stringify({ entries, version: 1 }));
await writeFile(
  resolve(root, "native/assets.tnpk"),
  writeNativePackage(
    models.map((entry) => ({
      ...entry,
      kind: NativeEntryKind.Scene,
    })),
  ),
);
