// The JS handles a host binding makes end with the frame. The player freed none of them, so StressLab held 1.3 million
// after 100 frames, each a garbage collection root. A game that queries native physics every tick has to hold the
// same few after 150 ticks. CPU and GPU both run headless (no window), so it needs no display.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const QUERIES = 40;
const TICKS = 150;
const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-handles.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-handles-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
const physics = globalThis.__THREENATIVE_NATIVE__.physics.createSimulation({ gravity: { x: 0, y: -9.81, z: 0 } });
physics.createBody({ type: "fixed", mass: 0, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
  collisionLayer: 1, collisionMask: 65535, sensor: false, shape: { kind: "box", x: 1, y: 1, z: 1 } });
physics.step(1 / 60);
let ticks = 0, found = 0;
globalThis.tn.onUpdate(() => {
  for (let i = 0; i < ${QUERIES}; i++)
    found += physics.intersectPoint({ position: { x: 0, y: 0, z: 0 }, collisionMask: 65535, maxResults: 4 }).length;
  if (++ticks === ${TICKS}) globalThis.tn.log("HANDLES_DONE " + found);
});
`);
await bundleNativeEngine({ entry, outfile, boot: false, host: true });
const env = { ...process.env, SDL_VIDEODRIVER: "dummy", SDL_AUDIO_DRIVER: "dummy", TN_PLAYER_CROSSINGS: "1" };
delete env.TN_PLAYTEST_MAILBOX_ROOT;
const child = spawn(resolve(executable), [outfile], { env });
const closed = once(child, "close");
let output = "";
const read = (chunk) => {
  output += chunk;
  // SIGTERM is SDL's quit: the player leaves its loop and prints the crossing histogram.
  if (output.includes("HANDLES_DONE")) child.kill("SIGTERM");
};
child.stdout.on("data", read);
child.stderr.on("data", read);
const timer = setTimeout(() => child.kill("SIGKILL"), 120_000);
await closed;
clearTimeout(timer);
const found = Number(output.match(/HANDLES_DONE (\d+)/)?.[1]);
assert.equal(found, QUERIES * TICKS, `every query finds the box: ${output.slice(-2000)}`);
const line = output.split("\n").find((text) => text.startsWith("TN_PLAYER_CROSSINGS:"));
assert(line, `no crossing report: ${output.slice(-2000)}`);
const { liveHandles } = JSON.parse(line.slice("TN_PLAYER_CROSSINGS:".length));
assert(Number.isFinite(liveHandles), "the report carries no liveHandles");
// One frame's catch-up ticks may still be held at exit; the leak held every query of the run.
assert(liveHandles < QUERIES * TICKS, `${liveHandles} JS handles live after ${TICKS} ticks`);
console.log(`PASS ${liveHandles} JS handles live after ${QUERIES * TICKS} physics queries`);
