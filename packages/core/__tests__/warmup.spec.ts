import {
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  Scene,
  SkinnedMesh,
} from "three";
import { PMREMNode } from "three/webgpu";
import { describe, expect, test, vi } from "vitest";

import { createPipelineCensus } from "../src/pipeline-census.js";
import { StartupReadiness } from "../src/startup-readiness.js";
import {
  type IWarmUpProgress,
  observeWarmUpInputs,
  prepareSceneEnvironment,
  warmUpComputeNodes,
  warmUpScene,
  warmUpSceneWithCompletion,
} from "../src/warmup.js";

/**
 * The launch this exists to fix: a Pixel 8 spent 24.5 seconds across 107 pipeline compiles inside
 * one frame, because nothing compiled the scene until the first `render()` drew it. For that whole
 * span the loop presented nothing, so the loading screen froze and the game read as hung.
 *
 * What these assert is therefore not "compiling happened" — it happened before too, all at once.
 * It is that the work is **cut into slices with a yield between them**, because the yield is the
 * only reason a frame reaches the screen while the compiling runs.
 */

interface IFakeObject {
  children: IFakeObject[];
  material?: object;
  name: string;
  /** Set on the fakes that stand in for a pipeline variant sharing another object's material. */
  isSkinnedMesh?: boolean;
  /** Set on the fakes that stand in for a shadow-casting light. */
  isLight?: boolean;
  castShadow?: boolean;
  /** three's `Object3D.frustumCulled` / `visible`, which the warm render toggles and restores. */
  frustumCulled?: boolean;
  visible?: boolean;
}

const mesh = (name: string): IFakeObject => ({ children: [], material: {}, name });
const group = (name: string, children: IFakeObject[]): IFakeObject => ({ children, name });

const sceneOf = (count: number): IFakeObject =>
  group(
    "scene",
    Array.from({ length: count }, (_unused, index) => mesh(`mesh-${index}`)),
  );

// The renderer and camera are structural: nothing here needs a GPU, a canvas or a real three.js
// scene, which is what keeps this in the default node-environment gate.
const fakeRenderer = () => {
  const compiled: string[] = [];
  return {
    compiled,
    compileAsync: (object: unknown) => {
      compiled.push((object as IFakeObject).name);
      return Promise.resolve();
    },
  };
};

// Most of these exercise the sliced, per-object granularity, so `run` selects it. The default is
// `"scene"` -- one whole-scene compile -- and has its own tests at the bottom.
// biome-ignore lint/suspicious/noExplicitAny: the fakes above stand in for three.js structurally.
const run = (renderer: any, scene: any, options: any = {}) =>
  warmUpScene(renderer, scene, {} as never, { granularity: "object", ...options });

test("retains the warm-up proof through a transform, but invalidates for materials and compute", () => {
  const scene = new Scene();
  const original = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  scene.add(original);
  const nodes: object[] = [{}];
  const unchanged = observeWarmUpInputs(scene, () => nodes);

  original.position.x = 3;
  expect(unchanged()).toBe(true);

  const added = new Mesh(original.geometry, new MeshBasicMaterial());
  scene.add(added);
  expect(unchanged()).toBe(false);
  scene.remove(added);
  expect(unchanged()).toBe(true);

  nodes.push({});
  expect(unchanged()).toBe(false);
  nodes.pop();

  original.material.needsUpdate = true;
  expect(unchanged()).toBe(false);
});

test("a mesh that was added, shown or changed needs a new warm-up, also with a known material", () => {
  const scene = new Scene();
  const geometry = new BoxGeometry();
  const material = new MeshBasicMaterial();
  const mesh = new InstancedMesh(geometry, material, 2);
  const light = new DirectionalLight();
  const hidden = new Group();
  hidden.visible = false;
  hidden.add(new Mesh(geometry, material));
  scene.add(mesh, light, hidden);
  const unchanged = observeWarmUpInputs(scene, () => []);
  const during = (change: () => void, undo: () => void): boolean => {
    change();
    const same = unchanged();
    undo();
    expect(unchanged()).toBe(true);
    return same;
  };
  const adds = (object: Object3D): boolean =>
    during(
      () => scene.add(object),
      () => scene.remove(object),
    );

  const mirrored = new Mesh(geometry, material);
  mirrored.scale.x = -1;
  expect(adds(mirrored)).toBe(false);
  expect(adds(new SkinnedMesh(geometry, material))).toBe(false);
  const sets = <T extends object>(target: T, change: Partial<T>, undo: Partial<T>): boolean =>
    during(
      () => Object.assign(target, change),
      () => Object.assign(target, undo),
    );
  expect(sets(hidden, { visible: true }, { visible: false })).toBe(false);
  expect(sets(light, { castShadow: true }, { castShadow: false })).toBe(false);
  expect(sets(mesh, { receiveShadow: true }, { receiveShadow: false })).toBe(false);
  expect(sets(mesh, { geometry: geometry.clone() }, { geometry })).toBe(false);
  expect(sets(mesh.layers, { mask: 9 }, { mask: 1 })).toBe(false);
  expect(
    during(
      () => mesh.setColorAt(0, new Color()),
      () => Object.assign(mesh, { instanceColor: null }),
    ),
  ).toBe(false);
  // Lit materials are built for the lights that shine, so a light that goes counts too.
  expect(sets(light, { visible: false }, { visible: true })).toBe(false);
  expect(
    during(
      () => scene.remove(light),
      () => scene.add(light),
    ),
  ).toBe(false);
  // Hiding a mesh costs no pipeline.
  expect(sets(mesh, { visible: false }, { visible: true })).toBe(true);
});

