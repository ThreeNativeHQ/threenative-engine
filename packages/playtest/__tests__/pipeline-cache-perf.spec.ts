import { describe, expect, it } from "vitest";
import { formatPipelineCacheObservations, parsePipelineCacheObservations } from "../src/runner/pipeline-cache-observations.js";
import { assessPerfMarkers, formatPerfReport, parsePerformanceMarkers } from "../src/runner/perf.js";
const record = { version: 1, phase: "device", mode: "attached", load: "accepted", loadedBytes: 256, identity: "a".repeat(64), store: "not-attempted" };
const line = `TN_PIPELINE_CACHE:${JSON.stringify(record)}`;
describe("native pipeline persistence observations", () => {
  it("retains imported bytes without manufacturing hits or speedups", () => {
    const values = parsePipelineCacheObservations(line);
    expect(values).toEqual([record]);
    expect(formatPipelineCacheObservations(values)).toContain("observations are not hits");
    expect(formatPipelineCacheObservations([])).toContain("not reported");
  });
  it("carries cache outcomes into perf JSON and text even when frame bounds cannot pass", () => {
    const report = assessPerfMarkers(parsePerformanceMarkers(line), { requireWindows: 2 }, "fixture");
    expect(report.pipelineCaches).toEqual([record]);
    expect(report.pass).toBe(false);
    expect(formatPerfReport(report)).toContain("load accepted (256 bytes)");
  });
  it("deduplicates Android forwarding but preserves conflicting observations", () => {
    expect(parsePipelineCacheObservations(`${line}\n09-10 12:00 I MystralStdio: ${line}`)).toHaveLength(1);
    expect(parsePipelineCacheObservations(`${line}\n${line.replace('"loadedBytes":256', '"loadedBytes":512')}`)).toHaveLength(2);
  });
  it("accepts the existing native API-probe boolean attachment schema without calling it a hit", () => {
    const probe = { version: 1, phase: "api-probe", renderAttached: true, computeAttached: true, serializedBytes: 96 };
    expect(parsePipelineCacheObservations(`TN_PIPELINE_CACHE:${JSON.stringify(probe)}`)).toEqual([probe]);
    expect(() => parsePipelineCacheObservations(`TN_PIPELINE_CACHE:${JSON.stringify({ ...record, renderAttached: true })}`)).toThrow("TN_PERF_PIPELINE_CACHE_MALFORMED");
  });
  it("reports old memory-only captures as unreported persistence, not cache misses", () => {
    const old = parsePipelineCacheObservations('TN_PIPELINE_CACHE:{"version":1,"phase":"device","mode":"attached","serializedBytes":32}');
    expect(old[0]?.load).toBeUndefined();
    expect(formatPipelineCacheObservations(old)).toContain("load unreported");
  });
  it("separates application cache hits from driver warming", () => {
    const dawn = { ...record, backend: "dawn-blob-cache", hits: 35, misses: 0, stores: 0 };
    const values = parsePipelineCacheObservations(`TN_PIPELINE_CACHE:${JSON.stringify(dawn)}`);
    expect(values).toEqual([dawn]);
    const text = formatPipelineCacheObservations(values);
    expect(text).toContain("application cache 35 hits, 0 misses, 0 stores");
    expect(text).toContain("a cache-disabled control measures driver warming alone");
    expect(formatPipelineCacheObservations(parsePipelineCacheObservations(line))).not.toContain("application cache");
  });
  it.each(["{", "null", "[]", JSON.stringify({ ...record, hits: -1 }), JSON.stringify({ ...record, misses: "0" }), JSON.stringify({ ...record, backend: 7 }), '{"version":9}', JSON.stringify({ ...record, load: "hit" }), JSON.stringify({ ...record, storedBytes: -1 }), JSON.stringify({ ...record, identity: "unknown" })])("refuses malformed data: %s", (json) => {
    expect(() => parsePipelineCacheObservations(`TN_PIPELINE_CACHE:${json}`)).toThrow("TN_PERF_PIPELINE_CACHE_MALFORMED");
  });
});
