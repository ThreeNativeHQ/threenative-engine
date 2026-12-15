import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { countedWindow, inputBatches, inspectWindow } from "../spikes/scriptc/timed-v8.mjs";

it("batches uninterrupted input without adding mailbox calls per tick", () => {
  const keys = ["KeyW", "KeyW", "KeyW,Space", "", ""].join(";");
  expect(inputBatches(keys)).toEqual([
    { keys: ["KeyW"], ticks: 2 },
    { keys: ["KeyW", "Space"], ticks: 1 },
    { keys: [], ticks: 2 },
  ]);
});
it("counts host work after genuine warmup, rejecting missing or duplicated ticks", () => {
  const marker = (tick: number, updates: number, frameMs: number) =>
    `TN_PLAYER_FRAME:${JSON.stringify({ tick, updates, frameMs, cpuFrameMs: 0.5 })}`;
  const warm = marker(0, 0, 50);
  const a = marker(1, 1, 3);
  const b = marker(2, 1, 2);
  const lines = [warm, warm, a, b];
  expect(countedWindow(lines, 2, 2)).toMatchObject({ milliseconds: 5, warmup: 2 });
  for (const failed of [
    [warm, a, b],
    [warm, warm, a],
    [warm, warm, a, a],
    [warm, warm, a, warm, b],
    [warm, warm, a, marker(2, 1, 0)],
  ]) {
    expect(() => countedWindow(failed, 2, 2)).toThrow(/TN_TIMED/);
  }
});
it("requires a hardware present, steady budget and fresh timestamps for a separate GPU run", () => {
  const plan = {
    frames: 61,
    scenario: { viewport: { width: 1280, height: 720 }, warmupFrames: 60 },
  };
  const lines = [
    "[WebGPU] Adapter: NVIDIA GeForce RTX 2080",
    "runtime v8, 1280x720, mailbox on",
    "TN_PLAYER_FIRST_PRESENT: runtime v8",
    ...Array(60).fill('TN_PLAYER_FRAME:{"updates":0,"tick":0}'),
    'TN_PLAYER_FRAME:{"updates":1,"tick":1,"frameMs":3,"gpuTiming":{"supported":true,"fresh":false,"elapsedMs":2}}',
    'TN_FRAME_BUDGET:{"window":1,"surface":{"compiling":true}}',
    'TN_FRAME_BUDGET:{"window":2,"surface":{"compiling":false}}',
  ];
  expect(inspectWindow(lines, plan).steady).toHaveLength(1);
  expect(() => inspectWindow(lines, plan, true)).toThrow(/TN_TIMED_MISSING_GPU/);
  expect(() => inspectWindow(lines.slice(0, -1), plan)).toThrow(/TN_TIMED_MISSING_BUDGET/);
  expect(() => inspectWindow(["[WebGPU] Adapter: SwiftShader", ...lines.slice(1)], plan)).toThrow(
    /TN_TIMED_ADAPTER/,
  );
});
