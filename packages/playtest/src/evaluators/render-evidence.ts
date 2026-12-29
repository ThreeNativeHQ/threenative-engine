import type { PlaytestFramePhase } from "../protocol.js";
import { PLAYTEST_FRAME_PASS_KINDS, type PlaytestFramePassKind } from "../protocol.js";
import type { IPlaytestAnimationAssertion, IPlaytestComponentAssertion, IPlaytestContactAssertion, IPlaytestPathAssertion, IPlaytestResourceAnyOfAssertion, IPlaytestScenario, IPlaytestSignalAssertion, IPlaytestStateAssertion, IPlaytestTagCountAssertion, IPlaytestVisibilityAssertion, IPlaytestWorldAssertion, IPlaytestPerformanceAssertion } from "../scenario.js";
import type { IPlaytestReport, IPlaytestDiagnosticsPolicy } from "../report.js";
import type { IPlaytestRuntimeDiagnosticsSample } from "../protocol.js";
import { renderedEntity, projectedPixelsFromNdcBounds } from "./measures.js";
import { MIN_GPU_SAMPLES, type FrameDisplay } from "./frame-cost.js";
// Extracted verbatim from assertion-evaluators.ts (PRD-182 Phase 2); do not edit semantics here.
import { PLAYTEST_ASSERTION_REGISTRY } from "../assertion-schema.js";
import {
  type IPlaytestAssertionResult,
  type IPlaytestDiagnostic,
  type IPlaytestFramebufferCoverageObservation,
  type IPlaytestObservations,
  type MovementAxis,
  type Vec3,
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
  sourcePathForSystem,
  runtimeDiagnostics,
  runtimeDiagnosticsSnapshot,
  textValue,
  trivialAssertionDiagnostic,
  vectorDistance,
} from "../assertion-report.js";

export function projectedPixelsForEntity(snapshot: unknown, entity: string, viewport: { height: number; width: number }): number | undefined {
  const rendered = renderedEntity(snapshot, entity);
  const bounds = isRecord(rendered?.projectedBounds) ? rendered.projectedBounds : undefined;
  const min = Array.isArray(bounds?.min) ? bounds.min : undefined;
  const max = Array.isArray(bounds?.max) ? bounds.max : undefined;
  return min === undefined || max === undefined
    ? undefined
    : projectedPixelsFromNdcBounds([Number(min[0]), Number(min[1])], [Number(max[0]), Number(max[1])], viewport);
}

export function countMatchingEntries(effectLog: unknown, tokens: readonly string[]): number {
  if (tokens.length === 0 || !isRecord(effectLog) || !Array.isArray(effectLog.entries)) {
    return 0;
  }
  return effectLog.entries.filter((entry) => {
    const text = JSON.stringify(entry);
    return tokens.every((token) => text.includes(token));
  }).length;
}

