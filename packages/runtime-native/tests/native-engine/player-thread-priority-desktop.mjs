// PRD-859 on Windows and macOS (Linux: player-thread-placement.mjs). The game thread wins the CPU.
// Windows: the frame-critical threads read THREAD_PRIORITY_HIGHEST (2) and join MMCSS "Games", and every other player thread
// THREAD_PRIORITY_NORMAL (0). The test reads each thread back through .NET (base and current priority), apart
// from the player's own GetThreadPriority line.
// macOS: the frame-critical threads read QOS_CLASS_USER_INTERACTIVE (pthread_get_qos_class_np on each thread, which
// only that thread can read, so the report line is the readout).
// TN_PLAYER_PRIORITY=normal changes no thread on either OS.
// TN_PRIORITY_WINDOWED=1 opens a real window: only a presenter starts the present (tn-gpu) and render (tn-render)
// threads, so this mode fails unless both are reported and raised. The default mode runs SDL's dummy driver.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleNativeEngine } from "../../scripts/bundle-native-engine.mjs";

const windowed = process.env.TN_PRIORITY_WINDOWED === "1";
const native = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const executable = process.argv[2];
assert(executable, "Usage: player-thread-priority-desktop.mjs <tn-native-engine-player-v8[.exe]>");
assert(["win32", "darwin"].includes(process.platform), `Windows and macOS only; Linux runs player-thread-placement.mjs (${process.platform})`);

const work = await mkdtemp(resolve(native, "build/player-thread-priority-"));
process.once("exit", () => rmSync(work, { recursive: true, force: true }));
const entry = resolve(work, "game.ts");
const outfile = resolve(work, "game.js");
await writeFile(entry, `
import { Scene, PerspectiveCamera } from "three";
globalThis.tn.scene = new Scene();
globalThis.tn.camera = new PerspectiveCamera();
let frames = 0;
const frame = () => { if (++frames === 90) globalThis.tn.log("PRIORITY_READY"); requestAnimationFrame(frame); };
requestAnimationFrame(frame);
`);
await bundleNativeEngine({ entry, outfile, boot: false, host: true });

// Base and current come from the process snapshot. .NET reads PriorityLevel later, so
// an MMCSS transition can split the readings (17/17 with -12, or 1/1 with 4).
// Sample a bounded interval in the same process. Require one coherent raised snapshot.
function windowsThreads(pid, report) {
  const gameTid = Number(/\bgameTid=(\d+)/.exec(report)?.[1]);
  assert(Number.isSafeInteger(gameTid) && gameTid > 0, report);
  const attempts = report.includes("gameMmcss=1") ? 16 : 1;
  const output = execFileSync("powershell", ["-NoProfile", "-Command", `
    $ErrorActionPreference = "Stop"
    for ($i = 0; $i -lt ${attempts}; $i++) {
      $player = Get-Process -Id ${pid}
      $ready = $false
      $player.Threads | ForEach-Object {
        $level = $_.PriorityLevel
        "$i $($_.Id) $level $($_.BasePriority) $($_.CurrentPriority) $($player.BasePriority)"
        if ($_.Id -eq ${gameTid} -and $_.BasePriority -ge 15 -and $_.CurrentPriority -ge 15 -and
            [int]$level -eq ($_.BasePriority - $player.BasePriority)) { $ready = $true }
      }
      if ($ready) { break }
      Start-Sleep -Milliseconds 37
    }`], { encoding: "utf8" });
  const rows = output.trim().split(/\r?\n/).map((line) => {
    const [sample, tid, level, base, current, processBase] = line.trim().split(/\s+/);
    return { sample, tid: Number(tid), level, base: Number(base), current: Number(current), processBase: Number(processBase) };
  });
  console.log("game samples", rows.filter((t) => t.tid === gameTid));
  return rows.filter((t) => t.sample === rows.at(-1).sample);
}

