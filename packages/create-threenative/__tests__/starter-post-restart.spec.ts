import { createHash } from "node:crypto";
import {
  BufferAttribute,
  BufferGeometry,
  Data3DTexture,
  FloatType,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Texture,
} from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeCacheStorage } from "../../core/__tests__/fixtures/fake-cache.js";
import { createAssetMemo } from "../../core/src/asset-memo.js";
import { SceneScope } from "../../core/src/game-boot-phase.js";

const releases: string[] = [];
const applied: number[] = [];
const loads: string[] = [];

vi.mock("three/addons/loaders/LUTCubeLoader.js", () => ({
  LUTCubeLoader: class {
    setType(): this {
      return this;
    }
    loadAsync(url: string): Promise<{ size: number; texture3D: Data3DTexture }> {
      loads.push(url);
      const texture3D = new Data3DTexture(new Float32Array(2 * 2 * 2 * 4), 2, 2, 2);
      texture3D.type = FloatType;
      return Promise.resolve({ size: 2, texture3D });
    }
  },
}));
vi.mock("@threenative/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@threenative/core")>()),
  WorldEnvironment: class {
    apply() {
      applied.push(applied.length);
      return { dispose: () => releases.push("post"), dropped: [], stages: [] };
    }
  },
}));

const { setupLighting } = await import("../templates/starter/src/render/lighting.js");
const { setupPost } = await import("../templates/starter/src/render/postprocessing.js");

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const post = (): ReturnType<typeof setupPost> =>
  setupPost({ kind: "webgpu", raw: {} } as never, {} as never, {} as never, { tier: "low" });

describe("starter post chain across a restart (PRD-637)", () => {
  beforeEach(() => {
    releases.length = 0;
    applied.length = 0;
    loads.length = 0;
  });

  it("builds the chain once on a restart, because the grade table is already loaded", async () => {
    const first = post();
    await settle();
    // First entry: the chain, then the chain again once grade.cube arrives.
    expect(applied).toHaveLength(2);
    first.dispose();
    applied.length = 0;
    loads.length = 0;
    const second = post();
    await settle();
    // A restart rebuilt the chain a second time and compiled it twice, and the world stayed black
    // for both. The table does not change between entries, so it is neither fetched nor rebuilt.
    expect(loads).toEqual([]);
    expect(applied).toHaveLength(1);
    second.dispose();
  });

  it("releases the generated post graph before its light and preserves caller ownership", async () => {
    const stats = { live: 0 };
    const scope = new SceneScope({} as never, 1, stats);
    const scene = new Scene();
    const renderer = { shadowMap: { enabled: false, type: 0 } };
    const { key } = setupLighting(scene, renderer, false, undefined, undefined, scope.ctx);
    const disposeLight = vi.spyOn(key, "dispose").mockImplementation(() => {
      releases.push("light");
    });
    setupPost({ kind: "webgpu", raw: {} } as never, scene, new PerspectiveCamera(), {
      tier: "low",
      sceneResources: scope.ctx.sceneResources,
      godraysLight: key,
    });
    await settle();
    releases.length = 0;
    expect(stats.live).toBe(2);
    expect(scope.close()).toEqual([]);
    expect(releases).toEqual(["post", "light"]);
    expect(stats.live).toBe(0);
    expect(scene.children).toHaveLength(0);
    disposeLight.mockRestore();

    const next = new SceneScope({} as never, 2, stats);
    const manual = setupLighting(scene, renderer, false, undefined, undefined, {
      sceneResources: next.ctx.sceneResources,
      ownership: "caller",
    });
    next.close();
    expect(scene.children).toEqual([manual.key]);
    manual.dispose();
    manual.dispose();
    expect(scene.children).toHaveLength(0);
  });
});

type StarterMemo = (
  key: string,
  build: () => unknown | Promise<unknown>,
  options?: unknown,
) => Promise<unknown>;

