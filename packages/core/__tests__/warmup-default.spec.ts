import "../../../test-support/project-init.js";
import { DirectionalLight, Mesh, MeshBasicMaterial, SphereGeometry } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

// PRD-327 Phase 2. The `warmUp` default is resolved per platform, so the platform seam is what
// this spec drives. `getPlatform()` memoises its answer in a module-level snapshot with no reset
// hook, so the module is mocked rather than the environment poked.
const platform = vi.hoisted(() => ({ native: false }));
vi.mock("../src/platform.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/platform.js")>();
  return {
    ...actual,
    isNative: () => platform.native,
    getPlatform: () =>
      platform.native
        ? { ...actual.getPlatform(), runtime: "native" as const }
        : actual.getPlatform(),
  };
});

const { defineGame } = await import("../src/game.js");
const { Scene } = await import("../src/scene.js");
type ICtx = import("../src/scene.js").ICtx;

function testCanvas(): HTMLCanvasElement {
  const canvas = new EventTarget() as EventTarget & Partial<HTMLCanvasElement>;
  Object.defineProperties(canvas, {
    clientHeight: { configurable: true, value: 180 },
    clientWidth: { configurable: true, value: 320 },
    parentElement: { configurable: true, value: null },
  });
  return canvas as HTMLCanvasElement;
}

class WarmUpScene extends Scene {
  static override readonly initialState = {};

  override enter(ctx: ICtx): void {
    const geometry = new SphereGeometry(0.1, 3, 2);
    const material = new MeshBasicMaterial();
    for (let index = 0; index < 8; index += 1) ctx.add(new Mesh(geometry, material));
  }
}

/** Boots a game and reports whether the startup warm-up compiled anything. */
async function bootAndCountCompiles(warmUp?: false | Record<string, unknown>): Promise<number> {
  const canvas = testCanvas();
  const compileRoots: unknown[] = [];
  const game = defineGame({
    renderer: {
      canvas,
      preferWebGPU: false,
      webgl2Factory: () => ({
        compileAsync: vi.fn((scene: unknown) => {
          compileRoots.push(scene);
          return Promise.resolve();
        }),
        domElement: canvas,
        render: () => undefined,
        setSize: () => undefined,
      }),
    },
    scenes: { test: WarmUpScene },
    start: "test",
    ...(warmUp === undefined ? {} : { warmUp }),
  });
  try {
    await game.start();
    return compileRoots.length;
  } finally {
    game.stop();
  }
}

afterEach(() => {
  platform.native = false;
});

describe("the warmUp option", () => {
  it("does not run the pre-start warm-up when nothing is configured, on either platform", async () => {
    // The default is off and that is not the same as no warm-up: `startupCompile` runs the same
    // `warmUpScene` from inside the loading layer's readiness gate, where the opaque layer is on
    // screen and the loop is turning. This option only moves the work earlier, to before `start()`
    // releases the loop and while nothing is presenting.
    //
    // PRD-327 Phase 2 proposed flipping this on for native. Doing so removed the loading screen
    // (`verify-desktop-loading.mjs`: `loadingVisible: false` at every startup sample) and made the
    // scene compile twice, which pushed the desktop physics gate past its 180-frame budget. The
    // mechanism was what needed fixing, not the default.
    platform.native = true;
    expect(await bootAndCountCompiles()).toBe(0);
    platform.native = false;
    expect(await bootAndCountCompiles()).toBe(0);
  });

  it("runs the pre-start warm-up on an explicit opt-in, on either platform", async () => {
    platform.native = true;
    expect(await bootAndCountCompiles({ yieldFrame: () => Promise.resolve() })).toBeGreaterThan(0);
    platform.native = false;
    expect(await bootAndCountCompiles({ yieldFrame: () => Promise.resolve() })).toBeGreaterThan(0);
  });

  it("traces the explicit warm-up as one required compile span only when asked (PRD-991)", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const compiles = () =>
      logged
        .filter((line) => line.startsWith("TN_ASSET:"))
        .map((line) => JSON.parse(line.slice("TN_ASSET:".length)) as Record<string, unknown>)
        .filter((record) => record.stage === "compile");
    try {
      await bootAndCountCompiles({ yieldFrame: () => Promise.resolve() });
      expect(compiles()).toEqual([]);
      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      await bootAndCountCompiles({ yieldFrame: () => Promise.resolve() });
      const [compile] = compiles();
      expect(compile).toMatchObject({
        clock: "performance",
        kind: "pipeline",
        parent: "reveal",
        path: "TN_WARMUP",
        stage: "compile",
      });
      expect(compile?.endMs as number).toBeGreaterThanOrEqual(compile?.startMs as number);
    } finally {
      vi.unstubAllGlobals();
      spy.mockRestore();
    }
  });

  it("uses the persistent warm-up hint on a later launch", async () => {
    const storage = new Map<string, string>();
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key),
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    try {
      const warmUp = {
        cache: { key: "test-cache-key" },
        yieldFrame: () => Promise.resolve(),
      };
      expect(await bootAndCountCompiles(warmUp)).toBe(1);
      expect(await bootAndCountCompiles(warmUp)).toBe(0);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "localStorage");
      else Object.defineProperty(globalThis, "localStorage", previous);
    }
  });

  it("opts out of warm-up entirely on false", async () => {
    platform.native = true;
    expect(await bootAndCountCompiles(false)).toBe(0);
    platform.native = false;
    expect(await bootAndCountCompiles(false)).toBe(0);
  });
});

describe("the warm-up render's world matrices", () => {
  it("walks the draw root before it draws, so pipelines are not compiled against stale transforms", async () => {
    // The engine tells three not to walk the scene (`matrixWorldAutoUpdate = false`) and owns the
    // walk itself. A projection that declines returns from `reconcile()` without walking, and the
    // warm-up draws before the frame loop's own pass — so without an explicit walk the warm render
    // compiles against stale world matrices and the real frames build the rest synchronously. On a
    // software adapter each of those compiles takes tens of seconds and the GPU device is lost,
    // which is how the racing and puzzle templates failed their non-visual lanes.
    const canvas = testCanvas();
    let mesh: Mesh | undefined;
    const worldX: number[] = [];
    class WarmRenderScene extends Scene {
      static override readonly initialState = {};
      override enter(ctx: ICtx): void {
        mesh = new Mesh(new SphereGeometry(0.1, 3, 2), new MeshBasicMaterial());
        mesh.position.set(5, 0, 0);
        const light = new DirectionalLight();
        light.castShadow = true;
        ctx.add(light);
        ctx.add(mesh);
      }
    }
    const game = defineGame({
      renderer: {
        canvas,
        preferWebGPU: false,
        webgl2Factory: () => ({
          compileAsync: () => Promise.resolve(),
          domElement: canvas,
          // The world pass is handed the scene the mesh lives in; the overlay pass is not.
          render: (scene: { children: readonly unknown[] }) => {
            if (mesh !== undefined && scene.children.includes(mesh))
              worldX.push(mesh.matrixWorld.elements[12] as number);
          },
          setSize: () => undefined,
        }),
      },
      scenes: { test: WarmRenderScene },
      start: "test",
      warmUp: { yieldFrame: () => Promise.resolve() },
    });
    try {
      await game.start();
    } finally {
      game.stop();
    }
    // The first world draw is the warm render; it must see the mesh where the game put it.
    expect(worldX[0]).toBe(5);
  });
});
