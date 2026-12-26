import {
  DataTexture,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Texture,
} from "three";
import { describe, expect, it, vi } from "vitest";
import { forEachMaterialTexture, uploadTextures } from "../src/streamed-textures.js";

describe("forEachMaterialTexture", () => {
  it("reads a shared material's slots once in a walk, and still visits every mesh", () => {
    // Each slot read crosses the bridge on the owned engine: 280 `clearcoatNormalMap` reads a scan.
    const map = new Texture();
    const material = new MeshPhysicalMaterial({ map });
    const slot = vi.fn(() => null);
    Object.defineProperty(material, "clearcoatNormalMap", { configurable: true, get: slot });
    const meshes = Array.from({ length: 50 }, () => new Mesh(undefined, material));
    const visit = vi.fn();
    const read = new Map<object, readonly Texture[]>();
    for (const mesh of meshes) forEachMaterialTexture(mesh, visit, read);
    expect(slot).toHaveBeenCalledTimes(1);
    expect(visit).toHaveBeenCalledTimes(50);
    expect(visit).toHaveBeenLastCalledWith(map);
  });
});

/**
 * A game with 1.7 GB of pictures sent all of them in the first frame that drew the world: the browser's graphics
 * process sat idle for the five seconds before, then worked on them for more than one. Sent as each model arrived,
 * the same game was playable 0.9 s earlier (11.2 s against 12.1 s, three runs each, in turns).
 */
describe("uploadTextures", () => {
  const picture = (name: string): Texture => {
    const texture = new DataTexture(new Uint8Array(4), 1, 1);
    texture.name = name;
    return texture;
  };

  it("sends each picture once, and gives the page a turn between long tasks", async () => {
    const shared = picture("shared");
    const model = new Group();
    model.add(
      new Mesh(undefined, new MeshStandardMaterial({ map: shared, normalMap: picture("normal") })),
      new Mesh(undefined, [new MeshStandardMaterial({ map: shared }), new MeshStandardMaterial()]),
      new Mesh(undefined, new MeshStandardMaterial({ map: new Texture() })),
    );
    let clock = 0;
    const now = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const turns: string[] = [];
    vi.stubGlobal("scheduler", { yield: async () => void turns.push("page") });
    const initTexture = vi.fn((texture: Texture) => {
      turns.push(texture.name);
      clock += 9;
    });
    await uploadTextures({ initTexture }, model);
    expect(turns).toEqual(["shared", "page", "normal"]);
    now.mockRestore();
    vi.unstubAllGlobals();
  });

  it("two models that arrive together share one line, and a refused picture does not stop the next model", async () => {
    const sent: string[] = [];
    const renderer = {
      initTexture: (texture: Texture) => {
        if (texture.name === "bad") throw new Error("refused");
        sent.push(texture.name);
      },
    };
    const model = (name: string): Mesh =>
      new Mesh(undefined, new MeshStandardMaterial({ map: picture(name) }));
    const [bad, good] = await Promise.allSettled([
      uploadTextures(renderer, model("bad")),
      uploadTextures(renderer, model("good")),
    ]);
    expect(bad.status).toBe("rejected");
    expect(good.status).toBe("fulfilled");
    expect(sent).toEqual(["good"]);
    // A renderer without the call (a test double, an old host) has nothing to do.
    await uploadTextures({}, model("none"));
  });
});
