// three keeps the typed array a BufferAttribute is handed: a game writes that array, sets
// `needsUpdate`, and the engine draws the new values. Engine-side writes (setX, computeVertexNormals)
// land in the same array at the next `needsUpdate`, so neither side's change is lost.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-attribute-source.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-attribute-source-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { BufferAttribute, BufferGeometry, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial } from "three";
const colors = new Float32Array(4);
const attribute = new BufferAttribute(colors, 1);
colors[0] = 5;
attribute.needsUpdate = true;
const sourceWrite = attribute.getX(0);
attribute.setX(1, 9);
colors[2] = 7;
attribute.needsUpdate = true;
const both = [attribute.getX(1), attribute.getX(2), colors[1]];
const offsets = new Float32Array(2);
const instanced = new InstancedBufferAttribute(offsets, 1);
offsets[1] = 3;
instanced.needsUpdate = true;

// Longer than one block of the comparison, in each element size, with both sides written.
const blocks = [Float32Array, Uint16Array, Int8Array, Float64Array].map((Type) => {
  const source = new Type(5000);
  const long = new BufferAttribute(source, 1);
  source[3] = 1; source[4999] = 2; long.setX(4000, 3); long.setX(3, 9);
  long.needsUpdate = true;
  const mine = [long.getX(3), long.getX(4999), source[4000], long.getX(2500)];
  source[4000] = 4; long.needsUpdate = true;
  return [...mine, long.getX(4000)].join();
});
// The writes that an item setter leaves to the engine, and three's silence past the end.
const mesh = new InstancedMesh(new BufferGeometry(), new MeshBasicMaterial(), 2);
const refusal = (call) => { try { call(); return "accepted"; } catch (error) { return error.message; } };
const at = (m, i) => { const out = new Matrix4(); m.getMatrixAt(i, out); return out.elements[12]; };
mesh.setMatrixAt(1, new Matrix4().makeTranslation(5, 0, 0));
const before = at(mesh, 1);
const swapped = new InstancedBufferAttribute(new Float32Array(32), 16);
mesh.instanceMatrix = swapped;
mesh.setMatrixAt(0, new Matrix4().makeTranslation(6, 0, 0));
const bytes = new BufferAttribute(new Uint8Array(4), 2, true);
bytes.setXY(1, 1, 0.5);
const wrap = new BufferAttribute(new Uint8Array(3), 3).setXYZ(0, 300, -1, 2.9);
wrap.setXYZ(7, 1, 1, 1);
const edges = [before, at(mesh, 1), swapped.getComponent(0, 12), at(mesh, 0),
  refusal(() => mesh.setMatrixAt(2, new Matrix4())), refusal(() => mesh.setMatrixAt(0.5, new Matrix4())),
  refusal(() => mesh.setMatrixAt(0, null)) === "accepted",
  Array.from(bytes.array).join(), Array.from(wrap.array).join()];
globalThis.tn.__startupError = "ATTRIBUTE_SOURCE " + JSON.stringify([sourceWrite, ...both, instanced.getX(1),
  attribute instanceof BufferAttribute, attribute.isBufferAttribute === true, ...blocks, edges]);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const run = spawnSync(resolve(executable), ["--check-game", outfile], { encoding: "utf8" });
const line = (run.stdout + run.stderr).match(/ATTRIBUTE_SOURCE (.*)$/m);
assert(line, run.stdout + run.stderr);
const bounds = "instance index outside the instance arrays";
const answers = JSON.parse(line[1]);
const edges = answers.pop();
assert.deepEqual(answers, [5, 9, 7, 9, 3, true, true, ...Array(4).fill("1,2,3,0,4")]);
assert.match(edges[4], new RegExp(bounds));
assert.match(edges[5], new RegExp(bounds));
edges.splice(4, 2);
assert.deepEqual(edges, [5, 0, 6, 6, false, "0,0,255,128", "44,255,2"]);
console.log("PASS a write to the array a BufferAttribute was handed reaches the engine on needsUpdate");
