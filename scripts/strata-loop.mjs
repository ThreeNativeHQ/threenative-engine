import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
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
      throw Error(`Unknown verdict: ${decision}`);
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
    const walk = budgets.filter(
      (w) =>
        w.counters?.simulationTick > start &&
        w.counters.simulationTick <= end &&
        w.surface?.compiling === false,
    );
    const windows = walk.filter(
      (w) => w.gpu?.samples === 1 && Number.isFinite(w.gpu.p50) && w.gpu.p50 > 0,
    );
    const samples = windows.map((w) => w.gpu.p50);
    const main = windows.map((w) => w.gpuMain).filter(Number.isFinite);
    const shadow = windows.map((w) => w.gpuShadow).filter(Number.isFinite);
    const wasm = budgets.some((w) => w.stages?.wasmPlan?.samples > 0);
    const plans = walk
      .filter((w) => w.stages?.wasmPlan?.samples > 0)
      .map((w) => w.stages.wasmPlan.p50)
      .filter((v) => Number.isFinite(v) && v >= 0);
    const backlog = r.observations.componentSeries?.find((s) => s.label === "idle")?.snapshots
      ?.props?.streaming?.admissionBacklog;
    const late =
      r.observations.componentSeries?.at(-1)?.snapshots?.props?.reveal?.pipelinesSinceReveal;
    probes.push({
      id: dir.name,
      planning: plans.length ? median(plans) : undefined,
      backlog,
      finished: statSync(file).mtimeMs,
      pass: r.pass === true,
      samples,
      main,
      shadow,
      wasm,
      late,
    });
  }
  // Named experiments also need to appear in completion order.
  return probes.sort(
    (a, b) => a.finished - b.finished || a.id.localeCompare(b.id, "en", { numeric: true }),
  );
}

const KIND = {
  ok: "Counted",
  control: "Control · no WASM stages",
  rejected: "Measured, not kept",
  failed: "Failed gate",
  incomplete: "Incomplete · no samples",
};
const fmt = (v, unit) => (unit === "ms" ? `${v.toFixed(2)} ms` : `${v} ${unit}`);
const median = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const launched = (id) => {
  const t = /(\d{10})$/u.exec(id)?.[1];
  return t
    ? ` · ${new Date(Number(t) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`
    : "";
};
const DECISION = { baseline: "ok", keep: "ok", invalid: "failed" };

/** Status and trend from counted points only. A direction needs three counted runs; the noise band is the range of the three before the latest (PRD-994). */
export function kpiSummary({ goal, unit, points }) {
  const ok = points.filter((p) => p.kind === "ok" && Number.isFinite(p.value)).map((p) => p.value);
  if (!ok.length) return { tone: "none", status: "No valid run", trend: "No trend yet" };
  const latest = ok.at(-1);
  const status = latest <= goal ? "Meets goal" : `Misses goal by ${fmt(latest - goal, unit)}`;
  let trend = `Trend needs 3 valid runs (${ok.length} so far)`;
  if (ok.length >= 3) {
    const prior = ok.slice(0, -1);
    const recent = prior.slice(-3);
    const noise = Math.max(...recent) - Math.min(...recent);
    const delta = latest - median(recent);
    trend =
      Math.abs(delta) <= noise
        ? `Within noise (±${fmt(noise, unit)})`
        : `${delta < 0 ? "▼ Better" : "▲ Worse"} by ${fmt(Math.abs(delta), unit)} vs median`;
  }
  return { tone: latest <= goal ? "ok" : "miss", latest: fmt(latest, unit), status, trend };
}