interface IStarterModules {
  readonly clouds: typeof import("../templates/starter/src/render/clouds.js");
  readonly sky: typeof import("../templates/starter/src/render/sky.js");
  readonly Play: typeof import("../templates/starter/src/scenes/Play.js").Play;
}

const scope = globalThis as {
  caches?: unknown;
  __TN_BUILD_ID__?: unknown;
};

async function freshStarter(): Promise<IStarterModules> {
  vi.resetModules();
  const clouds = await import("../templates/starter/src/render/clouds.js");
  const sky = await import("../templates/starter/src/render/sky.js");
  const scenes = await import("../templates/starter/src/scenes/Play.js");
  return { clouds, sky, Play: scenes.Play };
}

/** Drive the starter's own `load()` with a headless context; no physics step or frame runs. */
async function loadStarter(
  modules: IStarterModules,
  memo: StarterMemo,
  options: { readonly software?: boolean } = {},
): Promise<Scene> {
  const scene = new Scene();
  const proofScene = new Group();
  proofScene.add(
    new Mesh(
      new BufferGeometry().setAttribute(
        "position",
        new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3),
      ),
      new MeshBasicMaterial(),
    ),
  );
  const state: Record<string, unknown> = { ...modules.Play.initialState };
  const ctx = {
    add: () => undefined,
    after: () => ({ cancel: () => undefined }),
    assets: {
      memo,
      model: async (name: string) =>
        name === "native-proof.glb" ? { scene: proofScene } : { rig: name },
      texture: async () => new Texture(),
    },
    camera: new PerspectiveCamera(60, 16 / 9),
    canvasLayer: {
      camera: new PerspectiveCamera(60, 16 / 9),
      opaque: false,
      scene: new Scene(),
    },
    every: () => ({ cancel: () => undefined }),
    renderer: {
      kind: "webgl",
      raw: {},
      softwareAdapter: options.software === true ? {} : undefined,
    },
    scene,
    sceneLoad: { progress: 1 },
    startup: { progress: 1, useDomCover: () => true, whenReady: async () => undefined },
    state: { flush: () => undefined, getState: () => state, set: () => undefined },
  };
  const play = new modules.Play();
  await play.load(ctx as never);
  return scene;
}

function spyConsole(): string[] {
  const lines: string[] = [];
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  });
  return lines;
}

function cloudGenerations(lines: readonly string[]): number {
  return lines.filter((line) => line.startsWith("TN_CLOUD_TEXTURES:")).length;
}

function memoReports(lines: readonly string[]): Array<Record<string, unknown>> {
  return lines
    .filter((line) => line.startsWith("TN_ASSET_MEMO:"))
    .map((line) => JSON.parse(line.slice("TN_ASSET_MEMO:".length)) as Record<string, unknown>);
}

