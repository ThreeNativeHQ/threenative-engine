import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { memoryOutFile, recordMemorySample, rssSample } from "../src/runner/memory-probe.js";

let dir = "";
afterEach(() => rmSync(dir, { force: true, recursive: true }));

describe("playtest memory probe (PRD-1001)", () => {
  it("records nothing unless TN_PLAYTEST_MEMORY_OUT names a file", () => {
    expect(memoryOutFile({})).toBeUndefined();
    expect(memoryOutFile({ TN_PLAYTEST_MEMORY_OUT: "/x/m.jsonl" })).toBe("/x/m.jsonl");
  });

  it("appends one JSON line per labelled sample", () => {
    dir = mkdtempSync(join(tmpdir(), "tn-memprobe-"));
    const file = join(dir, "m.jsonl");
    recordMemorySample(file, { label: "restarted-1", rssBytes: 5 });
    recordMemorySample(file, { jsHeapBytes: 7, label: "restarted-2" });
    expect(
      readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)),
    ).toEqual([
      { label: "restarted-1", rssBytes: 5 },
      { jsHeapBytes: 7, label: "restarted-2" },
    ]);
  });

  it("reads the player's resident set and high-water mark from /proc, in bytes", () => {
    dir = mkdtempSync(join(tmpdir(), "tn-memprobe-"));
    mkdirSync(join(dir, "42"));
    writeFileSync(join(dir, "42", "status"), "Name:\tplayer\nVmHWM:\t  3072 kB\nVmRSS:\t  2048 kB\nVmSwap:\t     4 kB\n");
    expect(rssSample("restarted-3", 42, dir)).toEqual({
      label: "restarted-3",
      rssBytes: 2048 * 1024,
      rssPeakBytes: 3072 * 1024,
      swapBytes: 4 * 1024,
    });
  });

  it("fails closed when the process is gone or reports no memory", () => {
    dir = mkdtempSync(join(tmpdir(), "tn-memprobe-"));
    expect(() => rssSample("restarted-3", 99, dir)).toThrow();
    mkdirSync(join(dir, "7"));
    writeFileSync(join(dir, "7", "status"), "Name:\tplayer\n");
    expect(() => rssSample("restarted-3", 7, dir)).toThrow(/TN_PERF_RSS_UNREADABLE/u);
  });
});
