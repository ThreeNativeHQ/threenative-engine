// While shaders compile, the game's JavaScript still runs beside the render thread's encode of the previous frame.
// The poll for finished compiles used to wait for that encode in every frame, and the wait also held the present
// back for the next 120 frames (X061). Only the first step of a compile uses the renderer. The window is on a
// virtual X display, because the render thread runs only with a window.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-compile-overlap.mjs <tn-native-engine-player-v8>");
delete process.env.DISPLAY;
const work = await mkdtemp(resolve(native, "build/player-compile-overlap-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from "three";
import { MeshBasicNodeMaterial, WebGPURenderer } from "three/webgpu";
import { float, positionLocal, sin, vec3 } from "three/tsl";

const scene = new Scene();
scene.add(new Mesh(new BoxGeometry(), new MeshBasicMaterial({ color: 0xff8000 })));
const camera = new PerspectiveCamera();
camera.position.z = 5;
globalThis.tn.scene = scene;
globalThis.tn.camera = camera;
// Long shaders that differ, so the compile is open for some frames.
const later = new Scene();
for (let i = 0; i < 80; i += 1) {
  const material = new MeshBasicNodeMaterial();
  let value = float(i);
  for (let step = 0; step < 2000; step += 1) value = sin(value.add(positionLocal.x.mul(step + i)));
  material.colorNode = vec3(value, value, value);
  later.add(new Mesh(new BoxGeometry(), material));
}
const renderer = new WebGPURenderer({ canvas: { width: 8, height: 8 } });
let ticks = 0, settled = false;
const frame = () => {
  ticks += 1;
  if (ticks === 60) {
    globalThis.tn.log("COMPILE_BEGIN");
    renderer.compileAsync(later, camera).then(() => { settled = true; });
  }
  if (settled) return globalThis.tn.log("COMPILE_END");
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
`);
await bundleNativeEngine({ entry, outfile, boot: false, host: true });
const log = resolve(work, "player.log");
const run = spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", `
"$PLAYER" "$GAME" > "$LOG" 2>&1 &
P=$!
for i in $(seq 1 600); do grep -q COMPILE_END "$LOG" 2>/dev/null && break; kill -0 $P 2>/dev/null || break; sleep 0.2; done
kill $P
`], {
  encoding: "utf8",
  env: { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: log, SDL_AUDIO_DRIVER: "dummy", TN_PLAYER_METRICS: "1" },
  timeout: 150_000,
});
const output = existsSync(log) ? readFileSync(log, "utf8") : "";
const span = output.match(/COMPILE_BEGIN([\s\S]*?)COMPILE_END/u)?.[1];
assert(span, `the compile did not end (exit ${run.status})\n${output.slice(-2000)}${run.stderr ?? ""}`);
const frames = [...span.matchAll(/"renderBarriers":(\d+),"renderBarrierMs":([\d.e+-]+)/gu)].map(([, count, ms]) => [Number(count), Number(ms)]);
const waits = frames.reduce((sum, [count]) => sum + count, 0);
const ms = frames.reduce((sum, [, spent]) => sum + spent, 0);
console.log(`${frames.length} frames with a compile open: ${waits} waits for the render thread, ${ms.toFixed(2)} ms`);
// One wait is the first step. The old poll waited in each frame, so two frames tell them apart.
assert(frames.length >= 2, `the compile ended too soon to tell (${frames.length} frames)\n${span.slice(0, 1500)}`);
assert.equal(waits, 1, "a poll of an open compile waited for the render thread");
console.log("PASS the poll of an open compile does not wait for the render thread");
