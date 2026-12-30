import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FRAME_BUDGET_MARKER, FRAME_HITCH_MARKER, FrameBudget } from "../src/frame-budget.js";
import { noteFrameEvent } from "../src/profiling/frame-events.js";
import { FreezeLog, type IFreeze } from "../src/profiling/freeze-log.js";

/** A budget with its freeze log, on a hand-driven clock. */
function setup(options: { print?: boolean; reportEvery?: number; stacks?: boolean } = {}) {
  const lines: string[] = [];
  const posts: Array<{ url: string; body: { freezes: IFreeze[] } }> = [];
  const freezes = new FreezeLog({
    place: () => ({ camera: [12.4, 3.6, -80.2], scene: "beach" }),
    post: (url, body) => {
      posts.push({ body: JSON.parse(body), url });
      return Promise.resolve(true);
    },
    ...(options.stacks === undefined ? {} : { stacks: options.stacks }),
    ...(options.print === false ? {} : { print: (line: string) => lines.push(line) }),
  });
  const budget = new FrameBudget({
    freezes,
    report: (line) => lines.push(line),
    reportEvery: options.reportEvery ?? 1_000_000,
  });
  const clock = { now: 0, timestamp: 0 };
  const frame = (presented = 16, during?: () => void, render = 4): void => {
    clock.now = clock.timestamp + presented;
    clock.timestamp += presented;
    budget.beginFrame(clock.timestamp, clock.now);
    budget.markSimulationEnd(clock.now + 2, 1);
    during?.();
    budget.addRender(render);
    clock.now += 2 + render;
    budget.endFrame(clock.now);
  };
  const hitches = () =>
    lines
      .filter((line) => line.startsWith(`${FRAME_HITCH_MARKER}:`))
      .map((line) => JSON.parse(line.slice(FRAME_HITCH_MARKER.length + 1)));
  return { budget, clock, frame, freezes, hitches, lines, posts };
}

