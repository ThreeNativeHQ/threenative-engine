import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
// @ts-expect-error The spike has no declarations.
import { compareCheckpoints } from "../spikes/scriptc/comparison.mjs";
// @ts-expect-error The spike has no declarations.
import * as captures from "../spikes/scriptc/replay-captures.mjs";
import {
  captureReplay,
  gameplayAssertions,
  readControls,
  unjudged,
  writeControls,
  // @ts-expect-error The spike has no declarations.
} from "../spikes/scriptc/replay-desktop.mjs";
// @ts-expect-error The spike has no declarations.
import * as native from "../spikes/scriptc/replay-player.mjs";
// @ts-expect-error The spike has no declarations.
import * as control from "../spikes/scriptc/replay-v8.mjs";

function pair() {
  const room = {
    background: "color:#95abcd",
    fog: { type: "exponential", color: "#99eeff", density: 0.05 },
    lights: [{ color: "#ffe27a", intensity: 8, type: "PointLight", visible: true }],
    materials: { MeshBasicMaterial: 1 },
    truncated: false,
    worldExtent: { min: [-2, -1, -3], max: [1, 3, 2] },
  };
  const projection = { type: "PerspectiveCamera", fov: 52, near: 0.1, far: 900 };
  const v8 = [60, 120].map((frame, i) => ({
    frame,
    tick: frame,
    state: { coins: i, stats: [true, i / 2] },
    scene: {
      ...structuredClone(room),
      objects: 9,
      camera: { ...projection, position: [0, 1, 0], forward: [0, 0, -1] },
    },
    components: { player: { score: i, tags: ["main"] } },
    entities: [
      {
        id: "player",
        visible: true,
        bounds: { x: 1, y: 2, width: 3, height: 4 },
        transform: { position: [i, 0, 0], rotation: [0, 0, 0, -1], scale: [1, 1, 1] },
      },
    ],
  }));
  const scriptw = v8.map(({ frame, state, entities, components }) => ({
    frame,
    state: structuredClone(state),
    scene: "play",
    ...structuredClone(room),
    nodes: 9,
    camera: { ...projection, position: [0, 1, 0], rotation: [0, 0, 0, 1] },
    entities: structuredClone(components),
    poses: {
      player: {
        position: entities[0]?.transform.position,
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
        visible: true,
        bounds: { x: 1, y: 2, width: 3, height: 4 },
      },
    },
  }));
  const last = scriptw.at(-1);
  if (!last) throw new Error("test pair");
  return { v8, scriptw, last };
}
it("matches opposing signs of the same quaternion and reports unmeasured fields", () => {
  const { v8, scriptw } = pair();
  const result = compareCheckpoints(v8, scriptw);
  expect(result).toMatchObject({ pass: true, changed: true, differences: [] });
  expect(result.uncompared).toContain("camera.roll");
});
it("reports every measured mismatch, including scene count and fields only one state declared", () => {
  const { v8, scriptw, last } = pair();
  last.nodes++;
  last.state.coins++;
  Object.assign(last.state, { extra: false });
  last.camera.rotation = [0, 1, 0, 0];
  last.poses.player.position = [2, 0, 0];
  expect(compareCheckpoints(v8, scriptw)).toMatchObject({
    pass: false,
    differences: expect.arrayContaining([
      expect.objectContaining({ frame: 120, path: "nodes" }),
      expect.objectContaining({ frame: 120, path: "state.coins" }),
      expect.objectContaining({ frame: 120, path: "state.extra" }),
      expect.objectContaining({ frame: 120, path: "camera.forward" }),
      expect.objectContaining({ frame: 120, path: "poses.player.position" }),
    ]),
  });
});
it("rejects invalid observations, missing checkpoints and absent poses", () => {
  const { v8, scriptw, last } = pair();
  expect(() => compareCheckpoints([], [])).toThrow(/TN_REPLAY/);
  expect(() => compareCheckpoints(v8, scriptw.slice(1))).toThrow(/TN_REPLAY/);
  expect(() => compareCheckpoints(v8, [...scriptw].reverse())).toThrow(/TN_REPLAY/);
  expect(() =>
    compareCheckpoints(
      v8,
      scriptw.map((row) => ({ ...row, poses: {} })),
    ),
  ).toThrow(/TN_REPLAY/);
  last.state.coins = Number.NaN;
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/TN_REPLAY/);
});
it("applies explicit pose tolerance without relaxing counts", () => {
  const { v8, scriptw, last } = pair();
  last.poses.player.position = [1.0001, 0, 0];
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  expect(compareCheckpoints(v8, scriptw, { tolerance: 0.001 }).pass).toBe(true);
  last.state.coins += 1;
  expect(compareCheckpoints(v8, scriptw, { tolerance: 5 }).pass).toBe(false);
});
it("reports the observed room and projection fields independently", () => {
  const { v8, scriptw, last } = pair();
  last.camera.near = 0.2;
  last.camera.fov = 51;
  last.background = "none";
  const light = last.lights[0];
  if (!light) throw new Error("test light");
  light.visible = false;
  last.materials.MeshBasicMaterial++;
  Reflect.deleteProperty(last, "fog");
  last.worldExtent.min[1] = -2;
  const result = compareCheckpoints(v8, scriptw);
  expect(result.pass).toBe(false);
  expect(result.differences.map((entry: { path: string }) => entry.path).sort()).toEqual([
    "camera.fov",
    "camera.near",
    "scene.background",
    "scene.fog",
    "scene.lights.0.visible",
    "scene.materials.MeshBasicMaterial",
    "scene.worldExtent.min",
  ]);
});
it("distinguishes an empty room from a missing, invalid or capped observation", () => {
  const { v8, scriptw, last } = pair();
  for (const room of [v8[1]?.scene, last]) {
    if (!room) throw new Error("test room");
    Reflect.deleteProperty(room, "fog");
    Reflect.deleteProperty(room, "worldExtent");
    room.lights = [];
    room.truncated = true;
    room.camera.type = "OrthographicCamera";
    Reflect.deleteProperty(room.camera, "fov");
  }
  expect(compareCheckpoints(v8, scriptw).uncompared).toContain("scene.truncated");
  last.camera.far = Number.NaN;
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/camera.far/);
  last.camera.far = 900;
  Reflect.deleteProperty(last, "materials");
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/scene.materials/);
});
it("records component, scale, bounds, and visibility differences", () => {
  const { v8, scriptw, last } = pair();
  last.entities.player.score++;
  const player = last.poses.player;
  player.scale[1] = 2;
  player.visible = false;
  player.bounds.height += 1;
  const result = compareCheckpoints(v8, scriptw);
  expect(result.pass).toBe(false);
  expect(result.differences.map((entry: { path: string }) => entry.path).sort()).toEqual([
    "components.player.score",
    "poses.player.bounds.height",
    "poses.player.scale",
    "poses.player.visible",
  ]);
  Reflect.deleteProperty(player, "bounds");
  expect(compareCheckpoints(v8, scriptw).differences).toContainEqual(
    expect.objectContaining({ path: "poses.player.bounds" }),
  );
  player.bounds = { x: 0, y: 0, width: 1, height: Number.NaN };
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/bounds/);
});
it("accepts last-bit libm noise in fractions but keeps integers and real drift exact", () => {
  const { v8, scriptw, last } = pair();
  // Minimal frame 30: V8's ieee754 and the platform libm differ in the 16th digit.
  last.poses.player.position = [1 + 2.8e-16 * 4, 0, 0];
  last.state.stats = [true, 0.5000000000000001];
  expect(compareCheckpoints(v8, scriptw).pass).toBe(true);
  last.poses.player.position = [1 + 1e-6, 0, 0];
  last.state.coins += 1;
  expect(compareCheckpoints(v8, scriptw).differences.map((d: { path: string }) => d.path)).toEqual([
    "state.coins",
    "poses.player.position",
  ]);
});

