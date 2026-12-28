// Every three.js name the player exports has a value. `RGFormat` was taken from a global the player does not
// define: it read undefined, so each two-channel DataTexture was refused as a four-channel one and the game stopped.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-exports.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-exports-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import * as THREE from ${JSON.stringify(resolve(native, "src/engine/player/core-three.mjs"))};
const empty = Object.keys(THREE).filter((name) => !name.startsWith("__tn") && (THREE as Record<string, unknown>)[name] === undefined);
const map = new THREE.DataTexture(new Uint8Array(8), 2, 2, THREE.RGFormat);
globalThis.tn.__startupError = "PLAYER_EXPORTS " + JSON.stringify({ empty, count: Object.keys(THREE).length, width: map.image.width, formats: [THREE.RGBAFormat, THREE.RGFormat, THREE.RedFormat] });
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const run = spawnSync(resolve(executable), ["--check-game", outfile], { encoding: "utf8" });
const line = (run.stdout + run.stderr).match(/PLAYER_EXPORTS (.*)$/m);
assert(line, (run.stdout + run.stderr).slice(-1500));
const { empty, count, width, formats } = JSON.parse(line[1]);
assert.deepEqual(empty, [], "exported without a value");
assert.equal(width, 2);
assert.deepEqual(formats, [1023, 1030, 1028]);
console.log(`PASS all ${count} exported names have a value`);
