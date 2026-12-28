import { afterEach, describe, expect, it, vi } from "vitest";
import { FRAME_HITCH_MARKER, FrameBudget } from "../src/frame-budget.js";
import { SPANS, SpanRecorder, setSpanRecorder } from "../src/profiling/Spans.js";
import {
  FRAME_EVENT_CAPACITY,
  noteFrameEvent,
  previousFrameEvents,
} from "../src/profiling/frame-events.js";

interface IFrame {
  presented: number;
  update: number;
  render: number;
  hostGap?: number;
  /** Runs inside the frame's render phase, where an engine pass notes its events. */
  during?: (now: number) => void;
}

function drive(
  budget: FrameBudget,
  clock: { now: number; timestamp: number },
  frame: IFrame,
): void {
  clock.now += frame.hostGap ?? 1;
  clock.timestamp += frame.presented;
  budget.beginFrame(clock.timestamp, clock.now);
  clock.now += frame.update;
  budget.markSimulationEnd(clock.now, 1);
  frame.during?.(clock.now);
  budget.addRender(frame.render);
  clock.now += frame.render;
  budget.endFrame(clock.now);
}

function hitches(lines: string[]): Array<Record<string, unknown>> {
  return lines
    .filter((line) => line.startsWith(`${FRAME_HITCH_MARKER}:`))
    .map(
      (line) => JSON.parse(line.slice(FRAME_HITCH_MARKER.length + 1)) as Record<string, unknown>,
    );
}

function setup(): {
  budget: FrameBudget;
  lines: string[];
  clock: { now: number; timestamp: number };
} {
  const lines: string[] = [];
  const budget = new FrameBudget({
    report: (line) => lines.push(line),
    reportEvery: 1_000_000,
    wallClock: () => 1,
  });
  return { budget, clock: { now: 0, timestamp: 0 }, lines };
}

const NORMAL: IFrame = { presented: 16, render: 4, update: 2 };

afterEach(() => {
  setSpanRecorder(undefined);
  vi.unstubAllGlobals();
});

