// three's uniform hooks: onFrameUpdate runs once in a frame, onRenderUpdate once in a render, with that render's camera
// and scene. The player draws the main scene after the frame callback, so a target or an overlay that is drawn after
// render() must not leave its own camera's values behind for the main scene.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-uniform-hooks.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-uniform-hooks-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Mesh, OrthographicCamera, PerspectiveCamera, PlaneGeometry, RenderTarget, Scene } from "three";
import { MeshBasicNodeMaterial, WebGPURenderer } from "three/webgpu";
import { uniform, vec3 } from "three/tsl";

const named = (camera, name) => { camera.name = name; camera.position.z = 5; return camera; };
const main = named(new PerspectiveCamera(), "main"), side = named(new OrthographicCamera(-1, 1, 1, -1, 0.1, 10), "side");
const flat = named(new OrthographicCamera(-1, 1, 1, -1, 0.1, 10), "flat");
const frames = [], renders = [];
const pulse = uniform(0).onFrameUpdate(({ frameId }) => { frames.push(frameId); return 0; });
const height = uniform(0).onRenderUpdate(({ camera, scene }) => { renders.push((camera?.name ?? "none") + (scene === undefined ? "?" : "")); return 1; });
const scene = new Scene(), overlay = new Scene();
scene.add(new Mesh(new PlaneGeometry(2, 2), Object.assign(new MeshBasicNodeMaterial(), { colorNode: vec3(height.add(pulse)) })));
const renderer = new WebGPURenderer({ canvas: { width: 8, height: 8 } });
const target = new RenderTarget(4, 4);
const draw = () => { renderer.setRenderTarget(target); renderer.render(scene, side); renderer.setRenderTarget(null); };
let step = 0;
globalThis.tn.scene = scene;
globalThis.tn.camera = main;
globalThis.tn.onUpdate(() => {
  if (!globalThis.tn.hasRenderer() || ++step > 6) return;
  frames.length = renders.length = 0;
  draw(); draw();
  renderer.render(scene, main);
  draw();
  renderer.renderOverlay(overlay, flat);
  if (step === 6) globalThis.tn.log("UNIFORM_HOOKS " + JSON.stringify({ frames: frames.length, renders }));
});
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const child = spawn(executable, [outfile], { env: { ...process.env, SDL_VIDEODRIVER: "dummy", SDL_AUDIO_DRIVER: "dummy" } });
let output = "";
const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
const read = (chunk) => {
  output += chunk;
  if (/UNIFORM_HOOKS .*\n/u.test(output)) child.kill("SIGKILL");
};
child.stdout.on("data", read);
child.stderr.on("data", read);
await new Promise((done) => child.once("close", done));
clearTimeout(timer);
const line = output.match(/UNIFORM_HOOKS (\{.*\})/u);
assert(line, output.slice(-2000));
const { frames, renders } = JSON.parse(line[1]);
assert.equal(frames, 1, `the frame hook ran ${frames} times in one frame`);
assert.deepEqual(renders.slice(0, 4), ["side", "side", "main", "side"], renders.join());
assert.equal(renders.at(-1), "main", `the main scene would draw with the values of: ${renders.join()}`);
console.log("player uniform hooks: ok", renders.join());