export function evaluatePerformanceAssertion(
  assertion: IPlaytestPerformanceAssertion,
  series: readonly unknown[] | undefined,
  sourcePath: string | undefined,
  lane?: IFrameLane,
): { assertions: IPlaytestAssertionResult[]; diagnostics: IPlaytestDiagnostic[] } {
  const samples = series ?? [];
  const validSamples = samples.length > 0 && samples.every(isRuntimeDiagnosticsSample);
  const observed = validSamples ? samples as IPlaytestRuntimeDiagnosticsSample[] : [];
  const frameTimes = observed.map(({ frameMs }) => frameMs);
  const drawCalls = observed.flatMap(({ drawCalls: value }) => value === undefined ? [] : [value]);
  const triangles = observed.flatMap(({ triangles: value }) => value === undefined ? [] : [value]);
  const frameMsP95 = nearestRank(frameTimes, 0.95);
  const maxObservedDrawCalls = drawCalls.length === 0 ? undefined : Math.max(...drawCalls);
  const maxObservedTriangles = triangles.length === 0 ? undefined : Math.max(...triangles);
  const results: IPlaytestAssertionResult[] = [];
  const diagnostics: IPlaytestDiagnostic[] = [];
  const path = `${sourcePath ?? "playtest"}/observations.json/performanceSeries`;
  const samplesPass = validSamples;
  results.push({
    details: { sampleCount: samples.length, valid: validSamples },
    id: "performance.samples",
    pass: samplesPass,
  });
  if (!samplesPass) {
    diagnostics.push({
      code: "TN_PLAYTEST_PERFORMANCE_SAMPLES_MISSING",
      message: samples.length === 0
        ? "Performance assertion received no render samples."
        : "Performance assertion received an invalid render sample series.",
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Run the scenario against the real render loop and keep the performance bridge provider installed.",
    });
  }

  const addBound = (
    id: string,
    expected: number,
    actual: number | undefined,
    unit: string,
    pass: boolean,
  ): void => {
    results.push({ details: { actual: actual ?? null, expected, sampleCount: samples.length, unit }, id, pass });
    if (!pass) diagnostics.push({
      code: "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED",
      message: `${id} expected at most ${expected} ${unit}, observed ${actual ?? "unavailable"}.`,
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Inspect the recorded frame-cost series and reduce the authored scene cost that owns the regression.",
    });
  };

  if (assertion.maxFrameMsP95 !== undefined) {
    if (lane === undefined) {
      addBound(
        "performance.maxFrameMsP95",
        assertion.maxFrameMsP95,
        frameMsP95,
        "ms",
        samplesPass && frameMsP95 !== undefined && frameMsP95 <= assertion.maxFrameMsP95,
      );
    } else {
      emitFrameBound(assertion.maxFrameMsP95, frameMsP95, observed, samples.length, samplesPass, lane, results, diagnostics, path, sourcePath);
    }
  }
  if (assertion.maxFrameSpikeRatio !== undefined)
    emitSpikeBound(assertion.maxFrameSpikeRatio, observed, samplesPass, results, diagnostics, path, sourcePath);
  if (assertion.maxFrameMs !== undefined || assertion.maxFreezes !== undefined)
    emitFreezeBounds(assertion, observed, samplesPass, lane, results, diagnostics, path, sourcePath);
  if (assertion.maxDrawCalls !== undefined) {
    addBound(
      "performance.maxDrawCalls",
      assertion.maxDrawCalls,
      maxObservedDrawCalls,
      "draw calls",
      samplesPass && drawCalls.length === samples.length && maxObservedDrawCalls !== undefined && maxObservedDrawCalls <= assertion.maxDrawCalls,
    );
  }
  if (assertion.minFps !== undefined) {
    // A floor, not a ceiling, so it gets its own arm rather than a negated addBound: reporting
    // "expected at most 30 fps" for a floor is the kind of message that makes an agent fix the
    // wrong thing.
    // The verdict uses the exact fps. The report floors it to two places, so it never shows more
    // than was measured: 29.9967 reads 29.99, not 30.
    // A private Xvfb paces frames on its own timer, so there the floor reads what `maxFrameMsP95`
    // reads: the frame's cost. A device paints on its own screen, a real display gates what a player
    // sees, and a run with no cost reading keeps the interval, so nothing passes unmeasured.
    const onXvfb = lane?.display === "virtual" && lane.target !== "android" && lane.target !== "ios";
    const costP95 = onXvfb ? frameCost(observed, samples.length, lane).costP95 : undefined;
    const virtual = costP95 !== undefined && costP95 > 0;
    const exact = virtual ? 1000 / costP95 : fpsFromFrameTimes(frameTimes);
    const observedFps = exact === undefined ? undefined : Math.floor(exact * 100) / 100;
    const pass = samplesPass && exact !== undefined && exact >= assertion.minFps;
    results.push({
      details: {
        actual: observedFps ?? null,
        expected: assertion.minFps,
        sampleCount: samples.length,
        unit: "fps",
        ...(virtual ? { basis: "frame-cost", interval: { gated: false, p95: frameMsP95 ?? null, reason: XVFB_CADENCE } } : {}),
      },
      id: "performance.minFps",
      pass,
    });
    if (!pass) diagnostics.push({
      code: "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED",
      message: `performance.minFps expected at least ${assertion.minFps} fps, observed ${observedFps ?? "unavailable"}${virtual ? " from frame cost on a virtual display" : ""}.`,
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Read the TN_FRAME_BUDGET marker for this run: it names which frame phase owns the time.",
    });
  }
  if (assertion.maxPhaseMsP95 !== undefined) {
    for (const [phase, ceiling] of Object.entries(assertion.maxPhaseMsP95) as [PlaytestFramePhase, number][]) {
      // Fails closed twice over: a series whose samples carry no phase split cannot satisfy a
      // phase ceiling, and neither can a phase the engine never measured. Either one is a
      // failure naming the missing evidence, never a skipped bound.
      const measured = observed.flatMap(({ phases }) =>
        phases === undefined || typeof phases[phase] !== "number" ? [] : [phases[phase] as number]);
      const actual = measured.length === samples.length ? nearestRank(measured, 0.95) : undefined;
      const pass = samplesPass && actual !== undefined && actual <= ceiling;
      results.push({
        details: { actual: actual ?? null, expected: ceiling, phase, sampleCount: samples.length, unit: "ms" },
        id: `performance.maxPhaseMsP95.${phase}`,
        pass,
      });
      if (!pass) diagnostics.push({
        code: "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED",
        message: actual === undefined
          ? `performance.maxPhaseMsP95.${phase} received no frame-budget phase samples; the run produced ${measured.length} of ${samples.length}.`
          : `performance.maxPhaseMsP95.${phase} expected at most ${ceiling} ms, observed ${actual}.`,
        observedRuntimePath: path,
        severity: "error",
        sourcePath,
        suggestion: actual === undefined
          ? "Keep the engine frame budget installed: defineGame({ frameBudget: false }) silences the marker but a phase ceiling still needs the per-frame split."
          : "Reduce the cost of that phase, or move the ceiling and say why in the scenario.",
      });
    }
  }
  if (assertion.maxTriangles !== undefined) {
    addBound(
      "performance.maxTriangles",
      assertion.maxTriangles,
      maxObservedTriangles,
      "triangles",
      samplesPass && triangles.length === samples.length && maxObservedTriangles !== undefined && maxObservedTriangles <= assertion.maxTriangles,
    );
  }
  const addPassBound = (
    unit: "draws" | "triangles",
    kind: PlaytestFramePassKind,
    ceiling: number,
  ): void => {
    const noun = unit === "draws" ? "draw calls" : "triangles";
    // Fails closed twice over, like the phase bounds: a series carrying no pass split cannot
    // satisfy a per-pass ceiling, and neither can a frame that omitted the declared kind.
    // The producer aggregates a frame's render calls per kind, so `find` is that kind's total
    // rather than its first call: a shadow lane of 30 calls used to read as one call's draws.
    const measured = observed.flatMap((sample) => {
      const pass = sample.passes?.find((candidate) => candidate.kind === kind);
      return pass === undefined ? [] : [pass[unit]];
    });
    const actual = measured.length === samples.length ? Math.max(...measured) : undefined;
    const id = unit === "draws"
      ? `performance.maxPassDrawCalls.${kind}`
      : `performance.maxPassTriangles.${kind}`;
    const pass = samplesPass && actual !== undefined && actual <= ceiling;
    results.push({
      details: { actual: actual ?? null, expected: ceiling, pass: kind, sampleCount: samples.length, unit: noun },
      id,
      pass,
    });
    if (!pass) diagnostics.push({
      code: "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED",
      message: actual === undefined
        ? `${id} received no per-pass samples for '${kind}'; ${measured.length} of ${samples.length} frames carried that pass.`
        : `${id} expected at most ${ceiling} ${noun}, observed ${actual}.`,
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Keep the engine frame budget installed so the run carries a per-pass split; a renderer that reports no split cannot satisfy a per-pass ceiling.",
    });
  };
  for (const [kind, ceiling] of Object.entries(assertion.maxPassDrawCalls ?? {}) as [PlaytestFramePassKind, number][])
    addPassBound("draws", kind, ceiling);
  for (const [kind, ceiling] of Object.entries(assertion.maxPassTriangles ?? {}) as [PlaytestFramePassKind, number][])
    addPassBound("triangles", kind, ceiling);
  return { assertions: results, diagnostics };
}