describe("scene warm-up", () => {
  test("keeps the original timed-out compile observable to a launch gate", async () => {
    let resolveCompile: () => void = () => undefined;
    let compileCalls = 0;
    const renderer = {
      compileAsync: () => {
        compileCalls += 1;
        return new Promise<void>((resolve) => {
          resolveCompile = resolve;
        });
      },
    };
    const resultPromise = warmUpSceneWithCompletion(renderer, sceneOf(1) as never, {} as never, {
      budgetMs: 10,
      compileTimeoutMs: 5,
      granularity: "scene",
      yieldFrame: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
    });
    const result = await resultPromise;

    expect(result.report.timedOut).toBe(true);
    expect(compileCalls).toBe(1);
    const readiness = new StartupReadiness({
      afterHolds: () => result.completion,
      settled: () => true,
      stableFrames: 1,
    });
    const ready = readiness.whenReady();
    readiness.hold("streamed-world", Promise.resolve());
    readiness.start();
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    readiness.observe(1);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    expect(readiness.ready).toBe(false);

    resolveCompile();
    await result.completion;
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    readiness.observe(1);
    readiness.observe(1);
    await ready;
    expect(readiness.ready).toBe(true);
    expect(compileCalls).toBe(1);
  }, 10_000);

  test("settles a timed-out compile whose covered pass the expired budget skipped", async () => {
    // The compile outran the held budget, so the covered pass never started: that is lazy work,
    // not a failure. It rejected with "covered world warm render did not settle", and the held
    // gate turned a slow compile into TN_STARTUP_STALLED: the forest's endless loading screen.
    let clock = 0;
    const time = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      let resolveCompile: () => void = () => undefined;
      const warmUpWorldPass = vi.fn();
      const result = await warmUpSceneWithCompletion(
        {
          compileAsync: () =>
            new Promise<void>((resolve) => {
              resolveCompile = resolve;
            }),
          warmUpWorldPass,
        },
        sceneOf(1) as never,
        {} as never,
        {
          budgetMs: 10,
          granularity: "scene",
          yieldFrame: () => {
            clock += 20;
            return Promise.resolve();
          },
        },
      );

      expect(result.report.timedOut).toBe(true);
      expect(warmUpWorldPass).not.toHaveBeenCalled();
      resolveCompile();
      await expect(result.completion).resolves.toBeUndefined();
    } finally {
      time.mockRestore();
    }
  }, 10_000);

  test("a joined completion still renders the covered pass the expired budget skipped", async () => {
    // Under host load the held compile outran its 5 s budget, the covered pass was skipped, and the
    // pipelines only it builds compiled after the reveal (PRD-994: one at the pointer-lock click).
    // Startup joins this completion, so the pass belongs inside it, still behind the cover.
    let clock = 0;
    const time = vi.spyOn(performance, "now").mockImplementation(() => clock);
    try {
      let resolveCompile: () => void = () => undefined;
      // The renderer contract returns nothing: warm-up reads coverage from its own report.
      const warmUpWorldPass = vi.fn((): void => undefined);
      const renderer = {
        compileAsync: () =>
          new Promise<void>((resolve) => {
            resolveCompile = resolve;
          }),
        warmUpWorldPass,
      };
      const options = {
        budgetMs: 10,
        granularity: "scene" as const,
        yieldFrame: () => {
          clock += 20;
          return Promise.resolve();
        },
      };
      const joined = await warmUpSceneWithCompletion(
        renderer,
        sceneOf(1) as never,
        {} as never,
        options,
        true,
      );
      expect(joined.report.timedOut).toBe(true);
      expect(warmUpWorldPass).not.toHaveBeenCalled();
      resolveCompile();
      await expect(joined.completion).resolves.toBeUndefined();
      expect(warmUpWorldPass).toHaveBeenCalledTimes(1);

      // Nobody joins a plain completion, so a pass past its budget could land after the reveal.
      warmUpWorldPass.mockClear();
      const plain = await warmUpSceneWithCompletion(
        renderer,
        sceneOf(1) as never,
        {} as never,
        options,
      );
      resolveCompile();
      await expect(plain.completion).resolves.toBeUndefined();
      expect(warmUpWorldPass).not.toHaveBeenCalled();
    } finally {
      time.mockRestore();
    }
  }, 10_000);

  test("settles a held completion whose covered pass the busy GPU declined", async () => {
    // A software adapter holds frames for seconds, so the covered draw waits out the frame gate and
    // throws TN_WARMUP_FRAME_GATE after the compile outran its budget. That is a busy GPU, not a broken
    // pipeline: the held completion rejected with it and Adventure's launch stayed collapsing for good.
    let resolveCompile: () => void = () => undefined;
    const warmUpWorldPass = vi.fn(() => {
      throw new Error(
        "TN_WARMUP_FRAME_GATE: the covered warm-up draw waited 5000 ms and never drew.",
      );
    });
    const result = await warmUpSceneWithCompletion(
      {
        compileAsync: () =>
          new Promise<void>((resolve) => {
            resolveCompile = resolve;
          }),
        warmUpWorldPass,
      },
      sceneOf(1) as never,
      {} as never,
      {
        budgetMs: 10,
        granularity: "scene",
        yieldFrame: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
      },
    );

    expect(result.report.timedOut).toBe(true);
    resolveCompile();
    await expect(result.completion).resolves.toBeUndefined();
  }, 10_000);

  test("preserves a timed-out compile rejection for the held startup gate", async () => {
    let rejectCompile: (error: Error) => void = () => undefined;
    let compileCalls = 0;
    const failure = new Error("pipeline creation failed");
    const result = await warmUpSceneWithCompletion(
      {
        compileAsync: () => {
          compileCalls += 1;
          return new Promise<void>((_resolve, reject) => {
            rejectCompile = reject;
          });
        },
      },
      sceneOf(1) as never,
      {} as never,
      {
        budgetMs: 10,
        compileTimeoutMs: 5,
        granularity: "scene",
        yieldFrame: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
      },
    );

    expect(result.report.timedOut).toBe(true);
    const readiness = new StartupReadiness({
      afterHolds: () => result.completion,
      settled: () => true,
      stableFrames: 1,
    });
    const ready = readiness.whenReady();
    readiness.hold("streamed-world", Promise.resolve());
    readiness.start();
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    readiness.observe(1);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();

    const rejected = expect(ready).rejects.toBe(failure);
    rejectCompile(failure);
    await rejected;
    expect(readiness.ready).toBe(false);
    expect(compileCalls).toBe(1);
  }, 10_000);
  test("does not fail a held launch over a compile that already rejected", async () => {
    // A rejected compile is "a pipeline this warm-up could not build, not a reason to fail the
    // launch". The held completion is what `afterHolds` awaits, so a rejection pushed into it
    // turned one unsupported material into a launch that never revealed.
    const failure = new Error("material is not supported by this backend");
    const result = await warmUpSceneWithCompletion(
      { compileAsync: () => Promise.reject(failure) },
      sceneOf(1) as never,
      {} as never,
      {
        budgetMs: 1_000,
        granularity: "scene",
        yieldFrame: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
      },
    );

    await expect(result.completion).resolves.toBeUndefined();

    const readiness = new StartupReadiness({
      afterHolds: () => result.completion,
      stableFrames: 1,
    });
    const ready = readiness.whenReady();
    readiness.hold("streamed-world", Promise.resolve());
    readiness.start();
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    readiness.observe(1);
    for (let index = 0; index < 8; index += 1) await Promise.resolve();
    readiness.observe(1);
    await ready;
    expect(readiness.ready).toBe(true);
  }, 10_000);

  test("should prepare the scene PMREM on the raw renderer before the covered world pass", async () => {
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    const environment = { isTexture: true } as never;
    const raw = { backend: { isWebGPUBackend: true } };
    const events: string[] = [];
    let releasePreparation: (() => void) | undefined;
    Object.defineProperty(PMREMNode, "prepareTextureAsync", {
      configurable: true,
      value: vi.fn((renderer: unknown, texture: unknown) => {
        expect(renderer).toBe(raw);
        expect(texture).toBe(environment);
        events.push("prepare");
        return new Promise<boolean>((resolve) => {
          releasePreparation = () => resolve(true);
        });
      }),
    });
    try {
      const scene = { children: [], environment } as never;
      const camera = {} as never;
      const promise = warmUpScene(
        {
          raw,
          compileAsync: vi.fn(async () => {
            events.push("compile");
          }),
          warmUpWorldPass: vi.fn(() => {
            events.push("covered-render");
          }),
        },
        scene,
        camera,
        { granularity: "scene", yieldFrame: () => Promise.resolve() },
      );

      expect(events).toEqual(["prepare"]);
      releasePreparation?.();
      const report = await promise;
      expect(events).toEqual(["prepare", "compile", "covered-render"]);
      expect(report.passes).toEqual(["main"]);
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
    }
  });

  test("should hand the loading cover's repaint to the covered world pass", async () => {
    // Hop Garden on the RTX 2080: collectathon-survives showed one bare world frame under the loading
    // cover about 400 ms before the hand-off. The covered world pass can draw in a later task (the
    // frame gate's retry), so the pass itself must repaint the cover after the draw it makes.
    const afterCoveredDraw = vi.fn();
    const warmUpWorldPass = vi.fn((_scene, _camera, _target, afterDraw?: () => void) => {
      afterDraw?.();
    });
    const report = await warmUpScene(
      { compileAsync: vi.fn(async () => undefined), warmUpWorldPass },
      sceneOf(1) as never,
      {} as never,
      { granularity: "scene", yieldFrame: () => Promise.resolve(), afterCoveredDraw },
    );
    expect(report.passes).toEqual(["main"]);
    expect(warmUpWorldPass.mock.calls[0]?.[3]).toBe(afterCoveredDraw);
    expect(afterCoveredDraw).toHaveBeenCalledTimes(1);
  });

  test("should give up on a WebGPU environment bake at its deadline, as the native preparer does", async () => {
    // Action RPG restart on 2-CPU SwiftShader: the transition waited the whole sky bake (about 30 s)
    // past its deadline, and the playtest's advance timed out at 20.25 s with no frame drawn.
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    Object.defineProperty(PMREMNode, "prepareTextureAsync", {
      configurable: true,
      value: () => new Promise<boolean>(() => undefined),
    });
    try {
      const started = performance.now();
      const prepared = await prepareSceneEnvironment(
        { raw: { backend: { isWebGPUBackend: true } } },
        { children: [], environment: { isTexture: true } } as never,
        {} as never,
        started + 30,
      );
      expect(prepared).toBe(false);
      expect(performance.now() - started).toBeLessThan(1000);
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
    }
  });

  test("should name the start and the end of an environment bake that outlives its deadline", async () => {
    // CI run 41204117871: the wait ended at its deadline, the world drew without the environment's
    // fill, and nothing said when the fill arrived.
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    let finish: (ready: boolean) => void = () => undefined;
    Object.defineProperty(PMREMNode, "prepareTextureAsync", {
      configurable: true,
      value: () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const prepared = await prepareSceneEnvironment(
        { raw: { backend: { isWebGPUBackend: true } } },
        { children: [], environment: { isTexture: true } } as never,
        {} as never,
        performance.now() + 10,
      );
      expect(prepared).toBe(false);
      expect(info).toHaveBeenCalledWith("TN_ENVIRONMENT_BAKE:started");
      expect(info).not.toHaveBeenCalledWith(
        expect.stringContaining("TN_ENVIRONMENT_BAKE:finished"),
      );
      finish(true);
      await Promise.resolve();
      expect(info).toHaveBeenCalledWith("TN_ENVIRONMENT_BAKE:finished ready=true");
    } finally {
      info.mockRestore();
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
    }
  });

  test("should start the compile budget once a slow environment bake settles", async () => {
    // 3-CPU SwiftShader: the full-quality bake alone outlasts the 15 s compile budget, which left
    // warm-up timed out with nothing compiled (PRD-624). The bake has its own budget now.
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    Object.defineProperty(PMREMNode, "prepareTextureAsync", {
      configurable: true,
      value: () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 80)),
    });
    try {
      const compileAsync = vi.fn(async () => undefined);
      const report = await warmUpScene(
        { raw: { backend: { isWebGPUBackend: true } }, compileAsync },
        { children: [], environment: { isTexture: true } } as never,
        {} as never,
        { granularity: "scene", budgetMs: 40, environmentBudgetMs: 1000 },
      );
      expect(compileAsync).toHaveBeenCalledTimes(1);
      expect(report.attempted).toBe(1);
      expect(report.timedOut).toBe(false);
      expect(report.abandoned).toBe(0);
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
    }
  });

  test("should wait for the native engine's environment bake before the covered world pass", async () => {
    // The native engine skips every frame until its PMREM is baked; a warm-up that does not wait
    // lets the pose capture a skipped, empty frame (platformer on SwiftShader, PRD-624).
    const environment = { isTexture: true } as never;
    const scene = { children: [], environment } as never;
    const camera = {} as never;
    const events: string[] = [];
    let releaseBake: (() => void) | undefined;
    const raw = {
      prepareEnvironmentAsync: vi.fn((target: unknown, view: unknown, deadlineMs: number) => {
        expect(target).toBe(scene);
        expect(view).toBe(camera);
        // Bounded by the warm-up budget, so a bake that never finishes cannot hold startup.
        expect(Number.isFinite(deadlineMs)).toBe(true);
        events.push("bake");
        return new Promise<boolean>((resolve) => {
          releaseBake = () => resolve(true);
        });
      }),
    };
    const promise = warmUpScene(
      {
        raw,
        compileAsync: vi.fn(async () => {
          events.push("compile");
        }),
        warmUpWorldPass: vi.fn(() => {
          events.push("covered-render");
        }),
      },
      scene,
      camera,
      { granularity: "scene", yieldFrame: () => Promise.resolve() },
    );

    expect(events).toEqual(["bake"]);
    releaseBake?.();
    await promise;
    expect(events).toEqual(["bake", "compile", "covered-render"]);
    expect(raw.prepareEnvironmentAsync).toHaveBeenCalledTimes(1);
  });

  test("should hand the native environment bake the cover repaint to run after each draw", async () => {
    const scene = { children: [], environment: { isTexture: true } } as never;
    const afterCoveredDraw = vi.fn();
    const raw = {
      prepareEnvironmentAsync: vi.fn(
        async (_scene: unknown, _camera: unknown, _deadlineMs: number, afterDraw?: () => void) => {
          afterDraw?.();
          return true;
        },
      ),
    };
    await warmUpScene({ raw, compileAsync: vi.fn(async () => undefined) }, scene, {} as never, {
      afterCoveredDraw,
      granularity: "scene",
      yieldFrame: () => Promise.resolve(),
    });
    expect(raw.prepareEnvironmentAsync.mock.calls[0]?.[3]).toBe(afterCoveredDraw);
    expect(afterCoveredDraw).toHaveBeenCalledTimes(1);
  });

  test("should prepare the target scene environment used by object compilation", async () => {
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    const environment = { isTexture: true } as never;
    const raw = { backend: { isWebGPUBackend: true } };
    const targetScene = { children: [], environment } as never;
    const scene = { ...sceneOf(1), environment: undefined } as never;
    const prepare = vi.fn((renderer: unknown, texture: unknown) => {
      expect(renderer).toBe(raw);
      expect(texture).toBe(environment);
      return Promise.resolve(true);
    });
    Object.defineProperty(PMREMNode, "prepareTextureAsync", { configurable: true, value: prepare });
    try {
      const report = await warmUpScene(
        { raw, compileAsync: vi.fn(async () => undefined) },
        scene,
        {} as never,
        { granularity: "object", targetScene, yieldFrame: () => Promise.resolve() },
      );
      expect(report.compiled).toBe(1);
      expect(prepare).toHaveBeenCalledOnce();
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
    }
  });

  test("should prepare the raw renderer environment even when the pipeline cache hits", async () => {
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
        removeItem: (key: string) => {
          values.delete(key);
        },
      },
    });
    const raw = { backend: { isWebGPUBackend: true } };
    const environment = { isTexture: true } as never;
    const scene = { ...sceneOf(1), environment } as never;
    const prepare = vi.fn(async () => true);
    Object.defineProperty(PMREMNode, "prepareTextureAsync", { configurable: true, value: prepare });
    try {
      const firstRenderer = fakeRenderer();
      const cache = { key: "warmup-with-pmrem" };
      await warmUpScene(firstRenderer, sceneOf(1) as never, {} as never, {
        granularity: "object",
        cache,
        yieldFrame: () => Promise.resolve(),
      });
      const secondRenderer = { raw, compileAsync: vi.fn(async () => undefined) };
      const report = await warmUpScene(secondRenderer, scene, {} as never, {
        cache,
        yieldFrame: () => Promise.resolve(),
      });
      expect(report.cache).toBe("hit");
      expect(report.compiled).toBe(0);
      expect(prepare).toHaveBeenCalledOnce();
      expect(prepare).toHaveBeenCalledWith(raw, environment);
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
      if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  test("should mark a timed-out cache-hit environment preparation incomplete", async () => {
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => {
          values.set(key, value);
        },
        removeItem: (key: string) => {
          values.delete(key);
        },
      },
    });
    const census = {
      complete: true,
      unsupported: false,
      counts: {
        creations: 0,
        failures: 0,
        pending: 0,
        uniquePrograms: 0,
        uniquePipelines: 0,
      },
    } as never;
    const cache = { key: "cache-hit-pmrem-timeout" };
    const firstRenderer = { ...fakeRenderer(), pipelineCensus: () => census };
    const environment = { isTexture: true } as never;
    const raw = { backend: { isWebGPUBackend: true } };
    const prepare = vi.fn(
      () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 20)),
    );
    Object.defineProperty(PMREMNode, "prepareTextureAsync", { configurable: true, value: prepare });
    try {
      await warmUpScene(firstRenderer, sceneOf(1) as never, {} as never, {
        cache,
        yieldFrame: () => Promise.resolve(),
      });
      const report = await warmUpScene(
        { ...fakeRenderer(), raw, pipelineCensus: () => census },
        { ...sceneOf(1), environment } as never,
        {} as never,
        { cache, environmentBudgetMs: 5, yieldFrame: () => Promise.resolve() },
      );

      expect(report.cache).toBe("hit");
      expect(report.abandoned).toBe(1);
      expect(report.observed.status).toBe("incomplete");
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
      if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  test("should not start compile after environment preparation exceeds its own budget", async () => {
    const previous = Object.getOwnPropertyDescriptor(PMREMNode, "prepareTextureAsync");
    const environment = { isTexture: true } as never;
    const raw = { backend: { isWebGPUBackend: true } };
    Object.defineProperty(PMREMNode, "prepareTextureAsync", {
      configurable: true,
      value: () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 20)),
    });
    const compileAsync = vi.fn(async () => undefined);
    try {
      const report = await warmUpScene(
        { raw, compileAsync },
        { ...sceneOf(1), environment } as never,
        {} as never,
        {
          granularity: "object",
          compileTimeoutMs: 5,
          budgetMs: 100,
          environmentBudgetMs: 5,
          yieldFrame: () => Promise.resolve(),
        },
      );
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(report.abandoned).toBe(1);
      expect(compileAsync).not.toHaveBeenCalled();
    } finally {
      if (previous) Object.defineProperty(PMREMNode, "prepareTextureAsync", previous);
      else Reflect.deleteProperty(PMREMNode, "prepareTextureAsync");
    }
  });

  test("should compile every renderable and yield a frame between slices", async () => {
    const renderer = fakeRenderer();
    const yields = vi.fn(() => Promise.resolve());
    const progress: IWarmUpProgress[] = [];

    const report = await run(renderer, sceneOf(10), {
      sliceSize: 4,
      yieldFrame: yields,
      onProgress: (entry: IWarmUpProgress) => progress.push(entry),
    });

    expect(report.compiled).toBe(10);
    expect(renderer.compiled).toHaveLength(10);
    // Ten objects in slices of four is three slices: 4, 8, 10.
    expect(report.slices).toBe(3);
    expect(progress.map((entry) => entry.done)).toEqual([4, 8, 10]);
    expect(progress.every((entry) => entry.total === 10)).toBe(true);
    // Two yields, not three: the final slice does not yield, because the caller renders next and
    // one more empty frame would only add to the launch.
    expect(yields).toHaveBeenCalledTimes(2);
  });

  test("should present a frame while compiling, which is the whole point", async () => {
    // The regression this guards is the one that shipped: all the compiling inside one frame. If
    // the yield is removed, a 200-object scene warms up without ever handing the loop a frame and
    // the loading screen freezes exactly as it did on the phone.
    const renderer = fakeRenderer();
    const yields = vi.fn(() => Promise.resolve());
    await run(renderer, sceneOf(200), { sliceSize: 24, yieldFrame: yields });
    expect(yields.mock.calls.length).toBeGreaterThan(1);
  });

  test("should yield while waiting for a native compile to settle", async () => {
    let settle: (() => void) | undefined;
    const renderer = {
      compileAsync: () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    };
    const yields = vi.fn(async () => {
      settle?.();
    });

    const report = await warmUpScene(renderer, sceneOf(1) as never, {} as never, {
      budgetMs: 100,
      compileTimeoutMs: 50,
      yieldFrame: yields,
    });

    expect(yields).toHaveBeenCalled();
    expect(report).toMatchObject({ compiled: 1, abandoned: 0, timedOut: false });
  });

  test("should reuse a completed warm-up on the next launch", async () => {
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
      const firstRenderer = fakeRenderer();
      const first = await warmUpScene(firstRenderer, sceneOf(2) as never, {} as never, {
        cache: { key: "bayview-scene-v1" },
      });
      const secondRenderer = fakeRenderer();
      const second = await warmUpScene(secondRenderer, sceneOf(2) as never, {} as never, {
        cache: { key: "bayview-scene-v1" },
      });

      expect(first.cache).toBe("stored");
      expect(second.cache).toBe("hit");
      expect(second.compiled).toBe(0);
      expect(secondRenderer.compiled).toEqual([]);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "localStorage");
      else Object.defineProperty(globalThis, "localStorage", previous);
    }
  });

  test("should skip objects that carry no material", async () => {
    // Compiling a Group walks its whole subtree again, which turns one linear pass into a
    // quadratic one on a deep scene — the opposite of the fix.
    const renderer = fakeRenderer();
    const scene = group("scene", [group("props", [mesh("crate")]), mesh("floor")]);
    const report = await run(renderer, scene, { yieldFrame: () => Promise.resolve() });
    expect(report.compiled).toBe(2);
    expect(renderer.compiled.sort()).toEqual(["crate", "floor"]);
  });

  test("should report an empty scene as done rather than skipped", async () => {
    const renderer = fakeRenderer();
    const progress: IWarmUpProgress[] = [];
    const report = await run(renderer, group("scene", []), {
      onProgress: (entry: IWarmUpProgress) => progress.push(entry),
    });
    expect(report).toMatchObject({ compiled: 0, slices: 0, unsupported: false });
    expect(progress).toEqual([{ done: 0, total: 0 }]);
  });

  test("should report a renderer that cannot warm up, not silently skip it", async () => {
    // "The warm-up found nothing to do" and "this renderer has no compileAsync" produce the same
    // zero, and only one of them explains a launch that still stalls.
    const report = await run({}, sceneOf(5));
    expect(report.unsupported).toBe(true);
    expect(report.compiled).toBe(0);
  });

  test("should attempt every renderable, even when values share a material", async () => {
    // Material identity is not Three's pipeline identity. Every renderable must reach the real
    // renderer so state-only variants, multi-material geometry and late pass work cannot be
    // silently dropped by a guessed key.
    const renderer = fakeRenderer();
    const shared = {};
    const scene = group("scene", [
      { children: [], material: shared, name: "wall-a" },
      { children: [], material: shared, name: "wall-b" },
      { children: [], material: shared, name: "wall-c" },
      mesh("water"),
    ]);
    const report = await run(renderer, scene, { yieldFrame: () => Promise.resolve() });
    expect(report.compiled).toBe(4);
    expect(report.candidates).toBe(4);
    expect(report.attempted).toBe(4);
    expect(renderer.compiled).toEqual(["wall-a", "wall-b", "wall-c", "water"]);
  });

  test("should report actual pipeline census deltas separately from candidates", async () => {
    let snapshot = {
      version: 1 as const,
      complete: true,
      overflowed: false,
      unsupported: false,
      limit: 512,
      clock: { originMs: 0, source: "performance" as const },
      build: { identity: "test" },
      adapter: { identity: "test-gpu", thermal: "cool" },
      backend: { kind: "webgpu" as const, identity: "test-backend" },
      counts: {
        lookups: 2,
        creations: 3,
        failures: 0,
        pending: 0,
        uniquePrograms: 2,
        uniquePipelines: 2,
        recordedEvents: 3,
        droppedEvents: 0,
      },
      events: [],
      incompleteReasons: [],
    };
    const renderer = {
      ...fakeRenderer(),
      pipelineCensus: () => snapshot,
      compileAsync: (object: unknown) => {
        snapshot = {
          ...snapshot,
          complete: false,
          counts: {
            ...snapshot.counts,
            creations: 5,
            failures: 1,
            pending: 1,
            uniquePrograms: 3,
            uniquePipelines: 4,
          },
        };
        return Promise.resolve();
      },
    };
    const report = await run(renderer, sceneOf(2), { yieldFrame: () => Promise.resolve() });
    expect(report).toMatchObject({
      candidates: 2,
      attempted: 2,
      observed: {
        created: 0,
        failed: 1,
        pending: 1,
        uniquePrograms: 1,
        uniquePipelines: 2,
        status: "incomplete",
      },
    });
  });

  test("should count a native engine's pipelines from its own cache", async () => {
    // The desktop player's backend: no creation hook to wrap, and the engine's cache answers for itself.
    let engine = { creations: 4, failures: 0, pending: 0, uniquePrograms: 2 };
    const census = createPipelineCensus({ kind: "webgpu" });
    census.install({ pipelineCounts: () => engine });
    const renderer = {
      ...fakeRenderer(),
      pipelineCensus: () => census.snapshot(),
      compileAsync: () => {
        engine = { creations: 11, failures: 0, pending: 0, uniquePrograms: 5 };
        return Promise.resolve();
      },
    };
    const report = await run(renderer, sceneOf(2), { yieldFrame: () => Promise.resolve() });
    expect(report.observed).toEqual({
      created: 7,
      failed: 0,
      pending: 0,
      uniquePrograms: 3,
      uniquePipelines: 7,
      status: "complete",
    });
  });

  test("should report a missing opening census as unavailable", async () => {
    let reads = 0;
    const report = await run(
      {
        ...fakeRenderer(),
        pipelineCensus() {
          if (reads++ === 0) throw new Error("missing opening snapshot");
          return {
            complete: true,
            counts: {
              creations: 3,
              failures: 0,
              pending: 0,
              uniquePrograms: 2,
              uniquePipelines: 3,
            },
          } as never;
        },
      },
      sceneOf(1),
    );
    expect(report.observed.status).toBe("unavailable");
    expect(report.observed.created).toBe(0);
  });

  test("should compile the scene asynchronously before the covered output pass", async () => {
    // The covered pass still exists because stock compileAsync has no render-depth input, but it
    // must not be the first thing that builds pipelines: on a cold driver cache every one it
    // creates is a synchronous block on the main thread, which is the ui message loop too.
    const ready = new Set<string>();
    const asyncCreations: string[] = [];
    const syncCreations: string[] = [];
    const compileAsync = vi.fn(async () => {
      for (const pipeline of ["main", "shadow", "post"]) {
        asyncCreations.push(pipeline);
        ready.add(pipeline);
      }
    });
    const warmUpWorldPass = vi.fn(() => {
      for (const pipeline of ["main", "shadow", "post"]) {
        if (!ready.has(pipeline)) syncCreations.push(pipeline);
      }
    });
    const report = await warmUpScene(
      { compileAsync, warmUpWorldPass },
      sceneOf(1) as never,
      {} as never,
      { yieldFrame: () => Promise.resolve() },
    );

    expect(syncCreations).toEqual([]);
    expect(asyncCreations).toEqual(["main", "shadow", "post"]);
    expect(compileAsync).toHaveBeenCalledOnce();
    expect(compileAsync.mock.invocationCallOrder[0]).toBeLessThan(
      warmUpWorldPass.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(warmUpWorldPass).toHaveBeenCalledOnce();
    expect(report).toMatchObject({ attempted: 1, compiled: 1, passes: ["main"] });
  });

  test("should still use the covered output pass when the async compile fails", async () => {
    const warmUpWorldPass = vi.fn();
    const report = await warmUpScene(
      {
        compileAsync: vi.fn(async () => Promise.reject(new Error("compile failed"))),
        warmUpWorldPass,
      },
      sceneOf(1) as never,
      {} as never,
      { yieldFrame: () => Promise.resolve() },
    );

    expect(warmUpWorldPass).toHaveBeenCalledOnce();
    expect(report).toMatchObject({ attempted: 1, compiled: 1, passes: ["main"] });
  });

  test("should not call abandoned work complete when the census itself is complete", async () => {
    const snapshot = {
      version: 1 as const,
      complete: true,
      overflowed: false,
      unsupported: false,
      limit: 512,
      clock: { originMs: 0, source: "performance" as const },
      build: { identity: "test" },
      adapter: { identity: "test-gpu", thermal: "cool" },
      backend: { kind: "webgpu" as const, identity: "test-backend" },
      counts: {
        lookups: 1,
        creations: 1,
        failures: 0,
        pending: 0,
        uniquePrograms: 1,
        uniquePipelines: 1,
        recordedEvents: 1,
        droppedEvents: 0,
      },
      events: [],
      incompleteReasons: [],
    };
    const report = await run(
      {
        pipelineCensus: () => snapshot,
        compileAsync: () => Promise.reject(new Error("compile failed")),
      },
      sceneOf(1),
      { yieldFrame: () => Promise.resolve() },
    );

    expect(report.abandoned).toBe(1);
    expect(report.observed.status).toBe("incomplete");
  });

  test("should treat a skinned object sharing a material as its own pipeline", async () => {
    // Keying on the material alone would skip the skinned variant, which is a real pipeline and a
    // real compile — and it would reappear as a stall inside the first frame that drew a soldier.
    const renderer = fakeRenderer();
    const shared = {};
    const scene = group("scene", [
      { children: [], material: shared, name: "statue" },
      { children: [], material: shared, name: "soldier", isSkinnedMesh: true },
    ]);
    const report = await run(renderer, scene, { yieldFrame: () => Promise.resolve() });
    expect(report.compiled).toBe(2);
    expect(renderer.compiled).toEqual(["statue", "soldier"]);
  });

  test("should neither deadlock nor register a frame callback of its own", async () => {
    // Two regressions in one assertion, both of which happened.
    //
    // Awaiting requestAnimationFrame deadlocks: boot is what schedules frames, so a host whose
    // rAF only queues the callback -- the playtest harness drains it after start() resolves --
    // leaves the warm-up waiting for a frame that cannot run until it stops waiting. Two suite
    // tests hung for their full timeout.
    //
    // Racing rAF against a timer fixes the hang but registers a frame callback that is not the
    // loop's, reordering the frame sequence a harness observes. It turned a 16 ms frame into a
    // 32 ms one in the performance suite.
    const renderer = fakeRenderer();
    const queued: Array<() => void> = [];
    const previous = Reflect.get(globalThis, "requestAnimationFrame");
    Object.defineProperty(globalThis, "requestAnimationFrame", {
      configurable: true,
      value: (callback: () => void) => queued.push(callback),
    });
    try {
      // No yieldFrame override: this must survive the real one.
      const report = await run(renderer, sceneOf(3), { sliceSize: 1 });
      expect(report.compiled).toBe(3);
      expect(queued).toEqual([]);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, "requestAnimationFrame");
      else Object.defineProperty(globalThis, "requestAnimationFrame", { value: previous });
    }
  }, 10_000);

  test("should abandon a compile that never resolves instead of hanging the launch", async () => {
    // This is the bug the bounded version exists for, and it shipped once. On a Pixel 8 a
    // compileAsync never came back, so boot awaited it forever: the loop stayed held, the
    // simulation never advanced (substeps mean 0 across 300 frames) and the game sat on its
    // loading screen with no error logged anywhere. A slow launch is a disappointment; a launch
    // that never finishes is a bug.
    const compiled: string[] = [];
    const renderer = {
      compileAsync: (object: unknown) => {
        const name = (object as IFakeObject).name;
        compiled.push(name);
        // The second pipeline hangs. Everything after it must still be warmed.
        return name === "mesh-1" ? new Promise<void>(() => undefined) : Promise.resolve();
      },
    };
    const report = await run(renderer, sceneOf(3), {
      compileTimeoutMs: 20,
      yieldFrame: () => Promise.resolve(),
    });
    expect(compiled).toEqual(["mesh-0", "mesh-1", "mesh-2"]);
    expect(report.compiled).toBe(2);
    expect(report.abandoned).toBe(1);
    expect(report.timedOut).toBe(false);
  }, 10_000);

  test("should stop at its budget rather than make the launch worse", async () => {
    const renderer = {
      compileAsync: () => new Promise<void>((resolve) => setTimeout(resolve, 15)),
    };
    const report = await run(renderer, sceneOf(50), {
      budgetMs: 60,
      compileTimeoutMs: 1000,
      yieldFrame: () => Promise.resolve(),
    });
    expect(report.timedOut).toBe(true);
    expect(report.abandoned).toBeGreaterThan(0);
    expect(report.compiled + report.abandoned).toBe(50);
  }, 10_000);

  test("should treat a rejected compile as a pipeline it could not build, not a failure", async () => {
    // The frame that needs the pipeline will try again and fail there, where the error belongs.
    const renderer = {
      compileAsync: (object: unknown) =>
        (object as IFakeObject).name === "mesh-0"
          ? Promise.reject(new Error("backend said no"))
          : Promise.resolve(),
    };
    const report = await run(renderer, sceneOf(2), { yieldFrame: () => Promise.resolve() });
    expect(report.compiled).toBe(1);
    expect(report.abandoned).toBe(1);
  });

  test("should fail closed on a timeout that cannot bound anything", async () => {
    const renderer = fakeRenderer();
    for (const options of [{ compileTimeoutMs: 0 }, { budgetMs: -1 }, { budgetMs: Number.NaN }]) {
      await expect(run(renderer, sceneOf(2), options)).rejects.toThrow(
        /TN_WARMUP_TIMEOUT_INVALID/u,
      );
    }
  });

  test("should fail closed on an empty persistent cache key", async () => {
    const renderer = fakeRenderer();
    await expect(
      warmUpScene(renderer, sceneOf(1) as never, {} as never, { cache: { key: "  " } }),
    ).rejects.toThrow(/TN_WARMUP_CACHE_INVALID/u);
  });

  test("should fail closed on a slice size that cannot terminate", async () => {
    const renderer = fakeRenderer();
    for (const sliceSize of [0, -1, 2.5]) {
      await expect(run(renderer, sceneOf(4), { sliceSize })).rejects.toThrow(
        /TN_WARMUP_SLICE_INVALID/u,
      );
    }
  });

  test("should compile the whole scene in one call by default", async () => {
    // Measured on a Pixel 8: one whole-scene call builds all 107 of this game's pipelines in
    // 8.1 s, while the per-object walk managed 6 in 15 s before its budget ran out. The default
    // may not be the mechanism that turns an 8-second launch into a 15-second one.
    const calls: unknown[] = [];
    const renderer = {
      compileAsync: (object: unknown) => {
        calls.push(object);
        return Promise.resolve();
      },
    };
    const scene = sceneOf(200);
    const report = await warmUpScene(renderer as never, scene as never, {} as never);
    expect(calls).toEqual([scene]);
    // One call, but the report still says how much it covered: an 11-second whole-scene compile
    // is a number a game can act on only next to the pipeline count it built.
    expect(report).toMatchObject({
      abandoned: 0,
      compiled: 1,
      pipelines: 200,
      slices: 1,
      timedOut: false,
    });
  });

  test("should abandon a whole-scene compile that never returns", async () => {
    const renderer = { compileAsync: () => new Promise<void>(() => undefined) };
    const report = await warmUpScene(renderer as never, sceneOf(2) as never, {} as never, {
      budgetMs: 30,
    });
    expect(report).toMatchObject({ compiled: 0, abandoned: 1, timedOut: true });
  }, 10_000);

  test("should render every pass once so shadow pipelines exist before the first frame", async () => {
    // compileAsync builds only the main-pass pipelines. The shadow map's depth variants are built
    // synchronously on first use, mid-game — 44-107 pipelines after "ready" on a native Midway
    // launch, with freezes up to 615 ms. One render here builds them behind the startup cover.
    const rendered: unknown[] = [];
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: (scene: unknown) => {
        rendered.push(scene);
      },
      raw: { shadowMap: { enabled: true, autoUpdate: true, needsUpdate: false } },
    };
    const sun = { children: [], isLight: true, castShadow: true, name: "sun" };
    const scene = group("scene", [mesh("ground"), sun]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(rendered).toEqual([scene]);
    expect(report.passes).toEqual(["main", "shadow"]);
    expect(report.passPipelines).toBeUndefined();
  });

  test("should not finish until the GPU has executed the hidden render", async () => {
    // `render()` only submits. A driver compiles a pipeline the first time the GPU executes it, so
    // a warm-up that returned here handed that compile to the first frame the player sees: 150 ms
    // for the sailing template's post chain, in the p95 of every measurement that followed.
    let executed: (() => void) | undefined;
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: {
        backend: {
          device: {
            queue: {
              onSubmittedWorkDone: () =>
                new Promise<void>((resolve) => {
                  executed = resolve;
                }),
            },
          },
        },
        shadowMap: { enabled: true },
      },
    };
    const scene = group("scene", [
      mesh("ground"),
      { children: [], isLight: true, castShadow: true, name: "sun" },
    ]);
    let done = false;
    const warming = warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    }).then((report) => {
      done = true;
      return report;
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);
    executed?.();
    expect(await warming).toMatchObject({ passes: ["main", "shadow"], timedOut: false });
  });

  test("should stop waiting for the GPU when the budget runs out", async () => {
    const storage = new Map<string, string>();
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key),
        setItem: (key: string, value: string) => storage.set(key, value),
      },
    });
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: {
        backend: {
          device: { queue: { onSubmittedWorkDone: () => new Promise<void>(() => undefined) } },
        },
        shadowMap: { enabled: true },
      },
    };
    const scene = group("scene", [
      mesh("ground"),
      { children: [], isLight: true, castShadow: true, name: "sun" },
    ]);
    try {
      const report = await warmUpScene(renderer as never, scene as never, {} as never, {
        budgetMs: 60,
        cache: { key: "stalled-gpu" },
        yieldFrame: () => Promise.resolve(),
      });
      expect(report.passes).toEqual(["main", "shadow"]);
      expect(report).toMatchObject({ compiled: 1, abandoned: 0, timedOut: true });
      expect(report.cache).not.toBe("stored");
      expect(storage.size).toBe(0);
    } finally {
      if (previousStorage === undefined) Reflect.deleteProperty(globalThis, "localStorage");
      else Object.defineProperty(globalThis, "localStorage", previousStorage);
    }
  }, 10_000);

  test("should name a reflection pass when a material carries a reflector node", async () => {
    const reflectorNode = { isNode: true, _reflectorBaseNode: {}, getChildren: () => [] };
    const material = {
      isNodeMaterial: true,
      colorNode: { isNode: true, getChildren: () => [reflectorNode] },
    };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: { shadowMap: { enabled: true } },
    };
    const scene = group("scene", [{ children: [], material, name: "water" }]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(report.passes).toEqual(["main", "reflection"]);
  });

  test("should walk a shared node subgraph once when it looks for a reflector", async () => {
    // A diamond chain: every node lists the next one twice, so a walk without a visited set makes
    // 2^20 calls. TSL graphs share nodes like this all over a terrain material.
    let calls = 0;
    const children = (list: unknown[]) => {
      calls += 1;
      return list;
    };
    let tail: unknown = { isNode: true, getChildren: () => children([]) };
    for (let level = 0; level < 20; level += 1) {
      const next = tail;
      tail = { isNode: true, getChildren: () => children([next, next]) };
    }
    const material = { isNodeMaterial: true, colorNode: tail };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: { shadowMap: { enabled: true } },
    };
    const scene = group("scene", [{ children: [], material, name: "ground" }]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(report.passes).toEqual(["main"]);
    expect(calls).toBeLessThanOrEqual(21);
  });

  test("should read a shared node material's values once, however many objects draw with it", async () => {
    // On the engine each field of a material is a call into the host, so a walk that reads a
    // material once per object costs the object count times the field count.
    let reads = 0;
    const material = { isNodeMaterial: true };
    Object.defineProperty(material, "roughness", {
      enumerable: true,
      get: () => {
        reads += 1;
        return 0.5;
      },
    });
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: { shadowMap: { enabled: true } },
    };
    const scene = group(
      "scene",
      Array.from({ length: 50 }, (_unused, index) => ({
        children: [],
        material,
        name: `shared-${index}`,
      })),
    );
    await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(reads).toBe(1);
  });

  test("should not render passes when renderPasses is false", async () => {
    const render = vi.fn();
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render,
      raw: { shadowMap: { enabled: true } },
    };
    const scene = group("scene", [
      mesh("ground"),
      { children: [], isLight: true, castShadow: true, name: "sun" },
    ]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      renderPasses: false,
      yieldFrame: () => Promise.resolve(),
    });
    expect(render).not.toHaveBeenCalled();
    expect(report.passes).toEqual([]);
    expect(report.passPipelines).toBe(0);
  });

  test("should keep the covered output world pass when renderPasses is false", async () => {
    const warmUpWorldPass = vi.fn();
    const renderer = {
      compileAsync: vi.fn(async () => undefined),
      warmUpWorldPass,
    };
    const report = await warmUpScene(renderer as never, sceneOf(1) as never, {} as never, {
      renderPasses: false,
      yieldFrame: () => Promise.resolve(),
    });

    expect(renderer.compileAsync).toHaveBeenCalledOnce();
    expect(warmUpWorldPass).toHaveBeenCalledOnce();
    expect(report.passes).toEqual(["main"]);
  });

  test.each(["throw", "overrun"] as const)(
    "should not publish a covered world warm render as settled when it %s",
    async (failure) => {
      let clock = 0;
      const clockSpy = vi.spyOn(globalThis.performance, "now").mockImplementation(() => clock);
      const warmUpWorldPass = vi.fn(() => {
        if (failure === "throw") throw new Error("covered warm render failed");
        clock = 20;
      });
      try {
        const report = await warmUpScene(
          { compileAsync: vi.fn(async () => undefined), warmUpWorldPass },
          sceneOf(1) as never,
          {} as never,
          { budgetMs: 10, yieldFrame: () => Promise.resolve() },
        );

        expect(warmUpWorldPass).toHaveBeenCalledOnce();
        expect(report).toMatchObject({
          compiled: 0,
          abandoned: 1,
          timedOut: failure === "overrun",
        });
        expect(report.cache).not.toBe("stored");
      } finally {
        clockSpy.mockRestore();
      }
    },
  );

  test("should submit an off-screen caster by turning frustum culling off for the warm render", async () => {
    // Frustum culling is on by default, so a mesh outside the startup camera's view is never
    // submitted to the shadow or reflection pass and its pipelines stay unbuilt. Midway's mid-flight
    // compiles are exactly those off-screen objects. One render with culling off submits them.
    let during: boolean | undefined;
    const far = {
      children: [],
      material: {},
      name: "far-carrier",
      frustumCulled: true,
      visible: true,
    };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => {
        during = far.frustumCulled;
      },
      raw: { shadowMap: { enabled: true } },
    };
    const scene = group("scene", [
      far,
      { children: [], isLight: true, castShadow: true, name: "sun" },
    ]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(during).toBe(false);
    expect(report.cullingForced).toBeGreaterThanOrEqual(1);
    // Restored exactly, so the game's own culling is untouched.
    expect(far.frustumCulled).toBe(true);
  });

  test("should render a hidden mesh only with includeHidden, then restore it exactly", async () => {
    const build = () => {
      const hiddenMesh = {
        children: [],
        material: {},
        name: "hidden-lod",
        frustumCulled: true,
        visible: false,
      };
      // A hidden ancestor: three never draws its subtree whatever the child says, so the ancestor
      // itself has to be forced visible for the child to be submitted.
      const hiddenGroup = {
        children: [mesh("inside")],
        name: "hidden-group",
        frustumCulled: true,
        visible: false,
      };
      const renderer = {
        compileAsync: () => Promise.resolve(),
        render: vi.fn(),
        raw: { shadowMap: { enabled: true } },
      };
      const scene = group("scene", [
        hiddenMesh,
        hiddenGroup,
        { children: [], isLight: true, castShadow: true, name: "sun" },
      ]);
      return { hiddenMesh, hiddenGroup, renderer, scene };
    };

    const off = build();
    let meshVisibleOff: boolean | undefined;
    let groupVisibleOff: boolean | undefined;
    off.renderer.render.mockImplementation(() => {
      meshVisibleOff = off.hiddenMesh.visible;
      groupVisibleOff = off.hiddenGroup.visible;
    });
    const reportOff = await warmUpScene(off.renderer as never, off.scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(meshVisibleOff).toBe(false);
    expect(groupVisibleOff).toBe(false);
    expect(reportOff.visibilityForced).toBe(0);
    expect(off.hiddenMesh.visible).toBe(false);
    expect(off.hiddenGroup.visible).toBe(false);
    expect(off.hiddenMesh.frustumCulled).toBe(true);

    const on = build();
    let meshVisibleOn: boolean | undefined;
    let groupVisibleOn: boolean | undefined;
    on.renderer.render.mockImplementation(() => {
      meshVisibleOn = on.hiddenMesh.visible;
      groupVisibleOn = on.hiddenGroup.visible;
    });
    const reportOn = await warmUpScene(on.renderer as never, on.scene as never, {} as never, {
      includeHidden: true,
      yieldFrame: () => Promise.resolve(),
    });
    expect(meshVisibleOn).toBe(true);
    expect(groupVisibleOn).toBe(true);
    expect(reportOn.visibilityForced).toBeGreaterThanOrEqual(2);
    // Every original value is back exactly, on the object and on its hidden ancestor.
    expect(on.hiddenMesh.visible).toBe(false);
    expect(on.hiddenGroup.visible).toBe(false);
    expect(on.hiddenMesh.frustumCulled).toBe(true);
    expect(on.hiddenGroup.frustumCulled).toBe(true);
  });

  test("should restore every renderer and scene state the pass render touched", async () => {
    let during: { autoClear: unknown; needsUpdate: unknown; visible: unknown } | undefined;
    const raw = {
      autoClear: true,
      shadowMap: { enabled: true, autoUpdate: false, needsUpdate: false },
    };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => {
        during = {
          autoClear: raw.autoClear,
          needsUpdate: raw.shadowMap.needsUpdate,
          visible: scene.visible,
        };
      },
      raw,
    };
    const scene = {
      children: [mesh("ground"), { children: [], isLight: true, castShadow: true, name: "sun" }],
      material: undefined,
      name: "scene",
      visible: false,
    };
    await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    // Forced on for the render so a game that draws its shadows once still builds them...
    expect(during).toEqual({ autoClear: false, needsUpdate: true, visible: true });
    // ...and every one of them is back exactly as the game left it.
    expect(raw.autoClear).toBe(true);
    expect(raw.shadowMap.needsUpdate).toBe(false);
    expect(scene.visible).toBe(false);
  });

  test("should not expand a shared diamond DAG exponentially while reporting the same passes", async () => {
    let calls = 0;
    const leaf: { isNode: boolean; getChildren: () => unknown[] } = {
      isNode: true,
      getChildren: () => {
        calls += 1;
        return [];
      },
    };
    let root: unknown = leaf;
    const depth = 12;
    for (let index = 0; index < depth; index += 1) {
      const next: unknown = root;
      const level: { isNode: boolean; getChildren: () => unknown[] } = {
        isNode: true,
        getChildren: () => {
          calls += 1;
          return [next, next];
        },
      };
      root = level;
    }
    const material = { isNodeMaterial: true, a: root, b: root };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: vi.fn(),
      raw: { shadowMap: { enabled: false } },
    };
    const scene = group("scene", [{ children: [], material, name: "water" }]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(report.passes).toEqual(["main"]);
    expect(renderer.render).not.toHaveBeenCalled();
    expect(calls).toBeLessThan(50);
  });

  test("should retain reflection when a shared node is first reached deep past the cutoff", async () => {
    const reflectorNode = { isNode: true, _reflectorBaseNode: {}, getChildren: () => [] };
    const chain = (length: number, leaf: unknown): unknown => {
      let next: unknown = leaf;
      for (let index = 0; index < length; index += 1) {
        const current: unknown = next;
        const level = {
          isNode: true,
          getChildren: () => [current],
        };
        next = level;
      }
      return next;
    };
    const tail = chain(4, reflectorNode);
    const shared = { isNode: true, getChildren: () => [tail] };
    const deepRoot = chain(60, shared);
    const material = { isNodeMaterial: true, deep: deepRoot, shallow: shared };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: { shadowMap: { enabled: false } },
    };
    const scene = group("scene", [{ children: [], material, name: "water" }]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(report.passes).toEqual(["main", "reflection"]);
  });

  test("should discover a reflector added between two warm-ups", async () => {
    const reflectorNode = { isNode: true, _reflectorBaseNode: {}, getChildren: () => [] };
    const children: unknown[] = [];
    const plain = { isNode: true, getChildren: () => children };
    const material = { isNodeMaterial: true, colorNode: plain };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: () => undefined,
      raw: { shadowMap: { enabled: false } },
    };
    const scene = group("scene", [{ children: [], material, name: "water" }]);
    const first = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(first.passes).toEqual(["main"]);
    children.push(reflectorNode);
    const second = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(second.passes).toEqual(["main", "reflection"]);
  });

  test("should terminate on a node cycle without a reflector", async () => {
    const cyclic: { isNode: boolean; getChildren: () => unknown[] } = {
      isNode: true,
      getChildren: () => [cyclic],
    };
    const material = { isNodeMaterial: true, colorNode: cyclic };
    const renderer = {
      compileAsync: () => Promise.resolve(),
      render: vi.fn(),
      raw: { shadowMap: { enabled: false } },
    };
    const scene = group("scene", [{ children: [], material, name: "water" }]);
    const report = await warmUpScene(renderer as never, scene as never, {} as never, {
      yieldFrame: () => Promise.resolve(),
    });
    expect(report.passes).toEqual(["main"]);
    expect(renderer.render).not.toHaveBeenCalled();
  });
});

