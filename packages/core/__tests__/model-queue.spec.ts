import { DataTexture, Group, Mesh, MeshStandardMaterial } from "three";
import { describe, expect, it, vi } from "vitest";
import { createModelQueue } from "../src/streamed-textures.js";

describe("a queue of models for one owner", () => {
  it("starts once, hands off once and warms every decoded scene once", async () => {
    const map = new DataTexture(new Uint8Array(4), 1, 1);
    const loadAsync = vi.fn(async (_path: string, moved?: (event: ProgressEvent) => void) => {
      moved?.({} as ProgressEvent);
      return { scene: new Group().add(new Mesh(undefined, new MeshStandardMaterial({ map }))) };
    });
    const initTexture = vi.fn();
    const queue = createModelQueue({ loadAsync }, { initTexture });
    const moved = vi.fn(() => queue.preload(["a"]));
    queue.preload(["a", "a"], moved);
    expect(loadAsync).toHaveBeenCalledTimes(1);
    const first = queue.loadAsync("a");
    const second = queue.loadAsync("a");
    expect((await first).scene).not.toBe((await second).scene);
    expect(loadAsync).toHaveBeenCalledTimes(2);
    expect(moved).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(initTexture).toHaveBeenCalledTimes(2));
  });
  it("delivers an early failure to its owner and retries on the next demand", async () => {
    let calls = 0;
    const queue = createModelQueue(
      {
        loadAsync: async () => {
          if (++calls === 1) throw new Error("unavailable");
          return { scene: new Group() };
        },
      },
      null,
    );
    queue.preload(["model"]);
    await Promise.resolve();
    await expect(queue.loadAsync("model")).rejects.toThrow("unavailable");
    await expect(queue.loadAsync("model")).resolves.toHaveProperty("scene");
    expect(calls).toBe(2);
  });
  it("does not hand a previous scene's work to a new loader", async () => {
    const loadAsync = vi.fn(async () => ({ scene: new Group() }));
    const old = createModelQueue({ loadAsync }, null);
    old.preload(["model"]);
    await createModelQueue({ loadAsync }, null).loadAsync("model");
    expect(loadAsync).toHaveBeenCalledTimes(2);
  });
});
