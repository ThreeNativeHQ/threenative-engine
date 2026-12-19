import "../../../test-support/project-init.js";
import { PerspectiveCamera, Scene as ThreeScene, VSMShadowMap } from "three";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { defineGame } from "../src/game.js";
import { acceptHotUpdate } from "../src/hot.js";
import type { SceneContext } from "../src/index.js";
import { createRenderer } from "../src/renderer.js";
import { type ICtx, Scene } from "../src/scene.js";

function testCanvas(): HTMLCanvasElement {
  const canvas = new EventTarget() as EventTarget & Partial<HTMLCanvasElement>;
  Object.defineProperties(canvas, {
    clientHeight: { configurable: true, value: 180 },
    clientWidth: { configurable: true, value: 320 },
    parentElement: { configurable: true, value: null },
  });
  return canvas as HTMLCanvasElement;
}

/** The Wasm engine's one-renderer-per-page slot, as `browser-renderer.ts` enforces it. */
function wasmSlot(canvas: HTMLCanvasElement) {
  const slot = { claimed: false, disposed: 0, built: 0, inits: [] as (() => void)[] };
  const factory = (options: { deferInit?: boolean } = {}) => {
    if (slot.claimed)
      throw new Error("TN_WASM_RENDERER_SINGLE: the Wasm engine drives one renderer per page.");
    slot.claimed = true;
    slot.built += 1;
    let holds = true;
    return {
      domElement: canvas,
      shadowMap: { enabled: false, type: 1 },
      init: () =>
        options.deferInit === true
          ? new Promise<void>((resolve) => slot.inits.push(resolve))
          : Promise.resolve(),
      render: () => undefined,
      setSize: () => undefined,
      dispose: () => {
        slot.disposed += 1;
        if (holds) slot.claimed = false;
        holds = false;
      },
    };
  };
  return { slot, factory };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("state and context types (PRD-973)", () => {
  it("takes an interface-typed GameState, with no index signature, everywhere a game names it", () => {
    interface GameState {
      score: number;
      screen: "menu" | "playing";
    }
    class Play extends Scene<GameState> {
      override update(ctx: SceneContext<GameState>): void {
        ctx.state.set({ score: ctx.state.getState().score + 1 });
      }
    }
    const game = defineGame<GameState>({
      initialState: { score: 0, screen: "menu" },
      scenes: { play: Play },
      start: "play",
    });
    acceptHotUpdate(game, undefined);
    expectTypeOf<SceneContext<GameState>>().toEqualTypeOf<ICtx<GameState>>();
    expectTypeOf(game.state.getState()).toEqualTypeOf<GameState>();
    expect(game.state.getState()).toEqual({ score: 0, screen: "menu" });
  });
});

describe("IRendererLike.shadowMap (PRD-973)", () => {
  it("forwards the raw renderer's live shadow-map settings, so a render setup takes ctx.renderer", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    const canvas = testCanvas();
    const { factory } = wasmSlot(canvas);
    const raw = factory();
    const renderer = await createRenderer({ canvas, webgpuFactory: () => raw });
    // The shape the kits' `src/render/lighting.ts` declares for its renderer parameter.
    type ShadowRenderer = { shadowMap: { enabled: boolean; type: number } };
    const setupLighting = (target: ShadowRenderer) => {
      target.shadowMap.enabled = true;
      target.shadowMap.type = VSMShadowMap;
    };
    setupLighting(renderer);
    expect(raw.shadowMap).toEqual({ enabled: true, type: VSMShadowMap });
    expect(renderer.shadowMap).toBe(raw.shadowMap);
    renderer.dispose();
  });

  it("fails closed, naming the renderer, when the running renderer has no shadow map", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    const canvas = testCanvas();
    const renderer = await createRenderer({
      canvas,
      webgpuFactory: () => ({
        domElement: canvas,
        render: () => undefined,
        setSize: () => undefined,
      }),
    });
    expect(() => renderer.shadowMap).toThrow("shadowMap is unavailable on the webgpu renderer.");
    renderer.dispose();
  });
});

