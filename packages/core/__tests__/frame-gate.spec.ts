import { describe, expect, it } from "vitest";
import { FrameGate } from "../src/frame-gate.js";
import { rendererFrameGateSkips } from "../src/renderer.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("FrameGate (three's WebGPU lane)", () => {
  it("draws every frame while the GPU keeps up", async () => {
    const gate = new FrameGate(() => Promise.resolve());
    let declined = 0;
    for (let frame = 0; frame < 300; frame += 1) {
      const now = frame * 2;
      if (gate.decline(now)) declined += 1;
      else gate.submitted(now);
      await settle();
    }
    expect(declined).toBe(0);
    expect(gate.unfinished).toBeLessThanOrEqual(1);
  });

  it("declines once the GPU falls behind, and never queues more than six frames", () => {
    // A GPU that never reports done: an uncapped page would otherwise block inside its next submit.
    const gate = new FrameGate(() => new Promise(() => {}));
    let drawn = 0;
    for (let frame = 0; frame < 200; frame += 1) {
      const now = frame * 1.25;
      if (!gate.decline(now)) {
        gate.submitted(now);
        drawn += 1;
      }
    }
    expect(drawn).toBeLessThanOrEqual(6);
    expect(gate.unfinished).toBeLessThanOrEqual(6);
    expect(gate.skips).toBe(200 - drawn);
  });

  it("learns a steady late signal instead of calling it a backlog", async () => {
    // The work-done promise resolves a steady 75 ms after each submit while the loop runs at 60 Hz.
    let clock = 0;
    const pending: Array<{ at: number; resolve: () => void }> = [];
    const gate = new FrameGate(
      () => new Promise<void>((resolve) => pending.push({ at: clock + 75, resolve })),
    );
    let declined = 0;
    for (let frame = 0; frame < 600; frame += 1) {
      clock = frame * (1000 / 60);
      while (pending.length > 0 && (pending[0] as { at: number }).at <= clock)
        (pending.shift() as { resolve: () => void }).resolve();
      await settle();
      if (gate.decline(clock)) declined += 1;
      else gate.submitted(clock);
    }
    // Only the first frames, before any frame completed, run on the plain age rule.
    expect(declined).toBeLessThan(30);
  });

  it("reports nothing for a renderer it does not gate", () => {
    expect(rendererFrameGateSkips({})).toBeUndefined();
    expect(rendererFrameGateSkips({ info: { engine: { frameGateSkips: 3 } } })).toBe(3);
  });
});
