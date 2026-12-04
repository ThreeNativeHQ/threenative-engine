import type { IRunnerConsoleEntry, IStandalonePlaytestReport } from "./shared.js";

const DIFF_LIMIT = 5;
const DIFF_VALUE_CHARS = 120;

/** One failed check as a reader needs it: what was asked, what it started as, what it ended as. */
export interface IPlaytestAssertionDiff {
  actual?: unknown;
  atStep?: string;
  before?: unknown;
  expected?: unknown;
  id: string;
}

const clipValue = (value: unknown): unknown => {
  if (value === undefined) return undefined;
  const text = JSON.stringify(value);
  return text !== undefined && text.length > DIFF_VALUE_CHARS ? `${text.slice(0, DIFF_VALUE_CHARS)}...` : value;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Expected/before/actual for each failed assertion, read from the evaluator's own details. An
 * `atSteps` failure becomes one diff per failing labeled sample. At most five, each value clipped.
 */
export function assertionDiffs(report: IStandalonePlaytestReport): IPlaytestAssertionDiff[] {
  const diffs: IPlaytestAssertionDiff[] = [];
  for (const { details, id, pass } of report.assertionResults ?? []) {
    if (pass !== false) continue;
    const detail = isObject(details) ? details : {};
    const samples = Array.isArray(detail.samples) ? detail.samples.filter(isObject) : [];
    if (samples.length > 0 && samples.some((sample) => "pass" in sample)) {
      for (const sample of samples.filter((candidate) => candidate.pass === false)) {
        const expected = isObject(sample.expected) ? sample.expected : {};
        const { label, ...comparators } = expected;
        diffs.push(compact({ actual: sample.value, atStep: typeof label === "string" ? label : undefined, before: sample.before, expected: comparators, id }));
      }
      continue;
    }
    diffs.push(compact({
      actual: detail.actual ?? detail.after ?? detail.observed ?? detail.value,
      atStep: typeof detail.atStep === "string" ? detail.atStep : undefined,
      before: detail.before,
      expected: detail.expected,
      id,
    }));
  }
  return diffs.slice(0, DIFF_LIMIT);
}

function compact(diff: IPlaytestAssertionDiff): IPlaytestAssertionDiff {
  return Object.fromEntries(Object.entries(diff)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, key === "id" || key === "atStep" ? value : clipValue(value)])) as IPlaytestAssertionDiff;
}