function chart({ label, goal, unit, points }) {
  const [W, H, pl, pr, pt, pb] = [480, 210, 44, 12, 16, 28];
  const n = points.length;
  if (!n) return `<p class="empty">No runs yet</p>`;
  const values = points.map((p) => p.value).filter(Number.isFinite);
  const hi = Math.max(goal, ...values, 1) * 1.15;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((s) => hi / s <= 5) ?? 1000;
  const x = (i) => pl + ((W - pl - pr) * (i + 0.5)) / n;
  const y = (v) => H - pb - ((H - pt - pb) * v) / hi;
  const f = (v) => v.toFixed(1);
  let grid = "";
  for (let v = 0; v < hi; v += step)
    grid += `<line class="grid" x1="${pl}" x2="${W - pr}" y1="${f(y(v))}" y2="${f(y(v))}"/><text class="tick" x="${pl - 6}" y="${f(y(v))}" text-anchor="end" dominant-baseline="middle">${v}</text>`;
  const gy = f(y(goal));
  const goalLine = `<line class="goal" x1="${pl}" x2="${W - pr}" y1="${gy}" y2="${gy}"/><text class="goaltext" x="${W - pr - 4}" y="${Number(gy) - 5}" text-anchor="end">goal ${goal ? "≤" : "="} ${fmt(goal, unit)}</text>`;
  const ok = points
    .map((p, i) => [p, i])
    .filter(([p]) => p.kind === "ok" && Number.isFinite(p.value));
  const failed = points
    .map((p, i) => [p, i])
    .filter(([p]) => p.kind === "failed" && p.wasm && Number.isFinite(p.value));
  const diagnostic =
    failed.length > 1
      ? `<polyline class="diagnostic" points="${failed.map(([p, i]) => `${f(x(i))},${f(y(p.value))}`).join(" ")}"/>`
      : "";
  const line =
    ok.length > 1
      ? `<polyline class="trend" points="${ok.map(([p, i]) => `${f(x(i))},${f(y(p.value))}`).join(" ")}"/>`
      : "";
  const marks = points
    .map((p, i) => {
      const title = `<title>${escapeText(p.id)}${launched(p.id)}: ${Number.isFinite(p.value) ? fmt(p.value, unit) : "no value"} · ${KIND[p.kind]}</title>`;
      const [cx, cy] = [f(x(i)), Number.isFinite(p.value) ? f(y(p.value)) : f(H - pb)];
      if (!Number.isFinite(p.value))
        return p.kind === "failed"
          ? `<path class="m-failed" d="M${cx - 4} ${cy - 9}l8 8m0 -8l-8 8">${title}</path>`
          : `<path class="m-${p.kind}" d="M${cx} ${cy - 10}l-5 8h10z">${title}</path>`;
      if (p.kind === "control")
        return `<rect class="m-control" x="${cx - 4}" y="${cy - 4}" width="8" height="8">${title}</rect>`;
      return `<circle class="m-${p.kind}" cx="${cx}" cy="${cy}" r="${p.kind === "ok" ? 4 : 4.5}">${title}</circle>`;
    })
    .join("");
  const every = Math.ceil(n / 8);
  const xs = points
    .map((_, i) =>
      i % every
        ? ""
        : `<text class="tick" x="${f(x(i))}" y="${H - 8}" text-anchor="middle">#${i + 1}</text>`,
    )
    .join("");
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label} per run, goal ${fmt(goal, unit)}">${grid}${goalLine}${diagnostic}${line}${marks}${xs}</svg>`;
}

function kpiCard(kpi) {
  const s = kpiSummary(kpi);
  const last = kpi.points.at(-1);
  const diagnostic =
    last?.wasm && last.kind === "failed" && Number.isFinite(last.value)
      ? `Latest failed run · ${fmt(last.value, kpi.unit)}`
      : "";
  const count = (kind) => kpi.points.filter((p) => p.kind === kind).length;
  const counts = Object.keys(KIND)
    .filter(count)
    .map(
      (kind) =>
        `<span class="k-${kind}">${count(kind)} ${KIND[kind].split(" ·")[0].toLowerCase()}</span>`,
    )
    .join(" · ");
  return `<figure class="kpi ${s.tone}"><figcaption><div><h3>${kpi.label}</h3><small>${kpi.source} · lower is better</small></div>
  <div class="now"><b>${s.latest ?? "—"}</b><span class="pill">${s.status}</span></div></figcaption>
  <p class="meta"><span>Goal ${kpi.goal ? "≤" : "="} ${fmt(kpi.goal, kpi.unit)}</span><span>${diagnostic || s.trend}</span></p>${chart(kpi)}<p class="counts">${counts || "No runs"}</p></figure>`;
}