it("accepts single-precision projection noise in bounds but not a shifted box", () => {
  const { v8, scriptw, last } = pair();
  // Action RPG frame 60: native float32 world matrices moved the player box by 4e-5 px.
  last.poses.player.bounds.height += 4e-5;
  expect(compareCheckpoints(v8, scriptw).pass).toBe(true);
  last.poses.player.bounds.y -= 0.01;
  expect(compareCheckpoints(v8, scriptw).differences.map((d: { path: string }) => d.path)).toEqual([
    "poses.player.bounds.y",
  ]);
});
it("only claims scene and camera orientation when observed", () => {
  const { v8, scriptw, last } = pair();
  const initial = compareCheckpoints(v8, scriptw);
  expect(initial.uncompared).toEqual(expect.arrayContaining(["camera.roll", "scene.name"]));
  for (const { scene } of v8) {
    Object.assign(scene, { name: "play" });
    Object.assign(scene.camera, { rotation: [0, 0, 0, -1] });
  }
  const complete = compareCheckpoints(v8, scriptw);
  expect(complete.pass).toBe(true);
  expect(complete.uncompared).not.toContain("camera.roll");
  expect(complete.uncompared).not.toContain("scene.name");
  last.scene = "menu";
  last.camera.rotation = [0, 0, 1, 0];
  expect(compareCheckpoints(v8, scriptw).differences).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ path: "camera.rotation" }),
      expect.objectContaining({ path: "scene.name" }),
    ]),
  );
});
it("uses the camera.main entity orientation when requested and retains unobserved component status", () => {
  const { v8, scriptw, last } = pair();
  for (const row of v8) {
    const subject = row.entities[0];
    if (!subject) throw new Error("test subject");
    subject.id = "camera.main";
    subject.visible = false;
    Reflect.deleteProperty(subject, "bounds");
    Reflect.deleteProperty(row, "components");
  }
  for (const row of scriptw) {
    const subject = row.poses.player;
    subject.visible = false;
    Reflect.deleteProperty(subject, "bounds");
    Object.assign(row.camera, { pose: subject });
    Reflect.deleteProperty(row.poses, "player");
  }
  const result = compareCheckpoints(v8, scriptw);
  expect(result.pass).toBe(true);
  expect(result.uncompared).not.toContain("camera.roll");
  expect(result.uncompared).toContain("entities.components");
  Object.assign(last.camera, {
    pose: { ...last.camera, scale: [1, 1, 1], rotation: [0, 0, 1, 0], visible: false },
  });
  expect(compareCheckpoints(v8, scriptw).differences).toContainEqual(
    expect.objectContaining({ path: "poses.camera.main.rotation" }),
  );
});

