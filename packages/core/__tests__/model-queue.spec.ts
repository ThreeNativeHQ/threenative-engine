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

it("ends outstanding claims and skips late uploads on scene exit", async () => {
  let stop = () => {};
  const resources = {
    own: (_: string, release: () => void) => {
      stop = release;
      return release;
    },
  };
  const initTexture = vi.fn();
  let finish!: (value: { scene: Group }) => void;
  const file = new Promise<{ scene: Group }>((resolve) => {
    finish = resolve;
  });
  const loadAsync = vi.fn(() => file);
  const queue = createModelQueue({ loadAsync }, { initTexture }, resources);
  queue.preload(["a", "b"]);
  const claim = queue.loadAsync("a");
  stop();
  const map = new DataTexture(new Uint8Array(4), 1, 1);
  finish({ scene: new Group().add(new Mesh(undefined, new MeshStandardMaterial({ map }))) });
  await expect(claim).rejects.toMatchObject({ name: "AbortError" });
  await expect(queue.loadAsync("b")).rejects.toMatchObject({ name: "AbortError" });
  queue.preload(["c"]);
  expect(loadAsync).toHaveBeenCalledTimes(2);
  expect(initTexture).not.toHaveBeenCalled();
});

it("does not submit a second picture after renderer teardown", async () => {
  const mat = new MeshStandardMaterial({ map: new DataTexture(), normalMap: new DataTexture() });
  const scene = new Group().add(new Mesh(undefined, mat));
  const initTexture = vi.fn(() => queue.dispose());
  const queue = createModelQueue({ loadAsync: async () => ({ scene }) }, { initTexture });
  const claim = queue.loadAsync("a");
  await claim;
  await vi.waitFor(() => expect(initTexture).toHaveBeenCalledOnce());
  queue.dispose();
});
