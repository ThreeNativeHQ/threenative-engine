#!/usr/bin/env node
// The stress lab loop's measure step.
//
//   pnpm stress:loop record <report.json> --label "<text>" [--decision baseline|keep|reject|measure] [--engine <arm>] [--variant <url flags>] [--notes "<text>"]
//     a keep also needs --holdout "<game or kit>: <metric> <before> -> <after>": the lab finds a lever, a real game decides it
//   pnpm stress:loop fair <engine=url>... [--tag <name>] [--passes vsync,uncapped]   # PRD-770: one fair window, then record
//   pnpm stress:loop show
//   pnpm dashboard   # the Stress lab tab renders docs/stress-loop/ledger.json on each load
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { esc, meetsGoal, progressToward, readLedger, writeAtomic } from "./ci-speed-loop.mjs";
import { laneOf, loadOf, renderDashboard, verdictOf, verdictStrip } from "./stress-dashboard.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = process.env.TN_STRESS_LEDGER ?? resolve(ROOT, "docs/stress-loop/ledger.json");
const DECISIONS = ["baseline", "keep", "reject", "measure"];
/** The arms of the engine comparison: the same scene, the same report schema. */
export const ENGINES = [
  { key: "threenative-wasm", short: "ThreeNative (Wasm)" },
  { key: "threenative-threejs", short: "ThreeNative (three.js engine)" },
  { key: "three-vanilla", short: "Vanilla three.js" },
  { key: "unreal", short: "Unreal 5.8.3" },
  { key: "godot", short: "Godot 4.7" },
  { key: "threenative-native-scriptw", short: "ThreeNative Native (ScriptW)" },
  { key: "threenative-native-v8", short: "ThreeNative Native (V8)" },
];
const PENDING =
  "pending: no stress-lab iterations yet. Run the stress-lab sandbox scene, then `pnpm stress:loop record <report.json> --label ...`";

export { readLedger };

/**
 * Writes the ledger in the shape biome's formatter keeps (short arrays on one line), so the pre-push lint stays green.
 * `--stdin-file-path` names the real ledger path for the config and ignore rules, and works for any output path.
 */
export function writeLedger(path, ledger) {
  const formatted = execFileSync(
    resolve(ROOT, "node_modules/.bin/biome"),
    ["format", "--stdin-file-path=docs/stress-loop/ledger.json"],
    { cwd: ROOT, encoding: "utf8", input: JSON.stringify(ledger, null, 2) },
  );
  writeAtomic(path, formatted.endsWith("\n") ? formatted : `${formatted}\n`);
}

/** Fixed stress-lab KPI targets. `better` says which side of the goal is a win. */
/** Owner bar (2026-10-29): as smooth as Unreal, read as 120 fps stable: every frame under 8.33 ms. */
export const GOALS = [
  {
    key: "fps",
    short: "FPS",
    label: "Frames per second (median of the measured windows)",
    unit: "fps",
    goal: 120,
    better: "higher",
  },
  {
    key: "frameP95Ms",
    short: "CPU frame p95",
    label: "Frame callback p95 (CPU cost of one frame)",
    unit: "ms",
    goal: 8.33,
    better: "lower",
  },
  {
    key: "gpuP95Ms",
    short: "GPU p95",
    label: "GPU p95 (timestamp queries)",
    unit: "ms",
    goal: 8.33,
    better: "lower",
  },
  {
    key: "presentedP95Ms",
    short: "Presented p95",
    label: "Presented frame p95 (needs a 120 Hz display)",
    unit: "ms",
    goal: 8.33,
    better: "lower",
  },
  {
    key: "renderP50Ms",
    short: "JS render p50",
    label: "JS render phase p50",
    unit: "ms",
    goal: 4,
    better: "lower",
  },
  {
    key: "mainDraws",
    short: "Main draws",
    label: "Main-pass draws",
    unit: "draws",
    goal: 400,
    better: "lower",
  },
  {
    key: "hitchesPerMin",
    short: "Hitches / min",
    label: "Hitches / min",
    unit: "/min",
    goal: 0,
    better: "lower",
  },
];

function fail(field, expected, value) {
  throw new Error(`${field} ${expected}, got ${JSON.stringify(value)}`);
}

