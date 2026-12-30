import "../../../test-support/project-init.js";
import { Group, Mesh } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hidingElement } from "../src/cover.js";
import { defineGame } from "../src/game.js";
import type { ICtx } from "../src/scene.js";
import { Scene } from "../src/scene.js";
import { yieldForLoading } from "../src/streaming.js";
import { warmUnculled } from "../src/world.js";

/** Boots a game whose renderer only counts its draws, and pumps its frames by hand. */
async function boot(
  enter: (ctx: ICtx) => void = () => undefined,
  update: () => void = () => {},
  info?: object,
) {
  const drawn: boolean[] = [];
  const canvas = new EventTarget() as EventTarget & Partial<HTMLCanvasElement>;
  Object.defineProperties(canvas, {
    clientHeight: { configurable: true, value: 90 },
    clientWidth: { configurable: true, value: 160 },
    parentElement: { configurable: true, value: null },
  });
  const raw = {
    domElement: canvas as HTMLCanvasElement,
    render: (scene: { visible: boolean }) => drawn.push(scene.visible),
    setSize: () => undefined,
    compileAsync: async () => undefined,
    holdPicture: vi.fn(),
    runQueuedCompute: vi.fn(),
    setPageInUse: vi.fn(),
    ...(info && { info }),
  };
  let ctx: ICtx | undefined;
  class World extends Scene {
    static override readonly initialState = {};
    override enter(entered: ICtx): undefined {
      ctx = entered;
      enter(entered);
      return undefined;
    }
    override update(): void {
      update();
    }
  }
  const game = defineGame({
    renderer: {
      canvas: canvas as never,
      preferWebGPU: false,
      webgl2Factory: () => raw as never,
    },
    scenes: { world: World },
    start: "world",
  });
  let frame: ((time: number) => void) | undefined;
  const requestFrame = globalThis.requestAnimationFrame;
  const install = (value: unknown) =>
    Object.defineProperty(globalThis, "requestAnimationFrame", { configurable: true, value });
  install((callback: (time: number) => void) => {
    frame = callback;
    return 1;
  });
  let clock = performance.now();
  const pump = async (frames: number, ms = 16.7): Promise<void> => {
    for (let index = 0; index < frames; index += 1) {
      if (frame === undefined) throw new Error("Game did not start its loop.");
      clock += ms;
      frame(clock);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  };
  await game.start();
  await pump(12);
  if (ctx === undefined) throw new Error("The scene never entered.");
  await ctx.startup.whenReady();
  return {
    ctx,
    drawn,
    game,
    pump,
    raw,
    async stop(): Promise<void> {
      await game.stop();
      install(requestFrame);
    },
  };
}

let running: Awaited<ReturnType<typeof boot>> | undefined;
const start = async (...args: Parameters<typeof boot>) => {
  running = await boot(...args);
  return running;
};
afterEach(async () => {
  await running?.stop();
  running = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ctx.cover", () => {
  it("draws no world and runs no beforeRender in 60 covered frames", async () => {
    const { ctx, drawn, pump } = await start();
    let prepared = 0;
    ctx.beforeRender(() => {
      prepared += 1;
    });
    await pump(2);
    expect(prepared).toBe(2);
    ctx.cover.show("menu");
    drawn.length = 0;
    await pump(60);
    expect(drawn).toHaveLength(0);
    expect(prepared).toBe(2);
  });

  // The Wasm engine keeps queued kernels until the next draw. After 150 s in a menu the first draw sent
  // 17 364 frames of grass at once, and Chromium killed the GPU process.
  it("asks for no picture-only kernels in 60 covered frames, and for one set a draw after them", async () => {
    const { ctx, drawn, pump } = await start();
    const process = vi.fn();
    const grass = Object.assign(new Group(), {
      warmupNodes: [],
      attachRenderer: () => undefined,
      detach: () => undefined,
      released: false,
      processCadence: "render" as const,
      processDuringStartup: true,
      onlyForDraw: true,
      process,
    });
    ctx.add(grass);
    await pump(2);
    expect(process).toHaveBeenCalledTimes(2);
    ctx.cover.show("menu");
    process.mockClear();
    drawn.length = 0;
    await pump(60);
    expect(process).not.toHaveBeenCalled();
    void ctx.cover.lift();
    await pump(4);
    expect(process).toHaveBeenCalledTimes(drawn.length);
    expect(drawn).toHaveLength(4);
  });

  // One bake, one simulation: what a game asks for behind a cover runs once, in order, in its own frame.
  it.each(["menu", "canvas layer"])(
    "runs every other kernel in its frame behind a %s",
    async (kind) => {
      const { ctx, pump, raw } = await start();
      const queued: string[] = [];
      const ran: string[][] = [];
      raw.runQueuedCompute.mockImplementation(() => {
        if (queued.length > 0) ran.push(queued.splice(0));
      });
      let step = 0;
      const simulation = Object.assign(new Group(), {
        warmupNodes: [],
        attachRenderer: () => undefined,
        detach: () => undefined,
        released: false,
        process: () => {
          step += 1;
          queued.push(`step ${String(step)}`);
        },
      });
      ctx.add(simulation);
      if (kind === "menu") ctx.cover.show("menu");
      else ctx.canvasLayer.opaque = true;
      await pump(1);
      ran.length = queued.length = step = 0;
      queued.push("bake");
      await pump(600);
      expect(queued).toEqual([]);
      expect(ran.flat()).toEqual([
        "bake",
        ...Array.from({ length: step }, (_, at) => `step ${String(at + 1)}`),
      ]);
      expect(step).toBeGreaterThan(500);
      expect(Math.max(...ran.map((kernels) => kernels.length))).toBeLessThanOrEqual(3);
    },
  );

  it("draws exactly what a request asks for, of the visible scene, then stops again", async () => {
    const { ctx, drawn, pump } = await start();
    ctx.cover.show("menu");
    drawn.length = 0;
    const root = new Group().add(new Mesh());
    ctx.add(root);
    let resident = false;
    let warm = false;
    void warmUnculled(ctx, root, { draws: 3, when: () => resident }).then(() => {
      warm = true;
    });
    // Nothing to draw for yet: the condition is asked each frame without a draw.
    await pump(5);
    expect(drawn).toHaveLength(0);
    resident = true;
    await pump(20);
    expect(warm).toBe(true);
    expect(drawn).toEqual([true, true, true]);
    expect(root.children[0]?.frustumCulled).toBe(true);
  });

  it("reaches readiness behind a cover that stands from the start", async () => {
    const { ctx, drawn, pump } = await start((entered) => entered.cover.show("menu"));
    expect(ctx.startup.phase).toBe("ready");
    expect(drawn.length).toBeGreaterThan(0);
    drawn.length = 0;
    await pump(10);
    expect(drawn).toHaveLength(0);
  });

  // The Wasm engine reports when its first world picture is on the canvas. Behind a cover there is none to wait for.
  it("starts the background load behind a cover without a first world picture", async () => {
    const fill = vi.fn(async () => undefined);
    const { pump } = await start(
      (entered) => {
        entered.cover.show("menu");
        vi.spyOn(entered.assets, "startBackgroundFill").mockImplementation(fill);
      },
      undefined,
      { engine: { startup: { worldPresented: false } } },
    );
    await pump(5);
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it("draws one picture for a change behind a see-through screen", async () => {
    const { ctx, drawn, pump } = await start();
    ctx.cover.show("pause");
    drawn.length = 0;
    ctx.cover.redraw();
    ctx.cover.redraw();
    await pump(5);
    expect(drawn).toHaveLength(1);
  });

  it("lifts after the first pictures are drawn, and reports who drew", async () => {
    const log = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const { ctx, drawn, pump } = await start();
    ctx.cover.show("menu");
    drawn.length = 0;
    let lifted = 0;
    const lift = ctx.cover.lift().then(() => {
      lifted = drawn.length;
    });
    expect(ctx.cover.name).toBe("menu");
    await pump(6);
    await lift;
    expect(lifted).toBeGreaterThan(0);
    expect(ctx.cover.name).toBeUndefined();
    const line = log.mock.calls.map(String).find((text) => text.startsWith("TN_COVER:"));
    expect(JSON.parse(line?.slice("TN_COVER:".length) ?? "{}")).toMatchObject({
      name: "menu",
      by: { lift: expect.any(Number) },
    });
    const before = drawn.length;
    await pump(3);
    expect(drawn.length).toBe(before + 3);
  });

  it("stays covered when a new screen comes up during the lift", async () => {
    const { ctx, drawn, pump } = await start();
    ctx.cover.show("menu");
    const lift = ctx.cover.lift();
    ctx.cover.show("pause");
    await lift;
    await pump(3);
    drawn.length = 0;
    await pump(5);
    expect(ctx.cover.name).toBe("pause");
    expect(drawn).toHaveLength(0);
  });

  it("lets the page paint between two load pieces behind an interactive cover", async () => {
    const { ctx, pump } = await start();
    let done = 0;
    const work = async (): Promise<void> => {
      for (done = 0; done < 4; done += 1) {
        const until = performance.now() + 9;
        while (performance.now() < until);
        await yieldForLoading();
      }
    };
    // Nobody waits for the page: the whole load runs without one frame.
    ctx.cover.show("load", { interactive: false });
    await pump(1);
    await work();
    expect(done).toBe(4);

    ctx.cover.show("menu");
    await pump(1);
    const paced = work();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(done).toBeLessThanOrEqual(1);
    for (let turn = 0; turn < 40 && done < 4; turn += 1) await pump(1);
    await paced;
    expect(done).toBe(4);
  });

  it("loads at full speed in a hidden tab, which has no frames", async () => {
    const { ctx, pump } = await start();
    ctx.cover.show("menu");
    await pump(1);
    const slice = async (): Promise<void> => {
      const until = performance.now() + 9;
      while (performance.now() < until);
      await yieldForLoading();
    };
    vi.stubGlobal("document", { hidden: true });
    const waits = vi.spyOn(globalThis, "setTimeout");
    for (let piece = 0; piece < 4; piece += 1) await slice();
    // The wait for a frame ends by a 250 ms timer, which a hidden tab stretches to a second.
    expect(waits.mock.calls.filter(([, ms]) => ms === 250)).toHaveLength(0);
  });

  it("does not wait for the pipelines of a load that goes on", async () => {
    const { ctx, pump, raw } = await start();
    raw.compileAsync = () => new Promise(() => undefined);
    void ctx.renderer.compileAsync?.(ctx.scene as never, ctx.camera as never);
    ctx.cover.show("pause");
    let lifted = false;
    void ctx.cover.lift().then(() => {
      lifted = true;
    });
    await pump(4);
    expect(lifted).toBe(true);
  });

  it("forgets the draws that a left scene asked for", async () => {
    const { ctx, drawn, pump } = await start();
    ctx.cover.show("menu");
    void warmUnculled(ctx, new Group(), { draws: 50 });
    await pump(2);
    ctx.goto("world");
    await pump(4);
    drawn.length = 0;
    await pump(10);
    expect(drawn).toHaveLength(0);
  });

  it("tells a renderer with its own loop to keep the picture, and the page's use to end with the game", async () => {
    const { ctx, game, pump, raw } = await start();
    await pump(2);
    expect(raw.holdPicture).not.toHaveBeenCalled();
    ctx.cover.show("menu");
    expect(raw.setPageInUse).toHaveBeenLastCalledWith(true);
    await pump(2);
    expect(raw.holdPicture).toHaveBeenCalled();
    await game.stop();
    expect(raw.setPageInUse).toHaveBeenLastCalledWith(false);
  });

  it("runs one fixed step in a slow covered frame", async () => {
    let steps = 0;
    const { ctx, pump } = await start(undefined, () => {
      steps += 1;
    });
    steps = 0;
    await pump(1, 50);
    expect(steps).toBeGreaterThan(1);
    ctx.cover.show("menu");
    steps = 0;
    await pump(4, 50);
    expect(steps).toBe(4);
  });

  it("keeps the old signals of the canvas layer", async () => {
    const { ctx, drawn, pump } = await start();
    ctx.canvasLayer.opaque = true;
    drawn.length = 0;
    await pump(3);
    expect(drawn).toHaveLength(0);
    ctx.canvasLayer.keepWorldRendering = true;
    await pump(3);
    expect(drawn).toHaveLength(3);
    ctx.canvasLayer.keepWorldRendering = false;
    ctx.canvasLayer.opaque = false;
    await pump(3);
    expect(drawn).toHaveLength(6);
  });
});

describe("hidingElement", () => {
  const box = { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
  const element = (tagName: string, style: object, over = box) => ({
    tagName,
    id: "menu",
    parentElement: null,
    style,
    getBoundingClientRect: () => over,
  });
  const ask = (...stack: object[]) => {
    const canvas = element("CANVAS", {});
    vi.stubGlobal("document", {
      defaultView: { getComputedStyle: (asked: { style: object }) => asked.style },
      elementsFromPoint: () => [...stack, canvas],
    });
    try {
      return hidingElement(canvas as never);
    } finally {
      vi.unstubAllGlobals();
    }
  };

  it("names an opaque element over the whole canvas, and no other", () => {
    const solid = element("DIV", { backgroundColor: "rgb(0, 0, 0)", opacity: "1" });
    expect(ask(solid)).toBe(solid);
    const film = element("VIDEO", { backgroundColor: "rgba(0, 0, 0, 0)", opacity: "1" });
    expect(ask(film)).toBe(film);
    expect(
      ask(element("DIV", { backgroundColor: "rgba(0, 0, 0, 0.5)", opacity: "1" })),
    ).toBeUndefined();
    expect(
      ask(element("DIV", { backgroundColor: "rgb(0, 0, 0)", opacity: "0.5" })),
    ).toBeUndefined();
    const small = { ...box, right: 400, width: 400 };
    expect(
      ask(element("DIV", { backgroundColor: "rgb(0, 0, 0)", opacity: "1" }, small)),
    ).toBeUndefined();
  });
});
