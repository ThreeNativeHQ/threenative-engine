import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { discoverTemplateNames } from "../../create-threenative/src/index.js";
// @ts-expect-error The spike has no declarations.
import { loadReplay, planReplay } from "../spikes/scriptc/replay.mjs";

const load = (kit: string) => loadReplay(join("packages/create-threenative/templates", kit), kit);

it.each([
  ["platformer", "ArrowRight"],
  ["collectathon", "KeyW"],
])("schedules %s draws separately from simulation ticks", async (kit, key) => {
  const { scenario, frames, checkpoints, env } = await load(kit);
  expect(env.TN_SCRIPTW_WINDOW).toBe("1920x1080");
  expect(env.TN_PLAYER_CLOCK).toBe("fixed-step");
  expect(env.TN_PLAYER_SAMPLE_RESOURCES).toBe("1");
  expect(env.TN_PLAYER_WARMUP).toBe("60");
  expect(frames).toBe(721);
  expect(env.TN_PLAYER_FRAMES).toBe("721");
  expect(env.TN_PLAYER_CHECKPOINTS).toBe("60,120,721");
  expect(checkpoints).toMatchObject([
    { tick: 0, frame: 60 },
    { tick: 60, frame: 120 },
    { tick: 661, frame: 721 },
  ]);
  const keys = env.TN_PLAYER_KEYS.split(";");
  expect(keys.slice(0, 60)).toEqual(Array(60).fill(key));
  expect(keys.slice(60)).toEqual(Array(601).fill(""));
  expect(scenario.assert.performance.maxDrawCalls).toBe(600);
  expect(scenario.assert.renderChain.perAdapter.software.tier).toBe("low");
  expect(scenario.clock).toBe("wall-clock");
});

it("keeps the desktop runner's additive string presses, replacement chords and key-up tick", async () => {
  const { scenario } = await load("minimal");
  const plan = planReplay({
    ...scenario,
    warmupFrames: 0,
    steps: [
      { kind: "input", press: "KeyW", holdTicks: 1, release: false },
      { kind: "input", press: "ShiftLeft", holdTicks: 1, release: true },
      { kind: "wait", waitTicks: 1, release: true },
      { kind: "input", press: ["KeyD"], holdTicks: 1, release: false },
      { kind: "input", press: [], holdTicks: 1, release: true },
    ],
  });
  expect(plan.env.TN_PLAYER_KEYS).toBe("KeyW;KeyW,ShiftLeft;KeyW;KeyW;KeyD;");
  expect(plan.env.TN_PLAYER_CHECKPOINTS).toBe("1,2,4,5,6");
  expect(plan.env.TN_PLAYER_WARMUP).toBeUndefined();
  for (const step of [
    { press: "KeyW;KeyS" },
    { pointerPosition: { x: 0, y: 0 } },
    { gamepad: { buttons: [0] } },
  ]) {
    expect(() =>
      planReplay({ ...scenario, steps: [{ kind: "input", holdTicks: 1, release: true, ...step }] }),
    ).toThrow(/TN_REPLAY_UNSUPPORTED/);
  }
});

it("preserves original labels and checks for every supported PRD-976 kit", async () => {
  for (const kit of discoverTemplateNames()) {
    const { scenario, env, checkpoints, frames, wait } = await load(kit);
    expect(Object.keys(scenario.assert).length, kit).toBeGreaterThan(0);
    expect(
      checkpoints.slice(1).map((c: { label?: string }) => c.label),
      kit,
    ).toEqual(scenario.steps.slice(wait ? 1 : 0).map((s: { label?: string }) => s.label));
    expect(env.TN_PLAYER_KEYS.split(";").length + scenario.warmupFrames, kit).toBe(frames);
    expect(checkpoints.at(-1).frame, kit).toBe(frames);
  }
});

it("waits for the first live state without assigning a guessed number of neutral ticks", async () => {
  const { scenario, env, wait } = await load("arena-fighter");
  expect(wait.label).toBe("fight");
  expect(env.TN_PLAYER_WAIT_STATE).toBe("roundPhase:fight:15000");
  expect(env.TN_PLAYER_KEYS.split(";")[0]).toBe("ArrowRight");
  const steps = scenario.steps.slice(1);
  expect(() => planReplay({ ...scenario, steps: [...steps, wait] })).toThrow(
    /TN_REPLAY_UNSUPPORTED.*waitForResource/,
  );
  expect(() =>
    planReplay({
      ...scenario,
      steps: [{ ...wait, waitForResource: { id: "hud", path: "loaded", equals: true } }, ...steps],
    }),
  ).toThrow(/TN_REPLAY_UNSUPPORTED.*waitForResource/);
});