/** What the frame-time bound needs besides the series: the display that paced it and the engine's GPU p95. */
export interface IFrameLane {
  readonly display: FrameDisplay;
  /** The run target. A device paints on its own screen, whichever display the runner has. */
  readonly target?: string;
  readonly gpuP95?: number;
  /** The timestamp samples that GPU p95 rests on; absent when its window did not count them. */
  readonly gpuSamples?: number;
  /** Other GPU processes on the host during the run (`foreignGpuProcesses`); a cost they share is contended. */
  readonly foreignGpu?: readonly number[];
}

/** `DEFAULT_HITCH_MS` in the engine's frame budget: the present gap from which a frame is a hitch. */
const HITCH_MS = 2_000;

const XVFB_CADENCE = "display cadence, not gated: the runner's private Xvfb paces frames on its own timer, not the game's cost";

/**
 * The 60 fps bound on the engine's own cost: p95 of CPU frame cost (update + render) and the GPU
 * p95 from `TN_FRAME_BUDGET`, whichever is larger. A real display also gates the rAF interval,
 * because host gap only the interval sees is part of what a player feels. On a virtual display the
 * interval is reported and not gated. A missing CPU split or GPU reading fails closed.
 */
/** The p95 cost of a frame on its slower side, CPU or GPU. Absent when either side went unmeasured. */
function frameCost(
  observed: readonly IPlaytestRuntimeDiagnosticsSample[],
  sampleCount: number,
  lane: IFrameLane,
): { readonly costP95: number | undefined; readonly cpuP95: number | undefined; readonly hitches: number } {
  const cpu = observed.flatMap(({ phases }) =>
    phases === undefined || typeof phases.update !== "number" || typeof phases.render !== "number" ? [] : [phases.update + phases.render]);
  // The engine's frame budget drops a hitch (a gap of 2 s or more, such as a startup stall) from its
  // phase split and reports it as TN_FRAME_HITCH, so a sample without a split is a hitch, not
  // missing evidence, only when its own interval is that long. Any other frame without one is unmeasured.
  const hitches = observed.filter(({ frameMs, phases }) => phases === undefined && frameMs >= HITCH_MS).length;
  const cpuP95 = cpu.length > 0 && cpu.length + hitches === sampleCount ? nearestRank(cpu, 0.95) : undefined;
  const costP95 = cpuP95 === undefined || lane.gpuP95 === undefined ? undefined : Math.max(cpuP95, lane.gpuP95);
  return { costP95, cpuP95, hitches };
}

