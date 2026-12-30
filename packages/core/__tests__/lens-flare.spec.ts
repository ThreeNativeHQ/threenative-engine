import { PerspectiveCamera, Scene, Texture, Vector3 } from "three";
import { texture } from "three/tsl";
import { expect, it, vi } from "vitest";
import { type ILensFlare, lensFlareLight } from "../src/look/lens-flare.js";
import { type OutputRenderer, WorldEnvironment } from "../src/look/world-environment.js";

const flare: ILensFlare = {
  direction: new Vector3(0, 0, -1),
  color: 0xffffff,
  sourceSize: 0.03,
  glow: { strength: 1, size: 0.1, falloff: 1, veil: 0 },
};

function requested(lensFlare?: ILensFlare) {
  let stages: readonly string[] = [];
  let order: readonly { name: string; after?: string }[] = [];
  const target: OutputRenderer = {
    kind: "webgpu",
    raw: { library: { addToneMapping: vi.fn() } },
    createRenderChain(options) {
      stages = options.request?.stages ?? [];
      order = options.stages ?? [];
      return { applied: { stages: [], dropped: [] }, dispose() {} };
    },
  };
  new WorldEnvironment(lensFlare ? { lensFlare } : {})
    .apply(target, new Scene(), new PerspectiveCamera())
    ?.dispose?.();
  return { stages, order };
}

it("reads the camera and the light where they live, with no callback per frame", () => {
  const camera = new PerspectiveCamera();
  const map = texture(new Texture());
  const inputs: unknown[] = [camera.matrixWorldInverse, camera.projectionMatrix, flare.direction];
  const callbacks = new Map<unknown, boolean>();
  lensFlareLight(flare, camera, map, map, false).traverse((node) => {
    const { value } = node as unknown as { value?: unknown };
    if (inputs.includes(value)) callbacks.set(value, Object.hasOwn(node, "update"));
  });
  expect(inputs.map((input) => callbacks.get(input))).toEqual([false, false, false]);
});

it("runs only when the game asks, after bloom", () => {
  expect(requested().stages).not.toContain("lensFlare");
  const { stages, order } = requested(flare);
  expect(stages).toContain("lensFlare");
  expect(order.find(({ name }) => name === "lensFlare")?.after).toBe("bloom");
});

it("rejects numbers that would paint the whole picture", () => {
  const build = (options: Partial<ILensFlare>) => () => {
    const map = texture(new Texture());
    lensFlareLight({ ...flare, ...options }, new PerspectiveCamera(), map, map, false);
  };
  expect(build({})).not.toThrow();
  expect(build({ sourceSize: 0 })).toThrow(/lensFlare/);
  expect(build({ glow: { strength: Number.NaN, size: 1, falloff: 1, veil: 0 } })).toThrow(
    /lensFlare/,
  );
});
