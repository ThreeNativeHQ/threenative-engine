import { expect, it } from "vitest";
// @ts-expect-error The spike has no declarations.
import { driveScenario, evaluateResources, waitHolds } from "../spikes/scriptc/replay-lockstep.mjs";

// A fake player: the state changes only when a click lands on the button (0.2, 0.8) of the window.
function fake() {
  const log: string[] = [];
  let ticks = 0;
  let screen = "briefing";
  let down: [number, number] | undefined;
  const bridge = {
    tick: async (keys: string[]) => {
      ticks++;
      log.push(`T${keys.join("+")}`);
    },
    pointer: async (kind: number, x: number, y: number) => {
      log.push(`P${kind}`);
      if (kind === 0) down = [x, y];
      if (kind === 2 && down && Math.abs(down[0] - 0.2) < 0.05 && Math.abs(down[1] - 0.8) < 0.05)
        screen = "flight";
    },
    state: async () => ({ ui: { screens: { flight: screen === "flight" } }, ticks }),
  };
  return { bridge, log };
}

const scenario = {
  steps: [
    { label: "briefing", waitTicks: 3 },
    { pointerPosition: { x: 0.2, y: 0.8, buttons: 1 }, release: true, waitTicks: 2 },
    {
      label: "take-deck",
      waitForResource: { id: "state", path: "ui.screens.flight", equals: true },
      timeoutMs: 1000,
    },
    { label: "hold", press: "KeyW", holdTicks: 4, release: true },
  ],
  assert: {
    resources: [
      {
        id: "state",
        path: "ui.screens.flight",
        atSteps: [
          { label: "briefing", equals: false },
          { label: "take-deck", equals: true },
        ],
      },
      { id: "state", path: "ticks", changed: true },
    ],
  },
};

it("clicks the UI at a step and presses then releases at its end", async () => {
  const { bridge, log } = fake();
  const run = await driveScenario(scenario, bridge);
  expect(log.filter((entry) => entry.startsWith("P"))).toEqual(["P0", "P2"]);
  expect(log.indexOf("P2")).toBe(3 + 1 + 2); // briefing ticks, the press, the step ticks
  expect(log.slice(-4)).toEqual(Array(4).fill("TKeyW"));
  expect(evaluateResources(scenario, run).every((check: { pass: boolean }) => check.pass)).toBe(
    true,
  );
});

it("waits on a resource with equals, gte and lte, and never on an undefined value", () => {
  expect(waitHolds(true, { equals: true })).toBe(true);
  expect(waitHolds(2, { gte: 2 })).toBe(true);
  expect(waitHolds(3, { lte: 2 })).toBe(false);
  expect(waitHolds(undefined, { equals: undefined })).toBe(false);
});

it("fails a wait that never holds and an assertion it cannot evaluate", async () => {
  const { bridge } = fake();
  await expect(
    driveScenario(
      {
        steps: [
          {
            waitForResource: { id: "state", path: "ui.screens.flight", equals: true },
            timeoutMs: 20,
          },
        ],
      },
      bridge,
    ),
  ).rejects.toThrow("TN_LOCKSTEP_WAIT_TIMEOUT");
  const run = { before: {}, after: {}, labels: new Map() };
  expect(
    evaluateResources({ assert: { resources: [{ id: "state", path: "x", gte: 1 }] } }, run)[0].pass,
  ).toBe(false);
});

it("checks the observed world, speech count, spacing and missing observations", () => {
  const run = {
    seed: null,
    audio: [
      { cue: "first", ms: 100 },
      { cue: "first", ms: 250 },
    ],
  };
  const checks = evaluateResources(
    {
      assert: {
        world: { seed: null },
        audio: [
          { cue: "first", minPlays: 2, maxPlays: 2, minGapMs: 200 },
          { cue: "first", minPlays: 2, maxPlays: 2, minGapMs: 150 },
          { cue: "missing", minPlays: 1 },
        ],
      },
    },
    run,
  );
  expect(checks.map((c: { pass: boolean }) => c.pass)).toEqual([true, false, true, false]);
  expect(() => evaluateResources({ assert: {} }, run)).toThrow();
  expect(() => evaluateResources({ assert: { world: { seed: null } } }, {})).toThrow();
});

it("forwards explicit pointer button masks and emits a single up on zero-button release", async () => {
  const pointerLog: string[] = [];
  let ticks = 0;
  const bridge = {
    tick: async () => {
      ticks++;
    },
    pointer: async (kind: number, x: number, y: number, buttons?: number) => {
      pointerLog.push(`P${kind}:${x},${y}:${buttons ?? "none"}`);
    },
    state: async () => ({ ticks }),
  };
  await driveScenario(
    {
      steps: [
        {
          label: "rmb",
          pointerPosition: { x: 0.4, y: 0.6, buttons: 2 },
          holdTicks: 2,
          release: false,
        },
        {
          label: "up",
          pointerPosition: { x: 0.4, y: 0.6, buttons: 0 },
          holdTicks: 1,
          release: true,
        },
      ],
    },
    bridge,
  );
  expect(pointerLog).toEqual(["P0:0.4,0.6:2", "P2:0.4,0.6:0"]);
});