function digest(textures: { pattern: Float32Array; volume: Float32Array }): string {
  const hash = createHash("sha256");
  for (const array of [textures.pattern, textures.volume])
    hash.update(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  return hash.digest("hex");
}

async function referenceHashes(): Promise<Record<number, string>> {
  vi.resetModules();
  const clouds = await import("../templates/starter/src/render/clouds.js");
  const hashes: Record<number, string> = {};
  for (const seed of [631, 632]) hashes[seed] = digest(clouds.cloudTextures(seed));
  return hashes;
}

describe("starter sky cloud preparation (PRD-995)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(scope, "caches");
    Reflect.deleteProperty(scope, "__TN_BUILD_ID__");
  });

  it("photo and cloud-free scene loads issue zero cloud builds and zero cache reads", async () => {
    const photoMemo = vi.fn<StarterMemo>();
    const photo = await freshStarter();
    photo.sky.SKY_OPTIONS.sky = "photo";
    const photoLines = spyConsole();
    await loadStarter(photo, photoMemo);
    expect(photoMemo).not.toHaveBeenCalled();
    expect(cloudGenerations(photoLines)).toBe(0);

    const clearMemo = vi.fn<StarterMemo>();
    const clear = await freshStarter();
    clear.sky.SKY_OPTIONS.clouds = false;
    const clearLines = spyConsole();
    await loadStarter(clear, clearMemo);
    expect(clearMemo).not.toHaveBeenCalled();
    expect(cloudGenerations(clearLines)).toBe(0);
  });

  it("prepares the identity and noise on a software adapter while clouds are selected", async () => {
    const memo = vi.fn<StarterMemo>(async (_key, build) => build());
    const modules = await freshStarter();
    const lines = spyConsole();
    await loadStarter(modules, memo, { software: true });
    expect(memo).toHaveBeenCalledTimes(1);
    const options = memo.mock.calls[0]?.[2] as {
      bypass?: boolean;
      identity?: {
        content?: string;
        version?: unknown;
        seed?: unknown;
        params?: Record<string, unknown>;
        layout?: Record<string, { length?: number }>;
      };
    };
    expect(options.bypass).toBe(false);
    expect(options.identity?.content).toBe("render/clouds.ts:cloudTextures");
    expect(typeof options.identity?.version).toBe("number");
    expect(options.identity?.seed).toBe(modules.clouds.CLOUD_SEED);
    expect(options.identity?.params).toEqual({
      patternSize: modules.clouds.PATTERN_SIZE,
      volumeSize: modules.clouds.VOLUME_SIZE,
    });
    expect(options.identity?.layout?.pattern?.length).toBe(modules.clouds.PATTERN_SIZE ** 2 * 4);
    expect(options.identity?.layout?.volume?.length).toBe(modules.clouds.VOLUME_SIZE ** 3 * 2);
    expect(cloudGenerations(lines)).toBe(1);
  });

  it("a repeat load hits the valid stored entry with the cold hashes and zero builds", async () => {
    const storage = new FakeCacheStorage();
    scope.caches = storage;
    scope.__TN_BUILD_ID__ = "/assets/index-AAAA.js";

    const cold = await freshStarter();
    const coldLines = spyConsole();
    await loadStarter(cold, createAssetMemo("game") as unknown as StarterMemo);
    expect(cloudGenerations(coldLines)).toBe(1);
    const coldReport = memoReports(coldLines).find((report) => report.key === "clouds");
    expect(coldReport?.hit).toBe(false);
    expect(typeof coldReport?.hash).toBe("string");
    await vi.waitFor(async () => {
      const cache = [...storage.caches.values()][0];
      expect(cache?.store.size).toBe(1);
    });

    const repeat = await freshStarter();
    const repeatLines = spyConsole();
    await loadStarter(repeat, createAssetMemo("game") as unknown as StarterMemo);
    expect(cloudGenerations(repeatLines)).toBe(0);
    const repeatReport = memoReports(repeatLines).find((report) => report.key === "clouds");
    expect(repeatReport?.hit).toBe(true);
    expect(repeatReport?.hash).toBe(coldReport?.hash);
  });

  it("coalesces concurrent preparation for one seed into one build", async () => {
    const expected = await referenceHashes();
    const modules = await freshStarter();
    const lines = spyConsole();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const memo = vi.fn<StarterMemo>(async (_key, build) => {
      await gate;
      return build();
    });
    const first = modules.clouds.prepareCloudTextures(memo as never, 631);
    const second = modules.clouds.prepareCloudTextures(memo as never, 631);
    expect(memo).toHaveBeenCalledTimes(1);
    release();
    const [a, b] = await Promise.all([first, second]);
    expect(a).toBe(b);
    expect(digest(a)).toBe(expected[631]);
    expect(memo).toHaveBeenCalledTimes(1);
    expect(cloudGenerations(lines)).toBe(1);
  });

  it("regenerates on mismatch or unavailable storage and keeps synchronous re-entry", async () => {
    const expected = await referenceHashes();
    const modules = await freshStarter();
    const rejects = vi.fn<StarterMemo>(async () => {
      throw new Error("storage unavailable");
    });
    const first = await modules.clouds.prepareCloudTextures(rejects as never, 631);
    expect(digest(first)).toBe(expected[631]);
    expect(modules.clouds.cloudTextures(631)).toBe(first);

    const mismatch = await freshStarter();
    const invalid = vi.fn<StarterMemo>(async () => ({
      pattern: new Float32Array(2),
      volume: new Float32Array(2),
    }));
    const second = await mismatch.clouds.prepareCloudTextures(invalid as never, 631);
    expect(second.pattern).toHaveLength(mismatch.clouds.PATTERN_SIZE ** 2 * 4);
    expect(second.volume).toHaveLength(mismatch.clouds.VOLUME_SIZE ** 3 * 2);
    expect(digest(second)).toBe(expected[631]);
    expect(mismatch.clouds.cloudTextures(631)).toBe(second);
  });

  it("switching seeds during preparation keeps the matching hashes despite stale and invalid reads", async () => {
    const expected = await referenceHashes();
    vi.resetModules();
    const reference = await import("../templates/starter/src/render/clouds.js");
    const seed631 = reference.cloudTextures(631);
    const stale631 = {
      pattern: seed631.pattern.slice(),
      volume: seed631.volume.slice(),
    };
    const modules = await freshStarter();
    let release631!: (value: { pattern: Float32Array; volume: Float32Array }) => void;
    const delayed631 = new Promise<{ pattern: Float32Array; volume: Float32Array }>((resolve) => {
      release631 = resolve;
    });
    const memo = vi.fn<StarterMemo>((_key, _build, options) => {
      const seed = (options as { identity?: { seed?: number } })?.identity?.seed;
      if (seed === 631) return delayed631;
      // A stored entry from an older layout: wrong dimensions for seed 632.
      return Promise.resolve({ pattern: new Float32Array(4), volume: new Float32Array(4) });
    });
    const pending631 = modules.clouds.prepareCloudTextures(memo as never, 631);
    const prepared632 = await modules.clouds.prepareCloudTextures(memo as never, 632);
    expect(prepared632.pattern).toHaveLength(modules.clouds.PATTERN_SIZE ** 2 * 4);
    expect(digest(prepared632)).toBe(expected[632]);
    release631(stale631);
    await pending631;
    expect(digest(modules.clouds.cloudTextures(632))).toBe(expected[632]);
    expect(digest(modules.clouds.cloudTextures(631))).toBe(expected[631]);

    // A restart with the same invalid stored dimensions still yields the matching seed hashes.
    vi.resetModules();
    const restarted = await import("../templates/starter/src/render/clouds.js");
    const invalid = vi.fn<StarterMemo>(async () => ({
      pattern: new Float32Array(1),
      volume: new Float32Array(1),
    }));
    await restarted.prepareCloudTextures(invalid as never, 632);
    expect(digest(restarted.cloudTextures(632))).toBe(expected[632]);
  });

  it("memoizeClouds: false bypasses the store and reports the reason in TN_ASSET_MEMO", async () => {
    const storage = new FakeCacheStorage();
    scope.caches = storage;
    scope.__TN_BUILD_ID__ = "/assets/index-BBBB.js";
    const modules = await freshStarter();
    modules.sky.SKY_OPTIONS.memoizeClouds = false;
    const lines = spyConsole();
    await loadStarter(modules, createAssetMemo("game") as unknown as StarterMemo);
    expect(cloudGenerations(lines)).toBe(1);
    const report = memoReports(lines).find((entry) => entry.key === "clouds");
    expect(report?.hit).toBe(false);
    expect(report?.reason).toBe("explicit bypass: generated content rebuilds each run");
    const cache = [...storage.caches.values()][0];
    expect(cache?.store.size ?? 0).toBe(0);
  });
});