/** Chromium's `performance.now()` resolution on a page that is not cross-origin isolated. */
const RAF_CLOCK_STEP_MS = 0.1;

function emitFrameBound(
  ceiling: number,
  intervalP95: number | undefined,
  observed: readonly IPlaytestRuntimeDiagnosticsSample[],
  sampleCount: number,
  samplesPass: boolean,
  lane: IFrameLane,
  results: IPlaytestAssertionResult[],
  diagnostics: IPlaytestDiagnostic[],
  path: string,
  sourcePath: string | undefined,
): void {
  const { costP95, cpuP95, hitches } = frameCost(observed, sampleCount, lane);
  const missing = [
    ...(cpuP95 === undefined ? ["the CPU frame split (phases.update and phases.render)"] : []),
    ...(lane.gpuP95 === undefined ? ["the GPU time (a TN_FRAME_BUDGET window with a gpu reading)"] : []),
  ];
  const virtual = lane.display === "virtual";
  const costPass = costP95 !== undefined && costP95 <= ceiling;
  // A page that is not cross-origin isolated reads rAF on Chromium's 100 us clock, so a 59.96 Hz
  // vsync (16.68 ms) reads 16.8 ms often enough to own the p95. One clock step is not a late frame;
  // a dropped frame reads a whole period more and still fails.
  const intervalPass = virtual || (intervalP95 !== undefined && Math.round(intervalP95 * 10) / 10 <= ceiling + RAF_CLOCK_STEP_MS + 1e-9);
  // A GPU p95 from a thin window is one query's word: the judged window must hold MIN_GPU_SAMPLES.
  const thinGpu = lane.gpuP95 !== undefined && !(lane.gpuSamples !== undefined && lane.gpuSamples >= MIN_GPU_SAMPLES);
  const pass = samplesPass && costPass && intervalPass && !thinGpu;
  const round = (value: number | undefined): number | null => (value === undefined ? null : Math.round(value * 100) / 100);
  results.push({
    details: {
      actual: round(virtual || !costPass ? costP95 : intervalP95),
      cost: { cpuP95: round(cpuP95), gpuP95: round(lane.gpuP95), gpuSamples: lane.gpuSamples ?? null, hitchFrames: hitches, p95: round(costP95) },
      display: lane.display,
      expected: ceiling,
      interval: virtual
        ? { gated: false, p95: round(intervalP95), reason: XVFB_CADENCE }
        : { gated: true, p95: round(intervalP95) },
      sampleCount,
      unit: "ms",
    },
    id: "performance.maxFrameMsP95",
    pass,
  });
  if (pass) return;
  const foreign = lane.foreignGpu ?? [];
  const contended = missing.length === 0 && !costPass && foreign.length > 0;
  const detail = missing.length > 0
    ? `cannot be judged: the run did not measure ${missing.join(" or ")}`
    : !costPass
      ? `cost p95 ${round(costP95)} ms (CPU ${round(cpuP95)}, GPU ${round(lane.gpuP95)}) is over ${ceiling} ms${contended ? ` while ${foreign.length} other GPU process${foreign.length === 1 ? "" : "es"} ran (${foreign.join(", ")})` : ""}`
      : `rAF interval p95 ${round(intervalP95)} ms on a real display is over ${ceiling} ms`;
  const fewSamples = missing.length === 0 && costPass && thinGpu;
  diagnostics.push({
    code: fewSamples ? "TN_PLAYTEST_PERF_FEW_GPU_SAMPLES" : "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED",
    message: `performance.maxFrameMsP95 ${fewSamples ? fewGpuSamples(lane.gpuSamples) : detail}.`,
    observedRuntimePath: path,
    severity: "error",
    sourcePath,
    suggestion: fewSamples
      ? "Keep the scene moving through the judged window (hold a move input or loop a route): the engine skips static frames and takes no GPU sample on them."
      : contended
      ? "Other GPU work shared this measurement, so the cost holds its load too: rerun this scenario when they exit, before you change the game. A contended number is not the game's cost, so do not trade its look to pass it."
      : missing.length > 0
      ? "Keep the engine frame budget installed and run on an adapter with timestamp queries: an unmeasured cost is not a zero."
      : "Read the TN_FRAME_BUDGET marker for this run: it names which frame phase or GPU pass owns the time.",
  });
}

function fewGpuSamples(samples: number | undefined): string {
  const held = samples === undefined ? "reports no sample count" : `holds ${samples} GPU sample${samples === 1 ? "" : "s"}`;
  return `cannot be judged: the latest GPU window ${held}, under the minimum of ${MIN_GPU_SAMPLES}`;
}

/** Frames a spike bound needs before its median means anything. */
export const SPIKE_MIN_FRAMES = 60;
/** The spike bound's median floor: under it, timer resolution and an idle frame are not a baseline. */
export const SPIKE_MEDIAN_FLOOR_MS = 4;
const COST_PHASES = ["update", "render", "overlay", "ui", "residual"] as const;