describe("warm-up absolute budget", () => {
  test.each(["scene", "object", "compute"] as const)(
    "%s compilation counts a synchronous prefix against its existing budget",
    async (kind) => {
      let clock = 0;
      const clockSpy = vi.spyOn(globalThis.performance, "now").mockImplementation(() => clock);
      try {
        const compile = () => {
          clock += 20;
          return Promise.resolve();
        };
        const report =
          kind === "compute"
            ? await warmUpComputeNodes({ computeAsync: compile }, [{}, {}, {}], { budgetMs: 10 })
            : await warmUpScene({ compileAsync: compile }, sceneOf(3) as never, {} as never, {
                budgetMs: 10,
                granularity: kind,
              });
        expect(report.compiled).toBe(0);
        expect(report.abandoned).toBe(kind === "scene" ? 1 : 3);
        expect(report.timedOut).toBe(true);
        if ("candidates" in report) {
          expect(report).toMatchObject({ candidates: 3, attempted: 1 });
        }
      } finally {
        clockSpy.mockRestore();
      }
    },
  );

  test.each(["scene", "object"] as const)(
    "%s compilation does not grant a fresh wait after an expired synchronous prefix",
    async (granularity) => {
      let clock = 0;
      let yields = 0;
      const clockSpy = vi.spyOn(globalThis.performance, "now").mockImplementation(() => clock);
      try {
        const report = await warmUpScene(
          {
            compileAsync: () => {
              clock += 20;
              return new Promise<void>(() => undefined);
            },
          },
          sceneOf(3) as never,
          {} as never,
          {
            budgetMs: 10,
            granularity,
            yieldFrame: async () => {
              yields += 1;
              clock += 20;
            },
          },
        );
        expect(report.compiled).toBe(0);
        expect(report.abandoned).toBe(granularity === "scene" ? 1 : 3);
        expect(report.timedOut).toBe(true);
        expect(yields).toBe(0);
        expect(report.elapsedMs).toBe(20);
      } finally {
        clockSpy.mockRestore();
      }
    },
  );
});

