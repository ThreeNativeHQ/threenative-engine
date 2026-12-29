import { describe, expect, test } from "vitest";
import { evaluatePerformanceAssertion } from "../src/evaluators/render-evidence.js";

const steady = (count: number): Array<Record<string, unknown>> =>
  Array.from({ length: count }, (_, at) => ({
    frameMs: 16.7,
    phases: { hostGap: 10, overlay: 0.2, render: 4, residual: 0.3, update: 1.5 },
    sequence: at,
  }));

function run(samples: readonly unknown[], lane?: { display: "real" | "virtual"; target: "browser" }) {
  const result = evaluatePerformanceAssertion(
    { maxFrameMs: 50, maxFreezes: 0 },
    samples,
    "lab",
    lane,
  );
  const of = (id: string) => result.assertions.find((assertion) => assertion.id === `performance.${id}`);
  return { diagnostics: result.diagnostics, freezes: of("maxFreezes"), longest: of("maxFrameMs") };
}

describe("performance.maxFrameMs and performance.maxFreezes", () => {
  test("pass a steady run", () => {
    const { freezes, longest } = run(steady(120));
    expect(longest).toMatchObject({ details: { actual: 16.7, expected: 50 }, pass: true });
    expect(freezes).toMatchObject({ details: { actual: 0, expected: 0 }, pass: true });
  });

  test("fail a freeze and name its frame and the work in it", () => {
    const samples = steady(120);
    samples[73] = {
      ...samples[73],
      events: [{ cause: "merge.byMaterial", ms: 180, objects: 214 }],
      frameMs: 196,
    };
    samples[80] = { ...samples[80], frameMs: 60 };
    const { diagnostics, freezes, longest } = run(samples);
    expect(longest).toMatchObject({ details: { actual: 196 }, pass: false });
    expect(freezes).toMatchObject({ details: { actual: 2 }, pass: false });
    expect(diagnostics[0]?.message).toContain("frame 73");
    expect(diagnostics[0]?.message).toContain("merge.byMaterial 180 ms");
  });

  test("read the frame's own cost on the runner's virtual display, whose timer is not the game's", () => {
    const samples = steady(120);
    samples[73] = { ...samples[73], frameMs: 196 };
    expect(run(samples, { display: "virtual", target: "browser" }).longest?.pass).toBe(true);
    samples[74] = { frameMs: 16.7, phases: { render: 90, update: 2 } };
    expect(run(samples, { display: "virtual", target: "browser" }).freezes?.pass).toBe(false);
  });

  test("fail closed on too few frames, and on a virtual display without a phase split", () => {
    for (const { freezes, longest } of [
      run(steady(59)),
      run([]),
      run(
        Array.from({ length: 120 }, () => ({ frameMs: 16.7 })),
        { display: "virtual", target: "browser" },
      ),
    ]) {
      expect(longest?.pass).toBe(false);
      expect(freezes?.pass).toBe(false);
    }
  });
});
