import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ICtx } from "../src/scriptw.js";

let clock = 0;
beforeEach(() => {
  clock = 0;
  vi.stubGlobal("playerClock", () => clock);
  vi.stubGlobal("playerSurfaceSize", () => 1280);
  vi.stubGlobal("playerSurfaceHeight", () => 720);
  vi.stubGlobal("playerInput", () => 0);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ScriptW startup holds", () => {
  it("does not expire a hold on one blocked frame, so its work still gets a turn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { startup } = new ICtx(() => () => undefined);
    const turns: Array<() => void> = [];
    startup.hold("cockpit", new Promise<void>((resolve) => turns.push(resolve)), 45_000);
    clock = 98; // A CPU driver compiles the first world frame for this long inside one present.
    startup.presented();
    expect(startup.phase).toBe("loading");
    turns[0]?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(startup.phase).toBe("ready");
    expect(warn).not.toHaveBeenCalled();
  });

  it("still expires and names a hold that never settles", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { startup } = new ICtx(() => () => undefined);
    startup.hold("stuck", new Promise<void>(() => undefined), 2_000);
    for (const now of [0.5, 1, 1.5]) {
      clock = now;
      startup.presented();
    }
    expect(startup.phase).toBe("loading");
    clock = 2;
    startup.presented();
    expect(startup.phase).toBe("ready");
    expect(warn).toHaveBeenCalledWith("TN_STARTUP_HOLD_EXPIRED stuck");
  });
});
