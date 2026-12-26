// PRD-610: the player's game thread keeps its own cores (one L3 domain, or one physical core under a single
// L3) and every other player thread runs on the remaining CPUs (Linux desktop). On Midway a busy-waiting present worker sharing
// the game thread's core cost it 15 to 30% of its IPC. Placement is always on; the environment cannot opt out.
// PRD-859: the game thread wins the CPU. The frame-critical threads (game, `tn-render`, `tn-gpu`, `tn-jobs`) ask for
// nice -10 (setpriority, else rtkit). Its child processes (the web page) are raised too (player-ui-keyboard.mjs
// reads them); the player's own `tn-bg` workers run at nice 0, under the frame and not under other programs; every other thread (V8's worker pool, Dawn's swapchain queues) keeps its own
// priority, since lowering those stretched the loaded frame tail. A refused raise is reported, never fatal, and
// TN_PLAYER_PRIORITY=normal keeps the OS default. Values are read back from /proc (stat field 19).
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-thread-placement.mjs <tn-native-engine-player-v8> [--x11]");
// --x11 (under scripts/xvfb.sh): a presenter exists, so the GPU and render threads start and must be raised too.
const x11 = process.argv[3] === "--x11";
// The setting PRD-610 removed, assembled so its name never appears in the tree again. The player ignores it.
const removed = ["TN", "PLAYER", "MAIN", "CORE"].join("_");

const parseList = (text) => text.trim().split(",").flatMap((part) => {
  const [first, last = first] = part.split("-").map(Number);
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
});
const allowedOf = (pid, tid) => parseList(/Cpus_allowed_list:\s*(\S+)/.exec(readFileSync(`/proc/${pid}/task/${tid}/status`, "utf8"))[1]);
const allowed = allowedOf(process.pid, process.pid);
if (allowed.length < 4) {
  console.log(`SKIP fewer than four allowed CPUs (${allowed.join(",")})`);
  process.exit(0);
}
const work = await mkdtemp(resolve(native, "build/player-thread-placement-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Scene, PerspectiveCamera, Object3D } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
// PRD-986: the module starts the engine fork-join pool (tn-jobs) at load, before the player's first sweep: the
// game thread is raised before the bundle runs, so its pool threads inherit that nice value.
for (let i = 0; i < 1100; i++) { const node = new Object3D(); node.position.x = i * 0.01; globalThis.tn.scene.add(node); }
globalThis.tn.scene.__tnUpdateMatrixWorld(true, false);
globalThis.tn.scene.__tnUpdateMatrixWorld(true, false);
let frames = 0;
// PRD-986: the audio decode worker names itself tn-bg-audio; invalid bytes still start its thread. It starts inside
// one long frame, as the shader workers of a big scene do: no sweep runs until that frame ends.
const longFrame = () => {
  try { void new AudioContext().decodeAudioData(new ArrayBuffer(8)).catch(() => {}); } catch {}
  globalThis.tn.log("PLACEMENT_LONG_FRAME");
  for (const end = performance.now() + 1500; performance.now() < end;);
  globalThis.tn.log("PLACEMENT_LONG_FRAME_END");
};
const frame = () => { if (++frames === 30) longFrame(); if (frames === 90) globalThis.tn.log("PLACEMENT_READY"); requestAnimationFrame(frame); };
requestAnimationFrame(frame);
`);
await bundleNativeEngine({ entry, outfile, boot: false, host: true });

// Field 19 of /proc/<pid>/task/<tid>/stat; the name field (2) may hold spaces, so count from its closing paren.
const niceOf = (pid, tid) => Number(readFileSync(`/proc/${pid}/task/${tid}/stat`, "utf8").split(") ")[1].split(" ")[16]);
const commOf = (pid, tid) => readFileSync(`/proc/${pid}/task/${tid}/comm`, "utf8").trim();
/** Every thread of `pid` and of each descendant process. */
const tasksOf = (pid) => readdirSync(`/proc/${pid}/task`).flatMap((tid) => {
  let children = [];
  try { children = readFileSync(`/proc/${pid}/task/${tid}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number); } catch {}
  return [{ pid, tid: Number(tid), comm: commOf(pid, tid), nice: niceOf(pid, tid), cpus: allowedOf(pid, tid) }, ...children.flatMap(tasksOf)];
});