function count(value, field, { min = 0, max = Number.POSITIVE_INFINITY } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    fail(field, `must be a number in [${min}, ${max}]`, value);
  return value;
}

function text(value, field) {
  if (typeof value !== "string" || value === "") fail(field, "must be a non-empty string", value);
  return value;
}

function strings(value, field) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item === ""))
    throw new Error(`${field} must be a list of non-empty strings`);
  return value;
}

function metric(metrics, key, nullable = false) {
  const value = metrics[key];
  if (value === undefined)
    fail(`metrics.${key}`, "is missing (never default a missing metric to 0)", value);
  if (value === null && nullable) return null;
  return count(value, `metrics.${key}`);
}

/**
 * One stress-lab report, validated fail-closed. Throws on any missing or invalid field.
 * `counted: false` is for an engine that cannot count its own draws and triangles (Unreal): those two may be null.
 */
export function measureReport(report, { counted = true } = {}) {
  if (report === null || typeof report !== "object" || Array.isArray(report))
    throw new Error("report must be a JSON object");
  if (report.schema !== "stress-lab-report/1")
    fail("schema", 'must be "stress-lab-report/1"', report.schema);
  const metrics = report.metrics;
  if (metrics === null || typeof metrics !== "object" || Array.isArray(metrics))
    throw new Error("metrics must be an object");
  const counts = report.counts;
  if (counts === null || typeof counts !== "object" || Array.isArray(counts))
    throw new Error("counts must be an object");
  return {
    commit: text(report.commit, "commit"),
    preset: text(report.preset, "preset"),
    layers: strings(report.layers, "layers"),
    adapter: text(report.adapter, "adapter"),
    viewport: text(report.viewport, "viewport"),
    seconds: count(report.seconds, "seconds", { min: Number.MIN_VALUE }),
    windows: count(report.windows, "windows", { min: 1 }),
    metrics: {
      presentedP50Ms: metric(metrics, "presentedP50Ms"),
      presentedP95Ms: metric(metrics, "presentedP95Ms"),
      // Uncapped fair runs only: the rAF timestamp p95 that `presentedP95Ms` replaced (stress-fair.mjs).
      rafStampP95Ms: metric(
        { rafStampP95Ms: metrics.rafStampP95Ms ?? null },
        "rafStampP95Ms",
        true,
      ),
      // The tail: p99 of the frame intervals (uncapped fair runs), and the worst window's CPU p95 (the report pools
      // windows by median, which hides one bad window). Null on a row from before 2026-11-10 or an arm without them.
      presentedP99Ms: metric(
        { presentedP99Ms: metrics.presentedP99Ms ?? null },
        "presentedP99Ms",
        true,
      ),
      frameP99Ms: metric({ frameP99Ms: metrics.frameP99Ms ?? null }, "frameP99Ms", true),
      frameWorstP95Ms: metric(
        { frameWorstP95Ms: metrics.frameWorstP95Ms ?? null },
        "frameWorstP95Ms",
        true,
      ),
      // Loop frames the engine declined to draw, in percent. The lab's `fps` leaves them out since 2026-11-10; a
      // GPU-bound host (Iris Xe) declined enough of them to hide every Wasm stage behind a zero median.
      renderSkipPct: metric(
        { renderSkipPct: metrics.renderSkipPct ?? null },
        "renderSkipPct",
        true,
      ),
      fps: metric(metrics, "fps"),
      gpuP50Ms: metric(metrics, "gpuP50Ms", true),
      gpuP95Ms: metric(metrics, "gpuP95Ms", true),
      // The GPU frame by pass (main scene, every shadow pass, the rest): which pass owns a GPU-bound frame.
      gpuMainMs: metric({ gpuMainMs: metrics.gpuMainMs ?? null }, "gpuMainMs", true),
      gpuShadowMs: metric({ gpuShadowMs: metrics.gpuShadowMs ?? null }, "gpuShadowMs", true),
      gpuOtherMs: metric({ gpuOtherMs: metrics.gpuOtherMs ?? null }, "gpuOtherMs", true),
      renderP50Ms: metric(metrics, "renderP50Ms"),
      updateP50Ms: metric(metrics, "updateP50Ms"),
      substepsP50: metric({ substepsP50: metrics.substepsP50 ?? null }, "substepsP50", true),
      substepsMean: metric({ substepsMean: metrics.substepsMean ?? null }, "substepsMean", true),
      frameP50Ms: metric(metrics, "frameP50Ms"),
      frameP95Ms: metric(metrics, "frameP95Ms"),
      mainDraws: metric(metrics, "mainDraws", !counted),
      shadowDraws: metric(metrics, "shadowDraws", true),
      mainTrianglesM: metric(metrics, "mainTrianglesM", !counted),
      // Absent on an arm that cannot split the shadow pass out; vanilla reports it under `extra`.
      shadowTrianglesM: metric(
        { shadowTrianglesM: metrics.shadowTrianglesM ?? report.extra?.shadowTrianglesM ?? null },
        "shadowTrianglesM",
        true,
      ),
      hitchesPerMin: metric(metrics, "hitchesPerMin"),
      longTasks: metric(metrics, "longTasks", true),
      loadMs: metric(metrics, "loadMs", true),
      bridgeCrossingsP50: metric(metrics, "bridgeCrossingsP50", true),
      hostCallsP50: metric(metrics, "hostCallsP50", true),
      gpuUploadKbP50: metric(metrics, "gpuUploadKbP50", true),
      jsAllocKbP50: metric(metrics, "jsAllocKbP50", true),
    },
    counts,
  };
}