async function run(extra = {}) {
  const env = { ...process.env, ...(windowed ? {} : { SDL_VIDEODRIVER: "dummy" }), SDL_AUDIO_DRIVER: "dummy", ...extra };
  delete env.TN_PLAYTEST_MAILBOX_ROOT;
  if (!("TN_PLAYER_PRIORITY" in extra)) delete env.TN_PLAYER_PRIORITY;
  const child = spawn(resolve(executable), [outfile], { env });
  let output = "";
  const closed = new Promise((done) => child.once("close", done));
  const ready = new Promise((done) => {
    const read = (chunk) => { output += chunk; if (output.includes("PRIORITY_READY")) done(true); };
    child.stdout.on("data", read); child.stderr.on("data", read);
    closed.then(() => done(false));
  });
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  assert(await ready, `player exited before PRIORITY_READY: ${output.slice(-2000)}`);
  await new Promise((done) => setTimeout(done, 1_500));  // one more sweep for threads started late
  const latest = () => [...output.matchAll(/^TN_PROCESS_PRIORITY (.*?)\r?$/gm)].at(-1)?.[1] ?? "";
  const threads = process.platform === "win32" ? windowsThreads(child.pid, latest()) : [];
  child.kill();
  await closed; clearTimeout(timer);
  const report = latest();
  if (threads.length) console.log(report, threads);
  assert(report, `no TN_PROCESS_PRIORITY line: ${output.slice(-2000)}`);
  const field = (key) => new RegExp(`(?:^| )${key}=(\\S+)`).exec(report)?.[1];
  return { report, field, threads };
}

const raised = await run();
const normal = await run({ TN_PLAYER_PRIORITY: "normal" });
assert.equal(raised.field("override"), "none");
assert.equal(normal.field("override"), "normal");
const critical = (r) => ["game", "render", "present"].filter((k) => r.field(k) !== "none");
assert(critical(raised).includes("game"), `the game thread is reported: ${raised.report}`);
if (windowed) for (const key of ["render", "present"]) assert(critical(raised).includes(key), `windowed: the ${key} thread is reported: ${raised.report}`);

if (process.platform === "win32") {
  for (const key of critical(raised)) assert.equal(raised.field(key), "2", `${key} reads THREAD_PRIORITY_HIGHEST: ${raised.report}`);
  assert.equal(raised.field("background"), "0", `every background thread reads THREAD_PRIORITY_NORMAL: ${raised.report}`);
  assert.equal(raised.field("source"), "SetThreadPriority");
  // The same MMCSS game thread at 17/17 was labelled both 4 and -12 by .NET across runs.
  // Compare scheduler priorities directly. A transient current boost cannot raise the base.
  const criticalIds = new Set(critical(raised).map((key) => Number(raised.field(`${key}Tid`))));
  assert.equal(criticalIds.size, critical(raised).length, "distinct critical threads");
  assert(raised.threads.length > criticalIds.size, "background thread missing");
  for (const t of raised.threads) {
    const detail = JSON.stringify(t);
    assert.equal(t.processBase, 13, `HIGH_PRIORITY_CLASS: ${detail}`);
    if (criticalIds.delete(t.tid)) {
      assert(t.base >= t.processBase + 2 && t.current >= t.processBase + 2, `frame-critical priority: ${detail}`);
      if (t.base > 15) {
        assert.equal(Number(t.level), t.base - t.processBase, detail);
        assert.equal(raised.field("mmcss"), `${critical(raised).length}/${critical(raised).length}`, detail);
        if (t.tid === Number(raised.field("gameTid"))) assert.equal(raised.field("gameMmcss"), "1", detail);
      } else {
        assert.equal(t.level, "Highest", detail);
      }
    } else {
      assert.equal(t.level, "Normal", detail);
      assert.equal(t.base, t.processBase, detail);
    }
  }
  assert.equal(criticalIds.size, 0, "missing frame-critical thread");
  assert.equal(normal.field("gameMmcss"), "0");
  assert.equal(normal.field("source"), "none");
  for (const key of critical(raised)) {
    assert(normal.threads.some((t) => t.tid === Number(normal.field(`${key}Tid`))), `override ${key} thread missing`);
  }
  for (const t of normal.threads) {
    assert.equal(t.level, "Normal", `override: thread ${t.tid} reads ${t.level}`);
    assert.equal(t.base, t.processBase, `override: thread ${t.tid} base`);
  }
  for (const key of critical(normal)) assert.equal(normal.field(key), "0", `override: ${key} keeps THREAD_PRIORITY_NORMAL`);
} else {
  for (const key of critical(raised)) assert.equal(raised.field(key), "user-interactive", `${key} reads QOS_CLASS_USER_INTERACTIVE: ${raised.report}`);
  assert.equal(raised.field("source"), "qos");
  // The override sets no QoS; what the OS starts a thread with differs by launch context, so only the source is checked.
  assert.equal(normal.field("source"), "none", `override: no QoS is set: ${normal.report}`);
}
console.log(`PASS ${windowed ? "windowed" : "default"}: ${raised.report}`);
console.log(`PASS TN_PLAYER_PRIORITY=normal: ${normal.report}`);
