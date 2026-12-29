// Alone in its file, so that a start page with only the settings does not load the whole frame budget.
import type { IFrameBudgetSummary } from "./frame-budget.js";

/** The part of a frame report that says how fast the game drew. */
export type DrawWindow = {
  readonly drawn: Pick<IFrameBudgetSummary, "samples" | "mean" | "max">;
  readonly surface?: { readonly compiling?: boolean; readonly recording?: boolean };
  readonly targetFps?: number;
};

/** Flag sustained misses without changing the game's settings. */
export function createSlowdownMonitor(): {
  ignore(): void;
  observe(report: DrawWindow, targetFps?: number): boolean;
  /** Milliseconds of a drawn frame in the better one of the slow windows in a row. */
  pace(): number;
} {
  let slow = 0;
  let pace = 0;
  let excluded = false;
  return {
    ignore() {
      excluded = true;
    },
    pace: () => pace,
    observe(report, targetFps = report.targetFps ?? 60) {
      const { samples, mean, max } = report.drawn;
      const skip =
        excluded ||
        report.surface?.compiling ||
        report.surface?.recording ||
        samples < 5 ||
        !(targetFps > 0);
      excluded = false;
      if (skip) return false;
      const trimmedMean = (mean * samples - max) / (samples - 1);
      slow = trimmedMean > 1000 / (0.95 * targetFps) ? slow + 1 : 0;
      pace = slow > 1 ? Math.min(pace, trimmedMean) : trimmedMean;
      if (slow < 2) return false;
      slow = 0;
      return true;
    },
  };
}