describe("renderer replacement across a hot update (PRD-973)", () => {
  it("releases a renderer the page still holds before the next start claims the Wasm slot", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    const canvas = testCanvas();
    const { slot, factory } = wasmSlot(canvas);
    const lines: string[] = [];
    const report = (line: string) => lines.push(line);
    const first = await createRenderer({ canvas, report, webgpuFactory: () => factory() });
    // A second start without the first one's stop: the entry module ran again, the old game never let go.
    const second = await createRenderer({ canvas, report, webgpuFactory: () => factory() });
    expect(slot.built).toBe(2);
    expect(slot.disposed).toBe(1);
    expect(slot.claimed).toBe(true);
    expect(lines.some((line) => line.startsWith("TN_RENDERER_REPLACED: released 1"))).toBe(true);
    // The released renderer draws nothing instead of throwing every frame; its late stop is harmless.
    expect(() => first.render(new ThreeScene(), new PerspectiveCamera())).not.toThrow();
    first.dispose();
    expect(slot.claimed).toBe(true);
    second.dispose();
    expect(slot.claimed).toBe(false);
  });

  it("waits for a start still awaiting init() instead of racing it for the slot", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    const canvas = testCanvas();
    const { slot, factory } = wasmSlot(canvas);
    const stale = createRenderer({ canvas, webgpuFactory: () => factory({ deferInit: true }) });
    await vi.waitFor(() => expect(slot.inits).toHaveLength(1));
    const next = createRenderer({
      canvas,
      report: () => undefined,
      webgpuFactory: () => factory(),
    });
    await Promise.resolve();
    slot.inits[0]?.();
    const [old, replacement] = await Promise.all([stale, next]);
    expect(slot.built).toBe(2);
    expect(slot.claimed).toBe(true);
    old.dispose();
    replacement.dispose();
    expect(slot.claimed).toBe(false);
  });

  it("still throws TN_WASM_RENDERER_SINGLE when the slot is held by nothing this page started", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    const canvas = testCanvas();
    const { slot, factory } = wasmSlot(canvas);
    slot.claimed = true;
    await expect(createRenderer({ canvas, webgpuFactory: () => factory() })).rejects.toThrow(
      /TN_WASM_RENDERER_SINGLE/u,
    );
  });

  it("starts the hot-updated game after the old one's dispose threw on non-portable state", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const canvas = testCanvas();
    const { slot, factory } = wasmSlot(canvas);
    let disposeCallback: ((data: Record<string, unknown>) => void) | undefined;
    const hot = {
      data: {} as Record<string, unknown>,
      accept: () => undefined,
      dispose: (callback: (data: Record<string, unknown>) => void) => {
        disposeCallback = callback;
      },
      invalidate: () => undefined,
    };
    interface GameState {
      where: object;
    }
    const build = () => {
      class Play extends Scene<GameState> {}
      return defineGame<GameState>({
        initialState: { where: {} },
        renderer: { canvas, webgpuFactory: () => factory() },
        scenes: { play: Play },
        start: "play",
      });
    };
    const before = build();
    acceptHotUpdate(before, hot);
    await before.start();
    before.state.set({ where: new PerspectiveCamera() });
    expect(() => disposeCallback?.(hot.data)).toThrow(/PerspectiveCamera/u);
    expect(slot.claimed).toBe(false);
    const after = build();
    acceptHotUpdate(after, hot);
    await expect(after.start()).resolves.toBeUndefined();
    expect(slot.claimed).toBe(true);
    after.stop();
    expect(slot.claimed).toBe(false);
  });

  it("starts a second game in the page without the first one's stop", async () => {
    vi.stubGlobal("navigator", { gpu: {} });
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const canvas = testCanvas();
    const { slot, factory } = wasmSlot(canvas);
    const build = () => {
      class Play extends Scene {}
      return defineGame({
        initialState: {},
        renderer: { canvas, webgpuFactory: () => factory() },
        scenes: { play: Play },
        start: "play",
      });
    };
    const first = build();
    await first.start();
    const second = build();
    await expect(second.start()).resolves.toBeUndefined();
    expect(slot.built).toBe(2);
    first.stop();
    expect(slot.claimed).toBe(true);
    second.stop();
    expect(slot.claimed).toBe(false);
  });
});
