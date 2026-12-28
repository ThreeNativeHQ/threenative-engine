// Instance and vertex writes reach the picture by each path that three allows: setMatrixAt/setColorAt/setXYZ, a write
// into `attribute.array`, and a write into the typed array that the attribute was made from. The partial upload copies
// only the ranges it was told of, so a frame that mixes the paths must not lose one of them.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-item-writes.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-item-writes-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, OrthographicCamera,
  PerspectiveCamera, PlaneGeometry, RenderTarget, Scene } from "three";
import { WebGPURenderer } from "three/webgpu";

// Eight cells in a row, one pixel each. An instance at y = 0 shows, one at y = 9 does not.
const N = 8, away = 9;
const camera = new OrthographicCamera(0, N, 0.5, -0.5, 0.1, 10);
camera.position.z = 5;
const place = (i, y) => new Matrix4().makeTranslation(i + 0.5, y, 0);
const scene = new Scene();
const mesh = new InstancedMesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ color: 0xffffff }), N);
mesh.frustumCulled = false;
const placed = new Float32Array(N * 16);
for (let i = 0; i < N; i += 1) place(i, away).toArray(placed, i * 16);
mesh.instanceMatrix = new InstancedBufferAttribute(placed, 16);
for (let i = 0; i < N; i += 1) mesh.setColorAt(i, new Color(1, 1, 1));
scene.add(mesh);
const renderer = new WebGPURenderer({ canvas: { width: 8, height: 8 } });
const target = new RenderTarget(N, 1);
const y = (i) => i * 16 + 13;
const steps = [
  ["nothing", () => {}, "00000000"],
  ["setMatrixAt", () => { mesh.setMatrixAt(1, place(1, 0)); }, "01000000"],
  ["setMatrixAt and attribute.array", () => { mesh.setMatrixAt(3, place(3, 0)); mesh.instanceMatrix.array[y(6)] = 0; }, "01010010"],
  ["setMatrixAt and the source array", () => { mesh.setMatrixAt(1, place(1, away)); placed[y(4)] = 0; }, "00011010"],
  ["the source array alone", () => { placed[y(7)] = 0; }, "00011011"],
  ["attribute.array alone", () => { mesh.instanceMatrix.array[y(3)] = away; }, "00001011"],
  ["setComponent and setXYZW", () => { mesh.instanceMatrix.setComponent(0, 13, 0); mesh.instanceMatrix.setXYZW(2, 1, 0, 0, 0); }, "10001011"],
  ["setColorAt", () => { mesh.setColorAt(0, new Color(0, 0, 0)); mesh.setMatrixAt(5, place(5, 0)); }, "00001111"],
];
let step = 0, wait = 0, busy = false;
const bad = [];
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
globalThis.tn.onUpdate(() => {
  if (busy) return;
  if (step === steps.length) {
    step += 1;
    globalThis.tn.log(bad.length ? "ITEM_WRITES_BAD " + bad.join("; ") : "ITEM_WRITES_OK");
    return;
  }
  if (step > steps.length) return;
  if (wait === 0) {
    steps[step][1]();
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  wait += 1;
  if (wait < 3) return;
  busy = true;
  renderer.readRenderTargetPixelsAsync(target, 0, 0, N, 1).then((pixels) => {
    const row = Array.from({ length: N }, (_, i) => (pixels[i * 4] > 127 ? "1" : "0")).join("");
    if (row !== steps[step][2]) bad.push(steps[step][0] + ": " + row + ", expected " + steps[step][2]);
    step += 1; wait = 0; busy = false;
  });
});
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const env = { ...process.env, SDL_VIDEODRIVER: "dummy", SDL_AUDIO_DRIVER: "dummy" };
delete env.TN_PLAYTEST_MAILBOX_ROOT;
const child = spawn(resolve(executable), [outfile], { env });
let output = "";
const verdict = await new Promise((done) => {
  const timer = setTimeout(() => done("timeout"), 60_000);
  const read = (chunk) => {
    output += chunk;
    const match = output.match(/ITEM_WRITES_(?:OK|BAD[^\n]*)\n/u);
    if (match) { clearTimeout(timer); done(match[0].trim()); }
  };
  child.stdout.on("data", read);
  child.stderr.on("data", read);
  child.once("exit", () => { clearTimeout(timer); done("exited"); });
});
child.kill();
assert.equal(verdict, "ITEM_WRITES_OK", output.slice(-2000));
console.log("PASS each way to write an instance reaches the picture");