/** Append one measured row. Returns a new ledger; the input is not changed. */
export function appendRow(
  ledger,
  row,
  {
    label,
    notes = "",
    decision,
    engine = ENGINES[0].key,
    variant = "stress",
    at = new Date(),
    extra = {},
    holdout,
  } = {},
) {
  if (typeof label !== "string" || label === "") throw new Error("record needs --label");
  const chosen = decision ?? (ledger.iterations.length === 0 ? "baseline" : "measure");
  if (!DECISIONS.includes(chosen))
    throw new Error(`decision must be one of ${DECISIONS.join(", ")}`);
  // The lab finds a lever; a game decides it (owner, 2026-09-27: "we're not benchmaxxing; our fixes must reflect reality").
  if (chosen === "keep" && (typeof holdout !== "string" || holdout.trim() === ""))
    throw new Error(
      'a keep needs --holdout "<game or kit>: <metric> <before> -> <after>" measured outside the stress lab; record --decision measure until a real game shows the gain, or states "no effect"',
    );
  if (!ENGINES.some((item) => item.key === engine))
    throw new Error(`engine must be one of ${ENGINES.map((item) => item.key).join(", ")}`);
  if (typeof variant !== "string" || variant === "")
    throw new Error("variant must be a non-empty string");
  const id = ledger.iterations.reduce((top, item) => Math.max(top, item.id), 0) + 1;
  const next = {
    id,
    at: at.toISOString(),
    commit: row.commit,
    label,
    decision: chosen,
    engine,
    variant,
    notes,
    preset: row.preset,
    layers: row.layers,
    adapter: row.adapter,
    viewport: row.viewport,
    seconds: row.seconds,
    windows: row.windows,
    metrics: row.metrics,
    counts: row.counts,
    ...(chosen === "keep" ? { holdout: holdout.trim() } : {}),
    ...extra,
  };
  return { ...ledger, iterations: [...ledger.iterations, next] };
}

/**
 * PRD-770: a run whose 1-minute host load rose above this is void; the fair window starts only below QUIET_LOAD. The
 * stress page alone adds about 6 on this 24-thread host. Owner, 2026-11-01: raise the tolerance so the loop runs.
 * These limits are not calibrated yet: a loaded row carries its load peak, and ABBA order cancels only slow drift.
 */
export const LOAD_VOID = 18;
/** Two rows compare only when their main and shadow triangles are this close (owner, 2026-10-30: apples to apples). */
const TRIANGLE_TOLERANCE = 0.02;
export const QUIET_LOAD = 12;

/** `plain` is one ordinary sun map (vanilla three.js, or `?plainShadow`); `virtual` is ThreeNative's virtual shadow maps. */
export const shadowModeOf = (engine, variant) =>
  engine === "three-vanilla" || variant.split("&").includes("plainShadow") ? "plain" : "virtual";

