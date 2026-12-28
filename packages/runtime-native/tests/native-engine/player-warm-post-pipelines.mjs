// A warm-up before the first render() compiles the pipelines that the game's RenderPipeline draws. Its post graph sets
// the scene pass's colour targets and sample count, so a warm-up without it built every material for a pass the game
// never drew, and the first frame compiled them all again on the game thread (13 s of black screen in a large game).
// The same scene therefore compiles as many pipelines with a warm-up as without one.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-warm-post-pipelines.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-warm-post-pipelines-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));

const compiles = async (warm) => {
  const entry = resolve(work, `${warm}.ts`);
  const outfile = resolve(work, `${warm}.js`);
  await writeFile(entry, `
import { AmbientLight, BoxGeometry, DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene } from "three";
import { mrt, normalView, output, pass } from "three/tsl";
import { RenderPipeline, WebGPURenderer } from "three/webgpu";
const scene = new Scene();
const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 100);
camera.position.z = 6;
[{}, { flatShading: true }, { transparent: true, opacity: 0.5 }, { alphaTest: 0.5 }].forEach((look, i) => {
  const box = new Mesh(new BoxGeometry(), new MeshStandardMaterial(look));
  box.position.x = i * 1.5 - 2;
  scene.add(box);
});
scene.add(new DirectionalLight(0xffffff, 3), new AmbientLight(0xffffff, 0.4));
globalThis.tn.scene = scene;
globalThis.tn.camera = camera;
const renderer = new WebGPURenderer({ canvas: { width: 1280, height: 720 }, antialias: true });
const world = pass(scene, camera);
world.setMRT(mrt({ output, normal: normalView }));
const pipeline = new RenderPipeline(renderer, world.getTextureNode("output").add(world.getTextureNode("normal").mul(0.1)));
let frame = 0;
const step = () => {
  pipeline.render();
  frame += 1;
  if (frame === 30) globalThis.tn.log("COMPILES " + globalThis.tn.renderInfo().pipelineCompiles + ".");
  else requestAnimationFrame(step);
};
const start = () => requestAnimationFrame(step);
if (${warm}) renderer.compileAsync(scene, camera).then(start);
else start();
`);
  await bundleNativeEngine({ entry, outfile, boot: false, host: true });
  const env = { ...process.env, SDL_VIDEODRIVER: "dummy", SDL_AUDIO_DRIVER: "dummy" };
  delete env.TN_PLAYTEST_MAILBOX_ROOT;
  const child = spawn(resolve(executable), [outfile], { env });
  let text = "";
  const found = await new Promise((done) => {
    const timer = setTimeout(() => done(undefined), 60_000);
    const read = (chunk) => {
      text += chunk;
      const count = text.match(/COMPILES (\d+)\./u)?.[1];
      if (count !== undefined) { clearTimeout(timer); done(Number(count)); }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("close", () => { clearTimeout(timer); done(undefined); });
  });
  child.kill();
  assert(found !== undefined, `the player drew no 30 frames (warm ${warm}):\n${text.slice(-2000)}`);
  return found;
};
const cold = await compiles(false);
const warm = await compiles(true);
assert(cold > 4, `the scene compiles its materials: ${cold}`);
assert.equal(warm, cold, `a warm-up builds only pipelines the game draws: ${warm} with it, ${cold} without`);
console.log(`PASS a warm-up compiles the post graph's pipelines (${cold})`);