it("rejects missing, duplicate or out-of-order native observations", async () => {
  // @ts-expect-error The spike has no declarations.
  const { readPlayerReplay, checkProcess } = await import("../spikes/scriptc/replay-player.mjs");
  const plan = await load("platformer");
  const rows = [
    "TN_SCRIPTW_PRESENT 1920x1080",
    ...[60, 120, 721].flatMap((frame) => [
      `TN_PLAYER_CHECKPOINT ${JSON.stringify({ frame, state: { coins: 1 } })}`,
      `TN_PLAYER_SCENE_CHECKPOINT ${JSON.stringify({
        frame,
        scene: "play",
        nodes: 3,
        camera: { position: [1, 2, 3], rotation: [0, 0, 0, 1] },
        entities: {},
        poses: {},
      })}`,
    ]),
    "frame 721 presented",
  ];
  expect(readPlayerReplay(rows, plan)).toHaveLength(3);
  expect(() => readPlayerReplay(["TN_NATIVE_MERGE_FAILED proxy", ...rows], plan)).toThrow(
    /TN_NATIVE_MERGE_FAILED proxy/,
  );
  for (const bad of [
    rows.slice(1),
    rows.slice(0, -1),
    [...rows.slice(0, 2), ...rows.slice(3)],
    [...rows.slice(0, 3), rows[1], ...rows.slice(3)],
    [...rows].reverse(),
  ])
    expect(() => readPlayerReplay(bad, plan)).toThrow();
  expect(() => checkProcess("/lib/libm.so.6", "")).not.toThrow();
  for (const path of [
    "/a/libnode.so.123",
    "/a/libv8.so.1",
    "/b/libwebkit2gtk-4.0.so",
    "/a/libcef.so",
  ])
    expect(() => checkProcess(path, "")).toThrow();
  expect(() => checkProcess("/lib/libm.so.6", "4321 ")).toThrow();
});

it("keeps counted V8 captures drawing each tick without extra idle frames between advances", () => {
  const run = readFileSync(new URL("../src/engine/player/run.cpp", import.meta.url), "utf8");
  expect(run).toContain("if (metrics || countedReplay) game.renderEachTick = true;");
  expect(run).toContain("countedReplay && runner && drivenTicks > 0 && !endpoint->liveClock()");
  expect(run).toMatch(/!drivenOnly \|\| mailbox->screenshotRequested\(\)/);
});

it("finishes issued GPU copies at counted frame boundaries only in untimed comparisons", () => {
  const source = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  for (const file of ["replay-v8.mjs", "replay-player.mjs"])
    expect(source(`spikes/scriptc/${file}`)).toContain("TN_REPLAY_DRAIN_STORAGE");
  expect(source("spikes/scriptc/timing.mjs")).toContain("timed:true");
  for (const file of ["v8_main.cpp", "scriptw_render.cpp"]) {
    const player = source(`src/engine/player/${file}`);
    expect(player).toContain("pendingStorage");
    expect(player).toContain("drainReplayStorage(");
  }
});

it("runs the V8 replay arm on the session display with no motion preference, as the Scriptw arm", async () => {
  // @ts-expect-error The spike has no declarations.
  const { replayLaunchEnv } = await import("../spikes/scriptc/replay-v8.mjs");
  const launch = replayLaunchEnv({
    env: { TN_UI_REDUCED_MOTION: "1" },
    player: "/tmp/player",
    viewport: { width: 1280, height: 720 },
  });
  expect(launch).toMatchObject({
    TN_PLAYTEST_HOST_DISPLAY: "1",
    TN_UI_REDUCED_MOTION: "0",
    TN_PLAYER_WIDTH: "1280",
    TN_PLAYER_HEIGHT: "720",
  });
  expect(launch.TN_XVFB_SCREEN).toBeUndefined();
  const overlay = readFileSync(
    new URL("../native/ui-overlay/src/offscreen.rs", import.meta.url),
    "utf8",
  );
  expect(overlay).toContain('std::env::var("TN_UI_REDUCED_MOTION")');
  expect(overlay).toContain('set_gtk_enable_animations(pin != "1")');
  // The Scriptw arms pin the same preference: their CSS host follows the desktop's GTK setting too.
  for (const arm of ["replay-player.mjs", "replay-lockstep.mjs"]) {
    const source = readFileSync(new URL(`../spikes/scriptc/${arm}`, import.meta.url), "utf8");
    expect(source).toMatch(/TN_UI_REDUCED_MOTION: ?"0"/);
  }
  const host = readFileSync(new URL("../src/platform/ui_overlay.cpp", import.meta.url), "utf8");
  expect(host).toContain("g_cssReducedMotion = uiOverlayHostReducedMotion();");
});
