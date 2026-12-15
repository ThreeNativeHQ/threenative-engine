import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fixedWindow } from "./cold.mjs";
import { dirname, join, resolve } from "node:path";
import {
  DesktopPlaytestDriver,
  DeviceMailboxTransport,
  LocalDeviceMailbox,
  softwareAdapterName,
  deviceMailboxPaths,
} from "@threenative/playtest/runner";

// Collapse identical snapshots only. A release tick is a real frame, even
// when it can share one host advance with the following neutral ticks.
export function inputBatches(keys) {
  const batches = [];
  for (const snapshot of keys.split(";")) {
    const last = batches.at(-1);
    if (last && last.keys.join(",") === snapshot) last.ticks++;
    else batches.push({ keys: snapshot ? snapshot.split(",") : [], ticks: 1 });
  }
  return batches;
}

// run.cpp measures update and render work inside each driven host step. Wall
// time between calls includes mailbox polling and is not a player frame.
export function countedWindow(lines, expected, warmup) {
  const prefix = "TN_PLAYER_FRAME:";
  const all = lines
    .filter((s) => s.startsWith(prefix))
    .map((s) => JSON.parse(s.slice(prefix.length)));
  const first = all.findIndex((frame) => frame.updates !== 0);
  if (first < warmup || all.length !== first + expected)
    throw new Error(`TN_TIMED_COUNT warmup=${first} total=${all.length} expected=${expected}`);
  const samples = all.slice(first);
  let milliseconds = 0;
  for (const [i, sample] of samples.entries()) {
    if (
      sample.tick !== i + 1 ||
      sample.updates !== 1 ||
      !Number.isFinite(sample.frameMs) ||
      sample.frameMs <= 0
    )
      throw new Error(`TN_TIMED_FRAME ${i + 1}`);
    milliseconds += sample.frameMs;
  }
  return { samples, milliseconds, warmup: first };
}

async function drive(tx, plan, warmup) {
  const call = (method, arg) => tx.call(method, arg, 600000);
  if (!(await tx.waitForBridge(120000))) throw new Error("TN_TIMED_BRIDGE");
  const { profile } = await call("describe");
  if (profile?.gameRuntime !== "v8" || profile.engine !== "native")
    throw new Error("TN_TIMED_RUNTIME");
  // While held, the host renders automatically between warmup polls with
  // simulation frozen. After that, TN_PLAYER_METRICS renders each driven tick.
  for (let i = 0; i < warmup; i++) await call("sample", { entities: [], include: [] });
  if (!(await call("_holdAutomaticRender", true))) throw new Error("TN_TIMED_HOLD");
  const observe = () => call("sample", { entities: [], include: ["resources"] });
  const before = await observe();
  let held = [];
  let batchMs = 0;
  let ticks = 0;
  const batches = inputBatches(plan.env.TN_PLAYER_KEYS);
  for (const batch of batches) {
    for (const key of held) if (!batch.keys.includes(key)) await call("input.keyUp", { key });
    for (const key of batch.keys) if (!held.includes(key)) await call("input.keyDown", { key });
    held = batch.keys;
    const began = performance.now();
    const actual = await call("advance", batch.ticks);
    batchMs += performance.now() - began;
    ticks += batch.ticks;
    if (actual.ticks !== batch.ticks || actual.clock.tick !== ticks)
      throw new Error("TN_TIMED_ADVANCE");
  }
  const after = await observe();
  if (
    !before.resources?.state ||
    !after.resources?.state ||
    before.clock.mode !== "fixed-step" ||
    after.clock.mode !== "fixed-step" ||
    after.clock.tick - before.clock.tick !== ticks
  )
    throw new Error("TN_TIMED_CLOCK");
  return {
    before: before.resources?.state,
    after: after.resources?.state,
    batchMs,
    batches: batches.length,
  };
}