/**
 * A fair-window run, checked fail-closed before it becomes a row (PRD-770 Phase 1 and 2): the engine build identity
 * (a 12-hex sha256 of the served Wasm, or of the served scripts for a JS arm, plus the package commit), a real adapter
 * and a host that stayed quiet. A bare report has none of these, so it is refused.
 * Returns the report with the adapter filled in, and the fields a row keeps beside it.
 */
export function checkedRun(raw, engine) {
  if (raw === null || typeof raw !== "object" || raw.report === undefined)
    throw new Error(
      "record needs a fair-window run (report, build, load): run `pnpm stress:loop fair`, a bare report has no build identity",
    );
  const { build, load, report } = raw;
  if (!/^[0-9a-f]{12}$/u.test(build?.sha256 ?? ""))
    fail(
      "build.sha256",
      "must be a 12-hex sha256 prefix of the served engine bundle",
      build?.sha256,
    );
  text(build.commit, "build.commit");
  if (engine === "threenative-wasm" && build.kind !== "wasm")
    fail(
      "build.kind",
      'must be "wasm": the Wasm arm loaded no .wasm, so it ran another engine',
      build.kind,
    );
  if (
    engine === "threenative-native-scriptw" &&
    !["native-scriptw", "scriptw"].includes(build.kind)
  )
    fail("build.kind", 'must be "native-scriptw" or "scriptw" for Native (ScriptW)', build.kind);
  if (engine === "threenative-native-v8" && !["native-v8", "native"].includes(build.kind))
    fail("build.kind", 'must be "native-v8" or "native" for Native (V8)', build.kind);
  const named = (adapter) => typeof adapter === "string" && /[a-z0-9]/iu.test(adapter);
  const adapter = named(report.adapter) ? report.adapter : raw.adapterInfo;
  if (!named(adapter))
    fail(
      "adapter",
      "must name the GPU (the report and the browser both gave none)",
      report.adapter,
    );
  if (!Array.isArray(load) || load.length === 0 || load.some((value) => !Number.isFinite(value)))
    fail("load", "must list the 1-minute load samples of the run", load);
  const peak = Math.max(...load);
  if (peak > LOAD_VOID) throw new Error(`run void: host load ${peak} rose above ${LOAD_VOID}`);
  return {
    report: { ...report, adapter },
    extra: {
      build,
      load: { peak, samples: load.length },
      dpr: raw.dpr ?? null,
      pass: raw.pass ?? "vsync",
    },
  };
}

/** Engine-boundary costs, tracked per row without a goal until a measured floor sets one. */
export const TRACKED = [
  { key: "substepsP50", short: "Simulation ticks p50", unit: "/frame" },
  { key: "substepsMean", short: "Simulation ticks mean", unit: "/frame" },
  { key: "presentedP99Ms", short: "Presented p99 (stutter)", unit: "ms" },
  { key: "frameWorstP95Ms", short: "CPU p95, worst window", unit: "ms" },
  { key: "renderSkipPct", short: "Frames not drawn", unit: "%" },
  { key: "bridgeCrossingsP50", short: "JS↔Wasm crossings", unit: "/frame" },
  { key: "hostCallsP50", short: "Host (ABI) calls", unit: "/frame" },
  { key: "gpuUploadKbP50", short: "GPU upload", unit: "KB/frame" },
  { key: "jsAllocKbP50", short: "JS alloc", unit: "KB/frame" },
];