function kpis(runs, probes) {
  const probeKind = (p) =>
    !p.pass ? "failed" : !p.samples.length ? "incomplete" : p.wasm ? "ok" : "control";
  const gpu = (q) =>
    probes.map((p) => ({
      id: p.id,
      wasm: p.wasm,
      kind: probeKind(p),
      value: p.samples.length ? percentile(p.samples, q) : undefined,
    }));
  const web = "Browser WebGPU · 1280 × 720";
  return [
    { label: "WASM GPU p95", source: web, goal: 16.7, unit: "ms", points: gpu(0.95) },
    { label: "WASM GPU p50", source: web, goal: 16.7, unit: "ms", points: gpu(0.5) },
    {
      label: "WASM render planning",
      source: "Median of walk window medians · full frame ceiling",
      goal: 16.7,
      unit: "ms",
      points: probes.map((p) => ({
        id: p.id,
        wasm: p.wasm,
        kind: p.planning === undefined ? "incomplete" : probeKind(p),
        value: p.planning,
      })),
    },
    ...[
      ["Late pipelines", "after reveal", "late", "pipelines"],
      ["World cell backlog", "after idle", "backlog", "queued"],
    ].map(([label, stage, key, unit]) => ({
      label,
      source: `${web} · ${stage}`,
      goal: 0,
      unit,
      points: probes.map((p) => {
        const value = Number.isSafeInteger(p[key]) && p[key] >= 0 ? p[key] : undefined;
        return {
          id: p.id,
          wasm: p.wasm,
          kind: value === undefined ? "incomplete" : probeKind(p),
          value,
        };
      }),
    })),
    {
      label: "Native render p95",
      source: "Native desktop walk",
      goal: 16.7,
      unit: "ms",
      points: runs.map((r) => ({
        id: r.id,
        kind: DECISION[r.decision] ?? "rejected",
        value: r.p95,
      })),
    },
  ];
}