it("compares resolved pass names and dimensions without comparing GPU durations", async () => {
  // @ts-expect-error Native replay harness has no declarations.
  const { activePasses } = await import("../spikes/scriptc/comparison.mjs");
  const trace = (name: string, ms: number, segment = 0, width = 800) =>
    `TN_GPU_PASSES:${JSON.stringify({ ms, passes: [{ name, width, height: 600, segment }] })}`;
  expect(activePasses([trace("sky", 2), trace("sky", 3)])).toEqual(activePasses([trace("sky", 5)]));
  expect(activePasses([trace("shadow", 2, 0)])).toEqual(activePasses([trace("shadow", 2, 2)]));
  expect(activePasses([trace("post", 2, 2, 120)])).not.toEqual(
    activePasses([trace("post", 2, 2, 240)]),
  );
  expect(activePasses([trace("sky", 2)])).not.toEqual(activePasses([trace("shadow", 2)]));
  expect(() => activePasses([])).toThrow("TN_REPLAY_PASSES");
  expect(() => activePasses([trace("", 2)])).toThrow("TN_REPLAY_PASSES");
});

it("compares completed physics steps and exact counts by event name and entity", () => {
  const { v8, scriptw, last } = pair();
  const coin = { entity: "player", name: "collected" };
  const jump = { entity: "player", name: "jumped" };
  for (const rows of [v8, scriptw])
    for (const row of rows) Object.assign(row, { physicsSteps: row.frame });
  const reference = v8.at(-1);
  if (!reference) throw new Error("missing reference");
  Object.assign(reference, { events: [coin, jump, coin] });
  Object.assign(last, { events: [jump, coin, coin] });
  const match = compareCheckpoints(v8, scriptw);
  expect(match.pass).toBe(true);
  expect(match.uncompared).not.toContain("physics");
  expect(match.uncompared).not.toContain("events");
  Object.assign(last, { physicsSteps: 119, events: [coin, jump, { ...coin, entity: "rival" }] });
  expect(compareCheckpoints(v8, scriptw, { tolerance: 1 }).differences).toMatchObject([
    { frame: 120, path: "physicsSteps" },
    { frame: 120, path: "events" },
  ]);
  Object.assign(last, { physicsSteps: 120, events: [jump, coin] });
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  Object.assign(last, { events: [{}] });
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/events/);
  Reflect.deleteProperty(last, "events");
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/events/);
});