export function inspectWindow(lines, plan, gpu = false) {
  const { width, height } = plan.scenario.viewport;
  const adapter = lines
    .find((line) => line.startsWith("[WebGPU] Adapter: "))
    ?.slice("[WebGPU] Adapter: ".length);
  if (!adapter || softwareAdapterName({ adapter })) throw new Error("TN_TIMED_ADAPTER " + adapter);
  if (
    !lines.some((line) => line.includes(`runtime v8, ${width}x${height}, mailbox on`)) ||
    !lines.includes("TN_PLAYER_FIRST_PRESENT: runtime v8")
  )
    throw new Error("TN_TIMED_VIEWPORT");
  const warmup = Math.max(60, plan.scenario.warmupFrames);
  const measured = countedWindow(lines, plan.frames - plan.scenario.warmupFrames, warmup);
  const budgets = lines
    .filter((line) => line.startsWith("TN_FRAME_BUDGET:"))
    .map((line) => JSON.parse(line.slice("TN_FRAME_BUDGET:".length)));
  const steady = budgets.slice(1).filter((window) => window.surface?.compiling !== true);
  if (!steady.length) throw new Error("TN_TIMED_MISSING_BUDGET");
  if (
    gpu &&
    !measured.samples.some(
      (s) => s.gpuTiming?.supported && s.gpuTiming.fresh && Number.isFinite(s.gpuTiming.elapsedMs),
    )
  )
    throw new Error("TN_TIMED_MISSING_GPU");
  return { ...measured, adapter, steady };
}

async function run({ launcher, plan, env, log, onStart, onExit }) {
  const warmup = Math.max(60, plan.scenario.warmupFrames);
  const { width, height } = plan.scenario.viewport;
  const root = mkdtempSync(join(tmpdir(), "tn-v8-"));
  const tx = new DeviceMailboxTransport(new LocalDeviceMailbox(), deviceMailboxPaths(root));
  const driver = new DesktopPlaytestDriver({
    executable: resolve(launcher),
    cwd: dirname(resolve(launcher)),
    env: {
      ...plan.env,
      ...env,
      TN_PLAYTEST_CLOCK: undefined,
      TN_PLAYER_WIDTH: String(width),
      TN_PLAYER_HEIGHT: String(height),
      TN_PLAYER_FULLSCREEN: "0",
      ...fixedWindow,
      TN_PLAYER_METRICS: "1",
      // Match Scriptw's direct render and present path. GPU query timing is a
      // separate, explicit run and cannot leak in from the caller's shell.
      TN_RENDER_THREAD: "0",
      TN_GPU_THREAD: "0",
      TN_PLAYER_GPU_TIMING: env?.TN_PLAYER_GPU_TIMING === "1" ? "1" : undefined,
      TN_PLAYER_VSYNC: "0",
    },
  });
  let pid;
  let record;
  let lines;
  try {
    await tx.start();
    await driver.prepare("", root, plan.scenario.viewport);
    pid = driver.processId;
    if (!pid) throw new Error("TN_TIMED_START");
    await onStart?.(pid);
    record = await drive(tx, plan, warmup);
  } finally {
    try {
      await driver.stop();
      lines = (await driver.captureConsole()).map((row) => row.text);
      appendFileSync(log, `${lines.join("\n")}\n`);
    } finally {
      await tx.close();
      rmSync(root, { recursive: true, force: true });
      if (pid) await onExit?.(pid);
    }
  }
  const measured = inspectWindow(lines, plan, env?.TN_PLAYER_GPU_TIMING === "1");
  return { ...record, ...measured, overheadMs: record.batchMs - measured.milliseconds };
}

export async function timedV8(options) {
  const { seconds = 30, plan, log } = options;
  if (!Number.isFinite(seconds) || seconds < 30 || plan.wait) throw new Error("TN_TIMED_PLAN");
  writeFileSync(log, "", { flag: "wx" });
  const runs = [];
  let ms = 0;
  let frames = 0;
  let windows = 0;
  while (ms < seconds * 1000 || windows < 2) {
    const row = await run(options);
    runs.push(row);
    windows += row.steady.length;
    ms += row.milliseconds;
    frames += row.samples.length;
  }
  return { runs, frames, seconds: ms / 1000 };
}
