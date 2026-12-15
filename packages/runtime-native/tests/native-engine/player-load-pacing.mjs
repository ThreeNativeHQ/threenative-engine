// PRD-986 fix 5: the player keeps its frame pacing when every CPU is busy. Runs the player idle and under one busy
// loop per CPU (nice 0, the stress-ng --cpu 0 load), alternating arms, and fails when the median loaded p99 presented
// interval exceeds the median idle p99 by more than --tolerance (default 15%). It also prints the V8 GC pauses that
// landed inside a frame (TN_DEBUG counters, PRD-986 Phase 2).
//
// usage: player-load-pacing.mjs <tn-native-engine-player-v8> [--game <bundle.js> --ready <log text>] [--seconds 20]
//        [--runs 2] [--tolerance 0.15] [--priority game|normal] [--json <file>]
// Without --game it bundles a scene with steady CPU and allocation work. A real window is required (DISPLAY or a
// Wayland socket on Linux): SDL's dummy driver presents nothing, so it measures no pacing. Exit 75: no display.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    game: { type: "string" }, ready: { type: "string" }, seconds: { type: "string", default: "20" },
    runs: { type: "string", default: "2" }, tolerance: { type: "string", default: "0.15" },
    priority: { type: "string", default: "game" }, json: { type: "string" },
  },
});
const executable = positionals[0];
assert(executable, "usage: player-load-pacing.mjs <tn-native-engine-player-v8> [options]");
const seconds = Number(values.seconds), runs = Number(values.runs), tolerance = Number(values.tolerance);
assert(seconds >= 5 && runs >= 1 && tolerance > 0, "--seconds >= 5, --runs >= 1, --tolerance > 0");
assert(["game", "normal"].includes(values.priority), "--priority game|normal");
if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  console.error("TN_LOAD_PACING_UNCHECKED: no display; the dummy video driver presents nothing");
  process.exit(75);
}

