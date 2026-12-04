import { describe, expect, it, test } from "vitest";
import { collapseTelemetryConsole, formatScenarioSummary, REPORT_BYTE_BUDGET, slimReport } from "../src/runner/scenario-summary.js";
import type { IStandalonePlaytestReport } from "../src/runner/shared.js";

import {
  axisIndex,
  componentAssertionDiagnostic,
  consoleErrors,
  expectedPathAssertion,
  finiteVector,
  isRecord,
  jsonEqual,
  parseMovementAxisExpectation,
  pathAssertionDiagnostic,
  readPath,
  readRotation,
  readVec3,
  record,
  resolveDiagnosticsPolicy,
  runtimeDiagnostics,
  runtimeDiagnosticsSnapshot,
  textValue,
  trivialAssertionDiagnostic,
  vectorDistance,
} from "../src/assertion-report.js";

describe("assertion report utilities", () => {
  test("resolves diagnostic defaults and preserves explicit policy fields", () => {
    expect(resolveDiagnosticsPolicy(undefined)).toEqual({
      noConsoleErrors: true,
      noNetworkErrors: true,
      noRuntimeDiagnostics: true,
    });
    expect(resolveDiagnosticsPolicy({
      consoleErrorsOptOutReason: "browser noise",
      networkErrorsOptOutReason: "offline fixture",
      noConsoleErrors: false,
      noNetworkErrors: false,
      noRuntimeDiagnostics: false,
      runtimeDiagnosticsOptOutReason: "known warning",
      runtimeReady: true,
    } as never)).toEqual({
      consoleErrorsOptOutReason: "browser noise",
      networkErrorsOptOutReason: "offline fixture",
      noConsoleErrors: false,
      noNetworkErrors: false,
      noRuntimeDiagnostics: false,
      runtimeDiagnosticsOptOutReason: "known warning",
      runtimeReady: true,
    });
  });

  test("formats assertion diagnostics with optional paths and source locations", () => {
    expect(trivialAssertionDiagnostic("resource.score", undefined, 3, undefined)).toMatchObject({
      code: "TN_PLAYTEST_ASSERTION_TRIVIAL",
      message: "Assertion 'resource.score' was already satisfied before the scenario ran (value 3).",
      path: undefined,
    });
    expect(trivialAssertionDiagnostic("resource.score", "value.current", { value: 3 }, "scenario.json")).toMatchObject({
      message: "Assertion 'resource.score' at path 'value.current' was already satisfied before the scenario ran (value {\"value\":3}).",
      sourcePath: "scenario.json",
    });
    expect(componentAssertionDiagnostic({ component: "Health", entity: "player" } as never, undefined, { value: 1 })).toMatchObject({
      code: "TN_PLAYTEST_COMPONENT_ASSERTION_FAILED",
      message: "Component 'Health' on entity 'player' did not satisfy the assertion.",
    });
    expect(componentAssertionDiagnostic({ component: "Health", entity: "player", path: "current" } as never, 0, 1).message).toContain("path 'current'");
  });

  test("validates vectors, records, JSON equality, and path assertion projections", () => {
    expect(finiteVector([0, 1, 2])).toBe(true);
    expect(finiteVector([0, 1])).toBe(false);
    expect(finiteVector([0, Number.NaN, 2])).toBe(false);
    expect(record({ value: 1 })).toEqual({ value: 1 });
    expect(record([])).toBeUndefined();
    expect(isRecord({})).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: 1 })).toBe(true);
    expect(jsonEqual({ a: 1 }, { a: 2 })).toBe(false);
  });

  test("compares objects independently of key insertion order", () => {
    expect(jsonEqual({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(true);
    expect(jsonEqual({ a: 1, b: 2, c: 3 }, { c: 3, a: 1, b: 2 })).toBe(true);
    expect(jsonEqual(
      { state: { hp: 3, name: "wisp" }, pos: [1, 2, 3] },
      { pos: [1, 2, 3], state: { name: "wisp", hp: 3 } },
    )).toBe(true);
    expect(jsonEqual({ a: 1, b: 2 }, { a: 1, b: 3 })).toBe(false);
    expect(jsonEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(jsonEqual([{ a: 1, b: 2 }], [{ b: 2, a: 1 }])).toBe(true);
    // Arrays stay order-sensitive.
    expect(jsonEqual([1, 2], [2, 1])).toBe(false);
    expect(jsonEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    // NaN/undefined semantics are unchanged: both stringify to null / drop the key.
    expect(jsonEqual(Number.NaN, null)).toBe(true);
    expect(jsonEqual(undefined, undefined)).toBe(true);
    expect(jsonEqual(undefined, null)).toBe(false);
    expect(jsonEqual({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(expectedPathAssertion({
      allowTrivial: "held",
      atSteps: [{ label: "end" }],
      changed: true,
      equals: "done",
      gte: 1,
      lte: 2,
      textIncludes: "ok",
      throughoutSteps: true,
    } as never)).toEqual({
      allowTrivial: "held",
      atSteps: [{ label: "end" }],
      changed: true,
      equals: "done",
      gte: 1,
      lte: 2,
      textIncludes: "ok",
      throughoutSteps: true,
    });
    expect(vectorDistance([0, 0, 0], [1, 2, 2])).toBe(3);
  });

  test("chooses the most specific resource stagnation diagnostic", () => {
    const assertion = { id: "GameState", path: "score" } as never;
    const noLog = pathAssertionDiagnostic("resource", assertion, 1, 1, { movedDistance: 2 });
    expect(noLog).toMatchObject({
      code: "TN_PLAYTEST_RESOURCE_STATE_STAGNATED",
      path: "playtest/assert/resources/GameState/score",
      resourceId: "GameState",
    });
    expect(noLog.suggestion).toContain("never changed");

    const withLog = pathAssertionDiagnostic("resource", assertion, { score: 2 }, { score: 2 }, {
      effectLog: {
        entries: [
          { kind: "resource", resource: "GameState", system: "pickup", value: { score: 2 } },
          { kind: "resource", resource: "GameState", system: "pickup", value: { score: 2 } },
        ],
      },
      movedDistance: 2,
      scenarioSourcePath: "playtests/score.json",
    });
    expect(withLog).toMatchObject({
      code: "TN_PLAYTEST_RESOURCE_STATE_STAGNATED",
      sourcePath: "content/systems/pickup.systems.json",
      systemId: "pickup",
    });
    expect(withLog.suggestion).toContain("2 'GameState' resource snapshot(s)");
  });

  test("uses ordinary HUD/resource diagnostics when stagnation evidence does not apply", () => {
    expect(pathAssertionDiagnostic("hud", { id: "score", path: "text" } as never, 1, 1, {})).toMatchObject({
      code: "",
      message: "HUD assertion failed for 'score' path 'text'.",
    });
    expect(pathAssertionDiagnostic("resource", { id: "score" } as never, 1, 2, {})).toMatchObject({
      code: "",
      message: "Resource assertion failed for 'score'.",
    });
    expect(pathAssertionDiagnostic("hud", { id: "score" } as never, 1, 1, {}).suggestion).toContain("did not change");
    expect(pathAssertionDiagnostic("resource", { id: "score" } as never, 1, 2, {}).suggestion).toContain("resource IDs");
  });

  test("unwraps runtime diagnostic envelopes and combines runtime/resource failures", () => {
    expect(runtimeDiagnosticsSnapshot({ diagnostics: { recentRuntimeErrors: ["error"] } })).toEqual({ recentRuntimeErrors: ["error"] });
    expect(runtimeDiagnosticsSnapshot({ recentRuntimeErrors: ["error"] })).toEqual({ recentRuntimeErrors: ["error"] });
    expect(runtimeDiagnostics(undefined)).toEqual([]);
    expect(runtimeDiagnostics({ recentRuntimeErrors: ["error"], assets: { resourceFailures: ["asset"] } })).toEqual(["error", "asset"]);
    expect(runtimeDiagnostics({ diagnostics: { recentRuntimeErrors: ["nested"] } })).toEqual(["nested"]);
    expect(runtimeDiagnostics({ recentRuntimeErrors: "bad", assets: { resourceFailures: "bad" } })).toEqual([]);
    expect(consoleErrors([{ type: "log" }, { type: "error" }, { type: "assert" }, { type: "pageerror" }])).toEqual([
      { type: "error" },
      { type: "assert" },
      { type: "pageerror" },
    ]);
  });

  test("reads dotted object and array paths without coercion", () => {
    const value = { items: [{ score: 7 }] };
    expect(readPath(value, undefined)).toBe(value);
    expect(readPath(value, "")).toBe(value);
    expect(readPath(value, "items.0.score")).toBe(7);
    expect(readPath(value, "items.00.score")).toBeUndefined();
    expect(readPath(value, "items.one.score")).toBeUndefined();
    expect(readPath({ items: 1 }, "items.score")).toBeUndefined();
  });

  test("reads an array's length as a HUD path without exposing array methods", () => {
    expect(readPath({ minimap: { blips: [] } }, "minimap.blips.length")).toBe(0);
    expect(readPath({ minimap: { blips: [{ id: 1 }, { id: 2 }] } }, "minimap.blips.length")).toBe(2);
    // Numeric indices keep working, and array prototype members stay unreachable.
    expect(readPath({ minimap: { blips: [{ id: 1 }, { id: 2 }] } }, "minimap.blips.1.id")).toBe(2);
    expect(readPath({ minimap: { blips: [{ id: 1 }, { id: 2 }] } }, "minimap.blips.map")).toBeUndefined();
    expect(readPath({ minimap: { blips: [{ id: 1 }, { id: 2 }] } }, "minimap.blips.toString")).toBeUndefined();
  });

  test("parses signed movement axes and reads rotations/vectors safely", () => {
    expect(parseMovementAxisExpectation("x")).toEqual({ axis: "x" });
    expect(parseMovementAxisExpectation("y")).toEqual({ axis: "y" });
    expect(parseMovementAxisExpectation("z")).toEqual({ axis: "z" });
    expect(parseMovementAxisExpectation("+x")).toEqual({ axis: "x", sign: 1 });
    expect(parseMovementAxisExpectation("-z")).toEqual({ axis: "z", sign: -1 });
    expect(parseMovementAxisExpectation("north")).toBeUndefined();
    expect(axisIndex("x")).toBe(0);
    expect(axisIndex("y")).toBe(1);
    expect(axisIndex("z")).toBe(2);
    expect(textValue({ text: "text", label: "label", value: "value" })).toBe("text");
    expect(textValue({ label: "label", value: "value" })).toBe("label");
    expect(textValue({ valueText: "valueText", value: "value" })).toBe("valueText");
    expect(textValue({ value: "value" })).toBe("value");
    expect(textValue(3)).toBe(3);
    expect(readRotation({ rotation: [1, 2, 3, 4] })).toEqual([1, 2, 3]);
    expect(readRotation(undefined)).toBeUndefined();
    expect(readRotation({ rotation: [1, 2] })).toBeUndefined();
    expect(readRotation({ rotation: [1, Number.NaN, 3] })).toBeUndefined();
    expect(readVec3([1, 2, 3, 4])).toEqual([1, 2, 3]);
    expect(readVec3(undefined)).toBeUndefined();
    expect(readVec3([1, 2])).toBeUndefined();
    expect(readVec3([1, Number.POSITIVE_INFINITY, 3])).toBeUndefined();
  });
});

describe("compact failure diffs and slim reports (PRD-958)", () => {
  const failing = {
    artifactDirectory: "/tmp/x",
    assertionResults: [
      { details: { after: 0, before: 0, expected: { gte: 3 }, id: "Race", path: "lap" }, id: "resource.Race.lap", pass: false },
      { details: { samples: [
        { expected: { label: "start", equals: 0 }, pass: true, value: 0 },
        { before: 0, expected: { label: "lap1", gte: 1 }, pass: false, value: 0 },
      ] }, id: "resource.Race.lap.atSteps", pass: false },
      { details: { expected: 1 }, id: "diagnostics", pass: true },
    ],
    diagnostics: [],
    pass: false,
    scenario: "race",
  } as unknown as IStandalonePlaytestReport;

  it("puts expected, before, actual and the failing step on the summary line", () => {
    const summary = formatScenarioSummary(failing).scenarioSummary;
    expect(summary.diffs).toEqual([
      { actual: 0, before: 0, expected: { gte: 3 }, id: "resource.Race.lap" },
      { actual: 0, atStep: "lap1", before: 0, expected: { gte: 1 }, id: "resource.Race.lap.atSteps" },
    ]);
  });

  it("collapses repeated TN_ telemetry lines but keeps every error", () => {
    const entries = [
      ...Array.from({ length: 125 }, (_, i) => ({ text: `TN_AUTO_EXPOSURE {"ev":${i}}`, type: "info" })),
      { text: "TN_FRAME_BUDGET {}", type: "debug" },
      { text: "TN_FRAME_BUDGET {}", type: "debug" },
      { text: "TN_PLAYTEST_X boom", type: "error" },
      { text: "TN_PLAYTEST_X boom", type: "error" },
      { text: "plain line", type: "log" },
    ];
    const collapsed = collapseTelemetryConsole(entries);
    expect(collapsed).toEqual([
      { repeat: 125, text: 'TN_AUTO_EXPOSURE {"ev":124}', type: "info" },
      { repeat: 2, text: "TN_FRAME_BUDGET {}", type: "debug" },
      { text: "TN_PLAYTEST_X boom", type: "error" },
      { text: "TN_PLAYTEST_X boom", type: "error" },
      { text: "plain line", type: "log" },
    ]);
  });

  it("slims an oversized report to 64 KB without touching assertions or diagnostics, and keeps the full one", () => {
    const big = {
      ...failing,
      diagnostics: [{ code: "TN_X", message: "kept", severity: "error" }],
      observations: {
        console: Array.from({ length: 300 }, (_, i) => ({ text: `TN_AUTO_EXPOSURE ${"x".repeat(500)} ${i}`, type: "info" })),
        gameplaySeries: Array.from({ length: 400 }, (_, i) => ({ tick: i, blob: "y".repeat(500) })),
        pipelineCensus: Array.from({ length: 400 }, (_, i) => ({ id: i, blob: "z".repeat(500) })),
        resources: { Race: { after: { lap: 0 }, before: { lap: 0 } } },
      },
    } as unknown as IStandalonePlaytestReport;
    const { full, report } = slimReport(big);
    expect(full).toBe(big);
    expect(Buffer.byteLength(JSON.stringify(report, null, 2))).toBeLessThanOrEqual(REPORT_BYTE_BUDGET);
    expect(report.assertionResults).toEqual(big.assertionResults);
    expect(report.diagnostics).toEqual(big.diagnostics);
    expect(Object.keys(report.omittedObservations ?? {}).sort()).toEqual(["gameplaySeries", "pipelineCensus"]);
    expect((report.observations as unknown as Record<string, unknown>).resources).toEqual({ Race: { after: { lap: 0 }, before: { lap: 0 } } });
    // A scenario that asserts on a series keeps it inline, whatever the size.
    const perf = { ...big, assertionResults: [...big.assertionResults!, { id: "performance.maxFrameMsP95", pass: true }] } as IStandalonePlaytestReport;
    expect(slimReport(perf).report.omittedObservations).toBeUndefined();
    // A small report is returned untouched, with nothing written beside it.
    expect(slimReport(failing).full).toBeUndefined();
  });
});