describe("compute warm-up compiles without dispatching", () => {
  // Three 0.187's `compileComputeAsync` builds a kernel's pipeline and bindings and dispatches
  // nothing (Renderer.js:1359), so the pipeline the real dispatch uses is the one warm-up built.
  // Dispatching a zeroed count instead made Chrome report `DispatchWorkgroups with a workgroup
  // count of 0 is unusual` once per kernel per warm-up.
  test.each([false, true])(
    "WebGPU warm-up compiles the kernel (raw wrapper: %s)",
    async (wrapped) => {
      const node = { count: 64, dispatchSize: null };
      const compileComputeAsync = vi.fn(async () => undefined);
      const computeAsync = vi.fn(async () => undefined);
      const receiver = { backend: { isWebGPUBackend: true }, compileComputeAsync, computeAsync };
      const report = await warmUpComputeNodes(wrapped ? { raw: receiver } : receiver, [node]);
      expect(report.compiled).toBe(1);
      expect(compileComputeAsync).toHaveBeenCalledExactlyOnceWith(node);
      expect(compileComputeAsync.mock.contexts[0]).toBe(receiver);
      expect(computeAsync).not.toHaveBeenCalled();
      // Warm-up never touches the dispatch a kernel carries itself.
      expect(node.count).toBe(64);
      expect(node.dispatchSize).toBeNull();
    },
  );

  test("a renderer offering only the compile-only path is the receiver, not its raw", async () => {
    const compileComputeAsync = vi.fn(async () => undefined);
    const receiver = { backend: { isWebGPUBackend: true }, compileComputeAsync };
    const report = await warmUpComputeNodes(receiver, [{}]);
    expect(report.unsupported).toBe(false);
    expect(compileComputeAsync).toHaveBeenCalledOnce();
  });

  test("a WebGPU backend without a compile-only path reports compute unsupported", async () => {
    const computeAsync = vi.fn(async () => undefined);
    const receiver = { backend: { isWebGPUBackend: true }, computeAsync };
    const report = await warmUpComputeNodes(receiver, [{}]);
    expect(report.unsupported).toBe(true);
    // Fail closed: an uncompiled kernel is reported, never run.
    expect(computeAsync).not.toHaveBeenCalled();
  });

  test("a compile that never settles is abandoned, leaving the kernel untouched", async () => {
    const node = { count: 64, dispatchSize: null };
    const compileComputeAsync = vi.fn(() => new Promise<void>(() => {}));
    const receiver = {
      backend: { isWebGPUBackend: true },
      compileComputeAsync,
      computeAsync: vi.fn(),
    };
    let clock = 0;
    const report = await warmUpComputeNodes(receiver, [node], {
      budgetMs: 5,
      compileTimeoutMs: 5,
      yieldFrame: async () => {
        clock += 10;
      },
    }).then((value) => {
      clock += 10;
      return value;
    });
    expect(report.abandoned).toBe(1);
    expect(node.count).toBe(64);
  });

  test.each([undefined, { isWebGLBackend: true }])(
    "other compute seams retain their existing call (%j)",
    async (backend) => {
      const node = {};
      const computeAsync = vi.fn(async () => undefined);
      const receiver = { backend, computeAsync };
      const report = await warmUpComputeNodes(receiver, [node]);
      expect(report.compiled).toBe(1);
      expect(computeAsync).toHaveBeenCalledExactlyOnceWith(node);
    },
  );
});
