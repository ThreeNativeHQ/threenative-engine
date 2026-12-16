import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { parsePerformanceMarkers } from "../packages/playtest/src/runner/perf.js";
import { percentile } from "./engine-load-test/report.js";

export function readLedger(file) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  if (
    data.schemaVersion !== 1 ||
    !Array.isArray(data.runs) ||
    !Number.isFinite(Date.parse(data.updated)) ||
    !["pending", "running", "blocked", "complete"].includes(data.status)
  )
    throw Error("Invalid Strata record");
  for (const { decision, p50, p95 } of data.runs) {
    if (
      !["baseline", "keep", "reject", "provisional", "inconclusive", "invalid"].includes(decision)
    )
      throw Error("Unknown verdict");
    if (decision === "invalid" && p50 === undefined && p95 === undefined) continue;
    if (!Number.isFinite(p50) || !Number.isFinite(p95) || p50 <= 0 || p95 < p50)
      throw Error("Invalid render percentiles");
  }
  return { ...data, probes: webProbes(join(dirname(file), "raw")) };
}

// Count only individually resolved GPU samples. A percentile of window percentiles is not a frame percentile.
function webProbes(root) {
  const probes = [];
  if (!existsSync(root)) return probes;
  for (const dir of readdirSync(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const file = join(root, dir.name, "report.full.json");
    if (!existsSync(file)) continue;
    const r = JSON.parse(readFileSync(file, "utf8"));
    if (r.target !== "web" || r.clock !== "wall-clock" || r.scenario !== "strata-terrain-loop")
      continue;
    const { adapter, rendererKind, viewport } = r.capture;
    if (
      rendererKind !== "webgpu" ||
      adapter.vendor !== "nvidia" ||
      adapter.architecture !== "turing" ||
      viewport.width !== 1280 ||
      viewport.height !== 720
    )
      continue;
    const tick = (label) => r.observations.signalSeries.find((s) => s.label === label)?.tick;
    const start = tick("reveal-plus-3s");
    const end = tick("walk");
    const { budgets } = parsePerformanceMarkers(
      r.observations.console.map((c) => c.text).join("\n"),
    );
    const windows = budgets.filter(
      (w) =>
        w.counters?.simulationTick > start &&
        w.counters.simulationTick <= end &&
        w.surface?.compiling === false &&
        w.gpu?.samples === 1 &&
        Number.isFinite(w.gpu.p50) &&
        w.gpu.p50 > 0,
    );
    const samples = windows.map((w) => w.gpu.p50);
    const main = windows.map((w) => w.gpuMain).filter(Number.isFinite);
    const shadow = windows.map((w) => w.gpuShadow).filter(Number.isFinite);
    probes.push({ id: dir.name, pass: r.pass === true, samples, main, shadow });
  }
  return probes;
}

function escapeText(value) {
  if (typeof value !== "string" || !value.trim()) throw Error("Missing Strata field");
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function renderHtml({ runs, status, updated, next, probes }, now) {
  const baseline = runs.find((r) => r.decision === "baseline");
  const ms = (n) => (n === undefined ? "—" : `${n.toFixed(2)} ms`);
  const stale = status === "running" && now - Date.parse(updated) > 90000;
  const rows = runs
    .map((r) => {
      const delta =
        baseline && r.decision !== "invalid" ? ((baseline.p50 - r.p50) * 100) / baseline.p50 : null;
      return `<tr><th>${escapeText(r.id)}</th><td>${r.decision}</td><td>${ms(r.p50)}</td><td>${ms(r.p95)}</td><td>${delta === null ? "—" : `${delta.toFixed(1)}%`}</td><td>${escapeText(r.reason)}</td></tr>`;
    })
    .reverse();
  const diagnostics = probes.map(({ id, pass, samples, main, shadow }) => {
    const metric = (values, q = 0.5) => (values.length ? ms(percentile(values, q)) : "—");
    return `<tr><th>${escapeText(id)}</th><td>${pass ? (samples.length ? "Passed" : "No samples") : "Failed gate"}</td><td>${samples.length}</td><td>${metric(samples)}</td><td>${metric(samples, 0.95)}</td><td>${metric(main)}</td><td>${metric(shadow)}</td></tr>`;
  });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="refresh" content="15"><title>Strata · Open world</title>
  <style>body{background:#101c20;color:#e6f2ef;font:16px/1.5 system-ui;margin:4vw auto;width:92%;max-width:1100px}
  h1{margin:32px 0 0}small,thead{color:#acc7c7}strong{color:#93e7ba}aside{background:#203438;padding:16px;border-left:4px solid #93e7ba;margin:24px 0}section{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:12px;border-bottom:1px solid #395053;white-space:nowrap}td:last-child{white-space:normal;min-width:16em}</style></head>
  <body><main><h1>Strata · Forest walk</h1><small>Native desktop · 1280 × 720 · 50 m · Render p95 target ≤ 16.7 ms</small>
  <aside><strong>${baseline ? `Baseline p50 ${ms(baseline.p50)} · p95 ${ms(baseline.p95)}` : "Baseline pending"}</strong> · ${stale ? "stale / check process" : status}<br>${escapeText(next)}</aside>
  <h2>Browser diagnostics</h2><small>WebGPU · NVIDIA Turing · 1280 × 720 · Reveal to end of walk · Excluded from native results</small>
  <section><table><thead><tr><th>Run</th><th>Scenario</th><th>GPU samples</th><th>GPU p50</th><th>GPU p95</th><th>Main p50</th><th>Shadow p50</th></tr></thead><tbody>${diagnostics.join("")}</tbody></table></section>
<h2>Native attempts</h2>
  <section><table><thead><tr><th>Run</th><th>Decision</th><th>Render p50</th><th>Render p95</th><th>p50 saved</th><th>Evidence</th></tr></thead>
  <tbody>${rows.join("")}</tbody></table></section>
<p><small>Updated ${escapeText(updated)} · Refreshes every 15 seconds · Lower times are better</small></p></main></body></html>`;
}
