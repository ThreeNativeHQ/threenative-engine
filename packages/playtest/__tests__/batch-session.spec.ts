import { describe, expect, it, vi } from "vitest";
import type { IPlaytestScenario } from "../src/index.js";
import { openPlaytestBatchSession, standaloneBatchConcurrency } from "../src/runner/runner.js";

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

  it("launches a fresh browser after restart for a stalled software GPU", async () => {
    const launched: Array<{ close: ReturnType<typeof vi.fn>; isConnected: () => boolean }> = [];
    const launch = vi.fn(async () => {
      let connected = true;
      const browser = { close: vi.fn(async () => { connected = false; }), isConnected: () => connected };
      launched.push(browser);
      return browser as never;
    });
    const batch = await openPlaytestBatchSession(false, launch);
    const first = await batch.browser(["--a"], false);
    await batch.restart?.();
    expect(launched[0]!.close).toHaveBeenCalledOnce();
    const second = await batch.browser(["--a"], false);
    expect(second).not.toBe(first);
    expect(batch.launches).toBe(2);
    await batch.close();
  });

  // PRD-987: parallel scenarios ask for the shared browser at the same moment. Serializing the
  // calls is what keeps that one launch instead of one per caller.
  it("launches one browser for concurrent callers with equal flags", async () => {
    let release: (() => void) | undefined;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    const launch = vi.fn(async () => {
      await ready;
      return { close: vi.fn(async () => undefined), isConnected: () => true } as never;
    });
    const batch = await openPlaytestBatchSession(false, launch);
    const asked = Promise.all([
      batch.browser(["--a"], false),
      batch.browser(["--a"], false),
      batch.browser(["--a"], false),
    ]);
    release?.();
    const browsers = await asked;
    expect(batch.launches).toBe(1);
    expect(new Set(browsers).size).toBe(1);
    await batch.close();
  });
});

describe("parallel --no-screenshots batches (PRD-987)", () => {
  const scenario = (performance?: unknown) =>
    ({
      steps: [],
      ...(performance === undefined ? {} : { assert: { performance } }),
    }) as unknown as IPlaytestScenario;
  const config = (captureArtifactScreenshots: boolean | undefined) =>
    ({ projectPath: ".", scenarioPath: "s.playtest.json", captureArtifactScreenshots }) as never;

  it("stays serial when the run takes screenshots", () => {
    expect(standaloneBatchConcurrency(config(true), [scenario()])).toBe(1);
    expect(standaloneBatchConcurrency(config(undefined), [scenario()])).toBe(1);
  });

  it("runs a no-screenshots batch several scenarios at a time", () => {
    const scenarios = Array.from({ length: 9 }, () => scenario());
    expect(standaloneBatchConcurrency(config(false), scenarios)).toBe(4);
    process.env.TN_PLAYTEST_BATCH_CONCURRENCY = "2";
    try {
      expect(standaloneBatchConcurrency(config(false), scenarios)).toBe(2);
    } finally {
      Reflect.deleteProperty(process.env, "TN_PLAYTEST_BATCH_CONCURRENCY");
    }
    // Never more workers than scenarios.
    expect(standaloneBatchConcurrency(config(false), [scenario(), scenario()])).toBe(2);
  });

  it("stays serial when any scenario measures a performance ceiling", () => {
    expect(
      standaloneBatchConcurrency(config(false), [
        scenario(),
        scenario({ performance: { maxFrameMs: 16 } }),
      ]),
    ).toBe(1);
  });
});