/** The report's other metrics: shown in the history and the engine comparison, no goal. */
const MORE = [
  { key: "gpuP50Ms", short: "GPU p50", unit: "ms" },
  { key: "gpuMainMs", short: "GPU main pass", unit: "ms" },
  { key: "gpuShadowMs", short: "GPU shadow passes", unit: "ms" },
  { key: "gpuOtherMs", short: "GPU post and other", unit: "ms" },
  { key: "presentedP50Ms", short: "Presented p50", unit: "ms" },
  { key: "frameP50Ms", short: "CPU frame p50", unit: "ms" },
  { key: "updateP50Ms", short: "Update p50", unit: "ms" },
  { key: "shadowDraws", short: "Shadow draws", unit: "draws" },
  { key: "mainTrianglesM", short: "Triangles", unit: "M", workload: true },
  { key: "shadowTrianglesM", short: "Shadow triangles", unit: "M", workload: true },
  { key: "longTasks", short: "Long tasks", unit: "" },
  { key: "loadMs", short: "Load", unit: "ms" },
];
const ALL = [...GOALS, ...MORE, ...TRACKED];
const engineOf = (row) => row.engine ?? ENGINES[0].key;
/** The URL flags beyond `?stress` (for example `plainShadow`); the comparison reads only plain `stress` rows. */
const variantOf = (row) => row.variant ?? "stress";
/** The variant without its `arm=` tag: `plainShadow&arm=stack` is a `plainShadow` row of the `stack` arm. */
const sceneOf = (row) =>
  variantOf(row)
    .split("&")
    .filter((flag) => !flag.startsWith("arm="))
    .join("&") || "stress";

const fmt = (value, unit = "") =>
  value === null || value === undefined
    ? "n/a"
    : `${value}${unit === "%" ? "%" : ` ${unit}`}`.trim();

const delta = (baseline, current, unit) =>
  typeof baseline !== "number" || typeof current !== "number"
    ? "n/a"
    : `${current - baseline >= 0 ? "+" : ""}${Math.round((current - baseline) * 10) / 10} ${unit}`.trim();

const BASIS_NOTE =
  "count basis differs (Wasm counts main + shadow passes, web_host.cpp:787-790) or the scene differs";

/** A counter that reads near zero while the arm renders frames. The comparison flags it and never ranks it. */
const brokenCounter = (item, value, fps) =>
  fps > 0 &&
  ((item.key === "mainTrianglesM" && value === 0) || (item.key === "mainDraws" && value <= 1));

/** The raw difference against the Wasm cell in words: "11× lower", "30% higher", "3 /min higher" or "same". */
function differsBy(item, value, base) {
  if (value === base) return "same";
  const word = value > base ? "higher" : "lower";
  if (value === 0 || base === 0)
    return `${fmt(Math.round(Math.abs(value - base) * 100) / 100, item.unit)} ${word}`;
  const factor = Math.max(value / base, base / value);
  if (factor >= 2) return `${factor < 9.95 ? factor.toFixed(1) : Math.round(factor)}× ${word}`;
  const percent = Math.round(Math.abs(value / base - 1) * 100);
  return percent === 0 ? "same" : `${percent}% ${word}`;
}

/**
 * One comparison row, one cell per engine arm (the Wasm arm comes first and is the delta base).
 * The best cell gets ✅ and the worst ❌, among the ranked cells: FPS wins high, every other row wins low.
 * A workload row (Triangles) ranks nothing. A broken counter gets ⚠️ and is never ranked.
 */
