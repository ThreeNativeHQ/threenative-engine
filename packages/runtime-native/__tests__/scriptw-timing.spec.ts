import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error Native qualification harness has no declarations.
import { qualifiedReplay, verifyJudge, verifyWindow } from "../spikes/scriptc/benchmark.mjs";
// @ts-expect-error Native qualification harness has no declarations.
import * as timing from "../spikes/scriptc/timing.mjs";
const { assessMetric, timingSummary, windowChange, workloads, recommendation, assessWorkload } =
  timing;

it("measures the change between the two arm means with alternating order", () => {
  expect(windowChange([10, 8, 10, 10], 0)).toMatchObject({ percent: -10, delta: -1 });
  expect(windowChange([8, 10, 10, 10], 1)).toMatchObject({ percent: -10, delta: -1 });
  expect(() => windowChange([10, 8, 9], 0)).toThrow();
  expect(() => windowChange([10, 8, Number.NaN, 10], 0)).toThrow();
});
it("separates the largest baseline error from a consistent paired win", () => {
  const baseline = [
    [10, 10.5, 10.5, 10],
    [10, 10, 10, 10],
    [10, 10.2, 10.2, 10],
  ];
  const win = [
    [10, 8, 8, 10],
    [9, 10, 10, 9],
    [10, 7, 7, 10],
  ];
  expect(assessMetric(baseline, win)).toMatchObject({
    noise: 5,
    percent: -20,
    delta: -2,
    verdict: "win",
  });
  expect(assessMetric(baseline, baseline).verdict).toBe("tie");
  expect(assessMetric(baseline, [win[0], [11, 10, 10, 11], win[2]]).verdict).toBe("inconclusive");
  expect(() => assessMetric(baseline, win.slice(1))).toThrow();
});
it("requires a complete timed interval with resolved GPU samples", () => {
  const frames = Array.from({ length: 1500 }, () => ({
    frameMs: 20,
    cpuFrameCpuMs: 8,
    gpuTiming: { fresh: true, elapsedMs: 10 },
  }));
  expect(timingSummary(frames)).toMatchObject({
    fps: 50,
    p50: 20,
    p95: 20,
    p99: 20,
    cpu: 8,
    gpu: 10,
    hitches: 0,
  });
  expect(() => timingSummary(frames.slice(1))).toThrow();
  expect(() => timingSummary(frames.map((f) => ({ ...f, gpuTiming: null })))).toThrow();
});

it("keeps V8 if any workload regresses or parity is open", () => {
  const base = {
    p50: 10,
    p95: 12,
    p99: 15,
    cpu: 8,
    gpu: 9,
    steadyRss: 500,
    peakRss: 600,
    fps: 100,
    coldMs: 900,
    hitches: 0,
    bytes: 5000,
  };
  const arm = { ...base, p50: 9, fps: 110, coldMs: 720, bytes: 4000 };
  const paired = [
    [base, arm, arm, base],
    [arm, base, base, arm],
    [base, arm, arm, base],
  ];
  const controls = paired.map((window) => window.map(() => base));
  const win = assessWorkload(controls, paired);
  expect(win.metrics).toMatchObject({
    fps: { percent: 10, verdict: "win" },
    coldMs: { percent: -20 },
    bytes: { percent: -20 },
    hitches: { verdict: "tie" },
  });
  const results = Object.fromEntries(workloads.map((k: string) => [k, win]));
  expect(recommendation(results, true)).toBe("recommend Scriptw on Linux");
  expect(recommendation(results, false)).toBe("keep V8");
  arm.peakRss = 640;
  results.shooter = assessWorkload(controls, paired);
  expect(recommendation(results, true)).toBe("keep V8");
  expect(() => recommendation({}, true)).toThrow();
});

it("uses independent GPU samples and alternates the real and control arms", async () => {
  // @ts-expect-error Native qualification harness has no declarations.
  const { order, processRss } = await import("../spikes/scriptc/benchmark.mjs");
  expect(order(0, true)).toEqual(["v8-a", "v8-b", "v8-b", "v8-a"]);
  expect(order(1, false)).toEqual(["scriptw", "v8", "v8", "scriptw"]);
  expect(processRss(process.pid)).toBeGreaterThan(0);
  expect(
    timingSummary(
      [{ frameMs: 30000, cpuFrameCpuMs: 10 }],
      [{ gpuTiming: { fresh: true, elapsedMs: 5 } }],
    ).gpu,
  ).toBe(5);
});

