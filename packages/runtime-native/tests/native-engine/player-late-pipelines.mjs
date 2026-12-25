// After the loading cover is gone, a new material or a new shadow caster compiles beside the frame, never in it: the
// driver held a frame of a real game 60 to 180 ms for one compile. The object draws, with its shadow, once its
// pipelines are there.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-late-pipelines.mjs <tn-native-engine-player-v8>");
delete process.env.DISPLAY;
const work = await mkdtemp(resolve(native, "build/player-late-pipelines-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { BoxGeometry, DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Scene } from "three";
import { MeshStandardNodeMaterial, WebGPURenderer } from "three/webgpu";
import { float, positionLocal, sin, vec3 } from "three/tsl";

const renderer = new WebGPURenderer({ canvas: { width: 8, height: 8 } });
renderer.shadowMap.enabled = true;
const scene = new Scene();
const light = new DirectionalLight(0xffffff, 3);
light.position.set(3, 6, 4);
light.castShadow = true;
scene.add(light);
const floor = new Mesh(new PlaneGeometry(20, 20), new MeshStandardMaterial({ color: 0x808080 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
const box = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ color: 0xff8000 }));
box.position.y = 1;
box.castShadow = true;
scene.add(floor, box);
const camera = new PerspectiveCamera(50, 1, 0.1, 100);
camera.position.set(0, 4, 8);
camera.lookAt(0, 0, 0);
globalThis.tn.setPresentationHeld(true);

let ticks = 0;
const frame = () => {
  ticks += 1;
  if (ticks === 60) {
    globalThis.tn.setPresentationHeld(false);
    globalThis.tn.log("REVEALED");
  }
  if (ticks === 90) {
    // A graph of its own for the colour and one that moves the vertices, so the shadow pass needs a new program too.
    const material = new MeshStandardNodeMaterial();
    let value = float(1);
    for (let step = 0; step < 200; step += 1) value = sin(value.add(positionLocal.x.mul(step + 1)));
    material.colorNode = vec3(value, 0.5, 0.2);
    material.positionNode = positionLocal.add(vec3(0, sin(positionLocal.x).mul(0.1), 0));
    const late = new Mesh(new BoxGeometry(), material);
    late.position.set(2, 1, 0);
    late.castShadow = true;
    scene.add(late);
    globalThis.tn.log("LATE_ADDED");
    globalThis.tn.log("COUNTS:" + JSON.stringify(globalThis.tn.pipelineCounts()));
  }
  if (ticks === 400) {
    globalThis.tn.log("COUNTS:" + JSON.stringify(globalThis.tn.pipelineCounts()));
    return globalThis.tn.log("LATE_END");
  }
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
`);
await bundleNativeEngine({ entry, outfile, boot: false, host: true });
const log = resolve(work, "player.log");
const run = spawnSync("sh", [resolve(native, "scripts/xvfb.sh"), "sh", "-c", `
"$PLAYER" "$GAME" > "$LOG" 2>&1 &
P=$!
for i in $(seq 1 600); do grep -q LATE_END "$LOG" 2>/dev/null && break; kill -0 $P 2>/dev/null || break; sleep 0.2; done
kill $P
`], {
  encoding: "utf8",
  env: { ...process.env, PLAYER: resolve(executable), GAME: outfile, LOG: log, SDL_AUDIO_DRIVER: "dummy", TN_PLAYER_METRICS: "1" },
  timeout: 150_000,
});
const output = existsSync(log) ? readFileSync(log, "utf8") : "";
const span = output.match(/LATE_ADDED([\s\S]*?)LATE_END/u)?.[1];
assert(span, `the scene did not finish (exit ${run.status})\n${output.slice(-2000)}${run.stderr ?? ""}`);
const compiles = [...span.matchAll(/"compiles":(\[\[.*?\]\])/gu)]
  .flatMap(([, rows]) => JSON.parse(rows))
  .filter(([kind]) => kind === "pipeline");
const inFrame = compiles.filter(([, , , , worker]) => !worker);
console.log(`${compiles.length} pipelines after the late mesh, ${inFrame.length} in a frame:`,
  inFrame.map(([, at, ms]) => `${at} ${ms.toFixed(1)} ms`).join(", "));
assert(compiles.length > 0, "the late mesh compiled nothing, so the test proves nothing");
assert.equal(inFrame.length, 0, "a pipeline compiled inside a drawn frame");
console.log("PASS a late material and its shadow compile beside the frame");
// The same pipelines in the engine's own count, which core's TN_WARMUP reports.
const [before, after] = [...output.matchAll(/COUNTS:(\{.*?\})/gu)].map(([, counts]) => JSON.parse(counts));
assert.equal(after.creations - before.creations, compiles.length, "the engine counts another number of pipelines");
assert.deepEqual([after.pending, after.failures], [0, 0]);
console.log("PASS the engine counts its own pipelines");