describe("TN_FRAME_HITCH attribution", () => {
  it("names the engine event that covered most of the gap, with its objects and a fix", () => {
    const { budget, clock, lines } = setup();
    drive(budget, clock, NORMAL);
    // The stalled callback: AutoBatch gave a 38-mesh character back and that took 2.3 s.
    drive(budget, clock, {
      ...NORMAL,
      during: () => {
        noteFrameEvent("renderProjection.build", 40, 484);
        noteFrameEvent("autoBatch.giveBack", 2_300, 38);
      },
      render: 2_350,
    });
    drive(budget, clock, { ...NORMAL, presented: 2_400 });
    const [hitch] = hitches(lines);
    expect(hitch).toMatchObject({
      attributed: true,
      cause: "autoBatch.giveBack",
      gapMs: 2_400,
      objects: 38,
      phase: { name: "render", ms: 2_350 },
      spans: "off",
    });
    expect(hitch?.events).toMatchObject([
      { cause: "autoBatch.giveBack", ms: 2_300, objects: 38 },
      { cause: "renderProjection.build", ms: 40, objects: 484 },
    ]);
    expect(String(hitch?.hint)).toContain("userData.batch");
  });

  it("asks the engine what it sent and built, once and only after a freeze", () => {
    const asked: number[] = [];
    vi.stubGlobal("__tnFrameWork", (ms: number) => {
      asked.push(ms);
      return "geometry\t2061.50\t3400000\t12\thedge row 7\nshader\t9.00\t0\t2\troof\n";
    });
    const { budget, clock, lines } = setup();
    for (let frame = 0; frame < 5; frame += 1) drive(budget, clock, NORMAL);
    expect(asked).toEqual([]);
    drive(budget, clock, { ...NORMAL, render: 2_350 });
    drive(budget, clock, { ...NORMAL, presented: 2_400 });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toBeGreaterThanOrEqual(2_400);
    expect(hitches(lines)[0]).toMatchObject({
      cause: "geometry.upload",
      events: [
        {
          bytes: 3_400_000,
          calls: 12,
          cause: "geometry.upload",
          hint: expect.stringContaining("addInSlices"),
          label: "hedge row 7",
          ms: 2_061.5,
        },
        { calls: 2, cause: "shader.build", label: "roof", ms: 9 },
      ],
    });
  });

  it("reports an unmeasured gap as unsampled, never as the callback's cause", () => {
    const { budget, clock, lines } = setup();
    drive(budget, clock, NORMAL);
    drive(budget, clock, { ...NORMAL, during: () => noteFrameEvent("autoBatch.merge", 3, 10) });
    // 2.5 s between callbacks that each took 6 ms: present, GC or another task — not measured.
    drive(budget, clock, { ...NORMAL, hostGap: 2_494, presented: 2_500 });
    const [hitch] = hitches(lines);
    expect(hitch).toMatchObject({
      attributed: false,
      cause: "unsampled",
      frameMs: 6,
      gapMs: 2_500,
    });
    expect(hitch?.unsampledMs).toBeCloseTo(2_494, 0);
    expect(String(hitch?.hint)).toContain("outside the engine");
  });

  it("falls back to the measured phase when no event explains the gap", () => {
    const { budget, clock, lines } = setup();
    drive(budget, clock, NORMAL);
    drive(budget, clock, { ...NORMAL, update: 2_200 });
    drive(budget, clock, { ...NORMAL, presented: 2_300 });
    expect(hitches(lines)[0]).toMatchObject({
      attributed: true,
      cause: "phase.update",
      phase: { name: "update", ms: 2_200 },
    });
  });

  it("names the frame's top spans by exclusive time when spans are on", () => {
    const recorder = new SpanRecorder(8);
    setSpanRecorder(recorder);
    const { budget, clock, lines } = setup();
    drive(budget, clock, NORMAL);
    recorder.endFrame(4);
    drive(budget, clock, {
      ...NORMAL,
      during: (now) => {
        // mainPass holds a draw child, so its inclusive 2.2 s is not its own 2.0 s.
        recorder.begin(SPANS.mainPass, now);
        recorder.add(SPANS.draw, 200);
        recorder.end(SPANS.mainPass, now + 2_200);
      },
      render: 2_250,
    });
    recorder.endFrame(2_250);
    drive(budget, clock, { ...NORMAL, presented: 2_400 });
    const [hitch] = hitches(lines);
    expect(hitch).toMatchObject({ attributed: true, cause: "span.mainPass" });
    expect(hitch?.spans).toEqual([
      { ms: 2_200, selfMs: 2_000, span: "mainPass" },
      { ms: 200, selfMs: 200, span: "draw" },
    ]);
  });

  it("keeps an older frame's events out, and bounds what one frame keeps", () => {
    const { budget, clock, lines } = setup();
    drive(budget, clock, { ...NORMAL, during: () => noteFrameEvent("autoBatch.merge", 5_000, 9) });
    drive(budget, clock, {
      ...NORMAL,
      during: () => {
        for (let at = 0; at < FRAME_EVENT_CAPACITY + 3; at += 1)
          noteFrameEvent(`cause.${String(at)}`, at, at);
      },
    });
    drive(budget, clock, { ...NORMAL, presented: 2_400, hostGap: 2_390 });
    expect(previousFrameEvents().count).toBe(FRAME_EVENT_CAPACITY);
    const [hitch] = hitches(lines);
    expect(hitch?.eventsDropped).toBe(3);
    const events = hitch?.events as Array<{ cause: string }>;
    expect(events).toHaveLength(3);
    expect(events.every((event) => event.cause.startsWith("cause."))).toBe(true);
    expect(hitch?.cause).toBe("unsampled");
  });

  it("adds up the calls of one cause, and names the longest with the code that started it", () => {
    const { budget, clock, lines } = setup();
    drive(budget, clock, NORMAL);
    drive(budget, clock, {
      ...NORMAL,
      during: function plainHouses() {
        for (let at = 0; at < 55; at += 1)
          noteFrameEvent("merge.byMaterial", at === 7 ? 90 : 40, 4, at === 7 ? "House 7" : "Barn");
      },
      render: 2_300,
    });
    drive(budget, clock, { ...NORMAL, presented: 2_400 });
    const [event] = hitches(lines)[0]?.events as Array<Record<string, unknown>>;
    expect(event).toMatchObject({
      calls: 55,
      cause: "merge.byMaterial",
      label: "House 7",
      ms: 2_250,
      objects: 220,
    });
    expect(event?.at).toMatch(/plainHouses .*frame-hitch-cause\.spec\.ts:\d+:\d+/u);
  });
});