it("checks the adapter used by each run even if a supported GPU is installed", async () => {
  // @ts-expect-error Native qualification harness has no declarations.
  const { verifyAdapter } = await import("../spikes/scriptc/benchmark.mjs");
  const ok = "[WebGPU] Adapter: NVIDIA GeForce RTX 2080";
  expect(() => verifyAdapter(ok)).not.toThrow();
  for (const bad of [
    "",
    `${ok} Ti`,
    `${ok}\n[WebGPU] Adapter: SwiftShader`,
    "[WebGPU] Adapter: llvmpipe",
  ])
    expect(() => verifyAdapter(bad)).toThrow("TN_TIMING_ADAPTER");
});

it("rejects GPU readback that stops after startup or halfway through a run", () => {
  const samples = Array.from({ length: 600 }, () => ({ frameMs: 50, cpuFrameCpuMs: 5 }));
  const gpu = { gpuTiming: { fresh: true, elapsedMs: 6 } };
  const stale = { gpuTiming: { fresh: false, elapsedMs: 6 } };
  expect(() => timingSummary(samples, [gpu, ...Array(599).fill(stale)])).toThrow(
    "TN_TIMING_GPU_WINDOW",
  );
  expect(
    timingSummary(samples, [gpu, ...Array(299).fill(stale), gpu, ...Array(299).fill(stale)])
      .gpuSamples,
  ).toBe(2);
});

it("checks resumed paired and control windows against the same timing and load limits", () => {
  const identity = { id: "platformer", frames: 660, warmup: 60, source: "1" };
  const sizes = { v8: 600, scriptw: 700 };
  const context = { identity, sizes, index: 0, baseline: true };
  const value = ["v8-a", "v8-b", "v8-b", "v8-a"].map((arm) => ({
    arm,
    bytes: 600,
    frames: 1200,
    gpuFrames: 600,
    gpuSamples: 590,
    gpuMs: 30000,
    p50: 12,
    p95: 33,
    p99: 36,
    hitches: 5,
    fps: 40,
    steadyRss: 500,
    peakRss: 800,
    coldMs: 200,
    cpu: 7,
    gpu: 8,
  }));
  const window = { ...context, load: [8, 18], value };
  expect(verifyWindow(window, context)).toBe(value);
  for (const bad of [
    { index: 2 },
    { load: [] },
    { load: [8, 19] },
    { load: [12, 14] },
    { load: [-1, 9] },
    { sizes: { ...sizes, v8: 500 } },
    { identity: { ...identity, id: "collectathon" } },
  ])
    expect(() => verifyWindow({ ...window, ...bad }, context)).toThrow("TN_TIMING_WINDOW");
  expect(() => verifyWindow(window, { ...context, baseline: false })).toThrow("TN_TIMING_WINDOW");
  for (const bad of [
    { arm: "scriptw" },
    { bytes: 10 },
    { fps: 41 },
    { frames: 1199 },
    { gpuMs: 29999 },
    { gpuSamples: 0 },
    { p99: 30 },
    { cpu: 0 },
    { coldMs: null },
    { gpu: Number.POSITIVE_INFINITY },
    { peakRss: 200 },
    { hitches: -1 },
  ])
    expect(() =>
      verifyWindow({ ...window, value: [{ ...value[0], ...bad }, ...value.slice(1)] }, context),
    ).toThrow("TN_TIMING_WINDOW");
});

it("requires visual decisions on both capture runs and rejects placeholder parity", () => {
  const frames = [60, 120];
  const votes = [1, 2].flatMap((run) =>
    frames.map((frame) => ({ run, frame, verdict: "NEUTRAL", reason: "Matching motion and HUD" })),
  );
  expect(verifyJudge(frames, votes)).toBe(true);
  for (const bad of [
    true,
    [],
    votes.slice(1),
    [votes[1], ...votes.slice(1)],
    votes.map((v) => ({ ...v, verdict: "REGRESSION" })),
  ])
    expect(verifyJudge(frames, bad)).toBe(false);
  const controls = { pin: { names: ["platformer"] }, parity: true, players: { platformer: {} } };
  expect(
    qualifiedReplay(controls, new Map(), { reviewer: "judge", cases: { platformer: votes } }),
  ).toBe(false);
});

it.runIf(process.platform === "linux")(
  "rejects a manual lock flag even while other processes might hold both locks",
  () => {
    const root = mkdtempSync(join(tmpdir(), "tn-locked-"));
    try {
      const source = 'import {verifyLocks} from "./scripts/stress-fair.mjs";verifyLocks()';
      const invoke = (args: string[]) =>
        execFileSync(process.execPath, ["--input-type=module", "-e", ...args], {
          env: { ...process.env, TN_STRESS_DIR: root },
          stdio: "pipe",
        });
      expect(() => invoke([source, "--", "--locked", "1"])).toThrow();
      expect(() =>
        invoke([
          `import {runLocked} from "./scripts/stress-fair.mjs";runLocked([],{lockWait:1},["--input-type=module","-e",${JSON.stringify(source)},"--"])`,
        ]),
      ).not.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
