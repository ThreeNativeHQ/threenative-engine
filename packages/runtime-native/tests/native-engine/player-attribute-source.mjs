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
import { BufferAttribute, InstancedBufferAttribute } from "three";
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
globalThis.tn.__startupError = "ATTRIBUTE_SOURCE " + JSON.stringify([sourceWrite, ...both, instanced.getX(1),
  attribute instanceof BufferAttribute, attribute.isBufferAttribute === true]);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const run = spawnSync(resolve(executable), ["--check-game", outfile], { encoding: "utf8" });
const line = (run.stdout + run.stderr).match(/ATTRIBUTE_SOURCE (.*)$/m);
assert(line, run.stdout + run.stderr);
assert.deepEqual(JSON.parse(line[1]), [5, 9, 7, 9, 3, true, true]);
console.log("PASS a write to the array a BufferAttribute was handed reaches the engine on needsUpdate");