export function formatScenarioSummary(report: IStandalonePlaytestReport): { scenarioSummary: Record<string, unknown> } {
  const failedAssertions = (report.assertionResults ?? [])
    .filter(({ pass }) => pass === false)
    .map(({ id }) => id);
  const codes = report.diagnostics.map(({ code }) => code);
  // The code alone made a reader guess. `TN_PLAYTEST_OPERATION_TIMEOUT` says an operation
  // exceeded its budget and not which one, and the full report, which does carry the message, is
  // exactly what a CI log truncates. Carry the messages of the failing diagnostics on this line.
  const reasons = report.diagnostics
    .filter(({ severity }) => severity === "error")
    .map(({ message }) => message);
  return {
    scenarioSummary: {
      diagnostics: codes,
      failed: failedAssertions,
      ...(reasons.length === 0 ? {} : { reasons }),
      // A fixed-step scenario should reach the same tick on any machine, so a run that disagrees
      // with a developer's says the loop did not step the same way: a harness or engine property.
      ...(failedAssertions.length === 0 ? {} : { diffs: assertionDiffs(report) }),
      firstTick: report.before?.tick,
      frames: report.frames,
      lastTick: report.after?.tick,
      pass: report.pass,
      scenario: report.scenario,
      ...(report.timings === undefined ? {} : { totalMs: report.timings.totalMs }),
    },
  };
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}...` : text);

/**
 * One scenario as a few hundred bytes: what an agent reads from a multi-megabyte report. The object
 * is built field by field, never spread from `formatScenarioSummary`, whose `diagnostics`,
 * `reasons` and `failed` lists are unbounded. Every list and string here is capped.
 */
export function formatCompactReport(report: IStandalonePlaytestReport): Record<string, unknown> {
  const failedResults = (report.assertionResults ?? []).filter(({ pass }) => pass === false);
  const failedDetails = failedResults
    .slice(0, 5)
    .map(({ details, id }) => ({ id: clip(id, 60), ...(details === undefined ? {} : { details: clip(JSON.stringify(details), 160) }) }));
  const seen = new Map<string, { code: string; count: number; message: string; severity: string }>();
  for (const { code, message, severity } of report.diagnostics) {
    const key = `${code}\u0000${message}`;
    const entry = seen.get(key);
    if (entry === undefined) seen.set(key, { code: clip(code, 60), count: 1, message: clip(message, 150), severity });
    else entry.count += 1;
  }
  const resources = Object.entries(report.observations?.resources ?? {}).slice(-6)
    .map(([name, { after }]) => [name, clip(JSON.stringify(after) ?? "undefined", 80)]);
  return {
    artifactDirectory: report.artifactDirectory,
    diagnosticDetails: [...seen.values()].slice(0, 5),
    ...(failedResults.length === 0 ? {} : { diffs: assertionDiffs(report).slice(0, 3) }),
    ...(seen.size > 5 ? { diagnosticKinds: seen.size } : {}),
    failed: failedDetails.map(({ id }) => id),
    ...(failedResults.length > 5 ? { failedTotal: failedResults.length } : {}),
    failedDetails,
    finalState: { after: report.after, resources: Object.fromEntries(resources) },
    firstTick: report.before?.tick,
    frames: report.frames,
    lastTick: report.after?.tick,
    movementDelta: report.movementDelta,
    pass: report.pass,
    scenario: report.scenario,
    ...(report.timings === undefined ? {} : { timings: report.timings }),
  };
}

export const SUMMARY_BYTE_BUDGET = 4096;

/** Failures whose first question is "is the machine or the scene broken", not "is the game wrong". */
const DOCTOR_TRIGGER = /^(TN_PLAYTEST_PAGE_CRASHED|TN_CAPTURE_BLANK|TN_PLAYTEST_MOVEMENT_ASSERTION_FAILED|TN_PLAYTEST_OBSERVATION_UNAVAILABLE|TN_PLAYTEST_[A-Z_]*UNOBSERVED)$/u;

export interface IPlaytestFailureDoctor {
  /** Machine checks that did not pass (`doctor --text` runs them all). */
  machine: Array<{ detail: string; fix?: string; name: string; status: string }>;
  scene: {
    adapter?: Record<string, string>;
    frames: number;
    lastTick?: number;
    movementDelta?: unknown;
    rendererKind?: string;
    startup?: unknown;
  };
  trigger: string[];
}

/**
 * A compact scene-health readout for a crash, blank capture, unobserved channel or a subject that
 * never moved, built from what the run itself recorded plus the machine checks, so it still answers
 * when the page is gone. `undefined` for any other failure.
 */
export function failureDoctor(
  report: IStandalonePlaytestReport,
  machineChecks: readonly { detail: string; fix?: string; name: string; status: string }[],
): IPlaytestFailureDoctor | undefined {
  const trigger = [...new Set(report.diagnostics.map(({ code }) => code).filter((code) => DOCTOR_TRIGGER.test(code)))];
  if (report.pass || trigger.length === 0) return undefined;
  return {
    machine: machineChecks.filter(({ status }) => status !== "ok").map(({ detail, fix, name, status }) => ({ detail, ...(fix === undefined ? {} : { fix }), name, status })),
    scene: {
      ...(report.capture?.adapter === undefined ? {} : { adapter: report.capture.adapter }),
      frames: report.frames,
      ...(report.after?.tick === undefined ? {} : { lastTick: report.after.tick }),
      ...(report.movementDelta === undefined ? {} : { movementDelta: report.movementDelta }),
      ...(report.capture?.rendererKind === undefined ? {} : { rendererKind: report.capture.rendererKind }),
      ...(report.startup === undefined ? {} : { startup: { phase: report.startup.phase, progress: report.startup.progress, rule: report.startup.rule } }),
    },
    trigger,
  };
}

/** The default report's ceiling; the complete report still goes to `report.full.json`. */
export const REPORT_BYTE_BUDGET = 64 * 1024;
const TELEMETRY_MARKER = /^\s*(?:\[[^\]]*\]\s*)?(TN_[A-Z0-9_]+)/u;
/** Assertion families that read observation series after the run; their reports keep them inline. */
const SERIES_ASSERTIONS = /^(performance|parity|pipelineCensus|engineCost)\./u;
/** Observations a summary reads; never dropped for size. */
const KEPT_OBSERVATIONS = new Set(["console", "resources"]);

/**
 * Repeated `TN_` telemetry lines become one entry each (the last, with `repeat`), in place: a
 * race logged 125 `TN_AUTO_EXPOSURE` lines. Errors are never collapsed.
 */
export function collapseTelemetryConsole(entries: readonly IRunnerConsoleEntry[]): Array<IRunnerConsoleEntry & { repeat?: number }> {
  const counts = new Map<string, number>();
  const last = new Map<string, number>();
  entries.forEach((entry, index) => {
    const marker = entry.type === "error" ? undefined : TELEMETRY_MARKER.exec(entry.text)?.[1];
    if (marker === undefined) return;
    const key = `${entry.type}\u0000${marker}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    last.set(key, index);
  });
  const collapsed: Array<IRunnerConsoleEntry & { repeat?: number }> = [];
  entries.forEach((entry, index) => {
    const marker = entry.type === "error" ? undefined : TELEMETRY_MARKER.exec(entry.text)?.[1];
    const key = marker === undefined ? undefined : `${entry.type}\u0000${marker}`;
    if (key === undefined) collapsed.push(entry);
    else if (last.get(key) === index) collapsed.push(counts.get(key)! > 1 ? { ...entry, repeat: counts.get(key)! } : entry);
  });
  return collapsed;
}

