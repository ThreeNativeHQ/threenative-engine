import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { labelReplaySteps, v8Checkpoints } from "../spikes/scriptc/replay-v8.mjs";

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
    components: { subject: { hp: 4 } },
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
    components: { subject: { hp: 4 } },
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

it("pairs real physics steps and post-step event drains with their own V8 clock ticks", () => {
  const describe = {
    method: "describe",
    body: JSON.stringify({ result: { capabilities: ["runtime.events", "runtime.physics"] } }),
  };
  const coin = { entity: "player", name: "collected" };
  const drain = (n: number) => ({
    method: "drainEvents",
    body: JSON.stringify({ result: Array(n).fill(coin) }),
  });
  const step = (tick: number, physicsSteps?: number) => {
    const row = sample(tick);
    return {
      ...row,
      body: JSON.stringify({ result: { ...JSON.parse(row.body).result, physicsSteps } }),
    };
  };
  const measurements = [
    describe,
    step(60, 60),
    step(60, 60),
    step(62, 62),
    drain(5),
    step(64, 63),
    drain(1),
  ];
  const rows = v8Checkpoints(plan, measurements);
  expect(rows[0].physicsSteps).toBe(60);
  expect(rows[0].events).toBeUndefined();
  expect(rows[1].events).toEqual(Array(5).fill(coin));
  expect(rows[2]).toMatchObject({ physicsSteps: 63, events: [coin] });
  expect(() => v8Checkpoints(plan, measurements.slice(0, -1))).toThrow(/EVENTS/);
  measurements[5] = step(64);
  expect(() => v8Checkpoints(plan, measurements)).toThrow(/PHYSICS/);
  measurements[5] = step(64, 63);
  measurements[3] = step(61, 61);
  expect(() => v8Checkpoints(plan, measurements)).toThrow(/EVENTS|MISSING/);
});

it("keeps authored signal windows intact and labels missing transport checkpoints", () => {
  const steps = [
    { kind: "input", holdTicks: 60 },
    { kind: "wait", label: "tn-replay-0", waitTicks: 600 },
  ];
  expect(() => labelReplaySteps({ steps, assert: { signals: [{ name: "coin" }] } })).toThrow(
    /EVENTS/,
  );
  labelReplaySteps({ steps });
  expect(steps).toEqual([
    { kind: "input", holdTicks: 60, label: "tn-replay-0-" },
    { kind: "wait", label: "tn-replay-0", waitTicks: 600 },
  ]);
});

it("includes events during a labelled resource wait in the first scripted interval", () => {
  const wait = { label: "fight", waitForResource: { id: "state", path: "phase", equals: "ready" } };
  const drain = (name: string) => ({
    method: "drainEvents",
    body: JSON.stringify({ result: [{ entity: "player", name }] }),
  });
  const events = [
    sample(60),
    sample(60, "fixed-step", "loading"),
    sample(61),
    drain("ready"),
    sample(63),
    drain("move"),
    sample(65),
    drain("stop"),
  ];
  const rows = v8Checkpoints({ ...plan, wait }, events);
  expect(rows[1].events).toEqual([
    { entity: "player", name: "ready" },
    { entity: "player", name: "move" },
  ]);
  expect(rows[2].events).toEqual([{ entity: "player", name: "stop" }]);
});
