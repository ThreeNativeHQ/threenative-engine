import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { reportExitCode, validateReport } from "./run-conformance.mjs";

const UNSELECTED_REASON = "Not selected by this bounded execution run.";

/**
 * Join partial conformance reports produced by disjoint `--only-tests` shards into one report
 * the receipt writer and release-report generator can read unchanged. Every report has the full
 * registry row list; a row is real evidence in the shard that selected it and blocked as
 * "not selected" in the others.
 */
export function mergeConformanceReports(reports, registry) {
  if (!Array.isArray(reports) || reports.length === 0)
    throw new Error("TN_CONFORMANCE_MERGE: at least one partial report is required");
  const first = reports[0];
  for (const report of reports) {
    if (report.target !== first.target)
      throw new Error("TN_CONFORMANCE_MERGE: partial reports target different platforms");
    if (report.mode !== first.mode)
      throw new Error("TN_CONFORMANCE_MERGE: partial reports have different modes");
    if (report.provenance?.commit !== first.provenance?.commit)
      throw new Error("TN_CONFORMANCE_MERGE: partial reports describe different commits");
    if (JSON.stringify(report.results?.map((row) => row.id)) !== JSON.stringify(registry.tests.map((row) => row.id)))
      throw new Error("TN_CONFORMANCE_MERGE: partial report rows do not match the registry");
  }
  const merged = { ...first, results: [] };
  delete merged.summary;
  const summary = { pass: 0, fail: 0, blocked: 0, planned: 0, validated: 0 };
  for (const registryRow of registry.tests) {
    const candidates = reports.map((report) =>
      report.results.find((row) => row.id === registryRow.id),
    );
    const real = candidates.filter(
      (row) => row !== undefined && row.blockedReason !== UNSELECTED_REASON,
    );
    if (real.length > 1) {
      // A row selected by two shards is an overlap: the halves were not disjoint.
      throw new Error(`TN_CONFORMANCE_MERGE: row ${registryRow.id} was executed by more than one shard`);
    }
    const chosen = real[0] ?? candidates.find((row) => row !== undefined);
    if (chosen === undefined)
      throw new Error(`TN_CONFORMANCE_MERGE: row ${registryRow.id} is missing from every shard`);
    merged.results.push(chosen);
    summary[chosen.status] += 1;
  }
  merged.summary = summary;
  const errors = validateReport(merged, registry);
  if (errors.length > 0)
    throw new Error(`TN_CONFORMANCE_MERGE: merged report is invalid:\n- ${errors.join("\n- ")}`);
  return merged;
}

function valueAfter(argv, flag) {
  const index = argv.indexOf(flag);
  return index === -1 ? undefined : argv[index + 1];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  const registryPath = valueAfter(argv, "--registry");
  const out = valueAfter(argv, "--out");
  const reportsAt = argv.flatMap((value, index) =>
    value.startsWith("--") || argv[index - 1]?.startsWith("--") ? [] : [value],
  );
  if (!registryPath || !out || reportsAt.length < 2) {
    process.stderr.write(
      "TN_CONFORMANCE_MERGE_USAGE: merge-reports.mjs --registry <registry.json> --out <report.json> <report.json> <report.json>...\n",
    );
    process.exitCode = 2;
  } else {
    try {
      const registry = JSON.parse(readFileSync(registryPath, "utf8"));
      const merged = mergeConformanceReports(
        reportsAt.map((path) => JSON.parse(readFileSync(path, "utf8"))),
        registry,
      );
      writeFileSync(out, `${JSON.stringify(merged, null, 2)}\n`);
      process.stdout.write(
        `${JSON.stringify({ wrote: out, target: merged.target, summary: merged.summary, exit: reportExitCode(merged) }, null, 2)}\n`,
      );
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
  }
}
