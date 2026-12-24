// A vertex walk (`getX(i)` up to `count`) reads the attribute's array in JS, as in three. One engine call
// per read made a large game's load cross 48 million times, 5.8 million of them `geometry.attributes.x` lookups. The values stay three's: past the end, a
// normalized lane, an engine write, a regrouped or shortened attribute, a copy.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-attribute-reads.mjs <tn-native-engine-player-v8>");
const work = await mkdtemp(resolve(native, "build/player-attribute-reads-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import ${JSON.stringify(resolve(native, "src/engine/player/core-host.mjs"))};
import { BoxGeometry, BufferAttribute, Float32BufferAttribute, InstancedBufferAttribute, Matrix4 } from "three";
const crossings = () => Object.values(JSON.parse(globalThis.__tnCrossingHistogram())).reduce((sum, count) => sum + count, 0);
const walk = (attribute) => {
  let sum = 0;
  for (let i = 0; i < attribute.count; i++) sum += attribute.getX(i) + attribute.getY(i) + attribute.getZ(i) + attribute.getComponent(i, 1);
  return sum;
};
const big = new BufferAttribute(new Float32Array(30000).fill(1), 3);
const instanced = new InstancedBufferAttribute(new Float32Array(30000).fill(2), 3);
const before = crossings();
const sums = [walk(big), walk(instanced)];
const geometry = new BoxGeometry(2, 2, 2);
let looked = 0;
for (let i = 0; i < 20000; i++) looked += Math.abs(geometry.attributes.position.getX(i % geometry.attributes.position.count));
const crossed = crossings() - before;
const replaced = new Float32BufferAttribute([7, 0, 0], 3);
geometry.setAttribute("position", replaced);
const lookups = [looked, geometry.attributes.position === replaced, geometry.getAttribute("position").getX(0)];
geometry.deleteAttribute("normal");
lookups.push(geometry.attributes.normal === undefined);
geometry.computeVertexNormals();
lookups.push(geometry.attributes.normal?.count, geometry.clone().attributes.position === replaced);

const plain = new Float32BufferAttribute([1, 2, 3, 4, 5, 6], 3);
const values = [plain.getX(1), plain.getX(2) === undefined, plain.getX(-1) === undefined, plain.getW(0)];
plain.setX(0, 9);
plain.applyMatrix4(new Matrix4().makeTranslation(1, 0, 0));
const written = [plain.getX(0), plain.getX(1)];
plain.count = 1;
const shortened = plain.count;
plain.itemSize = 2;
const regrouped = [plain.itemSize, plain.count, plain.getY(2)];
plain.copy(new BufferAttribute(new Uint8Array([0, 255, 51, 0]), 1, true));
const copied = [plain.count, plain.itemSize, plain.normalized, plain.getX(1), plain.getX(2)];
plain.normalized = false;
const raw = plain.getX(1);
const { position } = new BoxGeometry(2, 2, 2).attributes;
const box = [position.count, Math.abs(position.getX(0))];
globalThis.tn.__startupError = "ATTRIBUTE_READS " + JSON.stringify({ sums, crossed, lookups, values, written, shortened, regrouped, copied, raw, box });
`);
await bundleNativeEngine({ entry, outfile, boot: false });
const run = spawnSync(resolve(executable), ["--check-game", outfile], { encoding: "utf8", env: { ...process.env, TN_PLAYER_CROSSINGS: "1" } });
const line = (run.stdout + run.stderr).match(/ATTRIBUTE_READS (.*)$/m);
assert(line, run.stdout + run.stderr);
const { crossed, ...got } = JSON.parse(line[1]);
assert.deepEqual(got, {
  sums: [40000, 80000],
  lookups: [20000, true, 7, true, 1, false],
  values: [4, true, true, 4],
  written: [10, 5],
  shortened: 1,
  regrouped: [2, 3, 6],
  copied: [4, 1, true, 1, 0.2],
  raw: 255,
  box: [24, 1],
});
assert(crossed < 100, `walking 40,000 vertices crossed to the engine ${crossed} times`);
console.log(`PASS a vertex walk reads the attribute's array in JS (${crossed} crossings for 40,000 vertices)`);
