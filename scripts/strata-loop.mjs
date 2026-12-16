import { readFileSync } from "node:fs";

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
  return data;
}

function escapeText(value) {
  if (typeof value !== "string" || !value.trim()) throw Error("Missing Strata field");
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function renderHtml({ runs, status, updated, next }, now) {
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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="refresh" content="15"><title>Strata · Open world</title>
  <style>body{background:#101c20;color:#e6f2ef;font:16px/1.5 system-ui;margin:4vw auto;width:92%;max-width:1100px}
  h1{margin:32px 0 0}small,thead{color:#acc7c7}strong{color:#93e7ba}aside{background:#203438;padding:16px;border-left:4px solid #93e7ba;margin:24px 0}section{overflow:auto}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:12px;border-bottom:1px solid #395053;white-space:nowrap}td:last-child{white-space:normal;min-width:16em}</style></head>
  <body><main><h1>Strata · Forest walk</h1><small>Native desktop · 1280 × 720 · 50 m · Render p95 target ≤ 16.7 ms</small>
  <aside><strong>${baseline ? `Baseline p50 ${ms(baseline.p50)} · p95 ${ms(baseline.p95)}` : "Baseline pending"}</strong> · ${stale ? "stale / check process" : status}<br>${escapeText(next)}</aside>
  <section><table><thead><tr><th>Run</th><th>Decision</th><th>Render p50</th><th>Render p95</th><th>p50 saved</th><th>Evidence</th></tr></thead>
  <tbody>${rows.join("")}</tbody></table></section><p><small>Updated ${escapeText(updated)} · Refreshes every 15 seconds · Lower times are better</small></p></main></body></html>`;
}
