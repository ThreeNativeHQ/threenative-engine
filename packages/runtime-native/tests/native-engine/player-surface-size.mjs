// The canvas a game reads is the player's drawing buffer: `--width 640 --height 480` gives a 4:3
// canvas, so core's viewport sets a 4:3 camera aspect instead of drawing a 16:9 projection squeezed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-surface-size.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-surface-size-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { canvas, platform } from ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
globalThis.tn.__startupError = "SURFACE_SIZE " + JSON.stringify([canvas.width, canvas.height, canvas.clientWidth,
  canvas.clientHeight, platform.renderer.readSize(), platform.viewport.readSize()]);
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const run = spawnSync(resolve(executable), ["--check-game", outfile], {
  encoding: "utf8",
  env: { ...process.env, TN_PLAYER_WIDTH: "640", TN_PLAYER_HEIGHT: "480" },
});
const line = (run.stdout + run.stderr).match(/SURFACE_SIZE (.*)$/m);
assert(line, run.stdout + run.stderr);
assert.deepEqual(JSON.parse(line[1]), [640, 480, 640, 480, [640, 480], { width: 640, height: 480, aspect: 640 / 480 }]);
console.log("PASS the canvas reports the player's drawing buffer size");
