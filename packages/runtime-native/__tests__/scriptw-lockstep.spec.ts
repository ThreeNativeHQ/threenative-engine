import { expect, it } from "vitest";
import {
  AUDIO,
  driveScenario,
  evaluateResources,
  waitHolds,
  // @ts-expect-error The spike has no declarations.
} from "../spikes/scriptc/replay-lockstep.mjs";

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

it("clicks at a viewport pixel with the left button, then waits the step's ticks", async () => {
  const log: string[] = [];
  let ticks = 0;
  const bridge = {
    tick: async () => {
      ticks++;
      log.push("T");
    },
    pointer: async (kind: number, x: number, y: number, buttons?: number) => {
      log.push(`P${kind}:${x},${y}:${buttons}`);
    },
    state: async () => ({ ticks }),
  };
  await driveScenario(
    {
      viewport: { width: 1280, height: 720 },
      steps: [
        { kind: "click", label: "move", at: { x: 256, y: 576 }, waitTicks: 3, release: true },
      ],
    },
    bridge,
  );
  expect(log).toEqual(["P0:0.2,0.8:1", "T", "P2:0.2,0.8:0", "T", "T"]);
});

it("ends a wait step on the tick its untilResource holds, or after its ticks", async () => {
  let ticks = 0;
  const bridge = {
    tick: async () => {
      ticks++;
    },
    pointer: async () => undefined,
    state: async () => ({ ticks }),
  };
  const run = await driveScenario(
    {
      steps: [
        {
          kind: "wait",
          label: "five",
          waitTicks: 50,
          untilResource: { id: "state", path: "ticks", gte: 5 },
        },
        {
          kind: "wait",
          label: "never",
          waitTicks: 7,
          untilResource: { id: "state", path: "ticks", lte: 0 },
        },
      ],
    },
    bridge,
  );
  expect(run.labels.get("five").ticks).toBe(5);
  expect(run.labels.get("never").ticks).toBe(12);
});

it("checks signals, diagnostics and gte/lte at steps from the player's log", () => {
  const run = {
    before: {},
    after: {},
    labels: new Map([["bought", { gold: 250 }]]),
    log: ["TN_SCRIPTW_PRESENT 1280x720", "event shop bought-1", "event player inverted"],
  };
  const checks = evaluateResources(
    {
      assert: {
        signals: [
          { entity: "shop", name: "bought-1" },
          { entity: "player", name: "inverted", maxCount: 0 },
          { entity: "titan", name: "salvo", minCount: 1 },
        ],
        diagnostics: { noConsoleErrors: true, noRuntimeDiagnostics: true, runtimeReady: true },
        resources: [
          { id: "state", path: "gold", atSteps: [{ label: "bought", gte: 200, lte: 300 }] },
        ],
      },
    },
    run,
  );
  expect(checks.map((c: { id: string; pass: boolean }) => [c.id, c.pass])).toEqual([
    ["gold@bought", true],
    ["signal shop.bought-1", true],
    ["signal player.inverted", false],
    ["signal titan.salvo", false],
    ["diagnostics", true],
  ]);
  const broken = evaluateResources(
    { assert: { diagnostics: { noConsoleErrors: true, runtimeReady: true } } },
    { log: ["TypeError: node.dispose is not a function"] },
  );
  expect(broken[0].pass).toBe(false);
});

it("reports an assertion kind the native player cannot observe only when the caller skips it", () => {
  const scenario = { assert: { movement: { entity: "player", minDistance: 3 } } };
  expect(() => evaluateResources(scenario, { log: [] })).toThrow("TN_LOCKSTEP_ASSERT");
  expect(evaluateResources(scenario, { log: [] }, { skip: ["movement"] })).toEqual([
    { id: "movement", pass: true, skipped: true },
  ]);
});

it("passes a signal capped at zero that never fired, as the web runner's minCount default", () => {
  const scenario = { assert: { signals: [{ entity: "player", name: "inverted", maxCount: 0 }] } };
  expect(evaluateResources(scenario, { log: [] })[0].pass).toBe(true);
  expect(evaluateResources(scenario, { log: ["event player inverted"] })[0].pass).toBe(false);
});

it("reads the audio resource's cue counts at a step", () => {
  const labels = new Map([["hit", { [AUDIO]: { cues: { zap: 1 } } }]]);
  const scenario = {
    assert: {
      resources: [{ id: "audio", path: "cues.zap", atSteps: [{ label: "hit", equals: 1 }] }],
    },
  };
  expect(
    evaluateResources(scenario, { labels, log: [] }).every(
      (check: { pass: boolean }) => check.pass,
    ),
  ).toBe(true);
});

it("reads audio.silent as every live bus paused, never true with no bus", () => {
  const at = (silent: boolean | undefined) => ({
    labels: new Map([["s", { [AUDIO]: { cues: {}, silent } }]]),
    log: [],
  });
  const scenario = {
    assert: {
      resources: [{ id: "audio", path: "silent", atSteps: [{ label: "s", equals: false }] }],
    },
  };
  expect(evaluateResources(scenario, at(false))[0].pass).toBe(true);
  expect(evaluateResources(scenario, at(undefined))[0].pass).toBe(false);
});
