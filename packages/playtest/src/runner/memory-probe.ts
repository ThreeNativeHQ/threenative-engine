import { appendFileSync, readFileSync } from "node:fs";
import type { Page } from "playwright";
import { parseProcStatusMemory } from "./perf.js";

/**
 * Opt-in memory samples at each labelled step (PRD-1001). With `TN_PLAYTEST_MEMORY_OUT=<file>` set,
 * the runner appends one JSON line per labelled step: Chromium's JS heap after a forced collection
 * and the engine's Wasm memory, or the desktop player's resident set. A counter the target cannot
 * read stays absent from the line; it is never written as zero.
 */
export const MEMORY_OUT_ENV = "TN_PLAYTEST_MEMORY_OUT";

export interface IMemorySample {
  readonly label: string;
  readonly jsHeapBytes?: number;
  readonly wasmHeapBytes?: number;
  readonly workerJsHeapBytes?: number;
  readonly rssBytes?: number;
  readonly rssPeakBytes?: number;
  /** `VmSwap`: resident pages the kernel moved out, which make `rssBytes` read low. */
  readonly swapBytes?: number;
}

const BYTES_PER_MB = 1024 * 1024;
const WORKER_ANSWER_MS = 3000;

export function memoryOutFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = env[MEMORY_OUT_ENV];
  return file === undefined || file === "" ? undefined : file;
}

export function recordMemorySample(file: string, sample: IMemorySample): void {
  appendFileSync(file, `${JSON.stringify(sample)}\n`);
}

/** The player process's `VmRSS` and `VmHWM`, read from `/proc/<pid>/status`. */
export function rssSample(label: string, pid: number, procRoot = "/proc"): IMemorySample {
  const text = readFileSync(`${procRoot}/${pid}/status`, "utf8");
  const { rssMb, rssPeakMb } = parseProcStatusMemory(text);
  const swapKb = /^VmSwap:\s+(\d+) kB$/mu.exec(text)?.[1];
  return {
    label,
    rssBytes: Math.round(rssMb * BYTES_PER_MB),
    rssPeakBytes: Math.round(rssPeakMb * BYTES_PER_MB),
    ...(swapKb === undefined ? {} : { swapBytes: Number(swapKb) * 1024 }),
  };
}

/**
 * The page's JS heap after a collection, plus what its dedicated workers report. A worker-hosted
 * game keeps its heap and its Wasm memory off the page's thread, so `jsHeapBytes` is the page's own
 * (collected, exact) and `workerJsHeapBytes` is the sum of each worker's `performance.memory` (not
 * collected, and coarser unless Chromium runs with `--enable-precise-memory-info`). The engine's
 * Wasm memory is the largest `__tnWasmMemoryBytes()` any context exposes: pthreads share one
 * memory, so a sum would count it once per thread.
 */
export async function browserMemorySample(label: string, page: Page): Promise<IMemorySample> {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("HeapProfiler.collectGarbage");
    const { usedSize } = await session.send("Runtime.getHeapUsage");
    const read = () => ({
      js: (performance as { memory?: { usedJSHeapSize?: number } }).memory?.usedJSHeapSize,
      wasm: (globalThis as { __tnWasmMemoryBytes?: () => number }).__tnWasmMemoryBytes?.(),
    });
    // A pthread parked in Atomics.wait never answers; give each worker a moment and skip the silent ones.
    const answer = <T>(work: Promise<T>): Promise<T | undefined> =>
      Promise.race([work, new Promise<undefined>((resolve) => setTimeout(resolve, WORKER_ANSWER_MS))]);
    const readings = [
      await page.evaluate(read),
      ...(await Promise.all(page.workers().map((worker) => answer(worker.evaluate(read))))).filter(
        (reading): reading is ReturnType<typeof read> => reading !== undefined,
      ),
    ];
    const workers = readings.slice(1).map((reading) => reading.js).filter((js): js is number => typeof js === "number" && js > 0);
    const wasm = Math.max(0, ...readings.map((reading) => (typeof reading.wasm === "number" ? reading.wasm : 0)));
    return {
      jsHeapBytes: usedSize,
      label,
      ...(wasm > 0 ? { wasmHeapBytes: wasm } : {}),
      ...(workers.length > 0 ? { workerJsHeapBytes: workers.reduce((sum, js) => sum + js, 0) } : {}),
    };
  } finally {
    await session.detach();
  }
}