/**
 * `maxFrameSpikeRatio`: the costliest frame against the median, every frame counted. A frame's cost
 * is its callback's phase split, never the present interval, and a frame without one fails closed,
 * so a run that drew nothing, or a producer that measures nothing, cannot pass on an empty series.
 */
function emitSpikeBound(
  ratio: number,
  observed: readonly IPlaytestRuntimeDiagnosticsSample[],
  samplesPass: boolean,
  results: IPlaytestAssertionResult[],
  diagnostics: IPlaytestDiagnostic[],
  path: string,
  sourcePath: string | undefined,
): void {
  const id = "performance.maxFrameSpikeRatio";
  const costs: number[] = [];
  for (const sample of observed) {
    const phases = sample.phases;
    if (phases === undefined || phases.render === undefined || phases.update === undefined) break;
    // `ui` is the native composite core reports beside the five named phases; absent elsewhere.
    const split = phases as Readonly<Record<string, number | undefined>>;
    costs.push(COST_PHASES.reduce((sum, phase) => sum + (split[phase] ?? 0), 0));
  }
  const measured = samplesPass && costs.length === observed.length && costs.length >= SPIKE_MIN_FRAMES;
  if (!measured) {
    results.push({ details: { expected: ratio, frames: costs.length, of: observed.length, minFrames: SPIKE_MIN_FRAMES }, id, pass: false });
    diagnostics.push({
      code: "TN_PLAYTEST_PERFORMANCE_SAMPLES_MISSING",
      message: `${id} needs at least ${SPIKE_MIN_FRAMES} frames, each with its update and render phase split; observed ${costs.length} of ${observed.length}.`,
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Hold the scenario's scripted input for more ticks, and run against an engine whose frame budget reports phases.",
    });
    return;
  }
  const median = nearestRank(costs, 0.5) ?? 0;
  const baseline = Math.max(median, SPIKE_MEDIAN_FLOOR_MS);
  let worstAt = 0;
  for (let at = 1; at < costs.length; at += 1) if ((costs[at] ?? 0) > (costs[worstAt] ?? 0)) worstAt = at;
  const worst = costs[worstAt] ?? 0;
  const actual = Math.round((worst / baseline) * 100) / 100;
  const sample = observed[worstAt];
  const frame = {
    costMs: Math.round(worst * 100) / 100,
    index: worstAt,
    ...(sample?.sequence === undefined ? {} : { sequence: sample.sequence }),
    ...(sample?.phases === undefined ? {} : { phases: sample.phases }),
    ...(sample?.events === undefined ? {} : { events: sample.events }),
  };
  const pass = actual <= ratio;
  results.push({ details: { actual, expected: ratio, frames: costs.length, medianMs: Math.round(median * 100) / 100, medianFloorMs: SPIKE_MEDIAN_FLOOR_MS, worstFrame: frame }, id, pass });
  if (!pass) {
    const events = sample?.events?.map((event) => `${event.cause} ${event.ms} ms over ${event.objects} objects`).join(", ");
    diagnostics.push({
      code: "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED",
      message: `${id} expected the worst frame within ${ratio}x the ${Math.round(baseline * 100) / 100} ms median, observed ${actual}x: frame ${worstAt}${sample?.sequence === undefined ? "" : ` (sequence ${sample.sequence})`} cost ${frame.costMs} ms${events === undefined ? "" : `, during ${events}`}.`,
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Read the failing frame's phases and events; run with TN_FRAME_SPANS=1 to split its render phase.",
    });
  }
}

/** A gap from which a player sees the picture stop; core's `FREEZE_MS`. */
const FREEZE_MS = 50;

/**
 * The longest frame, and how many froze the picture. A frame is its presented interval; on the runner's
 * private Xvfb, whose timer paces that interval, it is the engine's own cost.
 */