it("relaunches both arms twice without timing and reports drift against the original pose", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tn-pair-"));
  const { v8, scriptw } = pair();
  const { v8: retry, scriptw: shifted, last } = pair();
  const shiftedCamera = retry.at(-1)?.scene.camera;
  if (!shiftedCamera) throw new Error("test camera");
  shiftedCamera.position = [5, 1, 0];
  last.camera.position = [5, 1, 0];
  const launch = vi
    .spyOn(native, "replayPlayer")
    .mockResolvedValueOnce({ checkpoints: scriptw })
    .mockResolvedValueOnce({ checkpoints: shifted });
  const reference = vi
    .spyOn(control, "replayV8")
    .mockResolvedValueOnce({ sha256: "v8", checkpoints: v8 })
    .mockResolvedValueOnce({ sha256: "v8", checkpoints: retry });
  const labels = vi.spyOn(captures, "labelPairs").mockImplementation(() => undefined);
  const plan = { checkpoints: scriptw, scenario: {} };
  try {
    const drift = await captureReplay({
      captures: dir,
      plan,
      control: { launcher: "control", sha256: "v8", checkpoints: v8 },
      env: { TN_PLAYER_METRICS: "1", TN_GPU_PASSES: "1" },
    });
    expect(drift).toEqual([
      expect.objectContaining({ run: 2, arm: "baseline", path: "camera.position", frame: 120 }),
    ]);
    for (const run of [1, 2]) {
      const folder = join(dir, `run-${run}`);
      const env = expect.objectContaining({
        TN_PLAYER_METRICS: undefined,
        TN_GPU_PASSES: undefined,
      });
      expect(launch).toHaveBeenNthCalledWith(
        run,
        expect.objectContaining({ env, capture: captures.captureFrames(plan, folder, "scriptw") }),
      );
      expect(reference).toHaveBeenNthCalledWith(
        run,
        expect.objectContaining({ env, capture: { dir: folder, run, launcher: "control" } }),
      );
      expect(labels).toHaveBeenNthCalledWith(run, plan, folder);
    }
  } finally {
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("judges replay parity on gameplay assertions and the fields V8 observes", () => {
  const row = (id: string, pass: boolean) => ({ id, pass });
  // A loaded shared host misses the frame budget; that belongs to the timed comparison.
  expect(
    gameplayAssertions({
      assertionResults: [row("performance.maxFrameMsP95", false), row("diagnostics", true)],
    }),
  ).toBe(true);
  expect(
    gameplayAssertions({
      assertionResults: [row("performance.maxDrawCalls", false), row("diagnostics", true)],
    }),
  ).toBe(false);
  expect(() => gameplayAssertions({ assertionResults: [row("performance.minFps", true)] })).toThrow(
    "TN_REPLAY_ASSERTIONS",
  );
  expect(
    unjudged([
      "HUD pixels",
      "physics body internals",
      "event order and payload",
      "scene.name",
      "physics",
      "events",
      "camera.roll",
      "poses.extra",
    ]),
  ).toEqual(["camera.roll", "poses.extra"]);
});

it("reports measured costs separately while matching the active render configuration", () => {
  const { v8, scriptw, last } = pair();
  const quality = {
    tier: "high",
    source: "pinned",
    stages: ["bloom"],
    dropped: [],
    shadows: { enabled: true },
    window: 1,
    changed: false,
    reason: "pinned",
    budgetMs: 16,
    overloadBudgetMs: 16,
    meter: "gpu",
    cpuMs: 2,
    gpuMs: 5,
    costMs: 5,
  };
  Object.assign((v8.at(-1) as (typeof v8)[number]).components, { quality });
  const candidate = { ...quality, gpuMs: 9, costMs: 9 };
  Object.assign(last.entities, { quality: candidate });
  const report = compareCheckpoints(v8, scriptw);
  expect(report.pass).toBe(true);
  expect(report.measurements).toContainEqual(
    expect.objectContaining({
      frame: 120,
      path: "components.quality.gpuMs",
      v8: 5,
      scriptw: 9,
    }),
  );
  for (const policy of [
    { reason: "steady" },
    { overloadBudgetMs: 19 },
    { meter: "work", fallback: "gpu-stale" },
  ]) {
    Object.assign(last.entities, { quality: { ...candidate, ...policy } });
    expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  }
  Object.assign(last.entities, { quality: candidate });
  candidate.stages = [];
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  candidate.gpuMs = Number.NaN;
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/quality/);
});

it("requires a real FPS reading from both arms and rejects a timer-only state change", () => {
  const { v8, scriptw, last } = pair();
  for (const row of [...v8, ...scriptw]) Object.assign(row.state, { fps: 0 });
  Object.assign((v8.at(-1) as (typeof v8)[number]).state, { fps: 28 });
  Object.assign(last.state, { fps: 32 });
  expect(compareCheckpoints(v8, scriptw).pass).toBe(true);
  const fixed = structuredClone(v8[0]);
  const clone = structuredClone(scriptw[0]);
  if (!fixed || !clone) throw new Error("test pair");
  fixed.frame = clone.frame = 120;
  Object.assign(fixed.state, { fps: 28 });
  Object.assign(clone.state, { fps: 32 });
  expect(compareCheckpoints([v8[0], fixed], [scriptw[0], clone]).changed).toBe(false);
  Object.assign(last.state, { fps: 0 });
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/fps/);
});

