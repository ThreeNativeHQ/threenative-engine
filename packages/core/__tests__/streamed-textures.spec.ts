import {
  CompressedTexture,
  DataTexture,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RGBA_S3TC_DXT5_Format,
  Texture,
} from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forEachMaterialTexture, uploadTextures } from "../src/streamed-textures.js";
import { endSliceFrames, noteSliceFrame } from "../src/streaming.js";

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

describe("texture bytes per frame", () => {
  const MiB = 1024 * 1024;
  const square = (size = 2048): Texture => new DataTexture(null, size, size);
  const model = (count: number): Mesh =>
    new Mesh(
      undefined,
      Array.from({ length: count }, () => new MeshStandardMaterial({ map: square() })),
    );

  afterEach(() => {
    endSliceFrames();
    vi.unstubAllGlobals();
  });

  async function frames(...roots: (Mesh | Texture)[]): Promise<number[]> {
    vi.stubGlobal("scheduler", { yield: async () => {} });
    const bytes: number[] = [];
    let frame = 0;
    const renderer = {
      initTexture(texture: Texture) {
        const { width, height } = texture.image as { width: number; height: number };
        const size =
          texture instanceof CompressedTexture
            ? texture.mipmaps.reduce((sum, mip) => sum + mip.data.byteLength, 0)
            : width * height * 4;
        bytes[frame] = (bytes[frame] ?? 0) + size;
      },
    };
    noteSliceFrame(5, 60, true);
    const sent = Promise.all(roots.map((root) => uploadTextures(renderer, root)));
    while (frame < 32) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      frame++;
      noteSliceFrame(5, 60, true);
    }
    await sent;
    return bytes;
  }

  it("spreads thirty 2048 RGBA pictures across thirty visible frames", async () => {
    expect(await frames(model(30))).toEqual(Array(30).fill(16 * MiB));
  });

  it("sends a covered start without waiting for a frame", async () => {
    noteSliceFrame(5, 60, false);
    const initTexture = vi.fn();
    await uploadTextures({ initTexture }, model(30));
    expect(initTexture).toHaveBeenCalledTimes(30);
  });

  it("shares one allowance across callers, even for a picture larger than the limit", async () => {
    expect(await frames(square(), square(4096), square())).toEqual([16 * MiB, 64 * MiB, 16 * MiB]);
  });

  it("does not give a declined draw a fresh allowance", async () => {
    vi.stubGlobal("scheduler", { yield: async () => {} });
    const renderer = { initTexture: vi.fn(), info: { engine: { frameGateSkips: 0 } } };
    noteSliceFrame(5, 60, true);
    const sent = uploadTextures(renderer, model(2));
    await new Promise<void>((resolve) => setImmediate(resolve));
    renderer.info.engine.frameGateSkips++;
    noteSliceFrame(5, 60, true);
    await new Promise<void>((resolve) => setImmediate(resolve));
    const duringSkip = renderer.initTexture.mock.calls.length;
    noteSliceFrame(5, 60, true);
    await sent;
    expect(duringSkip).toBe(1);
  });

  it("charges supplied compressed levels by their byte length", async () => {
    const compressed = () =>
      new CompressedTexture(
        [{ width: 2048, height: 2048, data: new Uint8Array(4 * MiB) }],
        2048,
        2048,
        RGBA_S3TC_DXT5_Format,
      );
    expect(
      await frames(compressed(), compressed(), compressed(), compressed(), square(1024)),
    ).toEqual([16 * MiB, 4 * MiB]);
  });

  it("runs at host speed on a hidden page", async () => {
    vi.stubGlobal("document", { hidden: true });
    noteSliceFrame(5, 60, true);
    const initTexture = vi.fn();
    await uploadTextures({ initTexture }, model(3));
    expect(initTexture).toHaveBeenCalledTimes(3);
  });

  it("sends an unfamiliar format alone rather than losing its upload", async () => {
    const unknown = square(1024);
    Object.defineProperty(unknown, "format", { value: -1 });
    expect(await frames(square(1024), unknown, square(1024))).toEqual([4 * MiB, 4 * MiB, 4 * MiB]);
  });

  it("includes generated mip levels", async () => {
    const mip = square(1024);
    mip.generateMipmaps = true;
    expect(await frames(mip, square(1024), square(1024), square(1024))).toEqual([
      12 * MiB,
      4 * MiB,
    ]);
  });
});