function escapeText(value) {
  if (typeof value !== "string" || !value.trim()) throw Error("Missing Strata field");
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function renderHtml({ runs, status, updated, next, probes }, now) {
  const wasmRuns = probes.filter((p) => p.wasm);
  const passed = wasmRuns.filter((p) => p.pass && p.samples.length).length;
  const baseline = runs.find((r) => r.decision === "baseline");
  const ms = (n) => (n === undefined ? "—" : `${n.toFixed(2)} ms`);
  const stale = status === "running" && now - Date.parse(updated) > 90000;
  const rows = runs
    .map((r) => {
      const delta =
        baseline && r.decision !== "invalid" ? ((baseline.p50 - r.p50) * 100) / baseline.p50 : null;
      const tone = DECISION[r.decision] ?? "rejected";
      return `<tr><th>${escapeText(r.id)}</th><td><span class="b k-${tone}">${r.decision}</span></td><td>${ms(r.p50)}</td><td>${ms(r.p95)}</td><td>${delta === null ? "—" : `${delta.toFixed(1)}%`}</td><td>${escapeText(r.reason)}</td></tr>`;
    })
    .reverse();
  const diagnostics = probes
    .map(({ id, pass, samples, main, shadow, wasm, late }) => {
      const metric = (values, q = 0.5) => (values.length ? ms(percentile(values, q)) : "—");
      const gate = pass
        ? samples.length
          ? `<span class="b k-ok">Passed</span>`
          : `<span class="b k-incomplete">No samples</span>`
        : `<span class="b k-failed">Failed gate</span>`;
      return `<tr><th>${escapeText(id)}</th><td><span class="b k-${wasm ? "ok" : "control"}">${wasm ? "WASM" : "Control"}</span></td><td>${Number.isSafeInteger(late) && late >= 0 ? late : "—"}</td><td>${gate}</td><td>${samples.length}</td><td>${metric(samples)}</td><td>${metric(samples, 0.95)}</td><td>${metric(main)}</td><td>${metric(shadow)}</td></tr>`;
    })
    .reverse();
  const legend = `<p class="legend"><span><i class="d-ok"></i>Counted WASM run or kept native run</span><span><i class="d-control"></i>Control · no WASM plan stages</span><span><i class="d-rejected"></i>Measured, not kept</span><span><i class="d-failed"></i>Failed gate · excluded</span><span><i class="d-incomplete"></i>Incomplete · no samples</span><span><i class="d-goal"></i>Goal</span></p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="refresh" content="15"><title>Strata · Open world</title>
  <style>:root{--bg:#101c20;--card:#17292d;--fg:#e6f2ef;--dim:#9fbcbc;--line:#2f474b;--ok:#93e7ba;--miss:#ff8f7a;--goal:#f2c46d;--control:#8fb8ff;--muted:#7f9a9a}
  *{box-sizing:border-box}body{background:var(--bg);color:var(--fg);font:16px/1.5 system-ui;margin:0}main{margin:0 auto;padding:4vw 4% 48px;max-width:1240px}
  h1{margin:0}h2{margin:40px 0 4px}h3{margin:0;font-size:1rem}small,thead,.dim{color:var(--dim)}strong{color:var(--ok)}
  aside{background:#203438;padding:16px;border-left:4px solid var(--ok);border-radius:0 8px 8px 0;margin:24px 0}
  .kpis{display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(100%,440px),1fr));margin-top:12px}
  .kpi{margin:0;background:var(--card);border:1px solid var(--line);border-top:4px solid var(--muted);border-radius:10px;padding:16px}.kpi.ok{border-top-color:var(--ok)}.kpi.miss{border-top-color:var(--miss)}
  figcaption{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;flex-wrap:wrap}figcaption>div:first-child{flex:1 1 175px}.now{text-align:right}.now b{display:block;font-size:1.6rem;line-height:1.1;font-variant-numeric:tabular-nums}
  .pill{display:inline-block;margin-top:6px;padding:2px 10px;border-radius:999px;font-size:.8rem;background:#2a3e42;color:var(--dim)}.ok .pill{background:#1c3d2e;color:var(--ok)}.miss .pill{background:#43261f;color:var(--miss)}
  .meta{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:10px 0 4px;font-size:.85rem;color:var(--dim)}.meta span:first-child{color:var(--goal)}
  .counts{margin:4px 0 0;font-size:.8rem;color:var(--dim)}.empty{color:var(--dim);text-align:center;padding:48px 0;margin:0}
  svg{width:100%;height:auto;display:block}svg .grid{stroke:var(--line)}svg .tick{fill:var(--dim);font-size:11px}svg .goal{stroke:var(--goal);stroke-width:1.5;stroke-dasharray:6 4}svg .goaltext{fill:var(--goal);font-size:11px;font-weight:600}
  svg .diagnostic{fill:none;stroke:var(--miss);stroke-width:1.5;stroke-dasharray:3 4}svg .trend{fill:none;stroke:var(--ok);stroke-width:2;stroke-opacity:.7}.m-ok{fill:var(--ok)}.m-control{fill:var(--control)}.m-rejected{fill:none;stroke:var(--muted);stroke-width:2}.m-failed{fill:none;stroke:var(--miss);stroke-width:2}.m-incomplete{fill:none;stroke:var(--muted);stroke-width:1.5;stroke-dasharray:2 2}
  .legend{display:flex;flex-wrap:wrap;gap:6px 18px;font-size:.85rem;color:var(--dim);margin:8px 0 0}.legend i{display:inline-block;width:10px;height:10px;margin-right:6px;border-radius:50%;vertical-align:-1px}
  .d-ok{background:var(--ok)}.d-control{background:var(--control);border-radius:2px!important}.d-rejected{border:2px solid var(--muted)}.d-failed{border:2px solid var(--miss)}.d-incomplete{border:1.5px dashed var(--muted)}.d-goal{border-top:2px dashed var(--goal);border-radius:0!important;height:0!important;width:16px!important}
  .b{display:inline-block;padding:1px 8px;border-radius:6px;font-size:.85rem;background:#2a3e42}.k-ok{color:var(--ok)}.k-control{color:var(--control)}.k-rejected,.k-incomplete{color:var(--muted)}.k-failed{color:var(--miss)}
  section{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:12px;border-bottom:1px solid var(--line);white-space:nowrap}section:last-of-type td:last-child{white-space:normal;min-width:16em}</style></head>
  <body><main><h1>Strata · Forest walk</h1><small>WASM · 1280 × 720 · Walk, turn and idle · Frame target ≤ 16.7 ms</small>
  <aside><strong>${passed ? `WASM loops passed · ${passed} of ${wasmRuns.length}` : baseline ? `Native baseline p50 ${ms(baseline.p50)} · p95 ${ms(baseline.p95)}` : "Baseline pending"}</strong> · ${stale ? "stale / check process" : status}<br>${escapeText(next)}</aside>
  <h2>KPIs over time</h2><small>One mark per run, oldest left. Status and trend read counted runs only. Dashed red lines connect failed WASM runs for diagnosis. The noise band uses up to three prior valid runs.</small>
  ${legend}<div class="kpis">${kpis(runs, probes).map(kpiCard).join("")}</div>
  <h2>Browser benchmark</h2><small>WebGPU · NVIDIA Turing · 1280 × 720 · Reveal to end of walk · WASM requires measured plan stages · Newest first</small>
  <section><table><thead><tr><th>Run</th><th>Engine</th><th>Late pipelines</th><th>Scenario</th><th>GPU samples</th><th>GPU p50</th><th>GPU p95</th><th>Main p50</th><th>Shadow p50</th></tr></thead><tbody>${diagnostics.join("")}</tbody></table></section>
<h2>Native attempts</h2>
  <section><table><thead><tr><th>Run</th><th>Decision</th><th>Render p50</th><th>Render p95</th><th>p50 saved</th><th>Evidence</th></tr></thead>
  <tbody>${rows.join("")}</tbody></table></section>
<p><small>Updated ${escapeText(updated)} · Refreshes every 15 seconds · Lower times are better</small></p></main></body></html>`;
}