it("checks moving poses across duplicate presentations without comparing wall clocks", () => {
  const { v8, scriptw, last } = pair();
  const reference = {
    samples: 3,
    tickSamples: 3,
    presented: [
      [1, 0, 4],
      [2, 1, 5],
      [3, 1, 5],
    ],
    ticks: [
      [10, -1, 3],
      [20, 0, 4],
      [30, 1, 5],
    ],
    playerCv: 0.1,
    cameraCv: 0.2,
  };
  const candidate = {
    ...reference,
    playerCv: 0.3,
    presented: [
      [41, -1, 3],
      [51, 0, 4],
      [61, 1, 5],
    ],
  };
  Object.assign(v8.at(-1)?.components ?? {}, { "smooth-motion": reference });
  Object.assign(last.entities, { "smooth-motion": candidate });
  expect(compareCheckpoints(v8, scriptw).pass).toBe(true);
  candidate.presented[1] = [51, 0, 8];
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  candidate.presented[1] = [51, 1, 5];
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  candidate.presented.pop();
  expect(() => compareCheckpoints(v8, scriptw)).toThrow(/presented/);
});

it("checks projected hull jitter against the motion limit while retaining each wall-clock reading", () => {
  const { v8, scriptw, last } = pair();
  Object.assign(v8[1]?.components.player ?? {}, { maxRenderJitterPixels: 0.1 });
  const player = Object.assign(last.entities.player, { maxRenderJitterPixels: 0.15 });
  const report = compareCheckpoints(v8, scriptw);
  expect(report.pass).toBe(true);
  expect(report.measurements).toContainEqual({
    frame: 120,
    path: "components.player.maxRenderJitterPixels",
    v8: 0.1,
    scriptw: 0.15,
  });
  for (const value of [1.1, -1, Number.NaN, undefined]) {
    Object.assign(player, { maxRenderJitterPixels: value });
    expect(() => compareCheckpoints(v8, scriptw)).toThrow(/maxRenderJitterPixels/);
  }
});

