import { describe, expect, it, vi } from "vitest";
import { openPlaytestBatchSession } from "../src/runner/runner.js";

describe("multi-scenario batch session (PRD-958)", () => {
  it("launches one browser for scenarios with equal flags and relaunches only when the flags change", async () => {
    const launched: Array<{ close: ReturnType<typeof vi.fn>; connected: boolean; isConnected: () => boolean }> = [];
    const launch = vi.fn(async () => {
      const browser = { close: vi.fn(async () => { browser.connected = false; }), connected: true, isConnected: () => browser.connected };
      launched.push(browser);
      return browser as never;
    });
    const batch = await openPlaytestBatchSession(false, launch);
    const first = await batch.browser(["--a"], false);
    expect(await batch.browser(["--a"], false)).toBe(first);
    expect(await batch.browser(["--a"], false)).toBe(first);
    expect(batch.launches).toBe(1);
    // New flags close the old process before the next launch: one live browser at a time.
    const second = await batch.browser(["--b"], false);
    expect(second).not.toBe(first);
    expect(launched[0]!.close).toHaveBeenCalledOnce();
    // A browser that died between scenarios is replaced, not reused.
    launched[1]!.connected = false;
    await batch.browser(["--b"], false);
    expect(batch.launches).toBe(3);
    await batch.close();
    expect(launched[2]!.close).toHaveBeenCalledOnce();
    expect(launched.every((browser) => !browser.isConnected())).toBe(true);
  });
});