function emitFreezeBounds(
  assertion: IPlaytestPerformanceAssertion,
  observed: readonly IPlaytestRuntimeDiagnosticsSample[],
  samplesPass: boolean,
  lane: IFrameLane | undefined,
  results: IPlaytestAssertionResult[],
  diagnostics: IPlaytestDiagnostic[],
  path: string,
  sourcePath: string | undefined,
): void {
  const virtual = lane?.display === "virtual" && lane.target !== "android" && lane.target !== "ios";
  const lengths = observed.flatMap(({ frameMs, phases }) => {
    if (!virtual || (phases === undefined && frameMs >= HITCH_MS)) return [frameMs];
    if (phases?.render === undefined || phases.update === undefined) return [];
    const split = phases as Readonly<Record<string, number | undefined>>;
    return [COST_PHASES.reduce((sum, phase) => sum + (split[phase] ?? 0), 0)];
  });
  const measured = samplesPass && lengths.length === observed.length && lengths.length >= SPIKE_MIN_FRAMES;
  let worstAt = 0;
  for (let at = 1; at < lengths.length; at += 1) if ((lengths[at] ?? 0) > (lengths[worstAt] ?? 0)) worstAt = at;
  const worst = Math.round((lengths[worstAt] ?? 0) * 100) / 100;
  const sample = observed[worstAt];
  const events = sample?.events?.map((event) => `${event.cause} ${event.ms} ms over ${event.objects} objects`).join(", ");
  for (const [key, expected, actual] of [
    ["maxFrameMs", assertion.maxFrameMs, worst],
    ["maxFreezes", assertion.maxFreezes, lengths.filter((ms) => ms > FREEZE_MS).length],
  ] as const) {
    if (expected === undefined) continue;
    const id = `performance.${key}`;
    const pass = measured && actual <= expected;
    results.push({
      details: { actual: measured ? actual : null, basis: virtual ? "frame-cost" : "interval", expected, frames: lengths.length, of: observed.length },
      id,
      pass,
    });
    if (pass) continue;
    diagnostics.push({
      code: measured ? "TN_PLAYTEST_PERFORMANCE_ASSERTION_FAILED" : "TN_PLAYTEST_PERFORMANCE_SAMPLES_MISSING",
      message: measured
        ? `${id} expected at most ${expected}${key === "maxFrameMs" ? " ms" : ` frames over ${FREEZE_MS} ms`}, observed ${actual}; the longest is frame ${worstAt} with ${worst} ms${events === undefined ? "" : `, during ${events}`}.`
        : `${id} needs at least ${SPIKE_MIN_FRAMES} measured frames; observed ${lengths.length} of ${observed.length}.`,
      observedRuntimePath: path,
      severity: "error",
      sourcePath,
      suggestion: "Read .threenative/performance/REPORT.md of the served game: it names the function, the object and a fix for each freeze.",
    });
  }
}

export function isRuntimeDiagnosticsSample(value: unknown): value is IPlaytestRuntimeDiagnosticsSample {
  if (!isRecord(value)
    || typeof value.frameMs !== "number"
    || !Number.isFinite(value.frameMs)
    || value.frameMs <= 0) {
    return false;
  }
  return (value.drawCalls === undefined || (typeof value.drawCalls === "number" && Number.isFinite(value.drawCalls) && value.drawCalls >= 0))
    && (value.triangles === undefined || (typeof value.triangles === "number" && Number.isFinite(value.triangles) && value.triangles >= 0))
    && isFramePhaseSplit(value.phases)
    && isFramePassSplit(value.passes);
}

/**
 * A per-pass split is optional, but a malformed one is not tolerated: an unknown pass kind or a
 * negative count would otherwise be counted as a valid sample whose pass bound silently evaluated
 * against nothing.
 */
function isFramePassSplit(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  return value.every((pass) =>
    isRecord(pass)
    && (PLAYTEST_FRAME_PASS_KINDS as readonly string[]).includes(pass.kind as string)
    && typeof pass.draws === "number"
    && Number.isFinite(pass.draws)
    && pass.draws >= 0
    && typeof pass.triangles === "number"
    && Number.isFinite(pass.triangles)
    && pass.triangles >= 0,
  );
}

/**
 * A phase split is optional, but a malformed one is not tolerated: a sample carrying
 * `phases: { render: "slow" }` would otherwise be counted as a valid sample whose render bound
 * silently evaluated against nothing.
 */
function isFramePhaseSplit(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return Object.values(value).every((entry) => typeof entry === "number" && Number.isFinite(entry) && entry >= 0);
}

export function nearestRank(values: readonly number[], percentile: number): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.max(0, Math.ceil(values.length * percentile) - 1)];
}

/**
 * The fps for both a floor and a parity ratio. It is the nearest-rank p50 frame time, unrounded.
 * One definition keeps both paths on the same series.
 */
export function fpsFromFrameTimes(frameTimes: readonly number[]): number | undefined {
  const frameMs = nearestRank(frameTimes, 0.5);
  return frameMs === undefined || frameMs <= 0 ? undefined : 1_000 / frameMs;
}

export function mergeEffectLogs(effectLog: unknown, series: IPlaytestObservations["effectLogSeries"]): { entries: unknown[] } {
  return {
    entries: [effectLog, ...(series ?? []).map((sample) => sample.snapshot)]
      .flatMap((log) => isRecord(log) && Array.isArray(log.entries) ? log.entries : []),
  };
}

