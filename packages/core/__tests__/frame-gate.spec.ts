import { PerspectiveCamera, Scene } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FrameGate } from "../src/frame-gate.js";
import { rendererFrameGateSkips } from "../src/renderer.js";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** How often three frames ask the queue for its work-done signal, on the web or on the native host. */
async function workDoneCalls(native: unknown): Promise<number> {
  vi.resetModules();
  // A phone's browser in the web case: only the native host may drop the gate.
  vi.stubGlobal("navigator", { gpu: {}, userAgent: "Mozilla/5.0 (Linux; Android 16; Pixel 8)" });
  vi.stubGlobal("__THREENATIVE_NATIVE__", native);
  const { createRenderer } = await import("../src/renderer.js");
  const onSubmittedWorkDone = vi.fn(async () => undefined);
  const canvas = new EventTarget() as HTMLCanvasElement;
  const render = vi.fn();
  const renderer = await createRenderer({
    canvas,
    webgpuFactory: () => ({
      backend: { device: { queue: { onSubmittedWorkDone } } },
      domElement: canvas,
      init: async () => undefined,
      render,
      setSize: () => undefined,
    }),
  });
  for (let frame = 0; frame < 3; frame += 1) renderer.render(new Scene(), new PerspectiveCamera());
  expect(render).toHaveBeenCalledTimes(3);
  renderer.dispose();
  return onSubmittedWorkDone.mock.calls.length;
}

describe("FrameGate (three's WebGPU lane)", () => {
  it("stays off a phone, whose work-done call blocks until the GPU finishes", async () => {
    const platform = { formFactor: "mobile", maxTouchPoints: 5, os: "android", runtime: "native" };
    expect(await workDoneCalls({ platform })).toBe(0);
    // A headless desktop host presents nothing, so the wait is what bounds its queue.
    const desktop = { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" };
    expect(await workDoneCalls({ platform: desktop })).toBe(3);
    expect(await workDoneCalls(undefined)).toBe(3);
  });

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
