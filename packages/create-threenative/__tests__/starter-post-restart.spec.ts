import { Data3DTexture, FloatType, PerspectiveCamera, Scene } from "three";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
