import { describe, expect, it, vi } from "vitest";
import { StartupReadiness } from "../src/startup-readiness.js";

describe("StartupReadiness", () => {
  it.each(["compile", "hold", "warmup"])("cancels timers and late %s completion", async (phase) => {
    vi.useFakeTimers();
    try {
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const readiness = new StartupReadiness({
        stableFrames: 1,
        settled: () => false,
        afterHolds: () => pending,
      });
      const ready = vi.fn();
      const failed = vi.fn();
      void readiness.whenReady().then(ready, failed);
      if (phase !== "compile")
        readiness.hold("view", phase === "hold" ? pending : Promise.resolve());
      readiness.start(phase === "compile" ? () => pending : undefined);
      await Promise.resolve();
      readiness.observe(1);
      readiness.cancel();
      readiness.cancel();
      expect(vi.getTimerCount()).toBe(0);
      finish();
      await vi.advanceTimersByTimeAsync(60_000);
      readiness.observe(1);
      readiness.observe(1);
      expect(vi.getTimerCount()).toBe(0);
      expect(ready).not.toHaveBeenCalled();
      expect(failed).not.toHaveBeenCalled();
      expect(readiness.ready).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["world", "hold"])(
    "reveals after the window when required %s settlement never arrives, and says so",
    async (missing) => {
      vi.useFakeTimers();
      try {
        let resident = true;
        const readiness = new StartupReadiness({
          stableFrames: 1,
          stableWindowMs: 100,
          settled: () => missing !== "world",
        });
        readiness.hold("view", () => resident);
        const ready = vi.fn();
        const failed = vi.fn();
        void readiness.whenReady().then(ready, failed);
        readiness.start();
        readiness.observe(1);
        resident = missing !== "hold";
        readiness.observe(1);
        await vi.advanceTimersByTimeAsync(99);
        expect(ready).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        // A slow settlement costs a late shadow or prop, never a game that does not start.
        expect(ready).toHaveBeenCalledTimes(1);
        expect(failed).not.toHaveBeenCalled();
        expect(readiness.ready).toBe(true);
        expect(readiness.timedOut).toBe("settlement");
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(["settlement", "warmup", "frame window"])(
    "does not spend the %s bound while the tab is hidden, and spends it again once shown",
    async (wait) => {
      // A hidden tab runs no frame, so nothing these bounds wait for can arrive (TN_STARTUP_LATE).
      vi.useFakeTimers();
      const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
      const show = (state: string): void => {
        page.visibilityState = state;
        page.dispatchEvent(new Event("visibilitychange"));
      };
      vi.stubGlobal("document", page);
      const readiness = new StartupReadiness({
        stableFrames: 1,
        stableWindowMs: 100,
        ...(wait === "settlement" ? { settled: () => false } : {}),
        ...(wait === "warmup" ? { afterHolds: () => new Promise<void>(() => undefined) } : {}),
      });
      try {
        readiness.hold("view", () => true);
        readiness.start();
        if (wait !== "frame window") readiness.observe(1);
        await vi.advanceTimersByTimeAsync(50);
        show("hidden");
        await vi.advanceTimersByTimeAsync(60_000);
        readiness.observe(1_000);
        expect(readiness.ready).toBe(false);
        expect(readiness.timedOut).toBeUndefined();
        show("visible");
        await vi.advanceTimersByTimeAsync(99);
        expect(readiness.ready).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(readiness.ready).toBe(true);
        expect(readiness.timedOut).toBe(wait === "frame window" ? undefined : wait);
      } finally {
        readiness.cancel();
        expect(vi.getTimerCount()).toBe(0);
        vi.unstubAllGlobals();
        vi.useRealTimers();
      }
    },
  );

  it("requires two quiet rendered polls after warm-up and resets for late work", async () => {
    let shadowSettled = false;
    let resident = true;
    let finishWarmup!: () => void;
    const readiness = new StartupReadiness({
      stableFrames: 1,
      settled: () => shadowSettled,
      afterHolds: () =>
        new Promise<void>((resolve) => {
          finishWarmup = resolve;
        }),
    });
    readiness.hold("view", () => resident);
    readiness.start();
    readiness.observe(1);
    expect(readiness.ready).toBe(false);
    finishWarmup();
    for (let i = 0; i < 4; i++) await Promise.resolve();
    shadowSettled = true;
    readiness.observe(1);
    expect(readiness.ready).toBe(false);
    resident = false;
    readiness.observe(1);
    resident = true;
    readiness.observe(1);
    expect(readiness.ready).toBe(false);
    shadowSettled = false;
    readiness.observe(1);
    shadowSettled = true;
    readiness.observe(1);
    expect(readiness.ready).toBe(false);
    readiness.observe(1);
    expect(readiness.ready).toBe(true);
    await readiness.whenReady();
  });

  it("waits for compile work and consecutive in-budget frames", async () => {
    let resolveCompile: () => void = () => undefined;
    const readiness = new StartupReadiness({
      compileBudgetMs: 1_000,
      frameBudgetMs: 50,
      stableFrames: 3,
    });
    let ready = false;
    void readiness.whenReady().then(() => {
      ready = true;
    });

    readiness.start(
      () =>
        new Promise<void>((resolve) => {
          resolveCompile = resolve;
        }),
    );
    readiness.observe(1);
    readiness.observe(1);
    readiness.observe(1);
    await Promise.resolve();
    expect(ready).toBe(false);

    resolveCompile();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    readiness.observe(50);
    readiness.observe(51);
    readiness.observe(50);
    readiness.observe(50);
    expect(ready).toBe(false);
    readiness.observe(50);
    for (let index = 0; index < 2; index += 1) await Promise.resolve();

    expect(ready).toBe(true);
  });

  it("does not wait forever for a native compile promise", async () => {
    vi.useFakeTimers();
    try {
      const readiness = new StartupReadiness({
        compileBudgetMs: 100,
        frameBudgetMs: 50,
        stableFrames: 2,
      });
      let ready = false;
      void readiness.whenReady().then(() => {
        ready = true;
      });

      readiness.start(() => new Promise<void>(() => undefined));
      vi.advanceTimersByTime(100);
      await Promise.resolve();
      readiness.observe(50);
      readiness.observe(50);
      await Promise.resolve();

      expect(ready).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait forever when no frame meets the budget", async () => {
    // A low-end host can run its whole steady state above the frame budget; the loading screen
    // still has to come down eventually or every template's world pass stays skipped for good.
    vi.useFakeTimers();
    try {
      const readiness = new StartupReadiness({
        compileBudgetMs: 1_000,
        frameBudgetMs: 50,
        stableFrames: 2,
        stableWindowMs: 2_000,
      });
      let ready = false;
      void readiness.whenReady().then(() => {
        ready = true;
      });

      readiness.start(() => undefined);
      await Promise.resolve();
      // Every frame misses the budget, which under the counting rule alone never reaches readiness.
      for (let index = 0; index < 10; index += 1) {
        readiness.observe(120);
      }
      await Promise.resolve();
      expect(ready).toBe(false);

      await vi.advanceTimersByTimeAsync(2_001);
      expect(ready).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the stable-window fallback once counting reaches readiness first", async () => {
    vi.useFakeTimers();
    try {
      const onSettled = vi.fn<() => void>();
      const readiness = new StartupReadiness({
        compileBudgetMs: 60_000,
        frameBudgetMs: 50,
        stableFrames: 2,
        stableWindowMs: 5_000,
      });
      void readiness.whenReady().then(onSettled);

      readiness.start(() => undefined);
      // Let the deferred compile settle so the frame counter starts counting.
      for (let index = 0; index < 3; index += 1) await Promise.resolve();
      readiness.observe(10);
      readiness.observe(10);
      await Promise.resolve();
      expect(readiness.ready).toBe(true);

      // The late fallback must not re-resolve or fire after counting already got there.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(onSettled).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("StartupReadiness holds", () => {
  /** Drive the framework's own gate to done, so only the holds are left. */
  const frameworkReady = async (readiness: StartupReadiness): Promise<void> => {
    readiness.start();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    for (let index = 0; index < 3; index += 1) readiness.observe(1);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
  };

  it("does not credit repeated, regressing or invalid observations, and freezes settled holds", async () => {
    let completed = 4;
    let observations = 0;
    let release = () => {};
    const readiness = new StartupReadiness();
    readiness.hold(
      "placements",
      new Promise<void>((resolve) => {
        release = resolve;
      }),
      120_000,
      () => {
        observations += 1;
        return completed;
      },
    );
    try {
      expect(readiness.workProgress).toBe(4);
      for (const measured of [4, 2, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        completed = measured;
        expect(readiness.workProgress).toBe(4);
      }
      completed = 8;
      expect(readiness.workProgress).toBe(8);
      completed = 9;
      release();
      await Promise.resolve();
      const frozenObservations = observations;
      completed = 10;
      expect(readiness.workProgress).toBe(9);
      expect(observations).toBe(frozenObservations);
    } finally {
      release();
    }
  });

  it("keeps the hold deadline even when completed work advances", async () => {
    vi.useFakeTimers();
    try {
      let completed = 0;
      const readiness = new StartupReadiness({ stableFrames: 1 });
      readiness.hold("placements", new Promise<void>(() => {}), 120_000, () => completed);
      readiness.start();
      readiness.observe(1);
      for (let slice = 0; slice < 5; slice += 1) {
        completed += 10;
        expect(readiness.workProgress).toBe(completed);
        await vi.advanceTimersByTimeAsync(20_000);
      }
      expect(readiness.pendingHolds).toEqual(["placements"]);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(readiness.holdReport).toEqual([{ label: "placements", expired: true }]);
      completed = 1_000;
      expect(readiness.workProgress).toBe(50);
    } finally {
      vi.useRealTimers();
    }
  });

  it("times each hold from registration to settlement", async () => {
    // PRD-998: the forest spent 11 s of a 15 s load in its holds, and nothing said which one.
    let clock = 1_000;
    const time = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      const readiness = new StartupReadiness({ stableFrames: 1 });
      let land: () => void = () => undefined;
      readiness.hold(
        "slow",
        new Promise<void>((resolve) => {
          land = resolve;
        }),
      );
      clock = 1_400;
      readiness.hold("never", new Promise<void>(() => undefined), 50);
      expect(readiness.holdTimings).toEqual([
        { label: "slow", startedMs: 1_000, settledMs: null, expired: false },
        { label: "never", startedMs: 1_400, settledMs: null, expired: false },
      ]);
      clock = 4_200;
      land();
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(readiness.holdTimings[0]).toEqual({
        label: "slow",
        startedMs: 1_000,
        settledMs: 4_200,
        expired: false,
      });
    } finally {
      time.mockRestore();
    }
  });

  it("keeps startup unresolved until the game's own work settles", async () => {
    const readiness = new StartupReadiness({ stableFrames: 3 });
    let ready = false;
    void readiness.whenReady().then(() => {
      ready = true;
    });
    let landDetail: () => void = () => undefined;
    readiness.hold(
      "detail-tier",
      new Promise<void>((resolve) => {
        landDetail = resolve;
      }),
    );

    await frameworkReady(readiness);
    // This is the whole defect: the framework is done, and the world is not.
    expect(readiness.frameworkReady).toBe(true);
    expect(readiness.ready).toBe(false);
    expect(ready).toBe(false);
    expect(readiness.pendingHolds).toEqual(["detail-tier"]);

    landDetail();
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(readiness.ready).toBe(true);
    expect(ready).toBe(true);
    expect(readiness.pendingHolds).toEqual([]);
    expect(readiness.holdReport).toEqual([{ expired: false, label: "detail-tier" }]);
  });

  it("resolves on a rejected hold rather than trapping the player behind it", async () => {
    const readiness = new StartupReadiness({ stableFrames: 3 });
    readiness.hold("detail-tier", Promise.reject(new Error("a texture 404'd")));
    await frameworkReady(readiness);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(readiness.ready).toBe(true);
    // Rejection is settlement, not expiry: the work finished, it just failed.
    expect(readiness.holdReport).toEqual([{ expired: false, label: "detail-tier" }]);
  });

  it("expires a hold that never settles, and says so", async () => {
    vi.useFakeTimers();
    try {
      const readiness = new StartupReadiness({ holdBudgetMs: 5_000, stableFrames: 3 });
      readiness.hold("never", new Promise<void>(() => undefined));
      readiness.start();
      await vi.advanceTimersByTimeAsync(1);
      for (let index = 0; index < 3; index += 1) readiness.observe(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(readiness.ready).toBe(false);
      await vi.advanceTimersByTimeAsync(5_001);
      expect(readiness.ready).toBe(true);
      expect(readiness.holdReport).toEqual([{ expired: true, label: "never" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for every hold, not just the last one registered", async () => {
    const readiness = new StartupReadiness({ stableFrames: 3 });
    let landSky: () => void = () => undefined;
    readiness.hold("detail-tier", Promise.resolve());
    readiness.hold(
      "sky",
      new Promise<void>((resolve) => {
        landSky = resolve;
      }),
    );
    await frameworkReady(readiness);
    expect(readiness.ready).toBe(false);
    expect(readiness.pendingHolds).toEqual(["sky"]);
    landSky();
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(readiness.ready).toBe(true);
  });

  it("refuses a duplicate label and a hold that arrives after startup resolved", async () => {
    const readiness = new StartupReadiness({ stableFrames: 3 });
    readiness.hold("detail-tier", Promise.resolve());
    expect(() => readiness.hold("detail-tier", Promise.resolve())).toThrow(
      /TN_STARTUP_HOLD_DUPLICATE/,
    );
    expect(() => readiness.hold("  ", Promise.resolve())).toThrow(/TN_STARTUP_HOLD_LABEL_INVALID/);
    await frameworkReady(readiness);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(readiness.ready).toBe(true);
    // Silently accepting this is what makes `timeline.readyMs` describe a moment nobody had.
    expect(() => readiness.hold("late", Promise.resolve())).toThrow(/TN_STARTUP_HOLD_TOO_LATE/);
  });

  it("changes nothing for a game that registers no hold", async () => {
    const readiness = new StartupReadiness({ stableFrames: 3 });
    await frameworkReady(readiness);
    expect(readiness.frameworkReady).toBe(true);
    expect(readiness.ready).toBe(true);
    expect(readiness.holdReport).toEqual([]);
  });

  it("resolves framework readiness before the holds, so a game can sequence work off it", async () => {
    // The deadlock this exists to prevent, in miniature. A game that starts its held work from
    // `whenReady()` is waiting for a gate that is waiting for it; only the hold budget breaks the
    // cycle, and it presents as a very slow asset load rather than as a hang.
    const readiness = new StartupReadiness({ stableFrames: 3 });
    const order: string[] = [];
    let landDetail: () => void = () => undefined;
    readiness.hold(
      "detail-tier",
      new Promise<void>((resolve) => {
        landDetail = resolve;
      }),
    );
    void readiness.whenFrameworkReady().then(() => {
      order.push("framework");
      // This is the shape a game wants: begin the tier once the framework is done competing for
      // the main thread, and let the gate wait for it.
      landDetail();
    });
    void readiness.whenReady().then(() => order.push("world"));

    readiness.start();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    for (let index = 0; index < 3; index += 1) readiness.observe(1);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    expect(order).toEqual(["framework", "world"]);
    expect(readiness.ready).toBe(true);
    expect(readiness.holdReport).toEqual([{ expired: false, label: "detail-tier" }]);
  });

  it("resolves framework readiness even while a hold is still outstanding", async () => {
    const readiness = new StartupReadiness({ stableFrames: 3 });
    let frameworkReady = false;
    readiness.hold("detail-tier", new Promise<void>(() => undefined));
    void readiness.whenFrameworkReady().then(() => {
      frameworkReady = true;
    });
    readiness.start();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    for (let index = 0; index < 3; index += 1) readiness.observe(1);
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    expect(frameworkReady).toBe(true);
    expect(readiness.ready).toBe(false);
  });

  it("warms again after the holds settle, before readiness resolves", async () => {
    // The defect this exists for: `hold()` buys a complete picture and leaves every material the
    // game attached behind the curtain still uncompiled, so the stalls move from the loading
    // screen into the walk. Measured on a 46,190-instance forest — 8 pipelines warmed, then 28
    // main-thread tasks over 40 ms in a minute of play, the worst 267 ms.
    const order: string[] = [];
    let releaseWarm: () => void = () => undefined;
    const readiness = new StartupReadiness({
      afterHolds: () => {
        order.push("warm-started");
        return new Promise<void>((resolve) => {
          releaseWarm = () => {
            order.push("warm-finished");
            resolve();
          };
        });
      },
      stableFrames: 3,
    });
    void readiness.whenReady().then(() => order.push("ready"));
    readiness.hold("detail-tier", Promise.resolve());

    readiness.start();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    for (let index = 0; index < 3; index += 1) readiness.observe(1);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    // Held work is done, the warm-up has begun, and readiness has NOT resolved.
    expect(order).toEqual(["warm-started"]);
    releaseWarm();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    expect(order).toEqual(["warm-started", "warm-finished", "ready"]);
  });

  it("rejects readiness when the second warm-up fails", async () => {
    const readiness = new StartupReadiness({
      afterHolds: () => {
        throw new Error("no renderer");
      },
      stableFrames: 3,
    });
    const rejected = expect(readiness.whenReady()).rejects.toThrow("no renderer");
    readiness.hold("detail-tier", Promise.resolve());
    readiness.start();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    for (let index = 0; index < 3; index += 1) readiness.observe(1);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    await rejected;
  });

  it("bounds a held warm-up that never settles, then still checks settlement", async () => {
    vi.useFakeTimers();
    try {
      let settled = false;
      const readiness = new StartupReadiness({
        afterHolds: () => new Promise<void>(() => undefined),
        settled: () => settled,
        stableFrames: 1,
        stableWindowMs: 20,
      });
      const ready = vi.fn();
      const failed = vi.fn();
      void readiness.whenReady().then(ready, failed);
      readiness.hold("detail-tier", Promise.resolve());
      readiness.start();
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
      readiness.observe(1);
      for (let index = 0; index < 6; index += 1) await Promise.resolve();

      await vi.advanceTimersByTimeAsync(20);
      expect(ready).not.toHaveBeenCalled();
      expect(readiness.timedOut).toBe("warmup");
      settled = true;
      readiness.observe(1);
      readiness.observe(1);
      await Promise.resolve();
      expect(ready).toHaveBeenCalledTimes(1);
      expect(failed).not.toHaveBeenCalled();
      expect(readiness.timedOut).toBe("warmup");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not warm a second time for a game that never held startup", async () => {
    let warms = 0;
    const readiness = new StartupReadiness({
      afterHolds: () => {
        warms += 1;
      },
      stableFrames: 3,
    });
    readiness.start();
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    for (let index = 0; index < 3; index += 1) readiness.observe(1);
    for (let index = 0; index < 6; index += 1) await Promise.resolve();
    // No holds means the framework's own pass already saw the whole scene; paying for it twice
    // would slow every game that does not stream, to fix a defect it does not have.
    expect(readiness.ready).toBe(true);
    expect(warms).toBe(0);
  });
});

describe("StartupReadiness predicate holds", () => {
  it("fails open if a previously true predicate throws during a quiet recheck", async () => {
    vi.useFakeTimers();
    const readiness = new StartupReadiness({
      stableFrames: 1,
      stableWindowMs: 100,
      settled: () => true,
    });
    const ready = vi.fn();
    const failed = vi.fn();
    void readiness.whenReady().then(ready, failed);
    try {
      let broken = false;
      readiness.hold("late-error", () => {
        if (broken) throw new Error("late hold error");
        return true;
      });
      readiness.start();
      readiness.observe(1);
      readiness.observe(1);
      expect(readiness.ready).toBe(false);
      broken = true;
      expect(() => readiness.observe(1)).not.toThrow();
      await Promise.resolve();
      expect(readiness.ready).toBe(true);
      expect(ready).toHaveBeenCalledOnce();
      expect(failed).not.toHaveBeenCalled();
      expect(readiness.holdReport).toEqual([{ label: "late-error", expired: false }]);
    } finally {
      readiness.cancel();
      vi.useRealTimers();
    }
  });

  it("keeps an expired false predicate fail-open during required-world quiet polls", async () => {
    vi.useFakeTimers();
    const readiness = new StartupReadiness({
      holdBudgetMs: 10,
      stableFrames: 1,
      stableWindowMs: 100,
      settled: () => true,
    });
    const ready = vi.fn();
    const failed = vi.fn();
    void readiness.whenReady().then(ready, failed);
    try {
      readiness.hold("never", () => false);
      readiness.start();
      readiness.observe(1);
      await vi.advanceTimersByTimeAsync(9);
      expect(readiness.holdReport).toEqual([{ label: "never", expired: false }]);
      expect(readiness.ready).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(readiness.holdReport).toEqual([{ label: "never", expired: true }]);
      readiness.observe(1);
      expect(readiness.ready).toBe(false);
      readiness.observe(1);
      await Promise.resolve();
      expect(readiness.ready).toBe(true);
      expect(ready).toHaveBeenCalledOnce();
      expect(failed).not.toHaveBeenCalled();
    } finally {
      readiness.cancel();
      vi.useRealTimers();
    }
  });

  it.each(["always throws", "throws once then returns false"])(
    "keeps a predicate that %s fail-open during required-world quiet polls",
    async (behavior) => {
      vi.useFakeTimers();
      const readiness = new StartupReadiness({
        stableFrames: 1,
        stableWindowMs: 100,
        settled: () => true,
      });
      const ready = vi.fn();
      const failed = vi.fn();
      void readiness.whenReady().then(ready, failed);
      try {
        let calls = 0;
        readiness.hold("broken", () => {
          calls += 1;
          if (behavior === "always throws" || calls === 1) throw new Error("lost hold");
          return false;
        });
        readiness.start();
        expect(() => readiness.observe(1)).not.toThrow();
        expect(readiness.holdReport).toEqual([{ label: "broken", expired: false }]);
        expect(readiness.ready).toBe(false);
        expect(() => readiness.observe(1)).not.toThrow();
        expect(readiness.ready).toBe(false);
        expect(() => readiness.observe(1)).not.toThrow();
        await Promise.resolve();
        expect(readiness.ready).toBe(true);
        expect(ready).toHaveBeenCalledOnce();
        expect(failed).not.toHaveBeenCalled();
      } finally {
        readiness.cancel();
        vi.useRealTimers();
      }
    },
  );

  // A game observed its spawn gate only in afterPhysics; the playtest's deterministic clock advances
  // no fixed step while startup is held, so the gate never ran and the hold met its 120 s deadline.
  // A predicate hold is polled on every rendered frame, so no simulation tick is involved.
  it("releases a predicate hold on the first frame it reads true", async () => {
    const readiness = new StartupReadiness({
      compileBudgetMs: 1_000,
      frameBudgetMs: 50,
      stableFrames: 1,
    });
    let ready = false;
    void readiness.whenReady().then(() => {
      ready = true;
    });
    let spawned = false;
    readiness.hold("spawn", () => spawned, 60_000);
    readiness.start();
    for (let frame = 0; frame < 5; frame += 1) readiness.observe(1);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(ready).toBe(false);
    spawned = true;
    readiness.observe(1);
    readiness.observe(1);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(ready).toBe(true);
  });

  it("fails open when the predicate throws", async () => {
    const readiness = new StartupReadiness({
      compileBudgetMs: 1_000,
      frameBudgetMs: 50,
      stableFrames: 1,
    });
    let ready = false;
    void readiness.whenReady().then(() => {
      ready = true;
    });
    readiness.hold("broken", () => {
      throw new Error("lost");
    });
    readiness.start();
    readiness.observe(1);
    readiness.observe(1);
    for (let index = 0; index < 4; index += 1) await Promise.resolve();
    expect(ready).toBe(true);
  });
});

describe("StartupReadiness image holds", () => {
  /**
   * The defect this exists for: compile and the sustained-frame window both finished on a renderer whose
   * first world picture was still cold. On the Wasm engine the post chain's exposure target read
   * `[0, -1, -2.473931, 0]` — log exposure 0, luminance -1, unsettled — and the cover lifted on frames of
   * 185 and 124 mean brightness before the settled 108. Frames are no answer either: the engine draws
   * dozens of hidden frames the player never sees.
   */
  it("does not reveal a cold renderer when compile and stable timers finish", async () => {
    vi.useFakeTimers();
    try {
      // The renderer's own answer, in the shape core's seam composes it: an ordinary submission drawn after
      // the hold engaged, that frame's shadow inputs initialized, and the meter measured within 3% of its
      // target. `submissions` starts at the generation the hold was engaged on.
      const engagedOn = 7;
      const targetStops = -0.483164;
      const renderer = {
        exposure: undefined as number | undefined,
        shadowsReady: false,
        submissions: 7,
      };
      const imageReady = (): boolean =>
        renderer.submissions > engagedOn &&
        renderer.shadowsReady &&
        renderer.exposure !== undefined &&
        Math.abs(renderer.exposure - targetStops) <= Math.log2(1.03);
      const readiness = new StartupReadiness({
        compileBudgetMs: 1_000,
        frameBudgetMs: 50,
        imageReady,
        stableFrames: 2,
        stableWindowMs: 1_000,
      });
      let ready = false;
      void readiness.whenReady().then(() => {
        ready = true;
      });

      readiness.start();
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
      for (let frame = 0; frame < 4; frame += 1) readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      // The framework's own work is done, on time, and the picture is still cold.
      expect(readiness.frameworkReady).toBe(true);
      expect(readiness.ready).toBe(false);
      expect(ready).toBe(false);

      // Both bounded timers have spent themselves: neither may release a picture the renderer calls cold. (The
      // wait measured here stays inside `STARTUP_IMAGE_TIMEOUT_MS`, the deadline case that follows.)
      await vi.advanceTimersByTimeAsync(2_500);
      expect(ready).toBe(false);

      // Frames that drew no world: a declined frame, the loading cover's overlay and an environment bake
      // step all leave the submission count where it was, however many of them the cold start lasts.
      for (let frame = 0; frame < 12; frame += 1) readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(ready).toBe(false);

      // One input at a time, in the order the engine produces them: the submission first ...
      renderer.submissions = engagedOn + 1;
      readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(ready).toBe(false);
      // ... then the shadow pages ...
      renderer.shadowsReady = true;
      readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(ready).toBe(false);
      // ... then a measurement that is settled but 10% off. `settled` alone permits this; 3% does not.
      renderer.exposure = targetStops + Math.log2(1.1);
      readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(ready).toBe(false);

      // The measured target itself is what releases the cover.
      renderer.exposure = targetStops + 0.02;
      readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(ready).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * The image wait has a deadline, because a real game can leave it outstanding forever: a fully black or
   * unlit opening (a menu, space) whose meter never measures, a sun that moves every frame (every virtual
   * shadow level resets on an exact direction change and only one is granted per frame), a target that keeps
   * moving. A cover that waits on one of those is a launch that never ends, so the deadline reveals the world
   * and says in one line which input never arrived.
   */
  it("reveals at the image deadline and names the input that never arrived", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      // A black opening: the shadow pages map, the world draws, and the meter never measures.
      const imageReady = (): {
        exposureSettled: boolean;
        ready: boolean;
        shadowInputsReady: boolean;
      } => ({ exposureSettled: false, ready: false, shadowInputsReady: true });
      const readiness = new StartupReadiness({
        compileBudgetMs: 1_000,
        frameBudgetMs: 50,
        imageReady,
        stableFrames: 2,
        stableWindowMs: 1_000,
      });
      let ready = false;
      void readiness.whenReady().then(() => {
        ready = true;
      });

      readiness.start();
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
      for (let frame = 0; frame < 4; frame += 1) readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(readiness.frameworkReady).toBe(true);

      // Up to the deadline the renderer's own answer still rules: both bounded timers spent, no reveal.
      await vi.advanceTimersByTimeAsync(2_500);
      expect(ready).toBe(false);
      expect(
        warn.mock.calls.some(([line]) => String(line).startsWith("TN_STARTUP_IMAGE_TIMEOUT")),
      ).toBe(false);

      await vi.advanceTimersByTimeAsync(500);
      expect(ready).toBe(true);
      const lines = warn.mock.calls.map(([line]) => String(line));
      expect(lines).toHaveLength(1);
      const marker = lines[0] ?? "";
      expect(marker).toMatch(/^TN_STARTUP_IMAGE_TIMEOUT \{/u);
      expect(JSON.parse(marker.slice("TN_STARTUP_IMAGE_TIMEOUT ".length))).toEqual({
        exposureSettled: false,
        shadowInputsReady: true,
        waitedMs: 3_000,
      });
      // The wait is over, so nothing is left for a stall report to name.
      expect(readiness.pendingImage).toEqual([]);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("gives the renderer a fresh image deadline after a long game hold", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const readiness = new StartupReadiness({ imageReady: () => false, stableWindowMs: 100 });
    try {
      let release = (): void => undefined;
      readiness.hold(
        "streamed tier",
        new Promise<void>((resolve) => {
          release = resolve;
        }),
        60_000,
      );
      readiness.start();
      await vi.advanceTimersByTimeAsync(4_000);
      expect(readiness.frameworkReady).toBe(true);
      expect(warn).not.toHaveBeenCalled();
      release();
      await vi.advanceTimersByTimeAsync(2_999);
      expect(readiness.ready).toBe(false);
      expect(warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(readiness.ready).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("TN_STARTUP_IMAGE_TIMEOUT"));
    } finally {
      readiness.cancel();
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each([true, false])(
    "suspends the image deadline in a hidden tab (initially hidden=%s)",
    async (hidden) => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const page = Object.assign(new EventTarget(), { hidden });
      const removeListener = vi.spyOn(page, "removeEventListener");
      vi.stubGlobal("document", page);
      const readiness = new StartupReadiness({ imageReady: () => false, stableWindowMs: 100 });
      try {
        readiness.start();
        await vi.advanceTimersByTimeAsync(1_000);
        page.hidden = true;
        page.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(4_000);
        expect(warn).not.toHaveBeenCalled();
        expect(readiness.ready).toBe(false);
        page.hidden = false;
        page.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(2_999);
        expect(readiness.ready).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(readiness.ready).toBe(true);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(removeListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
      } finally {
        readiness.cancel();
        vi.unstubAllGlobals();
        warn.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it.each(["cancel", "reveal", "failure"])(
    "cleans up image observation after %s",
    async (outcome) => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const page = Object.assign(new EventTarget(), { hidden: false });
      const addListener = vi.spyOn(page, "addEventListener");
      const removeListener = vi.spyOn(page, "removeEventListener");
      vi.stubGlobal("document", page);
      let warm = false;
      const readiness = new StartupReadiness({
        afterHolds: () => {
          if (outcome === "failure") throw new Error("warm-up failed");
        },
        imageReady: () => warm,
        stableWindowMs: 100,
      });
      try {
        const failed =
          outcome === "failure"
            ? expect(readiness.whenReady()).rejects.toThrow("warm-up failed")
            : undefined;
        readiness.hold("warm-up input", Promise.resolve());
        readiness.start();
        await vi.advanceTimersByTimeAsync(100);
        if (outcome === "cancel") {
          readiness.cancel();
        } else {
          warm = true;
          readiness.observe(10);
          await failed;
        }
        expect(vi.getTimerCount()).toBe(0);
        expect(addListener).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
        expect(removeListener).toHaveBeenCalledWith(
          "visibilitychange",
          addListener.mock.calls[0]?.[1],
        );
        page.dispatchEvent(new Event("visibilitychange"));
        await vi.advanceTimersByTimeAsync(4_000);
        expect(warn).not.toHaveBeenCalled();
      } finally {
        readiness.cancel();
        vi.unstubAllGlobals();
        warn.mockRestore();
        vi.useRealTimers();
      }
    },
  );

  it("bounds a picture that goes cold while a game hold is still pending", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      // Ready when the frame window ends, cold again before the streamed tier lands (a camera cut resets
      // the shadow pages): the deadline must still bound the cover once the hold settles.
      let warm = true;
      const readiness = new StartupReadiness({
        compileBudgetMs: 1_000,
        frameBudgetMs: 50,
        imageReady: () => ({ exposureSettled: true, ready: warm, shadowInputsReady: warm }),
        stableFrames: 2,
        stableWindowMs: 1_000,
      });
      let ready = false;
      void readiness.whenReady().then(() => {
        ready = true;
      });
      let land = (): void => undefined;
      readiness.start();
      readiness.hold(
        "streamed tier",
        new Promise<void>((resolve) => {
          land = resolve;
        }),
        60_000,
      );
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
      for (let frame = 0; frame < 4; frame += 1) readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(readiness.frameworkReady).toBe(true);

      warm = false;
      land();
      await vi.advanceTimersByTimeAsync(10);
      expect(ready).toBe(false);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(ready).toBe(true);
      expect(
        warn.mock.calls.some(([line]) => String(line).startsWith("TN_STARTUP_IMAGE_TIMEOUT")),
      ).toBe(true);
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });

  it("resolves without the deadline line when the picture arrives in time", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let shadowInputsReady = false;
      const readiness = new StartupReadiness({
        compileBudgetMs: 1_000,
        frameBudgetMs: 50,
        imageReady: () => ({ exposureSettled: true, ready: shadowInputsReady, shadowInputsReady }),
        stableFrames: 2,
        stableWindowMs: 1_000,
      });
      let ready = false;
      void readiness.whenReady().then(() => {
        ready = true;
      });

      readiness.start();
      for (let index = 0; index < 6; index += 1) await Promise.resolve();
      for (let frame = 0; frame < 4; frame += 1) readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(ready).toBe(false);
      // A launch stuck on the picture says which wait it is in, so the stall report names it.
      expect(readiness.pendingImage).toEqual(["the renderer's first world frame"]);

      // The frame the world maps its shadow pages with arrives before the deadline, so it never speaks.
      shadowInputsReady = true;
      readiness.observe(10);
      for (let index = 0; index < 4; index += 1) await Promise.resolve();
      expect(ready).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      vi.useRealTimers();
    }
  });
});
