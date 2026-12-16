import "../../../test-support/project-init.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IGamePlatformSource } from "../src/game.js";
import {
  type ILaunchFailure,
  onLaunchFailure,
  reloadAfterGpuMemoryLoss,
  reportLaunchFailure,
  resetLaunchFailures,
  routeGpuMemoryReload,
  routeWebglFallbackReload,
} from "../src/launch-diagnostics.js";
import { detectPlatform } from "../src/platform.js";
import { WORKER_RELOAD_ANSWER_MS, serveWorkerGame, startWorkerGame } from "../src/worker.js";

// PRD-752: a web game runs in a dedicated worker on an OffscreenCanvas. The page keeps the DOM, the
// HUD and the input; the worker runs the unchanged portable `game.ts`. These tests link the two ends
// in one process: what the page posts reaches the worker scope and back, one task later.

type Scope = EventTarget & Record<string, unknown> & { postMessage(data: unknown): void };
type FakeWorker = EventTarget & {
  postMessage(data: unknown, transfer?: unknown[]): void;
  terminate(): void;
};

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

function link() {
  const scope = new EventTarget() as Scope;
  const worker = new EventTarget() as FakeWorker;
  const toWorker: { type?: string }[] = [];
  worker.postMessage = (data) => {
    toWorker.push(data as { type?: string });
    setTimeout(() => scope.dispatchEvent(new MessageEvent("message", { data })));
  };
  worker.terminate = vi.fn();
  scope.postMessage = (data) =>
    setTimeout(() => worker.dispatchEvent(new MessageEvent("message", { data })));
  scope.fetch = vi.fn(async () => new Response("ok"));
  scope.Request = Request;
  return { scope, toWorker, worker };
}

function page() {
  const offscreen = new EventTarget();
  const canvas = Object.assign(new EventTarget(), {
    clientHeight: 180,
    clientWidth: 320,
    getBoundingClientRect: () => ({ height: 180, left: 10, top: 20, width: 320 }),
    style: {} as Record<string, string>,
    transferControlToOffscreen: () => offscreen,
  });
  const children: unknown[] = [];
  const container = { append: vi.fn((child: unknown) => children.push(child)), children };
  Object.assign(canvas, {
    remove: () => {
      const index = children.indexOf(canvas);
      if (index >= 0) children.splice(index, 1);
    },
  });
  let nextFrame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const view = Object.assign(new EventTarget(), {
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    devicePixelRatio: 2,
    location: { href: "http://127.0.0.1:5173/game/index.html?tnWorker=1" },
  }) as unknown as EventTarget & Record<string, unknown>;
  let resize: (() => void) | undefined;
  vi.stubGlobal("window", view);
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { createElement: () => canvas, visibilityState: "visible" }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resize = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  return {
    canvas,
    container,
    offscreen,
    resize: () => resize?.(),
    view,
    frame: () => {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(0);
    },
    frames,
  };
}

