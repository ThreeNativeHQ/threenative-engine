// A game that changes its sample count in play keeps its world on the screen: a frame that waits for its present
// goes out before the renderer replaces the picture it shows. It once showed black instead, one frame for each change.
// It needs Xvfb and ffmpeg.
//   node packages/runtime-native/tests/native-engine/player-target-change.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-target-change.mjs <tn-native-engine-player-v8>");
if (!process.env.TN_TARGET_CHANGE_DISPLAY) {
  const env = { ...process.env, TN_TARGET_CHANGE_DISPLAY: "1", TN_XVFB_SCREEN: "640x360x24" };
  delete env.DISPLAY;
  delete env.WAYLAND_DISPLAY;
  const run = spawnSync("sh", [resolve(native, "../../scripts/xvfb.sh"), process.execPath, ...process.argv.slice(1)], { env, stdio: "inherit" });
  process.exit(run.status ?? 1);
}
const work = await mkdtemp(resolve(native, "build/player-target-change-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
// The page is empty: it makes the player take the web HUD's path, and shows nothing.
mkdirSync(resolve(work, "ui"));
writeFileSync(resolve(work, "ui/index.html"), "<!doctype html><html><body style='background:transparent'></body></html>");
writeFileSync(entry, `
import { Color, PerspectiveCamera, Scene } from "three";
const scene = globalThis.tn.scene = new Scene();
scene.background = new Color(1, 1, 1);
globalThis.tn.camera = new PerspectiveCamera();
let frame = 0, changes = 0;
globalThis.tn.onUpdate(() => {});
globalThis.tn.onFrame(() => {
  globalThis.tn.pipelineCounts();  // reaches the renderer, so each present waits for the next frame
  if (++frame % 10 === 0) globalThis.tn.log("CHANGES " + ++changes);
  globalThis.tn.setRendererState({ toneMapping: 0, toneMappingExposure: 1, outputColorSpace: "srgb",
    shadowMap: { enabled: false, type: 1 }, samples: changes % 2 ? 4 : 1 });
});
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const player = spawn("stdbuf", ["-oL", resolve(executable), outfile], {
  env: { ...process.env, SDL_VIDEODRIVER: "x11", SDL_AUDIODRIVER: "dummy", TN_PLAYER_WIDTH: "640", TN_PLAYER_HEIGHT: "360" },
});
process.prependOnceListener("exit", () => player.kill("SIGKILL"));
let log = "";
for (const stream of [player.stdout, player.stderr]) stream.on("data", (chunk) => { log += chunk; });
const changes = () => Number(log.match(/CHANGES (\d+)/gu)?.at(-1)?.slice(8) ?? 0);
for (let i = 0; i < 600 && changes() < 5; i++) await new Promise((done) => setTimeout(done, 100));
assert(changes() >= 5, `the game did not start\n${log.slice(-2000)}`);
const before = changes();
const raw = resolve(work, "screen.gray");
const capture = spawn("ffmpeg", ["-v", "error", "-f", "x11grab", "-framerate", "240", "-video_size", "16x16", "-i",
  `${process.env.DISPLAY}+312,172`, "-t", "8", "-fps_mode", "passthrough", "-pix_fmt", "gray", "-f", "rawvideo", raw], { stdio: "inherit" });
const code = await new Promise((done) => capture.once("exit", done));
assert.equal(code, 0, "ffmpeg could not capture the display");
const during = changes() - before;
assert(during >= 5, `only ${during} changes in the capture`);
const pixels = readFileSync(raw);
let dark = 0;
let shown = 0;
for (let at = 0; at + 256 <= pixels.length; at += 256) {
  shown++;
  if (pixels[at + 136] < 128) dark++;
}
assert(shown > 200, `only ${shown} captures`);
assert.equal(dark, 0, `${dark} of ${shown} captures show no world, over ${during} changes of the sample count`);
console.log(`PASS the world stays on the screen over ${during} changes of the sample count (${shown} captures)`);
process.exit(0);  // the exit handlers stop the player