function comparisonRow(item, arms) {
  const higherWins = item.better === "higher";
  const cells = arms.map((arm) => {
    const value = arm.row?.metrics[item.key];
    const fps = arm.row?.metrics.fps;
    return {
      arm,
      value,
      fps,
      broken: typeof value === "number" && brokenCounter(item, value, fps),
    };
  });
  /** A mismatched arm (other counts or shadow mode) is shown with ⚠️ and never ranked or compared. */
  const unfair = (cell) => cell.arm.mismatch !== undefined;
  const ranked = item.workload
    ? []
    : cells
        .filter((cell) => typeof cell.value === "number" && !cell.broken && !unfair(cell))
        .map((cell) => cell.value);
  const best = higherWins ? Math.max(...ranked) : Math.min(...ranked);
  const worst = higherWins ? Math.min(...ranked) : Math.max(...ranked);
  const marked = ranked.length >= 2 && differsBy(item, worst, best) !== "same";
  const base = typeof cells[0].value === "number" && !cells[0].broken ? cells[0].value : undefined;
  /** Class, symbol and tooltip of one numeric cell. */
  const flagOf = (cell, index) => {
    if (cell.broken)
      return [
        " warn",
        "⚠️ ",
        `counter broken: the arm renders ${cell.fps} fps but reports ${fmt(cell.value, item.unit)}. Not ranked.`,
      ];
    if (unfair(cell)) return [" warn", "⚠️ ", `not comparable: ${cell.arm.mismatch}. Not ranked.`];
    if (marked && cell.value === best) return [" best", "✅ ", ""];
    if (marked && cell.value === worst) return [" worst", "❌ ", ""];
    if (
      item.workload &&
      index > 0 &&
      base !== undefined &&
      Math.abs(cell.value - base) > 0.1 * base
    )
      return [" warn", "⚠️ ", BASIS_NOTE];
    return ["", "", ""];
  };
  /** The delta line under a numeric cell. Only the arms after the Wasm base get one. */
  const noteOf = (cell, index) => {
    if (index === 0 || base === undefined || cell.broken || unfair(cell)) return "";
    const words = differsBy(item, cell.value, base);
    const better = cell.value > base === higherWins;
    const verdict = words === "same" || item.workload ? "" : better ? "good" : "bad";
    return `<span class="d ${verdict}">${{ good: "▲ ", bad: "▼ ", "": "" }[verdict]}${esc(words)}</span>`;
  };
  const tds = cells.map((cell, index) => {
    if (cell.arm.row === undefined) return `<td class="n dim">pending</td>`;
    if (typeof cell.value !== "number") return `<td class="n dim">${esc(fmt(cell.value))}</td>`;
    const [cls, symbol, title] = flagOf(cell, index);
    const why = unfair(cell)
      ? `<span class="d">not comparable: ${esc(cell.arm.mismatch)}</span>`
      : "";
    return `<td class="n${cls}"${title === "" ? "" : ` title="${esc(title)}"`}>${symbol}${esc(fmt(cell.value, item.unit))}${noteOf(cell, index)}${why}</td>`;
  });
  return `<tr><td>${esc(item.short)}</td>${tds.join("")}</tr>`;
}

/** Why `row` is not a fair match for the Wasm anchor row, or undefined when counts and shadow mode agree. */
function mismatchOf(row, anchor) {
  if (JSON.stringify(row.counts) !== JSON.stringify(anchor.counts))
    return "the scene counts differ";
  if (row.shadow && anchor.shadow && row.shadow !== anchor.shadow)
    return `shadow mode ${row.shadow} against ${anchor.shadow}`;
  // Equal work, not equal draws: draws follow each engine's batching. Rows that lack a count are not judged.
  if (typeof row.metrics.mainTrianglesM !== "number") return "main triangles not measured";
  for (const [key, name] of [
    ["mainTrianglesM", "main"],
    ["shadowTrianglesM", "shadow"],
  ]) {
    const [mine, base] = [row.metrics[key], anchor.metrics[key]];
    if (typeof mine !== "number" || typeof base !== "number") continue;
    if (Math.abs(mine - base) > TRIANGLE_TOLERANCE * base)
      return `${name} triangles ${mine} M against ${base} M (more than ${TRIANGLE_TOLERANCE * 100}% apart)`;
  }
  return undefined;
}

/**
 * One column per engine, anchored on the latest Wasm row of `variant`. A later arm takes its own row of that variant,
 * or its plain `stress` row when that row has the anchor's shadow mode (vanilla three.js has one sun map).
 */
function comparisonArms(rows, variant) {
  // A column shows the latest kept arm of the scene, else its latest row that was not rejected.
  const latest = (engine, wanted) => {
    const of = rows.filter(
      (row) => engineOf(row) === engine && sceneOf(row) === wanted && row.decision !== "reject",
    );
    return of.findLast((row) => row.decision === "keep") ?? of.at(-1);
  };
  const anchor = latest(ENGINES[0].key, variant);
  return ENGINES.map((engine, index) => {
    const own = latest(engine.key, variant);
    const fallback = latest(engine.key, "stress");
    const row =
      own ??
      (fallback !== undefined && anchor !== undefined && fallback.shadow === anchor.shadow
        ? fallback
        : undefined);
    return {
      ...engine,
      row,
      mismatch:
        index === 0 || row === undefined || anchor === undefined
          ? undefined
          : mismatchOf(row, anchor),
    };
  });
}

