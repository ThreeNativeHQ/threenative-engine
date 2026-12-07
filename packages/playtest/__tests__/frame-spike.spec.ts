import { describe, expect, test } from "vitest";
import { loadPlaytestScenario } from "../src/index.js";
import { evaluatePerformanceAssertion } from "../src/evaluators/render-evidence.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

/** A steady 6 ms frame, split the way core's frame budget splits it. */
function frame(update: number, render: number, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { frameMs: 16.7, phases: { hostGap: 10, overlay: 0.2, render, residual: 0.3, update }, ...extra };
}

function steady(count: number): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, at) => frame(1.5 + (at % 3) * 0.1, 4, { sequence: 100 + at }));
}

function spike(samples: readonly unknown[]) {
  const result = evaluatePerformanceAssertion({ maxFrameSpikeRatio: 2.5 }, samples, "lab");
  const assertion = result.assertions.find(({ id }) => id === "performance.maxFrameSpikeRatio");
  return { assertion, diagnostics: result.diagnostics };
}

describe("performance.maxFrameSpikeRatio", () => {
  test("passes a steady run", () => {
    const { assertion } = spike(steady(120));
    expect(assertion?.pass).toBe(true);
    expect(assertion?.details).toMatchObject({ frames: 120, expected: 2.5 });
  });

  test("fails a deliberately injected hitch and names that frame, its phases and its events", () => {
    const samples = steady(120);
    const events = [{ cause: "autoBatch.giveBack", ms: 41.2, objects: 38 }];
    samples[73] = frame(1.5, 45, { events, sequence: 173 });
    const { assertion, diagnostics } = spike(samples);
    expect(assertion?.pass).toBe(false);
    expect(assertion?.details).toMatchObject({
      worstFrame: { costMs: 47, events, index: 73, sequence: 173 },
    });
    expect(diagnostics[0]?.message).toContain("frame 73 (sequence 173)");
    expect(diagnostics[0]?.message).toContain("autoBatch.giveBack");
  });

  test("never trims the stall: one bad frame in a long run still fails", () => {
    const samples = steady(1_000);
    samples[999] = frame(1.5, 30);
    expect(spike(samples).assertion?.pass).toBe(false);
  });

  test("floors the median, so a cheap scene is not failed by timer resolution", () => {
    // A 0.3 ms median and a 9 ms frame: 30x the median, but under 2.5x the 4 ms floor.
    const samples = Array.from({ length: 100 }, () => frame(0.1, 0.1));
    samples[50] = frame(0.5, 8.5);
    expect(spike(samples).assertion?.pass).toBe(true);
  });

  test("fails closed on too few frames, and on frames with no phase split", () => {
    expect(spike(steady(59)).assertion?.pass).toBe(false);
    // Presented frames with no engine split are a lane that measured nothing, not a steady run.
    const bare = Array.from({ length: 120 }, () => ({ frameMs: 16.7 }));
    const { assertion, diagnostics } = spike(bare);
    expect(assertion?.pass).toBe(false);
    expect(diagnostics.some((d) => d.code === "TN_PLAYTEST_PERFORMANCE_SAMPLES_MISSING")).toBe(true);
    expect(spike([]).assertion?.pass).toBe(false);
  });

  test("refuses a ratio under one at load", async () => {
    const dir = await makeTempDir("spike-ratio");
    const path = join(dir, "bad.playtest.json");
    const scenario = {
      assert: { performance: { maxFrameSpikeRatio: 0.5 } },
      name: "bad",
      schemaVersion: 1,
      steps: [{ kind: "wait", label: "w", waitTicks: 10 }],
      target: "web",
    };
    await writeFile(path, JSON.stringify(scenario));
    await expect(loadPlaytestScenario(dir, "bad.playtest.json")).rejects.toThrow(/maxFrameSpikeRatio/);
  });
});
