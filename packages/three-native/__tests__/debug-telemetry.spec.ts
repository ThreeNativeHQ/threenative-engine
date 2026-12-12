import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BRIDGE_CENSUS_MARKER,
  WARMUP_FRAMES,
  WINDOW_FRAMES,
  createBridgeMeter,
} from "../src/bridge-meter.js";
import { DebugTelemetry, debugRequested } from "../src/debug-telemetry.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("web engine debug telemetry", () => {
  it("keeps credentials out of standalone bridge metadata", () => {
    const meter = new DebugTelemetry();
    const sources = {};
    vi.stubGlobal("__tnDebugSources", sources);
    meter.add("bridge:test", 1, "bridge", "https://user:private@cdn.example/data");
    expect(sources).toEqual({});
    expect(meter.dropped).toBe(1);
  });

  it("folds hot crossings into exact totals on read, without a full add per crossing", () => {
    vi.stubGlobal("__tnDebugSources", {});
    vi.stubGlobal("__tnRecordDebug", undefined);
    const meter = new DebugTelemetry();
    const self = { key: "1:0:1:1", type: 3 };
    meter.crossing("call", self, "updateMatrix", "Object3D");
    const add = vi.spyOn(meter, "add");
    for (let i = 0; i < 4096; i++) meter.crossing("call", self, "updateMatrix", "Object3D");
    expect(add).not.toHaveBeenCalled();
    expect(meter.totals).toMatchObject({
      bridgeCrossings: 4097,
      bridgeCallCrossings: 4097,
      "bridge:call Object3D.updateMatrix": 4097,
    });
    expect(add.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("names a crossing from its engine type id once known, behind an own observation mark", () => {
    vi.stubGlobal("__tnDebugSources", {});
    vi.stubGlobal("__tnRecordDebug", undefined);
    vi.stubGlobal("__tnPlaytestObserving", undefined);
    Reflect.deleteProperty(globalThis, "__tnPlaytestObserving");
    const meter = new DebugTelemetry();
    // An absent mark is a missed global lookup on every crossing; debug keeps an own 0.
    expect(Object.hasOwn(globalThis, "__tnPlaytestObserving")).toBe(true);
    const names = new Map<number, string>();
    meter.typeName = (type) => names.get(type);
    const self = { key: "1:0:1:1", type: 3 };
    meter.crossing("call", self, "updateMatrix");
    names.set(3, "Object3D");
    meter.crossing("call", self, "updateMatrix");
    meter.crossing("call", self, "updateMatrix");
    (globalThis as Record<string, unknown>).__tnPlaytestObserving = 1;
    meter.crossing("call", self, "updateMatrix");
    expect(meter.totals).toMatchObject({
      bridgeCrossings: 3,
      "bridge:call 3.updateMatrix": 1,
      "bridge:call Object3D.updateMatrix": 2,
    });
  });

  it("accepts the three launch seams and stays off by default", () => {
    vi.stubEnv("TN_DEBUG", "0");
    vi.stubGlobal("location", { search: "" });
    vi.stubGlobal("__THREENATIVE_DEBUG__", false);
    expect(debugRequested()).toBe(false);
    vi.stubEnv("TN_DEBUG", "1");
    expect(debugRequested()).toBe(true);
    vi.stubEnv("TN_DEBUG", "0");
    vi.stubGlobal("location", { search: "?tnDebug=1" });
    expect(debugRequested()).toBe(true);
    vi.stubGlobal("location", { search: "?tnDebug=0" });
    vi.stubGlobal("__THREENATIVE_DEBUG__", true);
    expect(debugRequested()).toBe(true);
  });

  it("parses an unchanged search once and still hears every live seam", () => {
    const parse = vi.spyOn(URLSearchParams.prototype, "get");
    vi.stubEnv("TN_DEBUG", "0");
    vi.stubGlobal("__THREENATIVE_DEBUG__", false);
    vi.stubGlobal("location", { search: "?tnDebug=0&cache=a" });
    for (let i = 0; i < 5; i++) expect(debugRequested()).toBe(false);
    expect(parse).toHaveBeenCalledTimes(1);
    vi.stubGlobal("location", { search: "?tnDebug=1&cache=a" });
    expect(debugRequested()).toBe(true);
    expect(parse).toHaveBeenCalledTimes(2);
    vi.stubGlobal("location", { search: "?tnDebug=0&cache=a" });
    expect(debugRequested()).toBe(false);
    vi.stubEnv("TN_DEBUG", "1");
    expect(debugRequested()).toBe(true);
    vi.stubEnv("TN_DEBUG", "0");
    vi.stubGlobal("__THREENATIVE_DEBUG__", true);
    expect(debugRequested()).toBe(true);
    vi.stubGlobal("__THREENATIVE_DEBUG__", false);
    expect(debugRequested()).toBe(false);
    expect(parse).toHaveBeenCalledTimes(3);
    parse.mockRestore();
  });

  /**
   * 995 distinct crossings a frame and not one repeated read: the shooter's RTS-shaped `army.sync`
   * census, which no fix can shrink below one crossing per object. `debug` picks the arm that sees
   * it — the always-on rule every game runs, or the census only a debug run prints.
   */
  function distinctCrossings(debug: boolean) {
    vi.stubEnv("TN_DEBUG", debug ? "1" : "0");
    vi.stubGlobal("location", { search: "" });
    vi.stubGlobal("__THREENATIVE_DEBUG__", false);
    let now = 0;
    const lines: string[] = [];
    const stack = vi.fn(
      () =>
        "Error\n at stack (/engine/meter.ts:1)\n at record (/engine/bridge.ts:2)\n at army.sync (/game/army.ts:42)",
    );
    const meter = createBridgeMeter({
      now: () => now,
      crossingMicros: () => 1,
      typeName: () => "InstancedMesh",
      stack,
      report: (line) => lines.push(line),
    });
    for (let f = 0; f <= WARMUP_FRAMES + WINDOW_FRAMES; f++) {
      meter.frame();
      for (let i = 0; i < 995; i++)
        meter.record(
          i < 208 ? "get" : "call",
          { key: String(i), type: 1 },
          i < 208 ? "count" : "setMatrixAt",
        );
      now += 16;
    }
    return { lines, stack };
  }

  it("leaves the always-on warning to a read the game repeated, never to 995 distinct crossings", () => {
    const { lines, stack } = distinctCrossings(false);
    expect(lines).toEqual([]);
    expect(stack).not.toHaveBeenCalled();
  });

  it("prices all 995 crossings on the debug path, where a report can rank the cost", () => {
    const { lines } = distinctCrossings(true);
    expect(lines.filter((line) => line.startsWith("TN_BRIDGE_WARNING:"))).toEqual([]);
    const census = JSON.parse(
      String(lines.find((line) => line.startsWith(BRIDGE_CENSUS_MARKER))).slice(
        BRIDGE_CENSUS_MARKER.length + 1,
      ),
    ) as {
      crossings: number;
      redundantReads: number;
      crossingMs: number;
      share: number;
      top: unknown[];
    };
    expect(census).toMatchObject({
      crossings: 995,
      redundantReads: 0,
      crossingUs: 1,
      crossingMs: 0.995,
      share: 0.062,
    });
    expect(census.top[0]).toMatchObject({
      name: "call InstancedMesh.setMatrixAt",
      perFrame: 787,
      caller: expect.stringContaining("game/army.ts:42"),
    });
  });

  it("retains bounded callers and invalidates repeated reads across writes and frames", () => {
    const debug = new DebugTelemetry();
    const self = { key: "one", type: 1 };
    debug.crossing("get", self, "count", "InstancedMesh");
    debug.crossing("get", self, "count", "InstancedMesh");
    debug.crossing("set", self, "count", "InstancedMesh");
    debug.crossing("get", self, "count", "InstancedMesh");
    debug.frame();
    debug.crossing("get", self, "count", "InstancedMesh");
    for (let i = 0; i < 995; i++) debug.crossing("call", self, `setMatrixAt${i}`, "InstancedMesh");
    expect(debug.totals).toMatchObject({
      bridgeOtherNameCrossings: 869,
      bridgeCrossings: 1000,
      bridgeRedundantReads: 1,
      bridgeGetCrossings: 4,
      bridgeCallCrossings: 995,
    });
    const sources =
      (globalThis as { __tnDebugSources?: Record<string, { caller: string }> }).__tnDebugSources ??
      {};
    expect(sources["bridge:get InstancedMesh.count"]?.caller).toContain("debug-telemetry.spec");
    expect(Object.keys(debug.totals).filter((name) => name.startsWith("bridge:"))).toHaveLength(
      128,
    );
  });

  it("fails closed on malformed numeric observations", () => {
    const debug = new DebugTelemetry();
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, -1])
      expect(() => debug.add("bad", value)).toThrow(/TN_DEBUG/);
  });
});