function keyEvent(type: string, code: string): Event {
  return Object.assign(new Event(type), { code, key: code.replace("Key", "").toLowerCase() });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("worker game host (PRD-752)", () => {
  it("refuses an uninitialized page before it makes a canvas or posts to the worker (TN_CONFIG_MISSING)", () => {
    const { worker, toWorker } = link();
    const { container } = page();
    vi.stubGlobal("__TN_INIT__", undefined);
    expect(() =>
      startWorkerGame(worker as unknown as Worker, container as unknown as HTMLElement),
    ).toThrow(/^TN_CONFIG_MISSING/u);
    expect(container.append).not.toHaveBeenCalled();
    expect(toWorker).toEqual([]);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it("hands the page's init record to the worker realm, where the worker's game.start() checks it", async () => {
    const { scope, toWorker, worker } = link();
    const { container } = page();
    const record = { game: "worker-fox", route: "project" };
    vi.stubGlobal("__TN_INIT__", record);
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    try {
      await handle.ready;
      const init = toWorker.find((message) => message.type === "tn-worker-init") as
        | { globals: Record<string, unknown> }
        | undefined;
      expect(init?.globals.__TN_INIT__).toEqual(record);
      expect(scope.__TN_INIT__).toEqual(record);
    } finally {
      handle.stop();
    }
  });

  it("keeps the DOM boot splash through worker start and removes it on world reveal", async () => {
    const { scope, worker } = link();
    const { container } = page();
    const progress = { value: 0 };
    const splash = { querySelector: () => progress, remove: vi.fn() };
    Object.assign(document, { getElementById: () => splash });
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    try {
      await handle.ready;
      expect(splash.remove).not.toHaveBeenCalled();
      const platform = scope.__tnGamePlatform as IGamePlatformSource;
      platform.bootSplash?.(0.7, false);
      await vi.waitFor(() => expect(progress.value).toBe(0.7));
      platform.bootSplash?.(1, true);
      await vi.waitFor(() => expect(splash.remove).toHaveBeenCalledTimes(1));
    } finally {
      handle.stop();
    }
  });

  it("ends the worker, and its GPU device, when the page goes away, not when it enters the back-forward cache", () => {
    // A reload storm stacked one live device per reload until the GPU ran out of memory.
    const { scope, worker } = link();
    const { container, view } = page();
    serveWorkerGame({ start: () => new Promise(() => {}) }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    void handle.ready.catch(() => undefined);
    view.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    expect(worker.terminate).not.toHaveBeenCalled();
    view.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: false }));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    routeGpuMemoryReload(undefined);
  });

  it("prints each worker console error once on the page's console, where the page's tools read it", async () => {
    // A worker's console.error never reaches the page's: a game whose start failed after the worker announced
    // it, with a refused mesh, showed only the page background and the page said nothing (2026-12-02).
    const { scope, worker } = link();
    const { container } = page();
    const workerError = vi.fn();
    scope.console = { error: workerError };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    void handle.ready.catch(() => undefined);
    const failed = "TN_START_FAILED: The game failed to start: TN_WASM_PREPARE";
    const refused =
      "TN_RENDERER: TN_NATIVE_MATERIAL_UNSUPPORTED MeshPhysicalMaterial: TN_MATERIAL_UNSUPPORTED transmission";
    const log = scope.console as { error: (...args: unknown[]) => void };
    log.error(failed);
    log.error(failed);
    log.error(new Error(refused));
    // Every argument, as the console prints them: a message split across arguments kept only its first word.
    log.error("TN_GAME:", "lap", 3, { missing: "hud" });
    // The worker's own console still prints every call.
    expect(workerError).toHaveBeenCalledTimes(4);
    const joined = 'TN_GAME: lap 3 {"missing":"hud"}';
    const relayed = () =>
      error.mock.calls.filter(([line]) => /^TN_(START_FAILED|RENDERER|GAME):/u.test(String(line)));
    const expected = [[failed], [refused], [joined]];
    await vi.waitFor(() => expect(relayed()).toEqual(expected), { timeout: 2_000 });
    await tick(50);
    expect(relayed()).toEqual(expected);
    handle.stop();
    error.mockRestore();
  });

  it("says when it holds back worker console errors past its cap, never silently", async () => {
    const { scope, worker } = link();
    const { container } = page();
    scope.console = { error: vi.fn() };
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    void handle.ready.catch(() => undefined);
    const log = scope.console as { error: (...args: unknown[]) => void };
    for (let n = 0; n < 60; n += 1) log.error(`TN_RENDERER: refusal ${n}`);
    const relayed = () =>
      error.mock.calls
        .map(([line]) => String(line))
        .filter((line) => /^TN_(RENDERER|WORKER_CONSOLE_HELD):/u.test(line));
    await vi.waitFor(() => expect(relayed()).toHaveLength(51), { timeout: 2_000 });
    expect(relayed().at(-1)).toMatch(/^TN_WORKER_CONSOLE_HELD: more than 50/u);
    // A launch failure late in a noisy start still reaches the page: the cap holds back noise, not the reason
    // the game stopped.
    const late = "TN_START_FAILED: The game failed to start: late";
    log.error(late);
    await vi.waitFor(() => expect(error.mock.calls.map(([line]) => String(line))).toContain(late), {
      timeout: 2_000,
    });
    handle.stop();
    error.mockRestore();
  });

  it("reloads the page once when the worker's GPU ran out of memory: the page holds the guard", async () => {
    const { scope, worker } = link();
    const { container } = page();
    const reload = vi.fn();
    const stored = new Map<string, string>();
    vi.stubGlobal("location", { reload });
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    serveWorkerGame({ start: () => new Promise(() => {}) }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    void handle.ready.catch(() => undefined);
    const oom = "TN_WASM_DEVICE_ERROR: vkAllocateMemory failed with VK_ERROR_OUT_OF_DEVICE_MEMORY";
    expect(reloadAfterGpuMemoryLoss(oom)).toBe(true);
    reloadAfterGpuMemoryLoss(oom);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    await tick(500);
    expect(reload).toHaveBeenCalledTimes(1);
    handle.stop();
    routeGpuMemoryReload(undefined);
    warn.mockRestore();
  });

  it.each([false, true])(
    "observes worker and HUD traffic only with debug enabled (%s)",
    async (enabled) => {
      const totals: Record<string, number> = {};
      const sources: Record<string, { unit: string; caller: string }> = {};
      vi.stubGlobal("__THREENATIVE_DEBUG__", enabled);
      vi.stubGlobal("__tnEngineCost", totals);
      vi.stubGlobal("__tnDebugSources", sources);
      const { scope, worker, toWorker } = link();
      const { container, view } = page();
      let now = 0;
      const clock = vi.spyOn(performance, "now").mockImplementation(() => {
        now += 2;
        return now;
      });
      scope.__tnUiGameReceive = () => undefined;
      serveWorkerGame({ start: async () => undefined }, scope);
      const handle = startWorkerGame(
        worker as unknown as Worker,
        container as unknown as HTMLElement,
      );
      await handle.ready;
      const receivedBefore = totals.workerReceivedMessages ?? 0;
      const stringify = vi.spyOn(JSON, "stringify");
      try {
        view.dispatchEvent(keyEvent("keydown", "KeyW"));
        (scope.__tnUiPost as (frame: string) => void)("é🙂");
        (view.tnHost as { postMessage(frame: string): void }).postMessage("👍");
        await tick(30);
        expect(toWorker.map(({ type }) => type)).toEqual([
          "tn-worker-init",
          "tn-worker-gamepads",
          "tn-worker-event",
        ]);
        expect(stringify).not.toHaveBeenCalled();
        if (enabled) {
          expect(totals.workerReceivedMessages).toBe(receivedBefore + 1);
          expect(totals.workerPostMessages).toBe(2); // ready and started
          expect(totals.workerReceivedUnmeasuredFields).toBeGreaterThan(0); // cloned nested input data
          expect(totals.workerUiPostMessages).toBe(1);
          expect(totals.workerUiPostEstimatedBytes).toBe(6); // three UTF-16 code units, no clone envelope estimate
          expect(totals.workerUiReceivedMessages).toBe(1);
          expect(totals.workerUiReceivedEstimatedBytes).toBe(4);
          expect(totals.workerUiPostDispatchMs).toBe(2);
          expect(totals.workerPostDispatchMs).toBe(4);
          expect(sources.workerUiPostEstimatedBytes?.unit).toBe("estimated-bytes");
          expect(sources.workerUiPostDispatchMs?.unit).toBe("ms");
        } else {
          expect(totals).toEqual({});
          expect(clock).not.toHaveBeenCalled();
        }
      } finally {
        stringify.mockRestore();
        clock.mockRestore();
        handle.stop();
      }
    },
  );

  it("forwards the page debug query before the worker starts", async () => {
    vi.stubGlobal("location", { search: "?tnDebug=1" });
    const { scope, worker } = link();
    const { container } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    try {
      await handle.ready;
      expect(scope.__THREENATIVE_DEBUG__).toBe(true);
    } finally {
      handle.stop();
    }
  });
  it("forwards gamepad snapshots each connected frame and stops polling on disconnect or stop", async () => {
    const { scope, worker, toWorker } = link();
    const { container, view, frame, frames } = page();
    const pad = {
      id: "controller",
      index: 1,
      connected: true,
      mapping: "standard",
      timestamp: 10,
      buttons: [{ pressed: true, value: 1, touched: true }],
      axes: [0.5, -0.25],
    };
    let pads: (typeof pad | null)[] = [null, pad];
    const getGamepads = vi.fn(() => pads);
    view.navigator = { getGamepads };
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const platform = scope.__tnGamePlatform as IGamePlatformSource;
    try {
      getGamepads.mockClear();
      frame();
      await tick();
      expect(platform.input()).toEqual([
        null,
        {
          id: "controller",
          index: 1,
          connected: true,
          mapping: "standard",
          timestamp: 10,
          buttons: [{ pressed: true, value: 1, touched: true }],
          axes: [0.5, -0.25],
        },
      ]);
      expect(getGamepads).toHaveBeenCalledTimes(1);
      const button = pad.buttons[0];
      if (button !== undefined) button.pressed = false;
      pad.axes[0] = -1;
      expect(platform.input()[1]?.buttons[0]?.pressed).toBe(true);
      frame();
      await tick();
      expect(platform.input()[1]?.buttons[0]?.pressed).toBe(false);
      pads = [null, null];
      view.dispatchEvent(new Event("gamepaddisconnected"));
      await tick();
      expect(platform.input()).toEqual([null, null]);
      expect(frames.size).toBe(0);
      pads = [null, pad];
      view.dispatchEvent(new Event("gamepadconnected"));
      await tick();
      expect(frames.size).toBe(1);
      handle.stop();
      const sent = toWorker.length;
      frame();
      view.dispatchEvent(new Event("gamepadconnected"));
      expect(frames.size).toBe(0);
      expect(toWorker).toHaveLength(sent);
    } finally {
      handle.stop();
    }
  });

  it("bounds HUD snapshots while the page is stalled and preserves non-state frames", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    const received = vi.fn();
    const gameReceive = vi.fn();
    view.__tnUiReceive = received;
    scope.__tnUiGameReceive = gameReceive;
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const posts = vi.spyOn(MessagePort.prototype, "postMessage");
    try {
      const post = scope.__tnUiPost as (frame: string) => void;
      for (let score = 0; score < 100; score++)
        post(JSON.stringify({ type: "tn:state", state: { score } }));
      post('{"type":"tn:notice","value":1}');
      post('{"type":"tn:notice","value":2}');
      post("opaque legacy frame");
      const sentStates = posts.mock.calls.filter(
        ([frame]) => typeof frame === "string" && frame.includes('"tn:state"'),
      ).length;
      await tick(30);
      expect(sentStates).toBe(1);
      expect(
        received.mock.calls
          .map(([frame]) => frame)
          .filter((frame: string) => frame.includes('"tn:state"')),
      ).toEqual([
        '{"type":"tn:state","state":{"score":0}}',
        '{"type":"tn:state","state":{"score":99}}',
      ]);
      expect(
        received.mock.calls
          .map(([frame]) => frame)
          .filter((frame: string) => !frame.includes('"tn:state"')),
      ).toEqual([
        '{"type":"tn:notice","value":1}',
        '{"type":"tn:notice","value":2}',
        "opaque legacy frame",
      ]);
      expect(gameReceive).not.toHaveBeenCalled();
    } finally {
      posts.mockRestore();
      handle.stop();
    }
  });

  it.each(["pointermove", "mousemove"])(
    "coalesces 100 %s events per frame and flushes motion before edges",
    async (type) => {
      const { scope, worker, toWorker } = link();
      const { canvas, container, view, frame, frames } = page();
      const bounds = vi.spyOn(canvas, "getBoundingClientRect");
      serveWorkerGame({ start: async () => undefined }, scope);
      const handle = startWorkerGame(
        worker as unknown as Worker,
        container as unknown as HTMLElement,
      );
      await handle.ready;
      const moves = () => {
        for (let i = 0; i < 100; i++)
          (type === "pointermove" ? canvas : view).dispatchEvent(
            Object.assign(new Event(type), {
              pointerId: 1,
              movementX: 1,
              movementY: -2,
              clientX: 10 + i,
              clientY: 20 + i,
            }),
          );
      };
      const sent: unknown[] = [];
      try {
        moves();
        const beforeFrame = toWorker.filter((message) => message.type === "tn-worker-event").length;
        frame();
        sent.push(...toWorker.filter((message) => message.type === "tn-worker-event"));
        expect(beforeFrame).toBe(0);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({
          event: {
            type,
            movementX: 100,
            movementY: -200,
            clientX: type === "pointermove" ? 99 : 109,
            clientY: type === "pointermove" ? 99 : 119,
          },
        });
        expect(bounds.mock.calls.length).toBe(type === "pointermove" ? 1 : 0);
        moves();
        canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1 }));
        expect(
          toWorker.filter((message) => message.type === "tn-worker-event").slice(-2),
        ).toMatchObject([
          { event: { type, movementX: 100, movementY: -200 } },
          { event: { type: "pointerdown" } },
        ]);
        moves();
        handle.stop();
        frame();
        expect(frames.size).toBe(0);
        expect(toWorker.filter((message) => message.type === "tn-worker-event")).toHaveLength(3);
      } finally {
        handle.stop();
      }
    },
  );

  it("keeps HUD wheel events out of the game, matching InputMap's target rule", async () => {
    const { scope, worker } = link();
    const { canvas, container, view } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const platform = scope.__tnGamePlatform as IGamePlatformSource;
    const received: number[] = [];
    platform.inputTarget?.addEventListener("wheel", (event) =>
      received.push((event as WheelEvent).deltaY),
    );
    for (const [target, deltaY] of [
      [{}, 10],
      [canvas, 20],
      [view, 30],
    ] as const) {
      const event = Object.assign(new Event("wheel"), { deltaY });
      Object.defineProperty(event, "target", { value: target });
      view.dispatchEvent(event);
    }
    await tick();
    handle.stop();
    expect(received).toEqual([20, 30]);
  });

  it("clamps a hidden canvas to one pixel at init and resize", async () => {
    const { scope, worker } = link();
    const { canvas, container, offscreen, resize } = page();
    canvas.clientWidth = 0;
    canvas.clientHeight = 0;
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const platform = scope.__tnGamePlatform as IGamePlatformSource;
    const initial = platform.viewport.readSize(offscreen as HTMLCanvasElement);
    canvas.clientWidth = 100;
    resize();
    await tick();
    handle.stop();
    expect(initial).toEqual({ width: 1, height: 1, aspect: 1 });
    expect(platform.renderer.readSize(offscreen as HTMLCanvasElement)).toEqual([100, 1]);
    expect(platform.viewport.readSize(offscreen as HTMLCanvasElement).aspect).toBe(100);
  });

  it("reports a pointerlockerror-only refusal to the worker and detaches on stop", async () => {
    const { scope, worker } = link();
    const { canvas, container, offscreen } = page();
    Object.assign(canvas, { requestPointerLock: () => undefined });
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const changes: boolean[] = [];
    offscreen.addEventListener("pointerlockchange", (event) =>
      changes.push((event as Event & { captured: boolean }).captured),
    );
    (offscreen as unknown as HTMLCanvasElement).requestPointerLock();
    await tick();
    globalThis.document.dispatchEvent(new Event("pointerlockerror"));
    await tick();
    handle.stop();
    globalThis.document.dispatchEvent(new Event("pointerlockerror"));
    await tick();
    expect(changes).toEqual([false]);
  });

  it.each(["pointerup", "pointercancel", "stop"])(
    "captures drags outside the canvas and releases on %s",
    async (end) => {
      const { scope, worker } = link();
      const { canvas, container, offscreen } = page();
      const captured = new Set<number>();
      Object.assign(canvas, {
        setPointerCapture: (id: number) => captured.add(id),
        releasePointerCapture: (id: number) => captured.delete(id),
      });
      serveWorkerGame({ start: async () => undefined }, scope);
      const handle = startWorkerGame(
        worker as unknown as Worker,
        container as unknown as HTMLElement,
      );
      await handle.ready;
      const received = vi.fn();
      offscreen.addEventListener(end, received);
      canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 7 }));
      const wasCaptured = captured.has(7);
      if (end === "stop") handle.stop();
      else {
        // The browser retargets an outside release to the element holding pointer capture.
        (captured.has(7) ? canvas : new EventTarget()).dispatchEvent(
          Object.assign(new Event(end), { pointerId: 7 }),
        );
        await tick();
        handle.stop();
      }
      expect(wasCaptured).toBe(true);
      expect(captured.size).toBe(0);
      if (end !== "stop") expect(received).toHaveBeenCalledTimes(1);
    },
  );

  it.each([true, false])(
    "removes the canvas on stop and exits only its own pointer lock (%s)",
    async (ownsLock) => {
      const { scope, worker } = link();
      const { canvas, container } = page();
      const documentHost = globalThis.document;
      const exitPointerLock = vi.fn();
      Object.assign(documentHost, { pointerLockElement: ownsLock ? canvas : {}, exitPointerLock });
      serveWorkerGame({ start: async () => undefined }, scope);
      const handle = startWorkerGame(
        worker as unknown as Worker,
        container as unknown as HTMLElement,
      );
      await handle.ready;
      handle.stop();
      expect(container.children).toEqual([]);
      expect(exitPointerLock).toHaveBeenCalledTimes(ownsLock ? 1 : 0);
    },
  );

  it("resolves late bridge methods and live fields, including the runner's clock epoch", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    const remote: Record<string, unknown> = { describe: () => ({}) };
    serveWorkerGame(
      {
        start: async () => {
          scope.__THREENATIVE_PLAYTEST_BRIDGE__ = remote;
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    let epoch = 0;
    Object.defineProperty(remote, "_clockEpoch", { get: () => epoch });
    remote._setClockMode = () => {
      epoch += 1;
      return { epoch };
    };
    remote.sample = () => ({ clock: { mode: "wall-clock" } });
    const bridge = view.__THREENATIVE_PLAYTEST_BRIDGE__ as {
      _clockEpoch: number;
      _setClockMode(mode: string): Promise<unknown>;
      sample(): Promise<unknown>;
      $get(field: string): Promise<unknown>;
    };
    try {
      expect(typeof bridge._setClockMode).toBe("function");
      await expect(bridge._setClockMode("wall-clock")).resolves.toEqual({ epoch: 1 });
      expect(bridge._clockEpoch).toBe(1);
      await expect(bridge.$get("_clockEpoch")).resolves.toBe(1);
      const before = bridge._clockEpoch;
      epoch += 1;
      await bridge.sample();
      expect(before === bridge._clockEpoch).toBe(false);
    } finally {
      handle.stop();
    }
  });

  it.each(["error", "messageerror", "stop"])(
    "rejects ready and pending RPCs on %s and detaches listeners",
    async (failure) => {
      const { scope, worker, toWorker } = link();
      const { container, view } = page();
      serveWorkerGame(
        {
          start: () => {
            scope.__THREENATIVE_PLAYTEST_BRIDGE__ = { wait: () => new Promise(() => {}) };
            return new Promise(() => {});
          },
        },
        scope,
      );
      const handle = startWorkerGame(
        worker as unknown as Worker,
        container as unknown as HTMLElement,
      );
      const errors: string[] = [];
      void handle.ready.catch((error: Error) => errors.push(error.message));
      // The page's bridge proxy appears after the worker's announce round trip; poll for it, since a
      // fixed wait loses that race on a loaded host.
      await vi.waitFor(() => expect(view.__THREENATIVE_PLAYTEST_BRIDGE__).toBeDefined(), {
        timeout: 2_000,
      });
      const bridge = view.__THREENATIVE_PLAYTEST_BRIDGE__ as { wait(): Promise<unknown> };
      void bridge.wait().catch((error: Error) => errors.push(error.message));
      await tick();
      if (failure === "stop") handle.stop();
      else
        worker.dispatchEvent(Object.assign(new Event(failure), { message: "module load failed" }));
      await tick();
      const sent = toWorker.length;
      worker.dispatchEvent(new MessageEvent("message", { data: { type: "tn-worker-ready" } }));
      await tick();
      handle.stop();
      expect(errors).toEqual(
        failure === "stop"
          ? [
              "TN_WORKER_STOPPED: the worker game stopped.",
              "TN_WORKER_STOPPED: the worker game stopped.",
            ]
          : ["module load failed", "module load failed"],
      );
      expect(worker.terminate).toHaveBeenCalledTimes(1);
      expect(toWorker).toHaveLength(sent);
    },
  );

  it("sends the canvas only after the worker reports ready", async () => {
    // A message sent while the worker module is still in its top-level await reaches no handler
    // and is lost, so the page waits for the worker's own ready message.
    const { scope, toWorker, worker } = link();
    const { container, offscreen } = page();
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await tick();
    expect(toWorker.some((message) => message.type === "tn-worker-init")).toBe(false);
    serveWorkerGame({ start: async () => undefined }, scope);
    await handle.ready;
    const init = toWorker.find((message) => message.type === "tn-worker-init") as Record<
      string,
      unknown
    >;
    expect(init).toMatchObject({ canvas: offscreen, dpr: 2, height: 180, width: 320 });
    expect(container.append).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it("installs the platform source before start and keeps its size current", async () => {
    const { scope, worker } = link();
    const { canvas, container, offscreen, resize } = page();
    let platform: IGamePlatformSource | undefined;
    serveWorkerGame(
      {
        start: async () => {
          platform = scope.__tnGamePlatform as IGamePlatformSource;
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    expect(platform?.renderer.createCanvas()).toBe(offscreen);
    expect(platform?.renderer.readSize(offscreen as HTMLCanvasElement)).toEqual([320, 180]);
    expect(scope.devicePixelRatio).toBe(2);

    const resized = vi.fn();
    platform?.viewport.observeResize(offscreen as HTMLCanvasElement, resized);
    canvas.clientWidth = 640;
    canvas.clientHeight = 360;
    resize();
    await tick();
    expect(resized).toHaveBeenCalled();
    expect(platform?.viewport.readSize(offscreen as HTMLCanvasElement)).toEqual({
      aspect: 640 / 360,
      height: 360,
      width: 640,
    });
    handle.stop();
  });

  it("forwards keys to the input target and pointers to the canvas, in canvas coordinates", async () => {
    const { scope, worker } = link();
    const { canvas, container, offscreen, view } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const platform = scope.__tnGamePlatform as IGamePlatformSource;
    const keys: string[] = [];
    platform.inputTarget?.addEventListener("keydown", (event) =>
      keys.push((event as KeyboardEvent).code),
    );
    const pointers: number[][] = [];
    offscreen.addEventListener("pointerdown", (event) => {
      const pointer = event as PointerEvent;
      pointers.push([pointer.clientX, pointer.clientY, pointer.button, pointer.pointerId]);
    });

    view.dispatchEvent(keyEvent("keydown", "KeyW"));
    canvas.dispatchEvent(
      Object.assign(new Event("pointerdown"), {
        button: 0,
        buttons: 1,
        clientX: 110,
        clientY: 70,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
    await tick();
    expect(keys).toEqual(["KeyW"]);
    expect(pointers).toEqual([[100, 50, 0, 1]]);
    handle.stop();
  });

  it("resolves the game's relative URLs against the page, not the worker script", async () => {
    // A worker's base URL is its own script (`/assets/worker-<hash>.js`), so `sky.jpg` and
    // three's `new Request("grade.cube")` fetched the wrong path.
    const { scope, worker } = link();
    const { container } = page();
    const fetched = scope.fetch as ReturnType<typeof vi.fn>;
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    await (scope.fetch as typeof fetch)("sky.jpg");
    expect(String(fetched.mock.calls.at(-1)?.[0])).toBe("http://127.0.0.1:5173/game/sky.jpg");
    const request = new (scope.Request as typeof Request)("grade.cube");
    expect(request.url).toBe("http://127.0.0.1:5173/game/grade.cube");
    handle.stop();
  });

  it("carries the HUD bridge both ways over its own port", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    const gameReceive = vi.fn();
    const uiReceive = vi.fn();
    scope.__tnUiGameReceive = gameReceive;
    view.__tnUiReceive = uiReceive;
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    // The UI side connects as soon as React mounts, before the worker is ready: the host globals
    // must exist from the first call.
    (view.tnHost as { postMessage(frame: string): void }).postMessage('{"intent":"pause"}');
    await handle.ready;
    (scope.__tnUiPost as (frame: string) => void)('{"state":{"score":1}}');
    expect((scope.__tnUiOverlayAttached as () => boolean)()).toBe(true);
    await tick(20);
    expect(gameReceive).toHaveBeenCalledWith('{"intent":"pause"}');
    expect(uiReceive).toHaveBeenCalledWith('{"state":{"score":1}}');
    handle.stop();
  });

  it("holds a UI frame sent before the game connects, then delivers it", async () => {
    // UiLayer announces itself at mount; the worker game connects its bridge partway through a
    // slow start. A dropped ready intent leaves the HUD blank.
    const { scope, worker } = link();
    const { container, view } = page();
    const gameReceive = vi.fn();
    const game = {
      start: async () => {
        await tick(20);
        scope.__tnUiGameReceive = gameReceive;
      },
    };
    serveWorkerGame(game, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    (view.tnHost as { postMessage(frame: string): void }).postMessage('{"intent":"ready"}');
    await handle.ready;
    await tick();
    expect(gameReceive).toHaveBeenCalledWith('{"intent":"ready"}');
    handle.stop();
  });

  it("delivers game frames posted before the page's port arrived", async () => {
    // The starter's `game.ui.onIntent` connects the bridge while game.ts evaluates, before init.
    const { scope, worker } = link();
    const { container, view } = page();
    const uiReceive = vi.fn();
    view.__tnUiReceive = uiReceive;
    serveWorkerGame({ start: async () => undefined }, scope);
    (scope.__tnUiPost as (frame: string) => void)('{"state":{"lives":3}}');
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    await tick();
    expect(uiReceive).toHaveBeenCalledWith('{"state":{"lives":3}}');
    handle.stop();
  });

  it("installs the UI host globals when it loads in a worker, before the game module runs", async () => {
    vi.resetModules();
    vi.stubGlobal("WorkerGlobalScope", class {});
    try {
      await import("../src/worker.js");
      const scope = globalThis as Record<string, unknown>;
      expect(typeof scope.__tnUiPost).toBe("function");
      expect((scope.__tnUiOverlayAttached as () => boolean)()).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      const scope = globalThis as Record<string, unknown>;
      scope.__tnUiPost = undefined;
      scope.__tnUiOverlayAttached = undefined;
      scope.__tnUiGameReceive = undefined;
      scope.__tnWorkerUi = undefined;
    }
  });

  it("locks the page's pointer when the worker game asks, and reports the lock back", async () => {
    // The shooter's mouse look: InputMap asks its canvas, an OffscreenCanvas with no pointer lock.
    const { scope, worker } = link();
    const { canvas, container, offscreen } = page();
    const requestPointerLock = vi.fn();
    Object.assign(canvas, { requestPointerLock });
    const pageDocument = globalThis.document as unknown as EventTarget & Record<string, unknown>;
    const exitPointerLock = vi.fn();
    pageDocument.exitPointerLock = exitPointerLock;
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const target = offscreen as EventTarget & {
      requestPointerLock(): void;
      exitPointerLock(): void;
    };
    target.requestPointerLock();
    await tick();
    expect(requestPointerLock).toHaveBeenCalledTimes(1);
    const changes: unknown[] = [];
    offscreen.addEventListener("pointerlockchange", (event) =>
      changes.push((event as Event & { captured?: boolean }).captured),
    );
    pageDocument.pointerLockElement = canvas;
    pageDocument.dispatchEvent(new Event("pointerlockchange"));
    await tick();
    expect(changes).toEqual([true]);
    target.exitPointerLock();
    await tick();
    expect(exitPointerLock).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it("copies the renderer's canvas attributes onto the page canvas", async () => {
    // The harness reads `data-engine` on the page's canvas for capture provenance; the Wasm
    // renderer sets it on its own canvas, which in a worker is the OffscreenCanvas.
    const { scope, worker } = link();
    const { canvas, container, offscreen } = page();
    const setAttribute = vi.fn();
    Object.assign(canvas, { setAttribute });
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    (offscreen as unknown as Element).setAttribute("data-engine", "threenative wasm webgpu");
    await tick();
    expect(setAttribute).toHaveBeenCalledWith("data-engine", "threenative wasm webgpu");
    handle.stop();
  });

  it("mirrors the playtest bridge while start is still held for the runner to attach", async () => {
    // With a runner announced, the playtest plugin holds the boot until the runner calls the
    // bridge: a mirror sent only after start never reaches the page.
    const { scope, worker } = link();
    const { container, view } = page();
    const game = {
      start: () =>
        new Promise<void>((resolve) => {
          scope.__THREENATIVE_PLAYTEST_BRIDGE__ = {
            describe: async () => {
              resolve();
              return { protocolVersion: 1 };
            },
          };
        }),
    };
    serveWorkerGame(game, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    for (let wait = 0; wait < 20 && view.__THREENATIVE_PLAYTEST_BRIDGE__ === undefined; wait += 1)
      await tick();
    const bridge = view.__THREENATIVE_PLAYTEST_BRIDGE__ as { describe(): Promise<unknown> };
    await expect(bridge.describe()).resolves.toEqual({ protocolVersion: 1 });
    await handle.ready;
    handle.stop();
  });

  it("copies the harness's page globals into the worker before start", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    view.__THREENATIVE_PLAYTEST_CLOCK__ = "wall-clock";
    let clock: unknown;
    serveWorkerGame(
      {
        start: async () => {
          clock = scope.__THREENATIVE_PLAYTEST_CLOCK__;
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    expect(clock).toBe("wall-clock");
    handle.stop();
  });

  it("carries the page's telemetry answer, game name, engine and build id into the worker (PRD-905)", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    view.__TN_GAME__ = "branded-quest";
    view.__TN_ENGINE__ = "threenative";
    view.__TN_BUILD_ID__ = "build-1";
    vi.stubGlobal("location", { search: "?tnTelemetry=0" });
    let seen: unknown[] = [];
    serveWorkerGame(
      {
        start: async () => {
          seen = [
            scope.__TN_GAME__,
            scope.__TN_ENGINE__,
            scope.__TN_BUILD_ID__,
            scope.__THREENATIVE_TELEMETRY__,
          ];
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    expect(seen).toEqual(["branded-quest", "threenative", "build-1", "0"]);
    handle.stop();
    vi.unstubAllGlobals();
  });

  it("copies the page's navigator facts into the worker before start", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    view.navigator = {
      maxTouchPoints: 5,
      platform: "Linux armv8l",
      userAgent: "Mozilla/5.0 (Linux; Android 14)",
      userAgentData: { mobile: true, platform: "Android" },
    };
    let seen: unknown;
    serveWorkerGame(
      {
        start: async () => {
          seen = scope.__tnPageNavigator;
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    expect(seen).toEqual(view.navigator);
    expect(detectPlatform({ navigator: seen })).toMatchObject({
      formFactor: "mobile",
      maxTouchPoints: 5,
    });
    handle.stop();
  });

  it("mirrors the playtest bridge onto the page as async calls", async () => {
    const { scope, worker } = link();
    const { container, view } = page();
    serveWorkerGame(
      {
        start: async () => {
          // The playtest plugin installs its bridge while the game starts.
          scope.__THREENATIVE_PLAYTEST_BRIDGE__ = {
            describe: () => ({ name: "worker" }),
            sample: async (request: unknown) => ({ echo: request }),
          };
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const bridge = view.__THREENATIVE_PLAYTEST_BRIDGE__ as {
      describe(): Promise<unknown>;
      sample(request: unknown): Promise<unknown>;
    };
    await expect(bridge.describe()).resolves.toEqual({ name: "worker" });
    await expect(bridge.sample({ ticks: 3 })).resolves.toEqual({ echo: { ticks: 3 } });
    handle.stop();
  });

  it("rejects ready with the worker's start failure", async () => {
    const { scope, worker } = link();
    const { container } = page();
    serveWorkerGame(
      {
        start: async () => {
          throw new Error("TN_NO_RENDERER: boom");
        },
      },
      scope,
    );
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await expect(handle.ready).rejects.toThrow("TN_NO_RENDERER: boom");
    handle.stop();
  });

  // PRD-857: a frame that threw in a running worker game removed the canvas and printed nothing.
  it("prints a worker error that arrives after ready, since nothing awaits ready any more", async () => {
    const { scope, worker } = link();
    const { container } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const printed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      worker.dispatchEvent(
        Object.assign(new Event("error"), { message: "Uncaught TypeError: planes.entries" }),
      );
      expect(printed).toHaveBeenCalledWith(
        "TN_WORKER_FAILED: the running worker game stopped: Uncaught TypeError: planes.entries",
      );
      expect(worker.terminate).toHaveBeenCalledTimes(1);
    } finally {
      printed.mockRestore();
      handle.stop();
    }
  });

  it("stop terminates the worker and forwards nothing more", async () => {
    const { scope, toWorker, worker } = link();
    const { container, view } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    handle.stop();
    const sent = toWorker.length;
    view.dispatchEvent(keyEvent("keydown", "KeyW"));
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(toWorker.length).toBe(sent);
  });

  it("lets a canvas gesture reach the input target too, as it bubbles to the window on a page", async () => {
    // AudioBus unlocks on a pointerdown it hears on its gesture target, the input target here.
    const { scope, worker } = link();
    const { canvas, container } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const platform = scope.__tnGamePlatform as IGamePlatformSource;
    const heard = vi.fn();
    platform.inputTarget?.addEventListener("pointerdown", heard);
    canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 10, clientY: 20 }));
    await tick();
    expect(heard).toHaveBeenCalledTimes(1);
    handle.stop();
  });

  it("forwards app visibility into the worker game", async () => {
    // The worker's game has no `document`; a phone backgrounding the app must still reach it, or a
    // worker game can never save on pause. The page owns the DOM, so it forwards the transition.
    const { scope, worker } = link();
    const { container } = page();
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const pageDocument = globalThis.document as Document & { visibilityState: string };
    const visibility = scope.__tnAppVisibility as EventTarget & { visibilityState: string };
    const transitions = vi.fn();
    visibility.addEventListener("visibilitychange", transitions);
    try {
      expect(visibility.visibilityState).toBe("visible");
      pageDocument.visibilityState = "hidden";
      pageDocument.dispatchEvent(new Event("visibilitychange"));
      await tick();
      expect(visibility.visibilityState).toBe("hidden");
      expect(transitions).toHaveBeenCalledTimes(1);
      // A repeated event is not a second transition.
      pageDocument.dispatchEvent(new Event("visibilitychange"));
      await tick();
      expect(transitions).toHaveBeenCalledTimes(1);
    } finally {
      handle.stop();
    }
  });

  it("gives the worker an AudioContext that plays through the page's own", async () => {
    // The Wasm engine's AudioListener asks `globalThis.AudioContext`; a worker has none.
    const { scope, worker } = link();
    const { container, view } = page();
    const created: unknown[] = [];
    view.AudioContext = class extends EventTarget {
      currentTime = 0;
      destination = {};
      listener = {};
      sampleRate = 44_100;
      state = "suspended";
      createGain() {
        const gain = { connect: vi.fn(), gain: { setTargetAtTime: vi.fn(), value: 1 } };
        created.push(gain);
        return gain;
      }
      resume = vi.fn(async () => undefined);
    };
    serveWorkerGame({ start: async () => undefined }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    await handle.ready;
    const Context = scope.AudioContext as new () => AudioContext;
    const context = new Context();
    expect(context.sampleRate).toBe(44_100);
    context.createGain().gain.setTargetAtTime(0.25, 0, 0.1);
    await tick(20);
    expect(created).toHaveLength(1);
    expect(
      (created[0] as { gain: { setTargetAtTime: ReturnType<typeof vi.fn> } }).gain.setTargetAtTime,
    ).toHaveBeenCalledWith(0.25, 0, 0.1);
    handle.stop();
  });
});

// The page owns every reload a worker game asks for. The worker waits a bounded time for the page's
// answer: accepted, the page goes away; refused or silent, the worker takes its next remedy (after a
// GPU-memory reload, the Three.js engine) or reports why the final attempt could not be made.
describe("a worker game's reload requests, answered, refused or unanswered", () => {
  const shader =
    "TN_WASM_DEVICE_ERROR: 1 error generated while compiling the shader: 1491:515: maximum parser recursive depth reached";
  const oom = "TN_WASM_DEVICE_ERROR: vkAllocateMemory failed with VK_ERROR_OUT_OF_DEVICE_MEMORY";
  let seen: ILaunchFailure[] = [];
  let unsubscribe: () => void = () => undefined;

  function tab(stored = new Map<string, string>()) {
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });
    return stored;
  }

  function linked() {
    const { scope, worker } = link();
    const { container } = page();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    serveWorkerGame({ start: () => new Promise(() => {}) }, scope);
    const handle = startWorkerGame(
      worker as unknown as Worker,
      container as unknown as HTMLElement,
    );
    void handle.ready.catch(() => undefined);
    return { handle, reload };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetLaunchFailures();
    seen = [];
    unsubscribe = onLaunchFailure((failure) => seen.push(failure));
    return () => {
      unsubscribe();
      routeGpuMemoryReload(undefined);
      routeWebglFallbackReload(undefined);
      resetLaunchFailures();
      vi.clearAllTimers();
      vi.useRealTimers();
      vi.restoreAllMocks();
    };
  });

  it("reloads the page once into the Three.js engine when the worker's Wasm engine cannot start", async () => {
    const stored = tab();
    const { handle, reload } = linked();
    reportLaunchFailure({ kind: "start-failed", message: shader });
    await vi.advanceTimersByTimeAsync(10);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(stored.get("tnWebglFallback")).toBe("1");
    expect(stored.get("tnEngineFallbackReason")).toBe(shader);
    expect(vi.mocked(console.warn).mock.calls.map(String).join("\n")).toContain(
      "TN_ENGINE_FALLBACK",
    );
    // The page answered and is going away: no panel for a failure the next engine may not have.
    expect(seen).toEqual([]);
    // A page that accepted and then stayed (a reload the browser cancelled) is reported, bounded.
    await vi.advanceTimersByTimeAsync(2 * WORKER_RELOAD_ANSWER_MS);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.message).toContain(shader);
    expect(seen[0]?.message).toContain("did not reload");
    handle.stop();
  });

  it("reports both failures, once, when the page cannot reload into the Three.js engine", async () => {
    vi.stubGlobal("sessionStorage", undefined);
    const { handle, reload } = linked();
    reportLaunchFailure({ kind: "start-failed", message: shader });
    await vi.advanceTimersByTimeAsync(10);
    expect(reload).not.toHaveBeenCalled();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.kind).toBe("start-failed");
    expect(seen[0]?.message).toContain(shader);
    expect(seen[0]?.message).toMatch(/could not reload into the Three\.js engine/u);
    await vi.advanceTimersByTimeAsync(2 * WORKER_RELOAD_ANSWER_MS);
    expect(seen).toHaveLength(1);
    handle.stop();
  });

  it("treats a page that never answers as a refusal, within a bound, and says so", async () => {
    tab();
    const scope = Object.assign(new EventTarget(), { postMessage: vi.fn() }) as unknown as Scope;
    serveWorkerGame({ start: () => new Promise(() => {}) }, scope);
    reportLaunchFailure({ kind: "start-failed", message: shader });
    await vi.advanceTimersByTimeAsync(WORKER_RELOAD_ANSWER_MS - 100);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.message).toContain(shader);
    expect(seen[0]?.message).toContain("did not answer");
  });

  it("gives a refused GPU-memory reload's page the Three.js engine instead, once", async () => {
    // This tab already spent its memory reload: the page refuses a second one.
    const stored = tab(new Map([["threenative.gpuMemoryReload", "1"]]));
    const { handle, reload } = linked();
    reportLaunchFailure({ kind: "start-failed", message: oom });
    await vi.advanceTimersByTimeAsync(10);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(stored.get("tnWebglFallback")).toBe("1");
    expect(seen).toEqual([]);
    handle.stop();
  });

  it("keeps the worker's own memory reload when the page accepts it", async () => {
    const stored = tab();
    const { handle, reload } = linked();
    expect(reloadAfterGpuMemoryLoss(oom)).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(stored.has("threenative.gpuMemoryReload")).toBe(true);
    expect(stored.has("tnWebglFallback")).toBe(false);
    handle.stop();
  });
});
