import { describe, expect, it } from "vitest";
import {
  type IMemorySample,
  compareRestartMemory,
  parseMemoryLog,
  restartSummary,
} from "../restart-memory.js";

/** 20 settled restarts: `level(n)` bytes at cycle n, a peak above the settled levels. */
const run = (level: (cycle: number) => number, key = "jsHeapBytes"): IMemorySample[] => [
  { [key]: 900, label: "play-scene-loads" } as IMemorySample,
  ...Array.from(
    { length: 20 },
    (_, i) => ({ [key]: level(i + 1), label: `restarted-${i + 1}` }) as IMemorySample,
  ),
];

describe("restart memory summary (PRD-1001)", () => {
  it("reports the peak, the median of cycles 2-5 and 17-20, and their difference", () => {
    const summary = restartSummary(
      run((n) => 1000 + (n >= 17 ? 50 : 0) + (n % 2)),
      "jsHeapBytes",
    );
    expect(summary).toEqual({ early: 1000.5, growth: 50, late: 1050.5, peak: 1051 });
  });

  it("refuses a short run, a missing cycle and an unsupported counter instead of reading zero", () => {
    expect(() => restartSummary(run(() => 1000).slice(0, 18), "jsHeapBytes")).toThrow(
      /TN_RESTART_MEMORY_CYCLES/u,
    );
    const gap = run(() => 1000);
    (gap[7] as { jsHeapBytes?: number }).jsHeapBytes = undefined;
    expect(() => restartSummary(gap, "jsHeapBytes")).toThrow(/TN_RESTART_MEMORY_COUNTER/u);
    expect(() =>
      restartSummary(
        run(() => 1000),
        "wasmHeapBytes",
      ),
    ).toThrow(/TN_RESTART_MEMORY_COUNTER/u);
    expect(() =>
      restartSummary(
        run(() => 0),
        "jsHeapBytes",
      ),
    ).toThrow(/TN_RESTART_MEMORY_COUNTER/u);
  });

  it("takes the host's own peak when the counter has one", () => {
    const samples = run((n) => 2000 + n, "rssBytes").map((sample, i) => ({
      ...sample,
      rssPeakBytes: i === 3 ? 9000 : 2500,
    }));
    expect(restartSummary(samples, "rssBytes").peak).toBe(9000);
  });

  it("refuses a resident set the kernel was swapping", () => {
    const samples = run((n) => 2000 + n, "rssBytes").map((sample, i) => ({
      ...sample,
      swapBytes: i === 6 ? 4096 : 0,
    }));
    expect(() => restartSummary(samples, "rssBytes")).toThrow(/TN_RESTART_MEMORY_SWAPPED/u);
    expect(
      restartSummary(
        samples.map((sample) => ({ ...sample, swapBytes: 0 })),
        "rssBytes",
      ).peak,
    ).toBe(2020);
  });

  it("reads a JSONL log and refuses a damaged line", () => {
    expect(parseMemoryLog('{"label":"a","rssBytes":5}\n')).toEqual([{ label: "a", rssBytes: 5 }]);
    expect(() => parseMemoryLog("not json\n")).toThrow(/TN_RESTART_MEMORY_LOG/u);
  });
});

describe("restart memory comparison (PRD-1001)", () => {
  const pairs = (shift: (pair: number) => number) =>
    [0, 1, 2, 3, 4].map(
      (p) =>
        [
          restartSummary(
            run((n) => 1000 + p + (n >= 17 ? shift(p) : 0)),
            "jsHeapBytes",
          ),
          restartSummary(
            run((n) => 1000 + p * 3 + (n >= 17 ? shift(p) : 0)),
            "jsHeapBytes",
          ),
        ] as const,
    );

  it("accepts an unchanged control", () => {
    const baseline = pairs(() => 0);
    const result = compareRestartMemory(
      baseline,
      baseline.map(([a]) => a),
    );
    expect(result.late.verdict).toBe("unchanged");
    expect(result.late.spread).toBe(8);
  });

  it("flags a sustained final-window increase beyond the frozen spread", () => {
    const baseline = pairs(() => 0);
    const candidate = pairs(() => 500).map(([a]) => a);
    const result = compareRestartMemory(baseline, candidate);
    expect(result.late.verdict).toBe("growth");
    expect(result.growth.verdict).toBe("growth");
    expect(result.early.verdict).toBe("unchanged");
  });

  it("calls a split result inconclusive and an increase in fewer than four pairs no growth", () => {
    const baseline = pairs(() => 0);
    const candidate = pairs((p) => (p < 3 ? 500 : 0)).map(([a]) => a);
    expect(compareRestartMemory(baseline, candidate).late.verdict).toBe("inconclusive");
  });

  it("refuses fewer than five pairs", () => {
    const baseline = pairs(() => 0);
    expect(() =>
      compareRestartMemory(
        baseline.slice(0, 4),
        baseline.map(([a]) => a),
      ),
    ).toThrow(/TN_RESTART_MEMORY_PAIRS/u);
    expect(() => compareRestartMemory(baseline, baseline.map(([a]) => a).slice(0, 4))).toThrow(
      /TN_RESTART_MEMORY_PAIRS/u,
    );
  });
});