it("retains a one-landing gap in GPU readback counts as a measurement and fails a larger gap", () => {
  const { v8, scriptw, last } = pair();
  Object.assign(v8[1]?.components.player ?? {}, { renderedReadbacks: 20 });
  const player = Object.assign(last.entities.player, { renderedReadbacks: 21 });
  const report = compareCheckpoints(v8, scriptw);
  expect(report.pass).toBe(true);
  expect(report.measurements).toContainEqual({
    frame: 120,
    path: "components.player.renderedReadbacks",
    v8: 20,
    scriptw: 21,
  });
  Object.assign(player, { renderedReadbacks: 22 });
  expect(compareCheckpoints(v8, scriptw).differences).toContainEqual({
    frame: 120,
    path: "components.player.renderedReadbacks",
    v8: 20,
    scriptw: 22,
  });
});

it("measures a GPU timestamp that went stale on one clock while the tier decision still agrees", () => {
  const { v8, scriptw, last } = pair();
  const quality = {
    tier: "high",
    source: "auto",
    stages: ["bloom"],
    dropped: [],
    shadows: { enabled: true },
    window: 3,
    changed: false,
    reason: "steady",
    budgetMs: 16,
    overloadBudgetMs: 16,
    meter: "gpu",
    cpuMs: 2,
    gpuMs: 15,
    costMs: 15,
  };
  const stale = { ...quality, overloadBudgetMs: 16.8, meter: "work", fallback: "gpu-stale" };
  Object.assign((v8.at(-1) as (typeof v8)[number]).components, { quality: stale });
  Object.assign(last.entities, { quality });
  const report = compareCheckpoints(v8, scriptw);
  expect(report.pass).toBe(true);
  expect(report.measurements).toContainEqual({
    frame: 120,
    path: "components.quality.meter",
    v8: "work",
    scriptw: "gpu",
  });
  Object.assign(last.entities, { quality: { ...quality, reason: "at-ceiling" } });
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
  Object.assign(last.entities, { quality: { ...quality, overloadBudgetMs: 17 } });
  expect(compareCheckpoints(v8, scriptw).pass).toBe(false);
});

it("keeps each replay outcome in its own file so the suite's controls stay under the string limit", () => {
  const suite = mkdtempSync(join(tmpdir(), "scriptw-controls-"));
  try {
    const outcomes = ["kart", "stress-lab-max"].map((id) => ({
      row: { id },
      frames: [60],
      inputs: { passes: [["TN_GPU_PASSES:{}"], []] },
    }));
    writeControls(suite, { pin: { names: ["kart"] }, players: {}, outcomes, parity: false });
    expect(JSON.parse(readFileSync(join(suite, "controls.json"), "utf8")).outcomes).toEqual([
      "kart",
      "stress-lab-max",
    ]);
    expect(readControls(join(suite, "controls.json"))).toEqual({
      pin: { names: ["kart"] },
      players: {},
      outcomes,
      parity: false,
    });
    writeFileSync(join(suite, "outcomes", "kart.json"), JSON.stringify({ row: { id: "rain" } }));
    expect(() => readControls(join(suite, "controls.json"))).toThrow("TN_REPLAY_CONTROLS kart");
  } finally {
    rmSync(suite, { recursive: true, force: true });
  }
});