function comparisonTable(arms) {
  return `<div class="scroll"><table class="cmp"><thead><tr><th>Metric</th>${arms
    .map(
      (arm) =>
        `<th class="n">${esc(arm.short)}<br><span class="dim">${arm.row === undefined ? "pending" : esc(`#${arm.row.id} · ${variantOf(arm.row) === "stress" ? "" : `${variantOf(arm.row)} · `}${arm.row.build?.sha256 ?? arm.row.commit} · ${arm.row.adapter}`)}</span></th>`,
    )
    .join(
      "",
    )}</tr></thead><tbody>${ALL.map((item) => comparisonRow(item, arms)).join("")}</tbody></table></div>`;
}

const labContext = {
  loadVoid: LOAD_VOID,
  shadowOf: (row) => row.shadow ?? shadowModeOf(engineOf(row), variantOf(row)),
};

/** The strip every dashboard tab shows on top: is ThreeNative winning? */
export const verdictHtml = (ledger) => verdictStrip(verdictOf(ledger.iterations, labContext));

export function renderHtml(ledger, now = new Date()) {
  const ctx = labContext;
  const rows = ledger.iterations;
  const baseline = rows[0];
  const latest = rows.at(-1);
  // The goal is ThreeNative's frame on the normal scene: another engine or a load ramp row must not read as the KPI.
  const anchor =
    laneOf(rows, ctx, "virtual", "uncapped").baseline ??
    rows.findLast(
      (row) =>
        engineOf(row) === ENGINES[0].key &&
        loadOf(row.variant) === 1 &&
        row.decision !== "reject" &&
        row.preset === baseline.preset,
    );
  const kpi = (item, goal) => {
    const base = baseline?.metrics[item.key];
    const current = anchor?.metrics[item.key];
    const met = goal && meetsGoal(item, current);
    const progress = goal ? progressToward(item, base, current) : null;
    return `<tr><td title="${esc(item.label ?? item.short)}">${esc(item.short)}</td><td class="n"><b>${esc(fmt(current, item.unit))}</b></td><td class="n dim">${goal ? `${item.better === "lower" ? "≤" : "≥"} ${esc(fmt(item.goal, item.unit))}` : "tracked"}</td><td class="n dim">${esc(fmt(base, item.unit))}</td><td class="n">${esc(delta(base, current, item.unit))}</td><td class="n dim">${progress === null ? "n/a" : `${Math.round(progress * 100)}%`}</td><td>${goal ? `<span class="chip${met ? " keep" : ""}">${met ? "met" : "open"}</span>` : ""}</td></tr>`;
  };
  const kpis = `<details open><summary>KPI against goal: ThreeNative, VSM, load 1, uncapped${anchor === undefined ? "" : ` (row #${anchor.id})`}, against row #1</summary><div class="scroll"><table class="t"><thead><tr><th>Metric</th><th class="n">Latest</th><th class="n">Goal</th><th class="n">Baseline</th><th class="n">Delta</th><th class="n">To goal</th><th></th></tr></thead><tbody>${GOALS.map((goal) => kpi(goal, true)).join("")}${TRACKED.map((item) => kpi(item, false)).join("")}</tbody></table></div></details>`;
  // PRD-770: with fair-window rows for ThreeNative's plain-shadow arm, the like-for-like table for vanilla three.js.
  const plainAnchor = rows.findLast(
    (row) =>
      engineOf(row) === ENGINES[0].key && sceneOf(row) === "plainShadow" && row.build !== undefined,
  );
  const plainComparison =
    plainAnchor === undefined
      ? ""
      : `<h3>Apples to apples: one plain sun map on every engine (<code>?stress&amp;plainShadow</code>)</h3>${comparisonTable(comparisonArms(rows, "plainShadow"))}`;
  const extendedEngines = [
    "threenative-native-v8",
    "threenative-native-scriptw",
    "threenative-wasm",
  ];
  const nativeExtendedComparison = rows.some(
    (row) =>
      sceneOf(row) === "systems&extended&uncapped" &&
      ["threenative-native-scriptw", "threenative-native-v8"].includes(engineOf(row)),
  )
    ? `<h3>StressLab Extended (<code>?stress&amp;systems&amp;extended&amp;uncapped</code>): Native ScriptW vs Native V8</h3>${comparisonTable(
        extendedEngines.map((key) => {
          const short = ENGINES.find((item) => item.key === key)?.short ?? key;
          const of = rows.filter(
            (row) =>
              engineOf(row) === key &&
              sceneOf(row) === "systems&extended&uncapped" &&
              row.decision !== "reject",
          );
          return { key, short, row: of.findLast((row) => row.decision === "keep") ?? of.at(-1) };
        }),
      )}`
    : "";
  const comparison = `<h2>Engine comparison (same scene, latest row per engine)</h2>
<p class="dim">Only arms with the same counts and shadow mode as ThreeNative (Wasm) are ranked; any other gets ⚠️ and is left out of best and worst. ✅ best and ❌ worst in the row. Under each other cell: ▲ better or ▼ worse than ThreeNative (Wasm). A higher FPS wins. For every other metric, lower wins. Triangles is a workload, so it has no best or worst. ⚠️ marks a count that looks wrong. Hover for the reason.</p>
${plainComparison}
<h3>Virtual shadow maps (<code>?stress</code>): ThreeNative only, vanilla three.js has no equivalent</h3>
${comparisonTable(comparisonArms(rows, "stress"))}
${nativeExtendedComparison}`;
  const header =
    latest === undefined
      ? PENDING
      : `Latest iteration #${latest.id} of ${rows.length}: ${engineOf(latest)} ${latest.preset} on ${latest.adapter} at ${latest.viewport}.`;
  return renderDashboard(ledger, now, ctx, { header, overview: kpis, goals: GOALS, comparison });
}

function readReport(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new Error(`report ${file} is missing`);
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`report ${file} is not JSON: ${error.message}`);
  }
}

