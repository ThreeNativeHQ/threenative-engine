import { describe, expect, it } from "vitest";
import { mergeConformanceReports } from "../../packages/runtime-native/conformance/merge-reports.mjs";

const registry = {
  schemaVersion: "fixture",
  threeVersion: "fixture",
  tests: [{ id: "a" }, { id: "b" }, { id: "c" }],
};

const provenance = {
  commit: "a".repeat(40),
  dirty: false,
  runtimeSha256: "b".repeat(64),
  referenceSetSha256: "c".repeat(64),
  device: null,
  env: [{ key: "TN_PLAYTEST_ALLOW_SOFTWARE", valueSha256: null }],
};

function report(rows: Array<{ id: string; status: string; blockedReason?: string }>) {
  return {
    schemaVersion: "0.3.0",
    registrySchemaVersion: "fixture",
    generatedAt: "2026-12-15T00:00:00.000Z",
    threeVersion: "fixture",
    mode: "execution",
    target: "desktop",
    project: null,
    host: { platform: "linux", arch: "x64", browser: null, runtime: "linux" },
    provenance,
    summary: {
      pass: rows.filter((row) => row.status === "pass").length,
      fail: 0,
      blocked: rows.filter((row) => row.status === "blocked").length,
      planned: 0,
      validated: 0,
    },
    results: rows.map((row) =>
      row.status === "pass"
        ? {
            id: row.id,
            scene: "scene.js",
            status: "pass",
            browser: { completed: true, uniform: false },
            native: { completed: true, uniform: false },
            metrics: { pixelMismatchRatio: 0, perceptualDeltaE: 0 },
            gpuValidationErrors: [],
          }
        : {
            id: row.id,
            scene: "scene.js",
            status: "blocked",
            blockedReason: row.blockedReason ?? "Not selected by this bounded execution run.",
            gpuValidationErrors: [],
          },
    ),
  };
}

describe("mergeConformanceReports", () => {
  it("joins disjoint --only-tests halves back into one full report", () => {
    const merged = mergeConformanceReports(
      [
        report([
          { id: "a", status: "pass" },
          { id: "b", status: "blocked" },
          { id: "c", status: "blocked", blockedReason: "TN_PARITY_ROW_EXCLUDED: excluded" },
        ]),
        report([
          { id: "a", status: "blocked" },
          { id: "b", status: "pass" },
          { id: "c", status: "blocked" },
        ]),
      ],
      registry,
    );
    expect(
      merged.results.map((row: { id: string; status: string }) => [row.id, row.status]),
    ).toEqual([
      ["a", "pass"],
      ["b", "pass"],
      ["c", "blocked"],
    ]);
    expect(merged.results[2]?.blockedReason).toBe("TN_PARITY_ROW_EXCLUDED: excluded");
    expect(merged.summary).toEqual({ pass: 2, fail: 0, blocked: 1, planned: 0, validated: 0 });
  });

  it("fails closed when the shards overlap or describe another commit", () => {
    expect(() =>
      mergeConformanceReports(
        [
          report([
            { id: "a", status: "pass" },
            { id: "b", status: "pass" },
            { id: "c", status: "blocked" },
          ]),
          report([
            { id: "a", status: "pass" },
            { id: "b", status: "blocked" },
            { id: "c", status: "blocked" },
          ]),
        ],
        registry,
      ),
    ).toThrow(/more than one shard/u);
    const other = report([
      { id: "a", status: "blocked" },
      { id: "b", status: "pass" },
      { id: "c", status: "blocked" },
    ]);
    other.provenance = { ...provenance, commit: "d".repeat(40) };
    expect(() =>
      mergeConformanceReports(
        [
          report([
            { id: "a", status: "pass" },
            { id: "b", status: "blocked" },
            { id: "c", status: "blocked" },
          ]),
          other,
        ],
        registry,
      ),
    ).toThrow(/different commits/u);
  });
});
