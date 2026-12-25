import { describe, expect, it, vi } from "vitest";
import { Follower } from "../templates/squad-commander/src/entities/Follower.js";

describe("squad-commander crowd grounding", () => {
  it("hands each follower's grounding to the squad's one batch", () => {
    const applyGrounding = vi.fn();
    const request = { dt: 1 / 60, group: {}, snap: {}, surfaceY: 0 };
    const follower = {
      animateRig: vi.fn(),
      conventions: { applyGrounding, grounding: () => request },
      state: "idle",
      velocity: { x: 0, z: 0 },
    };
    const grounded: unknown[] = [];
    Follower.prototype.animate.call(follower as never, 1 / 60, false, grounded as never);
    expect(grounded).toEqual([request]);
    expect(applyGrounding).not.toHaveBeenCalled();
  });
});