/** The page came with this `Server-Timing` header. */
function servedWith(...names: string[]): void {
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([
    { serverTiming: names.map((name) => ({ name })) } as unknown as PerformanceEntry,
  ]);
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("location", { origin: "http://127.0.0.1:5173" });
  servedWith("tn-freezes");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("FreezeLog", () => {
  it("sends nothing to a local server that does not take freezes, so the page logs no 404", () => {
    servedWith("cache");
    const { frame, freezes, hitches, posts } = setup();
    frame();
    frame(196);
    vi.advanceTimersByTime(1_100);
    expect(posts).toHaveLength(0);
    expect(hitches()).toHaveLength(1);
    expect(freezes.recent()).toHaveLength(1);
  });

  it("reports a 196 ms freeze with its work, place and size, and stays silent at 49 ms", () => {
    const { frame, freezes, hitches, posts } = setup();
    frame();
    frame(49);
    frame(16, () => noteFrameEvent("merge.byMaterial", 180, 214, "House"), 190);
    frame(196);
    vi.advanceTimersByTime(1_100);
    expect(hitches()).toHaveLength(1);
    expect(hitches()[0]).toMatchObject({
      camera: [12, 4, -80],
      cause: "merge.byMaterial",
      freezes: 1,
      gapMs: 196,
      objects: 214,
      scene: "beach",
    });
    expect(hitches()[0].events[0]).toMatchObject({ label: "House", ms: 180 });
    expect(freezes.recent()).toHaveLength(1);
    expect(posts).toHaveLength(1);
    expect(posts[0]?.url).toBe("http://127.0.0.1:5173/__tn/performance");
  });

  it("reads the server's empty reply, or the browser reports the request as cancelled", async () => {
    const text = vi.fn(() => Promise.resolve(""));
    const fetched = vi.fn(() => Promise.resolve({ status: 204, text }));
    vi.stubGlobal("fetch", fetched);
    const freezes = new FreezeLog({ place: () => ({}) });
    freezes.record(196, 200, 200, { cause: "unknown" } as never);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(text).toHaveBeenCalledTimes(1);
  });

  it("prints one line a second for a burst, for the worst one, and posts them all", () => {
    const { frame, hitches, posts } = setup();
    frame();
    for (const gap of [60, 120, 80]) frame(gap);
    expect(hitches()).toHaveLength(0); // the text is never built in a frame
    vi.advanceTimersByTime(1_100);
    expect(hitches()).toHaveLength(1);
    expect(hitches()[0]).toMatchObject({ freezes: 3, gapMs: 120 });
    expect(posts[0]?.body.freezes.map((freeze) => freeze.gapMs)).toEqual([60, 120, 80]);
  });

  it("does not report behind the loading cover, nor the ticks a playtest runs between frames", () => {
    const { budget, frame, freezes } = setup();
    budget.markCovered();
    frame();
    frame(400);
    budget.markRevealed();
    frame(300); // the gap opened behind the cover
    expect(freezes.recent()).toHaveLength(0);
    budget.addSimulation(180, 30);
    frame(200);
    expect(freezes.recent()).toHaveLength(0);
    frame(200);
    expect(freezes.recent()).toHaveLength(1);
  });

  it("keeps the last 50 in memory and prints nothing without a printer", () => {
    const { frame, freezes, lines } = setup({ print: false });
    frame();
    for (let at = 0; at < 60; at += 1) frame(60 + at);
    vi.advanceTimersByTime(1_100);
    expect(freezes.recent()).toHaveLength(50);
    expect(freezes.recent().at(-1)?.gapMs).toBe(119);
    expect(lines).toHaveLength(0);
  });

  it("sends nothing from a deployed game", () => {
    vi.stubGlobal("location", { origin: "https://omaha.threenative.com" });
    const { frame, posts } = setup();
    frame();
    frame(300);
    vi.advanceTimersByTime(1_100);
    expect(posts).toHaveLength(0);
  });

  it("stops sending when the server does not answer the route", async () => {
    const post = vi.fn(() => Promise.resolve(false));
    const freezes = new FreezeLog({ place: () => ({}), post });
    const budget = new FrameBudget({ freezes, report: () => undefined });
    for (const at of [0, 100, 200]) {
      budget.beginFrame(at, at);
      budget.markSimulationEnd(at, 1);
      budget.endFrame(at + 1);
      await vi.advanceTimersByTimeAsync(1_100);
    }
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("puts the count and the worst gap into the frame budget window, zero included", () => {
    const { frame, lines } = setup({ reportEvery: 4 });
    for (const gap of [16, 16, 90, 16, 16, 16, 16, 16]) frame(gap);
    const windows = lines
      .filter((line) => line.startsWith(`${FRAME_BUDGET_MARKER}:`))
      .map((line) => JSON.parse(line.slice(FRAME_BUDGET_MARKER.length + 1)));
    expect(windows.map((window) => window.freezes)).toEqual([
      { count: 1, worstMs: 90 },
      { count: 0, worstMs: 0 },
    ]);
  });

  it("tells the server each new place once, and a slow window with its three largest costs", () => {
    const { freezes, posts } = setup();
    const parts = { gpu: 4, render: 21, residual: 1, update: 9 };
    freezes.noteWindow({ frameMs: 16.7, frames: 300, parts, targetMs: 16.7 });
    vi.advanceTimersByTime(1_100);
    freezes.noteWindow({ frameMs: 16.7, frames: 300, parts, targetMs: 16.7 });
    vi.advanceTimersByTime(1_100);
    const stages = { planDraws: 3, wasmEncode: 1, wasmPlan: 4.72, wasmPost: 0.1, wasmScene: 3.86 };
    const counts = { draws: 705.4, moved: 3421 };
    freezes.noteWindow({ counts, frameMs: 33, frames: 300, parts, stages, targetMs: 16.7 });
    vi.advanceTimersByTime(1_100);
    expect(posts.map(({ body }) => body)).toMatchObject([
      { areas: ["beach 0,-128"], freezes: [], slow: [] },
      {
        areas: [],
        slow: [
          {
            area: "beach 0,-128",
            costs: [
              { ms: 21, part: "render" },
              { ms: 9, part: "update" },
              { ms: 4, part: "gpu" },
            ],
            counts: { draws: 705, moved: 3421 },
            durationMs: 9_900,
            split: [
              { ms: 4.7, part: "wasmPlan" },
              { ms: 3.9, part: "wasmScene" },
              { ms: 1, part: "wasmEncode" },
            ],
          },
        ],
      },
    ]);
  });

  it("tells the server which playtest it is in", async () => {
    vi.stubGlobal("__tnPlaytestScenario", "playtests/village.playtest.json");
    const { frame, posts } = setup();
    frame();
    frame(100);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(posts[0]?.body).toMatchObject({
      scenario: "playtests/village.playtest.json",
    });
  });

  it("reads the browser's samples: who held the gap, and how long the page only waited", async () => {
    const origin = "http://127.0.0.1:5173";
    // 10 samples in the 100 ms gap: 4 in the game's function under the engine's loop, 6 with no script at all.
    const trace = {
      frames: [
        { column: 2, line: 9, name: "tick", resourceId: 0 },
        { column: 8, line: 84, name: "plainHouses", resourceId: 1 },
        { name: "Profiler" },
      ],
      resources: [`${origin}/.vite/deps/@threenative_core.js?v=1`, `${origin}/src/trevieres.ts`],
      samples: Array.from({ length: 10 }, (_, at) => ({
        timestamp: 25 + at * 10,
        ...(at < 4 ? { stackId: 1 } : {}),
      })).concat(
        // The sampler's own start and stop are not the game's work, however long the computer makes them.
        Array.from({ length: 8 }, () => ({ stackId: 2, timestamp: 26 })),
      ),
      stacks: [{ frameId: 0 }, { frameId: 1, parentId: 0 }, { frameId: 2 }],
    };
    vi.stubGlobal(
      "Profiler",
      class {
        addEventListener(): void {}
        stop() {
          return Promise.resolve(trace);
        }
      },
    );
    const { frame, freezes } = setup({ stacks: true });
    frame();
    frame(100);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(freezes.recent()[0]).toMatchObject({
      idleMs: 60,
      samples: 10,
      path: [
        { ms: 40, name: "tick" },
        { column: 8, line: 84, ms: 40, name: "plainHouses" },
      ],
    });
    // The parts of the gap by the game's function that ran them, for a gap that no single one held.
    expect(freezes.recent()[0]?.hot).toEqual([
      { column: 8, line: 84, ms: 40, name: "plainHouses", url: `${origin}/src/trevieres.ts` },
    ]);
  });

  it("goes one function deeper when most of the last one ran inside it", async () => {
    // 5 of 10 samples in tick: 3 of them in fall, which alone has less than the share a path asks for.
    const trace = {
      frames: ["tick", "fall", "rod"].map((name, line) => ({ line, name, resourceId: 0 })),
      resources: ["http://127.0.0.1:5173/src/coast.ts"],
      samples: Array.from({ length: 10 }, (_, at) => ({
        timestamp: 25 + at * 10,
        ...(at < 5 ? { stackId: at < 3 ? 1 : 2 } : {}),
      })),
      stacks: [{ frameId: 0 }, { frameId: 1, parentId: 0 }, { frameId: 2, parentId: 0 }],
    };
    vi.stubGlobal(
      "Profiler",
      class {
        addEventListener(): void {}
        stop() {
          return Promise.resolve(trace);
        }
      },
    );
    const { frame, freezes } = setup({ stacks: true });
    frame();
    frame(100);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(freezes.recent()[0]?.path?.map(({ name }) => name)).toEqual(["tick", "fall"]);
  });
});
