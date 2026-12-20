/**
 * PRD-1001 phase 2: what a player keeps after 20 scene restarts, and whether a candidate keeps more.
 *
 * The playtest runner appends one `IMemorySample` per labelled step to the file named by
 * `TN_PLAYTEST_MEMORY_OUT`. The restart scenario labels its settled points `restarted-1` to
 * `restarted-20`. This reads that log:
 *
 *   pnpm exec tsx scripts/restart-memory.ts <memory.jsonl> <jsHeapBytes|workerJsHeapBytes|wasmHeapBytes|rssBytes>
 *   pnpm exec tsx scripts/restart-memory.ts --pairs <counter> <a.jsonl> <b.jsonl> ... (five A/A pairs)
 */
import { readFileSync } from "node:fs";

export type MemoryKey = "jsHeapBytes" | "rssBytes" | "wasmHeapBytes" | "workerJsHeapBytes";

export interface IMemorySample {
  readonly label: string;
  readonly jsHeapBytes?: number;
  readonly wasmHeapBytes?: number;
  readonly workerJsHeapBytes?: number;
  readonly rssBytes?: number;
  /** The host's own high-water mark (`VmHWM`), which sees peaks between two labelled steps. */
  readonly rssPeakBytes?: number;
  /** Pages the kernel swapped out of the player: a resident set that read low. */
  readonly swapBytes?: number;
}

export interface IRestartSummary {
  readonly peak: number;
  readonly early: number;
  readonly late: number;
  readonly growth: number;
}

const CYCLES = 20;
const PAIRS = 5;
const METRICS = ["peak", "early", "late", "growth"] as const;

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

export function parseMemoryLog(text: string): IMemorySample[] {
  return text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => {
      try {
        return JSON.parse(line) as IMemorySample;
      } catch {
        throw new Error(`TN_RESTART_MEMORY_LOG: "${line.slice(0, 60)}" is not JSON.`);
      }
    });
}

/**
 * Peak over every sample, median of settled cycles 2-5 and 17-20, and the difference. A short run,
 * a missing cycle, or a counter that is absent, non-finite or zero fails closed: an unsupported
 * counter is never read as a measurement of zero.
 */
export function restartSummary(samples: readonly IMemorySample[], key: MemoryKey): IRestartSummary {
  const cycle = (n: number): number => {
    const sample = samples.find((candidate) => candidate.label === `restarted-${n}`);
    if (sample === undefined)
      throw new Error(`TN_RESTART_MEMORY_CYCLES: no sample at restarted-${n}; need ${CYCLES}.`);
    return reading(sample);
  };
  const reading = (sample: IMemorySample): number => {
    if (key === "rssBytes" && (sample.swapBytes ?? 0) > 0)
      throw new Error(
        `TN_RESTART_MEMORY_SWAPPED: ${sample.label} had ${sample.swapBytes} bytes swapped out, so its resident set reads low; rerun on a host with free memory.`,
      );
    const value = sample[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0)
      throw new Error(
        `TN_RESTART_MEMORY_COUNTER: ${sample.label} has no usable ${key} (${value}).`,
      );
    return value;
  };
  const cycles = Array.from({ length: CYCLES }, (_, i) => cycle(i + 1));
  const peaks = samples.map((sample) =>
    key === "rssBytes" && sample.rssPeakBytes !== undefined
      ? Math.max(reading(sample), sample.rssPeakBytes)
      : reading(sample),
  );
  const early = median(cycles.slice(1, 5));
  const late = median(cycles.slice(16, 20));
  return { early, growth: late - early, late, peak: Math.max(...peaks) };
}

export type Verdict = "growth" | "inconclusive" | "unchanged";

/**
 * Candidate against five same-build control pairs. The frozen spread of a metric is the largest
 * difference inside a pair. A candidate grows when it exceeds its pair's mean by more than that
 * spread in at least four of five pairs, is unchanged when it stays within it in at least four,
 * and is inconclusive otherwise.
 */
export function compareRestartMemory(
  pairs: readonly (readonly [IRestartSummary, IRestartSummary])[],
  candidates: readonly IRestartSummary[],
): Record<(typeof METRICS)[number], { exceeded: number; spread: number; verdict: Verdict }> {
  if (pairs.length < PAIRS || candidates.length < PAIRS)
    throw new Error(
      `TN_RESTART_MEMORY_PAIRS: need ${PAIRS} control pairs and ${PAIRS} candidates, got ${pairs.length} and ${candidates.length}.`,
    );
  return Object.fromEntries(
    METRICS.map((metric) => {
      const spread = Math.max(...pairs.map(([a, b]) => Math.abs(a[metric] - b[metric])));
      const exceeded = pairs.filter(
        ([a, b], i) =>
          (candidates[i] as IRestartSummary)[metric] - (a[metric] + b[metric]) / 2 > spread,
      ).length;
      const verdict: Verdict =
        exceeded >= 4 ? "growth" : pairs.length - exceeded >= 4 ? "unchanged" : "inconclusive";
      return [metric, { exceeded, spread, verdict }];
    }),
  ) as ReturnType<typeof compareRestartMemory>;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const read = (file: string): IMemorySample[] => parseMemoryLog(readFileSync(file, "utf8"));
  if (args[0] === "--pairs") {
    const [, key, ...files] = args as [string, MemoryKey, ...string[]];
    if (files.length !== PAIRS * 2)
      throw new Error(
        `TN_RESTART_MEMORY_PAIRS: pass ${PAIRS * 2} logs (a1 b1 a2 b2 ...), got ${files.length}.`,
      );
    const summaries = files.map((file) => restartSummary(read(file), key));
    const pairs = Array.from({ length: PAIRS }, (_, i) => [summaries[2 * i], summaries[2 * i + 1]]);
    const spread = Object.fromEntries(
      METRICS.map((metric) => [
        metric,
        {
          median: median(summaries.map((s) => (s as IRestartSummary)[metric])),
          spread: Math.max(
            ...pairs.map(([a, b]) =>
              Math.abs((a as IRestartSummary)[metric] - (b as IRestartSummary)[metric]),
            ),
          ),
        },
      ]),
    );
    process.stdout.write(`${JSON.stringify({ counter: key, pairs, spread })}\n`);
  } else {
    const [file, key] = args as [string, MemoryKey];
    process.stdout.write(`${JSON.stringify(restartSummary(read(file), key))}\n`);
  }
}