const work = await mkdtemp(resolve(native, "build/player-load-pacing-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
// The probe reads presented intervals: one requestAnimationFrame runs per presented frame (PRD-610), timed on the
// host wall clock. It starts after a warm-up, so startup and shader compiles stay out of the sample.
const probe = `
const wall = () => globalThis.__tnWallMs();
const intervals = [];
let last = 0, frames = 0, base = null;
const warmup = 120, target = ${Math.round(seconds * 60)};
const tick = () => { try { step(); } catch (error) { globalThis.tn.log("TN_LOAD_PACING_PROBE_ERROR " + (error?.stack ?? error)); } };
const step = () => {
  const now = wall();
  if (frames % 600 === 0) globalThis.tn.log("TN_LOAD_PACING_FRAMES " + frames);
  if (frames === warmup) base = globalThis.__tnEngineCounters?.() ?? {};
  if (++frames > warmup && last) intervals.push(now - last);
  last = now;
  if (intervals.length === target) {
    // GC over the measured frames only: the totals count from debug activation, startup included.
    const end = globalThis.__tnEngineCounters?.() ?? {};
    const since = (name) => end[name] === undefined ? undefined : Math.round((end[name] - (base[name] ?? 0)) * 1000) / 1000;
    globalThis.tn.log("TN_LOAD_PACING_RESULT " + JSON.stringify({ intervals, gc: {
      pauses: since("gcPauses"), major: since("gcMajorPauses"), inFrame: since("gcInFramePauses"),
      majorInFrame: since("gcMajorInFramePauses"), pauseMs: since("gcPauseMs") } }));
    return;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
`;
let outfile = values.game ? resolve(values.game) : resolve(work, "game.js");
if (!values.game) {
  const entry = resolve(work, "game.ts");
  // Steady game-thread work: 600 moving meshes and about 1 MB of short-lived objects per frame (young-generation GC).
  await writeFile(entry, `
import { BoxGeometry, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, DirectionalLight, AmbientLight } from "three";
const scene = new Scene();
const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 200);
camera.position.set(0, 0, 40);
scene.add(new AmbientLight(0xffffff, 0.4));
const sun = new DirectionalLight(0xffffff, 2); sun.position.set(5, 10, 7); scene.add(sun);
const geometry = new BoxGeometry(0.6, 0.6, 0.6);
const material = new MeshStandardMaterial({ color: 0x88aacc });
const meshes = [];
for (let i = 0; i < 600; i++) { const m = new Mesh(geometry, material); scene.add(m); meshes.push(m); }
globalThis.tn.scene = scene;
globalThis.tn.camera = camera;
let t = 0;
const work = () => {
  t += 1 / 60;
  for (let i = 0; i < meshes.length; i++) {
    const a = i * 0.37 + t;
    meshes[i].position.set(Math.cos(a) * (8 + (i % 20)), Math.sin(a * 1.3) * 10, Math.sin(a) * 6);
    meshes[i].rotation.set(a, a * 0.5, 0);
  }
  let garbage = [];
  for (let i = 0; i < 20000; i++) garbage.push({ x: i, y: [i, i + 1] });
  globalThis.__tnGarbage = garbage.length;
  requestAnimationFrame(work);
};
requestAnimationFrame(work);
${probe}`);
  await bundleNativeEngine({ entry, outfile, boot: false, host: true });
} else {
  // A real game: the probe rides in a second file the player loads after it (the game keeps its own loop).
  assert(values.ready === undefined || values.ready.length > 0, "--ready needs text");
  const combined = resolve(work, "game-with-probe.js");
  const { readFileSync } = await import("node:fs");
  writeFileSync(combined, `${readFileSync(outfile, "utf8")}\n;(() => {${probe}})();\n`);
  outfile = combined;
}

const burners = [];
const startLoad = () => {
  for (let i = 0; i < availableParallelism(); i++)
    burners.push(spawn(process.execPath, ["-e", "for(;;){}"], { stdio: "ignore" }));
};
const stopLoad = async () => {
  await Promise.all(burners.splice(0).map((b) => new Promise((done) => { b.once("exit", done); b.kill("SIGKILL"); })));
};
process.once("exit", () => { for (const b of burners) b.kill("SIGKILL"); });

const p99 = (values) => { const s = [...values].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.99) - 1)]; };
const median = (values) => { const s = [...values].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function run(loaded) {
  if (loaded) { startLoad(); await new Promise((done) => setTimeout(done, 1_000)); }
  const env = { ...process.env, SDL_AUDIO_DRIVER: "dummy", TN_DEBUG: "1", TN_PLAYER_PRIORITY: values.priority };
  delete env.TN_PLAYTEST_MAILBOX_ROOT;
  delete env.SDL_VIDEODRIVER;
  const child = spawn(resolve(executable), [outfile], { env });
  let output = "";
  let exit = "running";
  const closed = new Promise((done) => child.once("close", (code, signal) => { exit = `code=${code} signal=${signal}`; done(); }));
  const result = new Promise((done) => {
    const read = (chunk) => {
      output += chunk;
      const line = /TN_LOAD_PACING_RESULT (\{.*\})\r?\n/.exec(output);
      if (line) done(JSON.parse(line[1]));
    };
    child.stdout.on("data", read); child.stderr.on("data", read);
    closed.then(() => done(null));
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), (seconds * 4 + 90) * 1000);
  const measured = await result;
  child.kill(); await closed; clearTimeout(timer);
  if (loaded) await stopLoad();
  assert(measured, `player ended before TN_LOAD_PACING_RESULT (loaded=${loaded}, ${exit}): ${output.slice(-3000)}`);
  const priority = [...output.matchAll(/^TN_PROCESS_PRIORITY (.*?)\r?$/gm)].map((m) => m[1]).at(-1) ?? "none";
  const s = [...measured.intervals].sort((a, b) => a - b);
  return { loaded, p99: p99(s), p50: median(s), max: s.at(-1), frames: s.length, gc: measured.gc, priority };
}

const results = [];
for (let r = 0; r < runs; r++) for (const loaded of r % 2 ? [true, false] : [false, true]) {
  const one = await run(loaded);
  results.push(one);
  console.log(`run ${results.length} ${loaded ? "loaded" : "idle  "} p50=${one.p50.toFixed(2)} p99=${one.p99.toFixed(2)} max=${one.max.toFixed(2)} ms frames=${one.frames} gc=${JSON.stringify(one.gc)} priority="${one.priority}"`);
}
const idle = median(results.filter((r) => !r.loaded).map((r) => r.p99));
const loaded = median(results.filter((r) => r.loaded).map((r) => r.p99));
const ratio = loaded / idle;
const summary = { executable: resolve(executable), game: values.game ?? "synthetic", priority: values.priority, cpus: availableParallelism(),
  seconds, runs, tolerance, idleP99: idle, loadedP99: loaded, ratio, pass: ratio <= 1 + tolerance, results };
if (values.json) writeFileSync(values.json, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`TN_LOAD_PACING ${summary.pass ? "PASS" : "FAIL"} idle p99=${idle.toFixed(2)} ms loaded p99=${loaded.toFixed(2)} ms ratio=${ratio.toFixed(3)} (limit ${(1 + tolerance).toFixed(2)}) priority=${values.priority} cpus=${summary.cpus}`);
process.exit(summary.pass ? 0 : 1);