/**
 * The default report: repeated telemetry console lines collapsed, then, while it is over
 * `REPORT_BYTE_BUDGET`, the largest observation series replaced by its size. Assertion results and
 * diagnostics are never touched. `full` is the untouched report when anything changed, for the
 * caller to write beside the artifacts; a scenario asserting on series keeps them inline.
 */
export function slimReport(report: IStandalonePlaytestReport): { full?: IStandalonePlaytestReport; report: IStandalonePlaytestReport } {
  const source = report.observations;
  if (source === undefined) return { report };
  const consoleEntries = Array.isArray(source.console) ? source.console as IRunnerConsoleEntry[] : undefined;
  const console = consoleEntries === undefined ? undefined : collapseTelemetryConsole(consoleEntries);
  // The loop below drops whole series from this copy, so it is read and written by key.
  const slimmed: NonNullable<IStandalonePlaytestReport["observations"]> = { ...source, ...(console === undefined ? {} : { console }) };
  const omitted: Record<string, number> = {};
  const keepSeries = (report.assertionResults ?? []).some(({ id }) => SERIES_ASSERTIONS.test(id));
  // Measured as the CLI writes it (two-space indent), so the file on disk is what stays in budget.
  const size = (): number => Buffer.byteLength(JSON.stringify({ ...report, observations: slimmed }, null, 2));
  while (!keepSeries && size() > REPORT_BYTE_BUDGET) {
    const largest = Object.keys(slimmed)
      .filter((key) => !KEPT_OBSERVATIONS.has(key) && omitted[key] === undefined)
      .map((key) => [key, bytes(Reflect.get(slimmed, key))] as const)
      .sort((a, b) => b[1] - a[1])[0];
    if (largest === undefined || largest[1] < 64) break;
    omitted[largest[0]] = largest[1];
    Reflect.deleteProperty(slimmed, largest[0]);
  }
  if (console?.length === consoleEntries?.length && Object.keys(omitted).length === 0) return { report };
  return {
    full: report,
    report: {
      ...report,
      observations: slimmed,
      ...(Object.keys(omitted).length === 0 ? {} : { omittedObservations: omitted }),
    } as IStandalonePlaytestReport,
  };
}

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value)) + 1;

/**
 * The `--summary` stdout for any number of scenarios, under `SUMMARY_BYTE_BUDGET` bytes in total.
 * Failing scenarios come first. One that does not fit whole shrinks to its id and failed ids; any
 * scenario that still does not fit becomes part of a count, with a pointer to `--out`.
 */
export function formatCompactSummary(reports: readonly IStandalonePlaytestReport[], outPath?: string): Record<string, unknown> {
  const head = { pass: reports.every(({ pass }) => pass), ...(outPath === undefined ? {} : { out: outPath }) };
  const ordered = [...reports].sort((a, b) => Number(a.pass) - Number(b.pass));
  const scenarios: Record<string, unknown>[] = [];
  let omitted = 0;
  // Room for the closing `omitted` note, so it can never push the line over the budget.
  const reserve = 120;
  const room = (extra: Record<string, unknown>): number => SUMMARY_BYTE_BUDGET - reserve - bytes({ ...head, scenarios: [...scenarios, extra] });
  for (const report of ordered) {
    const minimal = {
      failed: (report.assertionResults ?? []).filter(({ pass }) => pass === false).slice(0, 5).map(({ id }) => clip(id, 60)),
      pass: report.pass,
      scenario: report.scenario,
    };
    const fit = [formatCompactReport(report), minimal].find((candidate) => room(candidate) >= 0);
    if (fit === undefined) omitted += 1;
    else scenarios.push(fit);
  }
  return {
    ...head,
    scenarios,
    ...(omitted === 0 ? {} : { omitted, note: `${omitted} more scenario(s) not shown; read --out for the full report` }),
  };
}
