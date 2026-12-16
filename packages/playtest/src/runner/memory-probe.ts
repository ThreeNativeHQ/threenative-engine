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
  readonly rssBytes?: number;
  readonly rssPeakBytes?: number;
}

const BYTES_PER_MB = 1024 * 1024;

export function memoryOutFile(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const file = env[MEMORY_OUT_ENV];
  return file === undefined || file === "" ? undefined : file;
}

export function recordMemorySample(file: string, sample: IMemorySample): void {
  appendFileSync(file, `${JSON.stringify(sample)}\n`);
}

/** The player process's `VmRSS` and `VmHWM`, read from `/proc/<pid>/status`. */
export function rssSample(label: string, pid: number, procRoot = "/proc"): IMemorySample {
  const { rssMb, rssPeakMb } = parseProcStatusMemory(readFileSync(`${procRoot}/${pid}/status`, "utf8"));
  return { label, rssBytes: Math.round(rssMb * BYTES_PER_MB), rssPeakBytes: Math.round(rssPeakMb * BYTES_PER_MB) };
}

/** The page's JS heap after a collection, and the engine's Wasm memory when the page exposes it. */
export async function browserMemorySample(label: string, page: Page): Promise<IMemorySample> {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("HeapProfiler.collectGarbage");
    const { usedSize } = await session.send("Runtime.getHeapUsage");
    const wasm = await page.evaluate(
      () => (globalThis as { __tnWasmMemoryBytes?: () => number }).__tnWasmMemoryBytes?.(),
    );
    return { jsHeapBytes: usedSize, label, ...(typeof wasm === "number" && wasm > 0 ? { wasmHeapBytes: wasm } : {}) };
  } finally {
    await session.detach();
  }
}
