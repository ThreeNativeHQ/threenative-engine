import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
function run(...args) {
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, "cpp-coverage.mjs"), ...args],
    { encoding: "utf8" },
  );
  if (result.error) throw result.error;
  return result;
}

test("coverage distinguishes native bindings from declarations and catches a removed binding", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "tn-cpp-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const baseline = join(dir, "baseline.json");
  const registry = join(dir, "registry.json");
  const first = run("--out", baseline);
  assert.equal(first.status, 0, first.stderr);
  const report = readJson(baseline);
  assert.ok(report.core.total > 0);
  assert.ok(report.covered.includes("three methods Vector3.add"));
  assert.equal(
    new Set([...report.covered, ...report.missing]).size,
    report.covered.length + report.missing.length,
  );
  assert.ok(report.rates["addon export paths"].total > 0);
  const clean = run("--check", baseline);
  assert.equal(clean.status, 0, clean.stderr);
  // If a changed scanner drops a covered ID on both sides the ordinary diff sees no loss.
  const truncated = join(dir, "truncated.json");
  writeFileSync(
    truncated,
    JSON.stringify({
      ...report,
      covered: report.covered.filter((id) => id !== "three methods Vector3.add"),
    }),
  );
  const lost = run("--check", truncated);
  assert.equal(lost.status, 1);
  assert.match(lost.stderr, /Pinned inventory differs/);
  const native = readJson(join(import.meta.dirname, "../api/native-registry.json"));
  native.classes.Vector3.methods = native.classes.Vector3.methods.filter((name) => name !== "add");
  writeFileSync(registry, JSON.stringify(native));
  const failed = run("--registry", registry, "--check", baseline);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Lost bindings or new gaps: three methods Vector3\.add/);
});