/** Append a fair-window run as a row. Refuses a run without build identity, a named adapter or a quiet host. */
export function recordRun(
  ledger,
  raw,
  { engine = ENGINES[0].key, variant = "stress", ...options } = {},
) {
  const { report, extra } = checkedRun(raw, engine);
  const pass = raw.pass ?? (variant.split("&").includes("uncapped") ? "uncapped" : "vsync");
  return appendRow(ledger, measureReport(report, { counted: engine !== "unreal" }), {
    ...options,
    engine,
    variant,
    extra: { ...extra, pass, shadow: shadowModeOf(engine, variant) },
  });
}

async function main(argv) {
  const [command, file] = argv;
  const get = (flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
  const ledger = readLedger(LEDGER);
  if (command === "record" && file !== undefined) {
    const next = recordRun(ledger, readReport(resolve(file)), {
      label: get("--label"),
      notes: get("--notes") ?? "",
      decision: get("--decision"),
      holdout: get("--holdout"),
      engine: get("--engine"),
      variant: get("--variant"),
    });
    writeLedger(LEDGER, next);
    return console.log(`stress-loop row #${next.iterations.at(-1).id} recorded in ${LEDGER}`);
  }
  if (command === "fair") {
    const { runFair } = await import("./stress-fair.mjs");
    return runFair(argv.slice(1), { ledgerPath: LEDGER });
  }
  if (command === "show") {
    if (ledger.iterations.length === 0) return console.log(PENDING);
    console.table(
      ledger.iterations.map((row) => ({
        id: row.id,
        date: row.at.slice(0, 10),
        commit: row.commit,
        label: row.label,
        decision: row.decision,
        preset: row.preset,
        adapter: row.adapter,
        ...Object.fromEntries(GOALS.map((goal) => [goal.short, row.metrics[goal.key]])),
        gpuP50Ms: row.metrics.gpuP50Ms,
        fps: row.metrics.fps,
      })),
    );
    return;
  }
  console.error(
    "usage: stress-loop.mjs record <fair-run.json> --label <text> [--decision baseline|keep|reject|measure] [--holdout '<game>: <metric> <before> -> <after>' (a keep needs it)] [--engine threenative-wasm|threenative-threejs|three-vanilla|unreal] [--variant <url flags>] [--notes <text>] | fair <engine=url>... | show",
  );
  process.exit(2);
}

// Not awaited at the top level: `fair` imports stress-fair.mjs, which imports this module back.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
