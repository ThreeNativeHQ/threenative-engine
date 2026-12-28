import { LoadingManager } from "three";
import { expect, test, vi } from "vitest";
import { createPoseBatch } from "../src/animation-batch.js";
import { createSlowdownMonitor } from "../src/frame-budget.js";
import { StartupReadiness } from "../src/startup-readiness.js";
import { trackStartupLoads } from "../src/streaming.js";

test("external progress chains the original handler and releases overlapping holds in any order", async () => {
  const previous = vi.fn();
  const manager = new LoadingManager(undefined, previous);
  const hold = vi.fn();
  const a = trackStartupLoads({ hold }, manager, "terrain");
  const b = trackStartupLoads({ hold }, manager, "actors");
  manager.itemStart("one");
  manager.itemEnd("one");
  a.advance();
  expect(a.files).toBe(1);
  expect(hold.mock.calls[0]?.[3]()).toBe(2);
  a.finish();
  a.finish();
  await hold.mock.calls[0]?.[1];
  manager.itemStart("retry");
  manager.itemError("retry");
  manager.itemEnd("retry");
  expect(a.files).toBe(1);
  expect(b.files).toBe(2);
  expect(previous).toHaveBeenCalledTimes(2);
  b.finish();
  expect(manager.onProgress).toBe(previous);
});

test("a rejected hold registration leaves the manager alone", () => {
  const manager = new LoadingManager();
  const original = manager.onProgress;
  expect(() =>
    trackStartupLoads(
      {
        hold() {
          throw Error("late");
        },
      },
      manager,
      "late",
    ),
  ).toThrow("late");
  expect(manager.onProgress).toBe(original);
});

test("four steps use only the last pose requests and settle after every matrix", () => {
  let render = () => {};
  const batch = createPoseBatch({
    beforeRender(fn) {
      render = fn;
      return () => {};
    },
  });
  const events: string[] = [];
  for (let i = 1; i <= 4; i++) {
    batch.beginStep(0.25);
    for (const who of ["a", "b"])
      batch.push((dt, mixers) => {
        events.push(`${who + i}:${dt}`);
        mixers.push({
          update: () => {},
          getRoot: () => ({
            updateMatrixWorld() {
              events.push(`pose${who}`);
            },
          }),
        });
        return () => events.push(`settle${who}`);
      });
  }
  render();
  render();
  expect(events).toEqual(["a4:1", "b4:1", "posea", "poseb", "settlea", "settleb"]);
});

test("signal ignores excluded windows, one stall, compilation and a limited display", () => {
  const monitor = createSlowdownMonitor();
  const frame = (ms: number, max = ms) => ({
    drawn: { samples: 100, mean: (99 * ms + max) / 100, max },
  });
  expect(monitor.observe(frame(16, 1500), 60)).toBe(false);
  expect(monitor.observe(frame(30), 30)).toBe(false);
  expect(monitor.observe({ ...frame(30), surface: { compiling: true } }, 60)).toBe(false);
  for (let window = 0; window < 4; window += 1)
    expect(monitor.observe({ ...frame(30), surface: { recording: true } }, 60)).toBe(false);
  monitor.ignore();
  expect(monitor.observe(frame(30), 60)).toBe(false);
  expect(monitor.observe(frame(30), 60)).toBe(false);
  expect(monitor.observe(frame(30), 60)).toBe(true);
  expect(monitor.observe(frame(16), 60)).toBe(false);
});

test.each(["cancel", "timeout", "already cancelled"])(
  "release the external observer on %s without waiting on abandoned work",
  (reason) => {
    vi.useFakeTimers();
    const startup = new StartupReadiness();
    try {
      const previous = vi.fn();
      const manager = new LoadingManager(undefined, previous);
      if (reason === "already cancelled") startup.cancel();
      const tracked = trackStartupLoads(startup, manager, "scenery", 20);
      if (reason === "cancel") startup.cancel();
      if (reason === "timeout") vi.advanceTimersByTime(21);
      expect(manager.onProgress).toBe(previous);
      manager.itemStart("new scene");
      manager.itemEnd("new scene");
      expect(tracked.files).toBe(0);
      tracked.finish();
    } finally {
      startup.cancel();
      vi.useRealTimers();
    }
  },
);

test("a concise mixer push is not treated as a settlement function", () => {
  let render = () => {};
  const batch = createPoseBatch({
    beforeRender(fn) {
      render = fn;
      return () => {};
    },
  });
  const update = vi.fn();
  batch.beginStep(1);
  batch.push((_, mixers) => mixers.push({ update, getRoot: () => ({}) }));
  render();
  expect(update).toHaveBeenCalledTimes(1);
});

test("disposal during preparation cancels further work even from a render snapshot", () => {
  let render = () => {};
  const off = vi.fn();
  const batch = createPoseBatch({
    beforeRender(fn) {
      render = fn;
      return off;
    },
  });
  const late = vi.fn();
  batch.beginStep(1);
  batch.push(() => {
    batch.dispose();
    return late;
  });
  batch.push(late);
  render();
  batch.beginStep(1);
  batch.push(late);
  render();
  batch.dispose();
  expect(late).not.toHaveBeenCalled();
  expect(off).toHaveBeenCalledTimes(1);
});
