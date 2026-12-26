// A web game's own loading code on the real V8 player: fetch and GLTFLoader over the cooked package,
// three's scene lookups and class statics, a package of any size, and the refusal of a damaged file alone.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-web-loading.mjs <tn-native-engine-player-v8>");
await mkdir(resolve(native, "build"), { recursive: true });
const work = await mkdtemp(resolve(native, "build/player-web-loading-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const { build } = createRequire(resolve(native, "package.json"))("esbuild");
const writer = resolve(work, "package-writer.mjs");
await build({ entryPoints: [resolve(native, "../assets/src/native-package.ts")], outfile: writer,
  bundle: true, platform: "node", format: "esm", logLevel: "silent" });
const { writeNativePackage } = await import(writer);

// One triangle whose positions are in a second file of the package.
const triangle = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
const model = Buffer.from(JSON.stringify({
  asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
  bufferViews: [{ buffer: 0, byteLength: triangle.length }], buffers: [{ uri: "tri%20a.bin", byteLength: triangle.length }],
}));
const cooked = resolve(work, "assets.tnpk");
await writeFile(cooked, writeNativePackage([
  { name: "/models/gun.glb", kind: 6, data: Buffer.from("glTF-bytes"), uploadSize: 0 },
  { name: "/shared/images/a.jpg", kind: 1, data: Buffer.from("jpeg-bytes"), uploadSize: 0 },
  { name: "/models/tri.gltf", kind: 6, data: model, uploadSize: 0 },
  { name: "models/tri a.bin", kind: 1, data: triangle, uploadSize: 0 },
  { name: "/unused.bin", kind: 1, data: Buffer.from("unused"), uploadSize: 0 },
]));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
const run = (assets) => spawnSync(resolve(executable), ["--check-game", outfile], { encoding: "utf8",
  env: { ...process.env, SDL_AUDIO_DRIVER: "dummy", TN_NATIVE_ASSET_PACKAGE: assets } });

// Vite's three ways to name a file beside a module. The player has no such file, so the bundle carries it.
await writeFile(resolve(work, "beside.bin"), "beside-bytes");
await writeFile(resolve(work, "beside.html"), "<p>beside</p>");
await writeFile(entry, `
import besideUrl from "./beside.bin?url";
import besideText from "./beside.html?raw";
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { AnimationClip, Bone, Group, Mesh, Object3D, PerspectiveCamera, Scene } from "three";
const check = (value, name) => { if (!value) throw Error("WEB_LOADING_CHECK: " + name); };
globalThis.tn.__booting = true;
(async () => {
  check(typeof console.debug === "function", "console.debug");
  const text = async (url) => String.fromCharCode(...new Uint8Array(await (await fetch(url)).arrayBuffer()));
  check(await text("models/gun.glb") === "glTF-bytes", "fetch reads a model entry's file");
  check(await text("models/../shared/images/a.jpg") === "jpeg-bytes", "fetch resolves a parent folder");
  check(await text("/../shared/./images/a.jpg") === "jpeg-bytes", "a parent of the root is the root");

  check(await text(besideUrl) === "beside-bytes", "?url names a file beside the module");
  check(await text((await import("./beside.bin?url")).default) === "beside-bytes", "a lazy ?url");
  check(await text(new URL("./beside.bin", import.meta.url).href) === "beside-bytes", "new URL(file, import.meta.url)");
  check(besideText === "<p>beside</p>", "?raw is the file's text");

  try {
    const { scene } = (await globalThis.tn.loadAsset("model", "models/tri.gltf")).value;
    check(scene.children[0].geometry.getAttribute("position").getX(1) === 1, "a model reads its second file");
  } catch (error) {
    if (!/TN_NATIVE_GLTF_UNAVAILABLE/.test(error.message)) throw error;
    globalThis.tn.log("NO_GLTF");
  }

  check(atob("dG4=") === "tn" && btoa("tn") === "dG4=", "atob and btoa");
  let malformed;
  try { atob("d"); } catch (error) { malformed = error; }
  check(malformed, "atob refuses malformed text");
  const audio = new AudioContext();
  const shelf = new BiquadFilterNode(audio, { type: "highshelf", frequency: 1200, gain: 4 });
  check(shelf.type === "highshelf" && shelf.frequency.value === 1200 && shelf.gain.value === 4, "new BiquadFilterNode");
  const limiter = new DynamicsCompressorNode(audio, { threshold: -8, knee: 0, ratio: 20, attack: 0.002, release: 0.15 });
  check(limiter.threshold.value === -8 && limiter.ratio.value === 20, "new DynamicsCompressorNode");
  const gain = new GainNode(audio, { gain: 0.5 });
  check(gain.gain.value === 0.5 && new GainNode(audio).gain.value === 1, "new GainNode");
  const tone = new AudioBuffer({ length: 8, sampleRate: 44100, numberOfChannels: 1 });
  tone.getChannelData(0)[3] = 0.25;
  check(tone.length === 8 && tone.sampleRate === 44100 && tone.numberOfChannels === 1 && tone.getChannelData(0)[3] === 0.25, "new AudioBuffer");
  gain.connect(shelf).connect(limiter).connect(audio.destination);
  let refusedType;
  try { shelf.type = "notch"; } catch (error) { refusedType = error; }
  check(refusedType instanceof RangeError && shelf.type === "highshelf", "a filter type that does not filter is refused");

  const root = new Group(), mesh = new Mesh(), bone = new Bone(), plain = new Object3D();
  root.add(mesh, bone, plain);
  plain.userData = root.userData;
  plain.custom = 7;
  check(root.getObjectsByProperty("isObject3D", true).length === 4, "a property the native lookup does not name");
  check(root.getObjectsByProperty("isMesh", true)[0] === mesh, "a property it does");
  check(root.getObjectByProperty("custom", 7) === plain, "a property the game wrote");
  check(root.getObjectByProperty("custom", 8) === undefined, "no match");
  const into = [root];
  check(root.getObjectsByProperty("isBone", true, into) === into && into[1] === bone, "three's result argument");

  const walk = new AnimationClip("walk", 1, []);
  check(AnimationClip.findByName([walk], "walk") === walk && AnimationClip.findByName([walk], "run") === null, "findByName");
  globalThis.tn.scene = new Scene(); globalThis.tn.camera = new PerspectiveCamera(); globalThis.tn.onUpdate(() => {});
})().catch((error) => { globalThis.tn.__startupError = String(error?.message ?? error); })
  .finally(() => { globalThis.tn.__booting = false; });
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const loaded = run(cooked);
assert.equal(loaded.status, 0, `${loaded.stdout}\n${loaded.stderr}`);

// A sparse tail: the player holds the entries that the game used, so a package past 2 GiB loads too.
const large = resolve(work, "large.tnpk");
await copyFile(cooked, large);
const file = await open(large, "r+");
await file.truncate(2 * 1024 ** 3 + 1);
await file.close();
const big = run(large);
assert.equal(big.status, 0, `${big.stdout}\n${big.stderr}`);

// One damaged byte: the file that holds it is refused by its name at its first use, and no other file.
const damaged = resolve(work, "damaged.tnpk");
const damage = async (content) => {
  const bytes = await readFile(cooked);
  bytes[bytes.lastIndexOf(content)] ^= 1;
  await writeFile(damaged, bytes);
  return run(damaged);
};
const spare = await damage("unused"); // the entry that this game does not use
assert.equal(spare.status, 0, `${spare.stdout}\n${spare.stderr}`);
const refused = await damage("jpeg-bytes");
assert.equal(refused.status, 1, `${refused.stdout}\n${refused.stderr}`);
assert.match(refused.stdout + refused.stderr, /TN_PACKAGE_HASH: entry '\/shared\/images\/a\.jpg' is/);
// A model with a damaged second file is refused by that file's name, not as a model with a missing buffer.
if (!loaded.stdout.includes("NO_GLTF")) {
  const second = await damage(triangle);
  assert.equal(second.status, 1, `${second.stdout}\n${second.stderr}`);
  assert.match(second.stdout + second.stderr, /TN_PACKAGE_HASH: entry 'models\/tri a\.bin' is/);
}

// Models decode off the game thread (X017): timers keep their pace while three big models load, and the
// models are the ones that were asked for, made in the order of the calls.
const side = 1500;
const count = side * side;  // 81 MB in each model
const values = new Float32Array(count * 9);
for (let i = 0; i < values.length; i++) values[i] = (i % 1013) / 1013;
const heavy = (name) => Buffer.from(JSON.stringify({
  asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name, children: [1] }, { name: `${name}-child` }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 } }] }],
  accessors: [0, 1, 2].map((bufferView) => ({ bufferView, componentType: 5126, count, type: "VEC3", min: [0, 0, 0], max: [1, 1, 1] })),
  bufferViews: [0, 1, 2].map((i) => ({ buffer: 0, byteOffset: i * count * 12, byteLength: count * 12 })),
  buffers: [{ uri: `${name}.bin`, byteLength: values.byteLength }],
}));
const names = ["one", "two", "three"];
const heavyPackage = resolve(work, "heavy.tnpk");
await writeFile(heavyPackage, writeNativePackage(names.flatMap((name) => [
  { name: `/models/${name}.gltf`, kind: 6, data: heavy(name), uploadSize: 0 },
  { name: `models/${name}.bin`, kind: 1, data: Buffer.from(values.buffer), uploadSize: 0 },
])));
await writeFile(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { createAssetLoader } from ${JSON.stringify(resolve(native, "src/engine/player/core-assets.mjs"))};
import { PerspectiveCamera, Scene } from "three";
const check = (value, name) => { if (!value) throw Error("MODEL_LOAD_CHECK: " + name); };
globalThis.tn.__booting = true;
(async () => {
  const assets = createAssetLoader();
  let loading = true, longest = 0, last = performance.now();
  const beat = () => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; if (loading) setTimeout(beat); };
  setTimeout(beat);
  const began = performance.now();
  const models = await Promise.all(${JSON.stringify(names)}.map((name) => assets.model("models/" + name + ".gltf")));
  loading = false;
  const total = performance.now() - began;
  longest = Math.max(longest, performance.now() - last);
  const decode = assets.modelDecode.parseMs / 3;
  globalThis.tn.log("MODEL_LOAD:" + JSON.stringify({ total, decode, longest }));
  check(models.map((model) => model.scene.children[0].name).join() === "one,two,three", "each call gets its own model");
  const ids = models.flatMap((model) => [model.scene, model.scene.children[0], model.scene.children[0].children[0]].map(({ id }) => id));
  check(ids.every((id, i) => i % 3 === 0 || i < 3 || id > ids[i % 3 + (Math.floor(i / 3) - 1) * 3]), "ids follow the order of the calls: " + ids);
  check(longest < decode / 2, "the game thread stood still for " + longest + " ms of a " + decode + " ms decode");
  let refused = "";
  try { await assets.model("models/absent.gltf"); } catch (error) { refused = error.message; }
  check(/TN_NATIVE_ASSET_MISSING/.test(refused), "a missing model is refused by name: " + refused);
  // The game's own bytes: it may use its arrays again as soon as the call returns.
  const read = async (path) => new Uint8Array(await (await fetch(path)).arrayBuffer());
  const bytes = await read("models/one.gltf"), file = await read("models/one.bin");
  const asked = performance.now();
  const raw = globalThis.tn.loadGltf(bytes, new Map([["one.bin", file]]));
  const copied = performance.now() - asked;
  bytes.fill(0);
  file.fill(0);
  const position = (await raw).scene.children[0].geometry.getAttribute("position");
  for (const at of [1, 500000, ${count - 1}])
    check(position.getX(at) === Math.fround(((at * 3) % 1013) / 1013), "a reused array changed the model at " + at);
  globalThis.tn.log("RAW_MODEL_CALL_MS:" + copied);
  globalThis.tn.scene = new Scene(); globalThis.tn.camera = new PerspectiveCamera(); globalThis.tn.onUpdate(() => {});
})().catch((error) => { globalThis.tn.__startupError = String(error?.message ?? error); })
  .finally(() => { globalThis.tn.__booting = false; });
`);
await bundleNativeEngine({ entry, outfile, boot: false });
if (!loaded.stdout.includes("NO_GLTF")) {
  const heavyRun = run(heavyPackage);
  assert.equal(heavyRun.status, 0, `${heavyRun.stdout}\n${heavyRun.stderr}`);
  console.log(heavyRun.stdout.match(/MODEL_LOAD:.*/)[0], heavyRun.stdout.match(/RAW_MODEL_CALL_MS:.*/)[0]);
  // The player closes while one model decodes and two wait.
  await writeFile(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { createAssetLoader } from ${JSON.stringify(resolve(native, "src/engine/player/core-assets.mjs"))};
import { PerspectiveCamera, Scene } from "three";
const assets = createAssetLoader();
for (const name of ${JSON.stringify(names)})
  assets.model("models/" + name + ".gltf").then(() => globalThis.tn.log("LOADED_BEFORE_CLOSE"), () => {});
globalThis.tn.scene = new Scene(); globalThis.tn.camera = new PerspectiveCamera(); globalThis.tn.onUpdate(() => {});
`);
  await bundleNativeEngine({ entry, outfile, boot: false });
  const closing = run(heavyPackage);
  assert.equal(closing.status, 0, `closing during a decode: ${closing.signal}\n${closing.stdout}\n${closing.stderr}`);
  assert.doesNotMatch(closing.stdout, /LOADED_BEFORE_CLOSE[\s\S]*LOADED_BEFORE_CLOSE[\s\S]*LOADED_BEFORE_CLOSE/, "the player closed after the last load");
}
console.log("player-web-loading: ok");