/** Runs the player until PLACEMENT_READY (after at least one sweep), then reads every thread's CPUs and nice value. */
async function placement(setting, { env: extra = {}, wrap = [] } = {}) {
  const env = { ...process.env, SDL_VIDEODRIVER: x11 ? "x11" : "dummy", SDL_AUDIO_DRIVER: "dummy", ...extra };
  delete env.TN_PLAYTEST_MAILBOX_ROOT;
  if (!("TN_PLAYER_PRIORITY" in extra)) delete env.TN_PLAYER_PRIORITY;
  if (setting === undefined) delete env[removed]; else env[removed] = setting;
  const command = [...wrap, resolve(executable), outfile];
  // The player inherits this process's nice value (a renice daemon such as ananicy-cpp may have moved it off 0).
  const startNice = niceOf(process.pid, process.pid);
  const child = spawn(command[0], command.slice(1), { env });
  let output = "";
  let inLongFrame;
  const closed = new Promise((done) => child.once("close", done));
  const ready = new Promise((done) => {
    const read = (chunk) => {
      output += chunk;
      if (!inLongFrame && output.includes("PLACEMENT_LONG_FRAME") && !output.includes("PLACEMENT_LONG_FRAME_END")) {
        // A few looks at a fresh thread, all of them inside the long frame.
        inLongFrame = [];
        const look = setInterval(() => {
          if (output.includes("PLACEMENT_LONG_FRAME_END") || child.exitCode !== null) return clearInterval(look);
          try { inLongFrame = tasksOf(child.pid).filter((t) => t.comm.startsWith("tn-bg")); } catch {}
        }, 100);
      }
      if (output.includes("PLACEMENT_READY")) done(true);
    };
    child.stdout.on("data", read); child.stderr.on("data", read);
    closed.then(() => done(false));
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
  assert(await ready, `player exited before PLACEMENT_READY: ${output.slice(-2000)}`);
  await new Promise((done) => setTimeout(done, 1_200));  // one more sweep for threads started late
  const cgroup = readFileSync(`/proc/${child.pid}/cgroup`, "utf8");
  const threads = tasksOf(child.pid);  // `prlimit` execs the player, so the child pid is the player's
  child.kill("SIGTERM");
  await closed; clearTimeout(timer);
  const game = threads.find((t) => t.tid === child.pid);
  const critical = (t) => t === game || (t.pid === child.pid && (t.comm === "tn-render" || t.comm === "tn-gpu" || t.comm === "tn-jobs"));
  // PRD-986: known background work is a `tn-bg` worker the player named.
  const background = (t) => !critical(t) && t.comm.startsWith("tn-bg");
  // SDL raises its own audio device threads; the player leaves them as SDL set them.
  const sdlAudio = (t) => t.pid === child.pid && t.comm.startsWith("SDLAudio");
  const reports = [...output.matchAll(/^TN_PROCESS_PRIORITY (.*)$/gm)].map((m) => m[1]);
  return { output, inLongFrame, main: game.cpus, helpers: threads.filter((t) => t !== game), game, critical: threads.filter(critical),
    background: threads.filter(background), others: threads.filter((t) => !critical(t) && !background(t) && !sdlAudio(t)),
    report: reports.at(-1) ?? "", startNice, cgroup, pid: child.pid };
}

// Once with every CPU, once inside one L3 domain, as most PCs have: there the game thread holds a single core.
const cpuList = (cpu, file) => parseList(readFileSync(`/sys/devices/system/cpu/cpu${cpu}/${file}`, "utf8"));
const domain = cpuList(allowed[0], "cache/index3/shared_cpu_list").filter((cpu) => allowed.includes(cpu));
for (const [setting, cpus] of [[undefined, allowed], ["off", allowed], [undefined, domain]]) {
  const placed = await placement(setting, { wrap: ["taskset", "-c", cpus.join(",")] });
  const match = /TN_THREAD_PLACEMENT main=(\S+) helpers=(\d+)/.exec(placed.output);
  assert(match, `${removed} ${setting ?? "unset"} still gets the auto placement: ${placed.output.slice(-2000)}`);
  const main = match[1].split(",").map(Number);
  assert.deepEqual(placed.main, main, "the game thread runs only on the announced core");
  assert(placed.helpers.length > 0, "the player has helper threads");
  for (const helper of placed.helpers)
    assert(!helper.cpus.some((cpu) => main.includes(cpu)), `helper ${helper.tid} may run on the game core: ${helper.cpus}`);
  assert(placed.inLongFrame?.some((t) => t.comm === "tn-bg-audio"), "a worker started inside the long frame");
  // A single core is left at once. A whole L3 domain has cores to spare, so there the worker waits for the sweep.
  const siblings = cpuList(main[0], "topology/thread_siblings_list");
  const oneCore = main.every((cpu) => siblings.includes(cpu));
  for (const worker of placed.inLongFrame) {
    if (oneCore) assert(!worker.cpus.some((cpu) => main.includes(cpu)), `${worker.comm} started inside a long frame and shares the game core: ${worker.cpus}`);
    else assert.deepEqual(worker.cpus, main, `${worker.comm} stays in the game thread's domain until the sweep`);
    assert(worker.cpus.every((cpu) => cpus.includes(cpu)), `${worker.comm} left the CPUs the player was started with: ${worker.cpus}`);
  }
  console.log(`PASS ${removed} ${setting ?? "unset"} is ignored: of ${cpus.length} CPUs the game thread holds ${main.join(",")}`);
}

const pass = (name, run) => { console.log(`PASS ${name}: ${run.report}`); };
const field = (run, key) => new RegExp(`(?:^| )${key}=(\\S+)`).exec(run.report)?.[1];
const assertReport = (run, name) => {
  assert(run.report, `${name}: no TN_PROCESS_PRIORITY line: ${run.output.slice(-2000)}`);
  // The line states what the OS applied: each frame-critical value matches /proc (the job pool states its worst).
  assert.equal(Number(field(run, "game")), run.game.nice, `${name}: the report's game value is what /proc reads`);
  const pool = run.critical.filter((t) => t.comm === "tn-jobs");
  if (pool.length > 0)
    assert.equal(Number(field(run, "jobs")), Math.max(...pool.map((t) => t.nice)), `${name}: the report's jobs value is the job pool's worst /proc nice`);
  for (const t of run.critical.filter((c) => c.comm === "tn-gpu" || c.comm === "tn-render"))
    assert.equal(Number(field(run, t.comm === "tn-gpu" ? "present" : "render")), t.nice, `${name}: the report's ${t.comm} value is what /proc reads`);
};

// AC-1: known background work (the player's `tn-bg` workers) reads nice 0 or more, never the game thread's raise (a renice
// daemon such as ananicy-cpp can start the player higher: it files `node` as BG_CPUIO, nice 16); the frame-critical
// threads stay at or below 0; every other thread keeps the priority it started with (PRD-986).
const raised = await placement(undefined);
assertReport(raised, "default");
assert(raised.others.length > 0, "the player has threads that are neither frame-critical nor known background");
// No thread of the player is lowered to nice +10 (a library thread that lowers
// itself, e.g. the engine's disk and trace queues at 19, keeps its own priority, not the sweep's).
for (const t of raised.others)
  assert(raised.startNice >= 10 || t.nice !== 10, `thread ${t.tid} (${t.comm}) is not known background work and keeps its own priority: reads nice ${t.nice}, started at ${raised.startNice}`);
assert(raised.background.length > 0, `the player has known background threads: ${raised.others.map((t) => t.comm).join(",")}`);
assert(raised.background.some((t) => t.comm === "tn-bg-audio"), `the audio decode worker names itself tn-bg-audio: ${raised.background.map((t) => t.comm)}`);
for (const t of raised.background) assert.equal(t.nice, 0, `background ${t.pid}/${t.tid} (${t.comm}) reads nice ${t.nice}`);
for (const t of raised.critical) assert(t.nice <= 0, `frame-critical ${t.tid} (${t.comm}) reads nice ${t.nice}`);
assert(raised.critical.some((t) => t.comm === "tn-jobs"), `the scene walk started the job pool: ${raised.critical.map((t) => t.comm)}`);
// The pool's workers follow the game thread's raise: when the raise route worked and no thread was refused
// (rtkit rate-limits repeated bursts and the player logs TN_PROCESS_PRIORITY_RAISE_REFUSED), the pool reads -10 too.
if (field(raised, "source") !== "none" && !raised.output.includes("TN_PROCESS_PRIORITY_RAISE_REFUSED"))
  for (const t of raised.critical.filter((c) => c.comm === "tn-jobs")) assert.equal(t.nice, -10, `job pool ${t.tid} reads nice ${t.nice}`);
if (x11) assert.deepEqual(raised.critical.filter((t) => t !== raised.game && t.comm !== "tn-jobs").map((t) => t.comm).sort(), ["tn-gpu", "tn-render"], "the GPU and render threads name themselves");
assert.equal(Number(field(raised, "background")), Math.min(...raised.background.map((t) => t.nice)), "the report states the lowest known background value");
assert(Number(field(raised, "background")) >= 0, "the report states the lowest background value, at least 0");
assert.equal(field(raised, "override"), "none");
// The player leaves the group it was started in for its own scope, where no other program shares its CPU weight.
if (spawnSync("systemctl", ["--user", "is-system-running"], { encoding: "utf8" }).stdout?.match(/running|degraded/u)) {
  assert.equal(field(raised, "scope"), "own", raised.report);
  assert.match(raised.cgroup, new RegExp(`app-threenative-${raised.pid}\\.scope`, "u"), "the player runs in its own systemd scope");
}
pass("default", raised);

// AC-2: with no RLIMIT_NICE allowance, rtkit raises the game thread (when this machine runs rtkit) ...
const rtkit = await placement(undefined, { wrap: ["prlimit", "--nice=0", "--"] });
assertReport(rtkit, "RLIMIT_NICE=0");
if (field(rtkit, "source") === "rtkit") {
  assert.equal(rtkit.game.nice, -10, "rtkit raised the game thread to -10");
  pass("RLIMIT_NICE=0 raises through rtkit", rtkit);
} else {
  assert.equal(field(rtkit, "source"), "none", `RLIMIT_NICE=0 without rtkit reports source=none: ${rtkit.report}`);
  console.log(`SKIP rtkit is not reachable here: ${rtkit.report}`);
}
// ... and with neither route the game thread keeps its nice value, the line says why, and the player still runs.
const refused = await placement(undefined, { wrap: ["prlimit", "--nice=0", "--"], env: { DBUS_SYSTEM_BUS_ADDRESS: "unix:path=/nonexistent/tn-prd-859" } });
assertReport(refused, "no route");
assert.equal(refused.game.nice, refused.startNice, "a refused raise leaves the game thread at its starting nice value");
assert.equal(field(refused, "source"), "none");
assert.match(refused.report, /reason=EACCES/);
for (const t of refused.background) assert(t.nice >= 0, `background ${t.tid} (${t.comm}) stays under the frame without a raise`);
pass("no raise route", refused);

// AC-7: TN_PLAYER_PRIORITY=normal (display.priority: "normal") keeps the OS default and says so.
const normal = await placement(undefined, { env: { TN_PLAYER_PRIORITY: "normal" } });
assertReport(normal, "override");
assert.equal(field(normal, "override"), "normal");
assert.equal(field(normal, "scope"), "none", "the override stays in the group it was started in");
for (const t of [...normal.background, ...normal.critical]) assert.equal(t.nice, normal.startNice, `${t.tid} (${t.comm}) keeps the OS default`);
// Threads the player never manages keep what the OS or their own library gave them (the engine's disk and trace
// queues read 19); the sweep would leave any of them at +10.
for (const t of normal.others) assert(normal.startNice >= 10 || t.nice !== 10, `${t.tid} (${t.comm}) was not moved by the override: reads ${t.nice}`);
pass("TN_PLAYER_PRIORITY=normal", normal);
