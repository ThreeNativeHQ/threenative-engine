import { readFileSync } from "node:fs";
import ts from "typescript";
import { expect, it } from "vitest";

// Run the actual staged loop with a deterministic host clock and no graphics device.
async function play(
  fixed: boolean,
  redirect = false,
  maxSteps = 5,
  restart = false,
  counted = false,
  warmup = false,
  paused = false,
  opaqueCover = true,
  // Loading work the hold waits on: this many 8 ms slices, one per host turn, behind 8 s frames.
  heldSlices = 0,
) {
  const events: string[] = [];
  // The frame's own marks, in the order the loop made them: draw, state publication, present.
  const order: string[] = [];
  const walks: string[] = [];
  const alphas: number[] = [];
  let computeTicks = 0;
  let startupFrames = 0;
  const slowFrames = heldSlices > 0;
  let slicesLeft = heldSlices;
  let draws = 0;
  let preflights = 0;
  let drawn = false;
  let observed = false;
  const ctx = {
    beginDraw() {
      draws++;
    },
    next: "",
    sceneLoad: { progress: 0 },
    input: { waitingForState: false },
    alpha: 1,
    goto(name: string) {
      this.next = name;
    },
    tick() {
      if (!this.input.waitingForState) events.push("input");
    },
    canvasLayer: {
      opaque: opaqueCover,
      scene: { children: [], updateMatrixWorld: () => {} },
      camera: {},
    },
    startup: {
      phase: "loading",
      presented() {
        startupFrames++;
        if (slicesLeft > 0) return;
        this.phase = "ready";
        events.push("present");
        order.push("present");
      },
      whenFrameworkReady() {},
      whenReady() {},
    },
  };
  const scene = (name: string) => ({
    name,
    async load() {
      events.push(`load ${name}`);
    },
    enter() {
      events.push(`enter ${name}`);
      const slice = () => {
        now += 0.008;
        if (--slicesLeft > 0) setTimeout(slice, 0);
      };
      if (slicesLeft > 0) setTimeout(slice, 0);
      if (name === "boot") ctx.goto("play");
    },
    exit() {},
    update() {
      events.push(`update ${name}`);
      if (restart) ctx.goto("play");
    },
    render() {
      if (!alphas.length) observed = drawn;
      alphas.push(ctx.alpha);
      order.push(`render ${name}`);
    },
  });
  const game = {
    warmCloth() {
      preflights++;
    },
    hasWarmupNodes: () => warmup,
    afterTick() {
      computeTicks++;
      events.push("compute");
    },
    config: { maxSteps },
    paused,
    flushState() {
      order.push("flush");
    },
    startScene: redirect ? "boot" : "play",
    scenes: [scene("boot"), scene("play")],
    physics: {
      exit() {},
      dispose() {},
      update() {
        events.push("physics");
      },
    },
  };
  let now = 0;
  const noop = () => {};
  const host = {
    ICtx: function Context() {
      return ctx;
    },
    World: class {
      matrixWorldAutoUpdate = true;
      updateMatrixWorld() {
        walks.push("full");
      }
      __tnUpdateMatrixWorld(force: boolean, prune: boolean) {
        walks.push(`native force=${force} prune=${prune} auto=${this.matrixWorldAutoUpdate}`);
        return 0;
      }
    },
    FROZEN_SETTLE_STEPS: 60,
    createAfterPhysicsPhase: () => ({ clear: noop, run: () => events.push("phase") }),
    sceneLoading: noop,
    tslUpdateReferences: noop,
    tslRelease: noop,
    flushAnimationFrames: noop,
    hostPendingWork: () => slicesLeft > 0,
    playerBeginFrame: (frame: number) => {
      if (slowFrames) return 1;
      now = frame === 1 ? 0 : maxSteps === 2 ? 0.05 : 2.5 / 60;
      return 1;
    },
    playerClock: () => now,
    playerPresent: () => {
      if (slowFrames) now += 8;
      return 2;
    },
    playerDrain: () => 1,
    playerLaunchOption: (which: number, out: Uint8Array) => {
      const text = which === 7 && counted ? "1" : which === 4 && fixed ? "fixed-step" : "";
      if (out.length) out.set(new TextEncoder().encode(text));
      return text.length;
    },
  };
  const source = readFileSync(new URL("../spikes/scriptc/lifecycle.ts", import.meta.url), "utf8");
  const js = ts.transpileModule(source.slice(source.indexOf("interface IGame")), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const run = new Function("exports", ...Object.keys(host), `${js};return runGame;`)(
    {},
    ...Object.values(host),
  );
  await run(game, fixed ? 1 : 2, () => {
    drawn = true;
    return 1;
  });
  return { events, order, walks, alphas, computeTicks, draws, preflights, observed, startupFrames };
}

it("loads a redirect before settling physics and enters it after settle", async () => {
  const { events } = await play(true, true);
  expect(events.slice(0, 3)).toEqual(["load boot", "enter boot", "load play"]);
  expect(events.slice(3, 123)).toEqual(Array(60).fill(["physics", "phase"]).flat());
  expect(events[123]).toBe("enter play");
});
it("presents held startup before consuming input without warmup", async () => {
  const { events } = await play(true);
  expect(events.indexOf("present")).toBeLessThan(events.indexOf("input"));
  expect(events.filter((e) => e === "input")).toHaveLength(1);
});
it("stops outgoing substeps and physics on a restart", async () => {
  const { events } = await play(false, false, 5, true);
  // Frame 1 takes 1 initial live step (avoiding bind-pose frame 0) and restarts before physics; frame 2 does the same.
  expect(events.filter((e) => ["input", "update play", "physics", "phase"].includes(e))).toEqual([
    "input",
    "update play",
    "input",
    "update play",
  ]);
});
it("respects the configured live step limit", async () => {
  // 1 initial live step on frame 1 + maxSteps (2) on frame 2.
  expect((await play(false, false, 2)).events.filter((e) => e === "physics")).toHaveLength(3);
});
it("interpolates only live frames", async () => {
  expect((await play(false)).alphas[1]).toBeCloseTo(0.5);
  expect((await play(true)).alphas).toEqual([1]);
});

it("settles an attached counted playtest after describe has observed destination entry", async () => {
  const { events } = await play(true, true, 5, false, true);
  expect(events.slice(0, 8)).toEqual([
    "load boot",
    "enter boot",
    "load play",
    "enter play",
    "update play",
    "physics",
    "compute",
    "phase",
  ]);
  expect(events.filter((e) => e === "update play")).toHaveLength(61);
});

it("steps cloth on every solved tick and samples FPS only for draws", async () => {
  const fixed = await play(true);
  expect(fixed.computeTicks).toBe(61);
  expect(fixed.draws).toBe(1);
  const live = await play(false, false, 2);
  expect(live.computeTicks).toBe(3);
  expect(live.draws).toBe(2);
});

it("settles an entered redirect's physics while its compute warmup holds gameplay", async () => {
  const { events, computeTicks } = await play(true, true, 5, false, true, true);
  expect(events.slice(0, 4)).toEqual(["load boot", "enter boot", "load play", "enter play"]);
  expect(events.slice(4, 124)).toEqual(Array(60).fill(["physics", "phase"]).flat());
  expect(events.filter((e) => e === "update play")).toHaveLength(1);
  expect(computeTicks).toBe(1);
  expect((await play(true, false, 5, false, true, true)).computeTicks).toBe(61);
});

it("runs native cloth warmup on entry and on a startup redirect without counting solver ticks", async () => {
  expect((await play(false)).preflights).toBe(1);
  expect((await play(true, true)).preflights).toBe(2);
  expect((await play(true, true, 5, false, true, true)).preflights).toBe(2);
});
it("observes the current projected camera in the scene render hook", async () => {
  expect((await play(false)).observed).toBe(true);
});
it("walks the world once per draw with core's pruned native walk and keeps the renderer off it", async () => {
  // core game-startup.ts turns the scene's own walk off and MatrixWorldPass ("visible") walks it
  // once per draw. A full walk per draw cost Midway several walks of every hidden hull and aircraft.
  const { walks, draws } = await play(false);
  expect(draws).toBeGreaterThan(0);
  expect(walks).toEqual(Array(walks.length).fill("native force=false prune=true auto=false"));
  expect(walks.length).toBeGreaterThanOrEqual(draws);
});
it("samples no input on a paused frame, as core's update stage does", async () => {
  // core game-frame-loop.ts:831-841 returns from onUpdate before game.input.tick(), scheduler.tick()
  // and pointerEvents.tick(), so a paused frame samples nothing: a press made during the pause is
  // still an edge on the frame the game resumes, and the pointer keeps the hover it had.
  const { events } = await play(false, false, 2, false, false, false, true);
  expect(events.filter((e) => e === "input")).toEqual([]);
});
it("publishes the frame's state after the world draw, as core's loop does", async () => {
  // core game-frame-loop.ts:736 runs Scene.render in the world pass and :754-757 flushes after it,
  // so a field written by ctx.beforeRender or Scene.render is in this frame's snapshot.
  const { order } = await play(false, false, 2);
  const drawn = order.indexOf("render play");
  expect(drawn).toBeGreaterThan(-1);
  expect(order.indexOf("flush")).toBeGreaterThan(drawn);
  // The publication belongs to the frame that drew, so it lands before that frame presents.
  expect(order.slice(drawn, order.indexOf("present", drawn))).toContain("flush");
});

it("steps one initial simulation tick during an uncovered live startup hold while still respecting restart and maxSteps", async () => {
  const restarted = await play(false, false, 5, true, false, false, false, false);
  expect(
    restarted.events.filter((e) => ["input", "update play", "physics", "phase"].includes(e)),
  ).toEqual(["input", "update play", "input", "update play"]);
  const limited = await play(false, false, 2, false, false, false, false, false);
  expect(limited.events.filter((e) => e === "physics")).toHaveLength(3);
  expect(limited.computeTicks).toBe(3);
});

it("gives held loading work a share of the time when startup frames are slow", async () => {
  // One 8 ms slice per 8 s frame would take 20 frames, which is minutes on a CPU driver.
  const { startupFrames } = await play(true, false, 5, false, false, false, false, true, 20);
  expect(startupFrames).toBeLessThanOrEqual(3);
});