export function summarizeMatchingEntries(effectLog: unknown, tokens: readonly string[]): { entryCount: number; sourcePath?: string; systemId?: string; systems: string } | undefined {
  if (tokens.length === 0 || !isRecord(effectLog) || !Array.isArray(effectLog.entries)) {
    return undefined;
  }
  const entries = effectLog.entries
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => {
      const text = JSON.stringify(entry);
      return tokens.every((token) => text.includes(token));
    });
  if (entries.length === 0) {
    return undefined;
  }
  const systems = new Set(entries.map((entry) => typeof entry.system === "string" ? entry.system : undefined).filter((item): item is string => item !== undefined));
  const firstSystem = [...systems][0];
  return {
    entryCount: entries.length,
    ...(firstSystem === undefined ? {} : { sourcePath: sourcePathForSystem(firstSystem), systemId: firstSystem }),
    systems: systems.size === 0 ? "unknown systems" : [...systems].slice(0, 5).join(", "),
  };
}

export function rotationDelta(
  effectLog: unknown,
  entityId: string,
  beforeRotation?: readonly [number, number, number, number],
  afterRotation?: readonly [number, number, number, number],
): number | undefined {
  if (isRecord(effectLog) && Array.isArray(effectLog.entries)) {
    const rotations = effectLog.entries
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.kind === "patch" && entry.command === "setComponent" && entry.component === "Transform" && entry.entity === entityId)
    .map((entry) => readRotation(entry.value))
    .filter((item): item is Vec3 => item !== undefined);
    const first = rotations[0];
    const last = rotations[rotations.length - 1];
    if (first !== undefined && last !== undefined) return vectorDistance(first, last);
  }
  return quaternionDelta(beforeRotation, afterRotation);
}

export function quaternionDelta(
  before: readonly [number, number, number, number] | undefined,
  after: readonly [number, number, number, number] | undefined,
): number | undefined {
  if (before === undefined || after === undefined) return undefined;
  const beforeLength = Math.hypot(...before);
  const afterLength = Math.hypot(...after);
  if (beforeLength <= Number.EPSILON || afterLength <= Number.EPSILON) return undefined;
  const dot = Math.abs((before[0] * after[0] + before[1] * after[1] + before[2] * after[2] + before[3] * after[3]) / (beforeLength * afterLength));
  return 2 * Math.acos(Math.max(-1, Math.min(1, dot)));
}

export function finalTiltDegrees(effectLog: unknown, entityId: string): number | undefined {
  if (!isRecord(effectLog) || !Array.isArray(effectLog.entries)) return undefined;
  const rotation = effectLog.entries
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.kind === "patch" && entry.command === "setComponent" && entry.component === "Transform" && entry.entity === entityId)
    .map((entry) => isRecord(entry.value) ? entry.value.rotation : undefined)
    .filter((value): value is unknown[] => Array.isArray(value) && value.length >= 4)
    .at(-1);
  return tiltDegrees(rotation);
}

export function tiltDegrees(rotation: readonly unknown[] | undefined): number | undefined {
  if (rotation === undefined) return undefined;
  const quaternion = rotation.slice(0, 4).map((value) => typeof value === "number" && Number.isFinite(value) ? value : Number.NaN);
  if (!quaternion.every(Number.isFinite)) return undefined;
  const [x, y, z, w] = quaternion as [number, number, number, number];
  const length = Math.hypot(x, y, z, w);
  if (length <= Number.EPSILON) return undefined;
  const upDot = 1 - 2 * ((x / length) ** 2 + (z / length) ** 2);
  return Math.acos(Math.max(-1, Math.min(1, upDot))) * 180 / Math.PI;
}

export function movementFacingEvidence(effectLog: unknown, entityId: string): { maxErrorDegrees: number; sampleCount: number } {
  if (!isRecord(effectLog) || !Array.isArray(effectLog.entries)) {
    return { maxErrorDegrees: Number.POSITIVE_INFINITY, sampleCount: 0 };
  }
  let yaw: number | undefined;
  const errors: number[] = [];
  for (const entry of effectLog.entries) {
    if (!isRecord(entry)) continue;
    if (entry.kind === "patch" && entry.command === "setComponent" && entry.component === "Transform" && entry.entity === entityId) {
      yaw = yawFromTransform(entry.value) ?? yaw;
      continue;
    }
    if (entry.kind !== "service" || entry.service !== "character.move" || yaw === undefined || !isRecord(entry.payload)) continue;
    const request = isRecord(entry.payload.request) ? entry.payload.request : undefined;
    const options = isRecord(request?.options) ? request.options : undefined;
    const direction = Array.isArray(options?.direction) ? options.direction : undefined;
    if (request?.entity !== entityId || direction === undefined || typeof direction[0] !== "number" || typeof direction[1] !== "number") continue;
    const heading = Math.atan2(direction[0], direction[1]);
    errors.push(Math.abs(wrappedAngle(heading - yaw)) * 180 / Math.PI);
  }
  return {
    maxErrorDegrees: errors.length === 0 ? Number.POSITIVE_INFINITY : Math.max(...errors),
    sampleCount: errors.length,
  };
}

