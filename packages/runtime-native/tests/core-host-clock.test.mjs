import { afterEach, beforeEach, expect, it, vi } from "vitest";

const stubs = ["tn", "TN_PLAYTEST_ENDPOINT", "__tnWallMs", "__tnHeldCodes", "__tnGameSpan", "performance", "__tnAudio"];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(stubs.map((key) => [key, globalThis[key]]));
  vi.resetModules();
  globalThis.__tnAudio = { updateAudio() {} };
  globalThis.__tnHeldCodes = () => [];
  globalThis.__tnGameSpan = undefined;
  globalThis.tn = { platform: "desktop", onFrame() {}, onUpdate: (callback) => { globalThis.__tick = callback; }, log() {} };
});
afterEach(() => {
  for (const key of stubs) {
    if (saved[key] === undefined) delete globalThis[key];
    else globalThis[key] = saved[key];
  }
});

it("performance.now is the host's real clock, advancing inside one frame with no tick", async () => {
  let wall = 100;
  globalThis.__tnWallMs = () => {
    wall += 2.5;
    return wall;
  };
  await import("../src/engine/player/core-host.mjs");
  const before = globalThis.performance.now();
  expect(globalThis.performance.now()).toBeGreaterThan(before);
});

it("timers keep fixed-step time under a runner, while performance.now follows the wall", async () => {
  globalThis.TN_PLAYTEST_ENDPOINT = "test";
  globalThis.__tnWallMs = () => 5_000;
  await import("../src/engine/player/core-host.mjs");
  const fired = vi.fn();
  globalThis.setTimeout(fired, 20);
  globalThis.__tick(0.01);
  expect(fired).not.toHaveBeenCalled();
  globalThis.__tick(0.011);
  expect(fired).toHaveBeenCalledTimes(1);
});

it("a player's timers follow the wall, in due order: a slow frame's few ticks do not stretch them", async () => {
  let wall = 100;
  globalThis.__tnWallMs = () => wall;
  await import("../src/engine/player/core-host.mjs");
  const fired = [];
  globalThis.setTimeout(() => fired.push("late"), 3_000);
  globalThis.setTimeout(() => fired.push("soon"), 1_000);
  const repeat = globalThis.setInterval(() => fired.push("repeat"), 2_900);
  wall += 900;
  globalThis.__tick(1 / 60);
  expect(fired).toEqual([]);
  wall += 20_000; // one stalled frame: the interval owes one call, not seven
  globalThis.__tick(1 / 60);
  expect(fired).toEqual(["soon", "repeat", "late"]);
  wall += 100;
  globalThis.__tick(1 / 60);
  expect(fired).toHaveLength(3);
  wall += 2_800;
  globalThis.__tick(1 / 60);
  expect(fired).toHaveLength(4);
  globalThis.clearInterval(repeat);
});

it("a delay that is not a number fires at once, as on a page", async () => {
  await import("../src/engine/player/core-host.mjs");
  const fired = vi.fn();
  globalThis.setTimeout(fired, Number.NaN);
  globalThis.__tick(0.016);
  expect(fired).toHaveBeenCalledTimes(1);
});

it("a timer that sets itself again with no delay runs once a tick, not forever inside one", async () => {
  await import("../src/engine/player/core-host.mjs");
  let runs = 0;
  // The limit ends the test on the old loop, which visited the timers that it added.
  const again = () => { if (++runs < 1_000) globalThis.setTimeout(again); };
  globalThis.setTimeout(again);
  globalThis.__tick(0.016);
  expect(runs).toBe(1);
  globalThis.__tick(0.016);
  expect(runs).toBe(2);
});

it("falls back to the fixed-step clock when the host has no wall clock", async () => {
  delete globalThis.__tnWallMs;
  await import("../src/engine/player/core-host.mjs");
  globalThis.__tick(0.016);
  expect(globalThis.performance.now()).toBeCloseTo(16);
});

it("sounds follow the drawn frame: once after its callbacks, however many ticks it caught up", async () => {
  const order = [];
  globalThis.__tnWallMs = () => 5_000;
  globalThis.__tnAudio = { updateAudio: () => order.push("audio") };
  globalThis.tn.surfaceSize = () => ({ width: 1280, height: 720 });
  globalThis.tn.onFrame = (callback) => { globalThis.__frame = callback; };
  await import("../src/engine/player/core-host.mjs");
  globalThis.requestAnimationFrame(() => order.push("frame"));
  for (let tick = 0; tick < 4; tick += 1) globalThis.__tick(1 / 60);
  globalThis.__frame(16);
  expect(order).toEqual(["frame", "audio"]);
  // A display faster than the ticks has nothing new to hear on the frames between them.
  globalThis.__frame(20);
  expect(order).toEqual(["frame", "audio"]);
});
