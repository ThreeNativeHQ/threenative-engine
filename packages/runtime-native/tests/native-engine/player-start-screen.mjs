// The web UI's start screen stands on the V8 player's window while the game still loads, as it does on the web.
// The game loads 40 files one after the other, each with 50 ms of work, and publishes its scene after the last.
// Frames must be presented between the loads, and the frame a player sees in the middle must hold the page.
// Red without either half: a player that presents nothing before the scene exists, or a fetch that settles in
// the same turn and so holds the thread until the last file.
//   node packages/runtime-native/tests/native-engine/player-start-screen.mjs <tn-native-engine-player-v8>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const repo = resolve(native, "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-start-screen.mjs <tn-native-engine-player-v8>");
const require = createRequire(resolve(native, "package.json"));
const { PNG } = createRequire(resolve(repo, "packages/assets/package.json"))("pngjs");
const work = await mkdtemp(resolve(native, "build/player-start-screen-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));

const FILES = 40;
const writer = resolve(work, "package-writer.mjs");
await require("esbuild").build({ entryPoints: [resolve(native, "../assets/src/native-package.ts")], outfile: writer,
  bundle: true, platform: "node", format: "esm", logLevel: "silent" });
const { writeNativePackage } = await import(writer);
const cooked = resolve(work, "assets.tnpk");
await writeFile(cooked, writeNativePackage(Array.from({ length: FILES }, (_, index) =>
  ({ name: `/part-${index}.bin`, kind: 6, data: Buffer.from("part"), uploadSize: 0 }))));

const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { PerspectiveCamera, Scene } from "three";
globalThis.tn.__booting = true;
let frames = 0;
const count = () => { frames++; requestAnimationFrame(count); };
requestAnimationFrame(count);
(async () => {
  for (let index = 0; index < ${FILES}; index++) {
    await (await fetch("part-" + index + ".bin")).arrayBuffer();
    const until = performance.now() + 50;
    while (performance.now() < until);
  }
  globalThis.tn.log("START_SCREEN_FRAMES " + frames);
  globalThis.tn.scene = new Scene();
  globalThis.tn.camera = new PerspectiveCamera();
  globalThis.tn.onUpdate(() => {});
  if (!globalThis.process?.env?.TN_START_SCREEN_HOLD) globalThis.tn.__booting = false;
})().catch((error) => { globalThis.tn.__startupError = String(error?.stack ?? error); });
`);
await bundleNativeEngine({ entry, outfile, boot: false });
mkdirSync(resolve(work, "ui"));
await writeFile(resolve(work, "ui/index.html"), `<!doctype html><html><body style="margin:0;background:#00ff00">
<div style="position:fixed;left:0;top:92%;width:100%;height:8%;background:linear-gradient(90deg,#ff0000,#ffff00,#0000ff)"></div>
</body></html>`);

const play = (name, steps, env = {}) => {
  const scenario = resolve(work, `${name}.playtest.json`);
  const artifacts = resolve(work, name);
  return writeFile(scenario, JSON.stringify({ schemaVersion: 1, name, target: "desktop", warmupFrames: 0, steps })).then(() => {
    const run = spawnSync(process.execPath, [resolve(repo, "packages/playtest/dist/runner/cli.js"), scenario,
      "--target", "desktop", "--executable", resolve(executable), "--host-arg", outfile, "--artifacts", artifacts],
    { encoding: "utf8", maxBuffer: 1 << 28, env: { ...process.env, SDL_AUDIO_DRIVER: "dummy", TN_NATIVE_ASSET_PACKAGE: cooked, ...env } });
    let report = {};
    try { report = JSON.parse(run.stdout); } catch { /* reported below */ }
    const logged = (report.observations?.console ?? []).map((line) => line.text).join("\n");
    return { artifacts, logged, why: `runner exit ${run.status}; ${JSON.stringify(report.diagnostics ?? run.stderr.slice(-800))}\n${logged.slice(-1200)}` };
  });
};

const loaded = await play("loads", [{ label: "loaded", waitTicks: 240, release: true }]);
const frames = Number(/START_SCREEN_FRAMES (\d+)/u.exec(loaded.logged)?.[1] ?? Number.NaN);
// The runner advances many ticks per picture, so few pictures fall inside two seconds. A held thread draws none.
assert(frames >= 3, `${frames} frames ran during ${FILES} loads of 50 ms: ${loaded.why}`);

// The same game, held before its scene counts as published: only the page can be on the window.
const held = await play("held", [{ label: "start-screen", waitTicks: 240, release: true, screenshot: "start" }], { TN_START_SCREEN_HOLD: "1" });
const file = resolve(held.artifacts, "start.png");
assert(existsSync(file), `no frame was captured before the scene exists: ${held.why}`);
const png = PNG.sync.read(readFileSync(file));
const at = (Math.floor(png.height / 2) * png.width + Math.floor(png.width / 2)) * 4;
assert.deepEqual([...png.data.subarray(at, at + 3)].map((value) => Math.round(value / 255)), [0, 1, 0], "the page is not on the window");
console.log(`PASS the start screen stands while the game loads (${frames} frames during ${FILES} loads)`);