export function finalFacingAngleToEntity(effectLog: unknown, entityId: string, targetId: string): number | undefined {
  if (!isRecord(effectLog) || !Array.isArray(effectLog.entries)) return undefined;
  let subject: { position: Vec3; yaw: number } | undefined;
  let target: Vec3 | undefined;
  for (const entry of effectLog.entries) {
    if (!isRecord(entry)) continue;
    if (entry.kind === "service" && entry.service === "character.move" && isRecord(entry.payload)) {
      const result = isRecord(entry.payload.result) ? entry.payload.result : undefined;
      if (result?.entity === targetId) target = readVec3(result.resolved) ?? target;
      continue;
    }
    if (entry.kind !== "patch" || entry.command !== "setComponent" || entry.component !== "Transform") continue;
    if (entry.entity === entityId) {
      const position = isRecord(entry.value) ? readVec3(entry.value.position) : undefined;
      const yaw = yawFromTransform(entry.value);
      if (position !== undefined && yaw !== undefined) subject = { position, yaw };
    } else if (entry.entity === targetId && isRecord(entry.value)) {
      target = readVec3(entry.value.position) ?? target;
    }
  }
  if (subject === undefined || target === undefined) return undefined;
  const heading = Math.atan2(target[0] - subject.position[0], target[2] - subject.position[2]);
  return Math.abs(wrappedAngle(heading - subject.yaw)) * 180 / Math.PI;
}

export function finalFacingAngleToPosition(effectLog: unknown, entityId: string, target: readonly [number, number, number]): number | undefined {
  if (!isRecord(effectLog) || !Array.isArray(effectLog.entries)) return undefined;
  let subject: { position: Vec3; yaw: number } | undefined;
  for (const entry of effectLog.entries) {
    if (!isRecord(entry) || entry.kind !== "patch" || entry.command !== "setComponent" || entry.component !== "Transform" || entry.entity !== entityId) continue;
    const position = isRecord(entry.value) ? readVec3(entry.value.position) : undefined;
    const yaw = yawFromTransform(entry.value);
    if (position !== undefined && yaw !== undefined) subject = { position, yaw };
  }
  if (subject === undefined) return undefined;
  const heading = Math.atan2(target[0] - subject.position[0], target[2] - subject.position[2]);
  return Math.abs(wrappedAngle(heading - subject.yaw)) * 180 / Math.PI;
}

export function yawFromTransform(value: unknown): number | undefined {
  if (!isRecord(value) || !Array.isArray(value.rotation) || value.rotation.length < 4) return undefined;
  const y = value.rotation[1];
  const w = value.rotation[3];
  return typeof y === "number" && Number.isFinite(y) && typeof w === "number" && Number.isFinite(w)
    ? 2 * Math.atan2(y, w)
    : undefined;
}

export function wrappedAngle(value: number): number {
  return Math.atan2(Math.sin(value), Math.cos(value));
}

export function maxResolvedAxisDelta(
  effectLog: unknown,
  entityId: string,
  expectation: { axis: MovementAxis; sign?: 1 | -1 },
  baseline: Vec3 | undefined,
): number | undefined {
  if (!isRecord(effectLog) || !Array.isArray(effectLog.entries)) {
    return undefined;
  }
  const index = axisIndex(expectation.axis);
  const resolvedValues = effectLog.entries
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.kind === "service" && entry.service === "character.move")
    .map((entry) => {
      const payload = isRecord(entry.payload) ? entry.payload : undefined;
      const result = isRecord(payload?.result) ? payload.result : undefined;
      return result?.entity === entityId ? readVec3(result.resolved) : undefined;
    })
    .filter((item): item is Vec3 => item !== undefined);
  const first = baseline ?? resolvedValues[0];
  if (first === undefined || resolvedValues.length === 0) {
    return undefined;
  }
  const sign = expectation.sign ?? 1;
  return Math.max(...resolvedValues.map((value) => (value[index] - first[index]) * sign));
}

export function minimumResolvedDistance(
  effectLog: unknown,
  effectLogSeries: unknown,
  entityId: string,
  target: Vec3,
  baseline: Vec3 | undefined,
  atStep: string | undefined,
): number | undefined {
  const logs = [
    ...(atStep === undefined ? [effectLog] : []),
    ...(Array.isArray(effectLogSeries)
      ? effectLogSeries
        .filter((item) => atStep === undefined || (isRecord(item) && item.label === atStep))
        .map((item) => isRecord(item) ? item.snapshot : undefined)
      : []),
  ];
  const positions = logs
    .flatMap((log) => isRecord(log) && Array.isArray(log.entries) ? log.entries : [])
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .filter((entry) => entry.kind === "service" && entry.service === "character.move")
    .map((entry) => {
      const payload = isRecord(entry.payload) ? entry.payload : undefined;
      const result = isRecord(payload?.result) ? payload.result : undefined;
      return result?.entity === entityId ? readVec3(result.resolved) : undefined;
    })
    .filter((item): item is Vec3 => item !== undefined);
  if (baseline !== undefined && atStep === undefined) positions.unshift(baseline);
  return positions.length === 0
    ? undefined
    : Math.min(...positions.map((position) => vectorDistance(position, target)));
}




