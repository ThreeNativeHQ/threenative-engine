import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { v8Checkpoints } from "../spikes/scriptc/replay-v8.mjs";

const plan = {
  scenario: { warmupFrames: 1 },
  checkpoints: [
    { frame: 1, tick: 0 },
    { frame: 3, tick: 2 },
    { frame: 5, tick: 4 },
  ],
};

function sample(tick: number, mode = "fixed-step", phase = "ready") {
  const result = {
    clock: { tick, mode },
    resources: { state: { phase } },
    scene: { nodes: 3 },
    entities: [{ id: "subject" }],
  };
  return { method: "sample", body: JSON.stringify({ result }) };
}

it("aligns measured desktop clocks to planned frames without consuming a scripted key on warmup", () => {
  const samples = [sample(60), sample(60), sample(62), sample(64)];
  const rows = v8Checkpoints(plan, samples);
  expect(rows.map((row: { frame: number; tick: number }) => [row.frame, row.tick])).toEqual([
    [1, 60],
    [3, 62],
    [5, 64],
  ]);
  expect(rows[0]).toMatchObject({
    state: { phase: "ready" },
    scene: { nodes: 3 },
    entities: [{ id: "subject" }],
  });
  expect(() => v8Checkpoints(plan, samples.slice(0, -1))).toThrow(/TN_REPLAY_V8/);
  expect(() => v8Checkpoints(plan, [sample(60, "wall-clock"), ...samples])).toThrow(/TN_REPLAY_V8/);
  expect(() => v8Checkpoints(plan, [sample(59), ...samples.slice(1)])).toThrow(/TN_REPLAY_V8/);
});

it("offsets scripted checkpoints by observed resource wait ticks only", () => {
  const wait = { waitForResource: { id: "state", path: "phase", equals: "ready" } };
  const rows = v8Checkpoints({ ...plan, wait }, [
    sample(60),
    sample(60, "fixed-step", "loading"),
    sample(61),
    sample(63),
    sample(65),
  ]);
  expect(rows[0].state.phase).toBe("loading");
  expect(rows[1].tick).toBe(63);
});
