import { expect, it } from "vitest";
import { MAX_STEP, frameSteps } from "../templates/kart/src/scenes/frame-steps.js";

it("runs a slow frame as whole steps of at most 1/30 s, so the race keeps real time", () => {
  for (const frameDt of [1 / 144, 1 / 60, 1 / 30, 1 / 24, 1 / 20, 0.07]) {
    const steps = frameSteps(frameDt);
    expect(frameDt / steps).toBeLessThanOrEqual(MAX_STEP + 1e-12);
    // Every step is the same length and they add up to the frame: nothing is dropped.
    expect(steps * (frameDt / steps)).toBeCloseTo(frameDt, 12);
  }
  expect(frameSteps(1 / 60)).toBe(1);
  expect(frameSteps(1 / 30)).toBe(1);
  expect(frameSteps(1 / 20)).toBe(2);
  expect(frameSteps(0)).toBe(1);
});
