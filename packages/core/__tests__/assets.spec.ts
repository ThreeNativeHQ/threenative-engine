import "../../../test-support/project-init.js";
import { readFileSync } from "node:fs";
import {
  Bone,
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CompressedTexture,
  Group,
  ImageBitmapLoader,
  InstancedBufferAttribute,
  InstancedMesh,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  MirroredRepeatWrapping,
  NoColorSpace,
  PerspectiveCamera,
  RGBA_ASTC_4x4_Format,
  RGBA_S3TC_DXT1_Format,
  RepeatWrapping,
  SRGBColorSpace,
  Skeleton,
  SkinnedMesh,
  Sphere,
  Texture,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type IStartupTraceRecord, startupCriticalPath } from "../../../scripts/load-bench.js";
import { createAssetLoader, preloadAssetManifest, streamedTextureOf } from "../src/assets.js";
import { defineGame } from "../src/game.js";
import { type ICtx, Scene } from "../src/scene.js";
import { endSliceFrames, noteSliceFrame } from "../src/streaming.js";
import type { IKtx2Stream } from "../src/texture-streaming.js";
import { FakeCacheStorage } from "./fixtures/fake-cache.js";
import { wholeKtx2 } from "./support/ktx2.js";

function testCanvas(): HTMLCanvasElement {
  const canvas = new EventTarget() as EventTarget & Partial<HTMLCanvasElement>;
  Object.defineProperties(canvas, {
    clientHeight: { configurable: true, value: 180 },
    clientWidth: { configurable: true, value: 320 },
    parentElement: { configurable: true, value: null },
  });
  return canvas as HTMLCanvasElement;
}

/** A game with no compiled output: the manifest probe 404s and every path is served verbatim. */
function noManifestFetch(): (url: string) => Promise<Response> {
  return async (url: string) =>
    url.endsWith("assets.manifest.json")
      ? new Response("gone", { status: 404 })
      : new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 });
}

describe("IAssetLoader", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads an inlined manifest for its matching URL and fetches an override", async () => {
    const manifest = { version: 1, entries: { "model.glb": {} } };
    vi.stubGlobal("__THREENATIVE_ASSET_MANIFEST__", `\uFEFF${JSON.stringify(manifest)}`);
    vi.stubGlobal(
      "__THREENATIVE_ASSET_MANIFEST_HREF__",
      "https://game.example/assets.manifest.json",
    );
    const fetch = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetch);

    await expect(preloadAssetManifest({ basePath: "https://game.example" })).resolves.toEqual(
      manifest,
    );
    expect(fetch).not.toHaveBeenCalled();
    const custom = "https://game.example/custom.json";
    await expect(preloadAssetManifest({ manifest: custom })).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(custom);
  });

  it("should return the same promise for a repeated model request", async () => {
    const requests: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    const first = assets.model<{ url: string }>("a.glb");
    const second = assets.model<{ url: string }>("a.glb");

    expect(second).toBe(first);
    await expect(first).resolves.toEqual({ url: "/assets/a.glb" });
    expect(requests).toEqual(["/assets/a.glb"]);
  });

  it("should release one cached asset and reload it on the next request", async () => {
    const requests: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    await assets.model("a.glb");

    expect(assets.release("model", "a.glb")).toBe(true);
    expect(assets.release("model", "a.glb")).toBe(false);
    await assets.model("a.glb");

    expect(requests).toEqual(["/assets/a.glb", "/assets/a.glb"]);
  });

  it("should dispose a texture once and ignore a double release", async () => {
    const texture = new Texture();
    const dispose = vi.spyOn(texture, "dispose");
    const assets = createAssetLoader({ texture: async () => texture });

    await assets.texture("albedo.png");

    expect(assets.release("texture", "albedo.png")).toBe(true);
    expect(assets.release("texture", "albedo.png")).toBe(false);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("sends a model's pictures to the graphics card as soon as it arrives, also during play", async () => {
    const initTexture = vi.fn();
    const model = async () => {
      const map = new Texture();
      map.image = { height: 1, width: 1 };
      return { scene: new Mesh(undefined, new MeshStandardMaterial({ map })) };
    };
    const assets = createAssetLoader({
      texture: async () => Object.assign(new Texture(), { image: { height: 1, width: 1 } }),
      model,
      renderer: { initTexture },
    });
    const { scene } = await assets.model<{ scene: Mesh<never, MeshStandardMaterial> }>("tree.glb");
    await vi.waitFor(() => expect(initTexture.mock.calls).toEqual([[scene.material.map]]));
    // A texture goes too when its settings are known; without them the caller still sets the color space.
    await assets.texture("bare.png");
    const sand = await assets.texture("sand.png", { data: true });
    await vi.waitFor(() => expect(initTexture.mock.calls).toEqual([[scene.material.map], [sand]]));
  });

  describe("a model that arrives after the start", () => {
    // Each picture fills the limit of one drawn frame, so three of them need three frames.
    const furniture = () => {
      const initTexture = vi.fn();
      const model = async () => {
        const scene = new Group();
        for (let i = 0; i < 3; i += 1) {
          const map = Object.assign(new Texture(), { image: { height: 2048, width: 2048 } });
          scene.add(new Mesh(undefined, new MeshStandardMaterial({ map })));
        }
        return { scene };
      };
      return { assets: createAssetLoader({ model, renderer: { initTexture } }), initTexture };
    };
    afterEach(() => endSliceFrames());

    it("has its pictures on the card before the game can show it", async () => {
      const { assets, initTexture } = furniture();
      noteSliceFrame(5, 60, true);
      const frames = setInterval(() => noteSliceFrame(5, 60, true), 4);
      const most: number[] = [];
      let before = 0;
      const watch = setInterval(() => {
        most.push(initTexture.mock.calls.length - before);
        before = initTexture.mock.calls.length;
      }, 1);
      await assets.model("room.glb");
      clearInterval(frames);
      clearInterval(watch);
      expect(initTexture).toHaveBeenCalledTimes(3);
      expect(Math.max(...most)).toBeLessThan(3);
    });

    it("does not wait behind a menu, or for a game that draws nothing", async () => {
      const menu = furniture();
      noteSliceFrame(5, 60, false, true);
      await menu.assets.model("room.glb");
      expect(menu.initTexture.mock.calls.length).toBeLessThan(3);
      const stopped = furniture();
      noteSliceFrame(5, 60, true);
      const from = performance.now();
      await stopped.assets.model("room.glb");
      expect(performance.now() - from).toBeLessThan(1000);
    });
  });

  it("should dispose model geometry, material, and material textures once on clear", async () => {
    const geometry = new BoxGeometry(1, 1, 1);
    const texture = new Texture();
    const material = new MeshBasicMaterial({ map: texture });
    const mesh = new Mesh(geometry, material);
    const scene = new Group().add(mesh);
    const geometryDispose = vi.spyOn(geometry, "dispose");
    const materialDispose = vi.spyOn(material, "dispose");
    const textureDispose = vi.spyOn(texture, "dispose");
    const assets = createAssetLoader({ model: async () => ({ scene }) });

    await assets.model("model.glb");
    assets.clear();
    assets.clear();

    expect(geometryDispose).toHaveBeenCalledTimes(1);
    expect(materialDispose).toHaveBeenCalledTimes(1);
    expect(textureDispose).toHaveBeenCalledTimes(1);
  });

  it("should release a skinned model's allocated skeleton bone texture", async () => {
    const bone = new Bone();
    const skeleton = new Skeleton([bone]);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
    const mesh = new SkinnedMesh(geometry, new MeshBasicMaterial());
    mesh.add(bone);
    mesh.bind(skeleton);
    skeleton.computeBoneTexture();
    const boneTexture = skeleton.boneTexture;
    if (boneTexture === null) throw new Error("skeleton did not allocate a bone texture");
    const boneDispose = vi.spyOn(boneTexture, "dispose");
    const assets = createAssetLoader({ model: async () => ({ scene: mesh }) });

    await assets.model("rigged.glb");
    expect(assets.release("model", "rigged.glb")).toBe(true);
    expect(boneDispose).toHaveBeenCalledTimes(1);
  });

  it("should release one model's material texture once, spare another cached model's, and reload", async () => {
    const loaded: Texture[] = [];
    const assets = createAssetLoader({
      model: async () => {
        const texture = new Texture();
        loaded.push(texture);
        const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ map: texture }));
        return { scene: new Group().add(mesh) };
      },
    });
    await assets.model("a.glb");
    await assets.model("b.glb");
    const [textureA, textureB] = loaded as [Texture, Texture];
    const disposeA = vi.spyOn(textureA, "dispose");
    const disposeB = vi.spyOn(textureB, "dispose");

    expect(assets.release("model", "a.glb")).toBe(true);
    expect(assets.release("model", "a.glb")).toBe(false);
    expect(disposeA).toHaveBeenCalledTimes(1);
    // b.glb is still cached and owns its own material texture: releasing a must not touch it.
    expect(disposeB).not.toHaveBeenCalled();

    await assets.model("a.glb");
    expect(loaded.at(-1)).not.toBe(textureA);
    expect(disposeA).toHaveBeenCalledTimes(1);
  });

  it("should release a model's material texture once when released before its load settles", async () => {
    const texture = new Texture();
    const dispose = vi.spyOn(texture, "dispose");
    let settle: (() => void) | undefined;
    const assets = createAssetLoader({
      model: () =>
        new Promise((resolve) => {
          settle = () => {
            const mesh = new Mesh(
              new BoxGeometry(1, 1, 1),
              new MeshBasicMaterial({ map: texture }),
            );
            resolve({ scene: new Group().add(mesh) });
          };
        }),
    });

    const pending = assets.model("a.glb");
    await vi.waitUntil(() => settle !== undefined);
    expect(assets.release("model", "a.glb")).toBe(true);
    (settle as () => void)();
    await pending;

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("times each asset only when the caller asked, and names the path when it does", async () => {
    // The group totals a game logs cannot say *which* asset is slow; this seam is the engine's one
    // place that sees every settle. Off by default and silent when off.
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      const quiet = createAssetLoader({ model: async () => ({ scene: new Group() }) });
      await quiet.model("quiet.glb");
      expect(logged).toEqual([]);

      (globalThis as { __TN_ASSET_TRACE__?: boolean }).__TN_ASSET_TRACE__ = true;
      const traced = createAssetLoader({ model: async () => ({ scene: new Group() }) });
      await traced.model("traced.glb");
      const marker = logged.find((line) => line.startsWith("TN_ASSET:"));
      expect(marker).toBeDefined();
      const payload = JSON.parse((marker as string).slice("TN_ASSET:".length));
      expect(payload).toMatchObject({
        clock: "performance",
        kind: "model",
        parent: "reveal",
        path: "traced.glb",
        stage: "asset",
      });
      // No byte cache in a bare node load: the outcome is `off`, never a guessed hit or miss.
      expect(payload.cache).toBe("off");
      expect(payload.id).toBeTypeOf("number");
      expect(Number.isFinite(payload.ms)).toBe(true);
      expect(payload.endMs).toBeGreaterThanOrEqual(payload.startMs);
      expect(JSON.stringify(payload)).not.toContain("http");
    } finally {
      Reflect.deleteProperty(globalThis, "__TN_ASSET_TRACE__");
      spy.mockRestore();
    }
  });

  it("records a model's GLB parse span under the asset record only when traced", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(JSON.stringify({ asset: { version: "2.0" } }))
          : new Response("gone", { status: 404 }),
      ),
    );
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ scene: new Group() });
      return this;
    } as never);
    const payloads = () =>
      logged
        .filter((line) => line.startsWith("TN_ASSET:"))
        .map((line) => JSON.parse(line.slice("TN_ASSET:".length)) as Record<string, unknown>);
    try {
      const quiet = createAssetLoader({ basePath: "/assets" });
      await quiet.model("quiet.glb");
      expect(payloads()).toEqual([]);

      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      const traced = createAssetLoader({ basePath: "/assets" });
      await traced.model("traced.glb");
      const records = payloads();
      const asset = records.find((record) => record.stage === "asset");
      const parse = records.find((record) => record.stage === "parse");
      expect(asset).toBeDefined();
      expect(parse).toMatchObject({
        clock: "performance",
        kind: "model",
        parent: asset?.id,
        path: "traced.glb",
        stage: "parse",
      });
      expect(parse?.id).not.toBe(asset?.id);
      expect(parse?.startMs as number).toBeGreaterThanOrEqual(asset?.startMs as number);
      expect(parse?.endMs as number).toBeLessThanOrEqual(asset?.endMs as number);
      expect(parse?.ms as number).toBeCloseTo(
        (parse?.endMs as number) - (parse?.startMs as number),
        1,
      );
    } finally {
      Reflect.deleteProperty(globalThis, "__TN_ASSET_TRACE__");
      spy.mockRestore();
    }
  });

  it("leaves a background model's parse span parentless so it never orphans a required parent", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(JSON.stringify({ asset: { version: "2.0" } }))
          : new Response("gone", { status: 404 }),
      ),
    );
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ scene: new Group() });
      return this;
    } as never);
    const payloads = () =>
      logged
        .filter((line) => line.startsWith("TN_ASSET:"))
        .map((line) => JSON.parse(line.slice("TN_ASSET:".length)) as Record<string, unknown>);
    try {
      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      const traced = createAssetLoader({ basePath: "/assets" });
      await traced.model("background.glb", { priority: "soon" });
      const records = payloads();
      const asset = records.find((record) => record.stage === "asset");
      const parse = records.find((record) => record.stage === "parse");
      expect(asset).toBeDefined();
      expect(asset?.parent).toBeUndefined();
      expect(parse).toBeDefined();
      expect(parse?.parent).toBeUndefined();
      expect(parse?.path).toBe("background.glb");
    } finally {
      Reflect.deleteProperty(globalThis, "__TN_ASSET_TRACE__");
      spy.mockRestore();
    }
  });

  it("gives separate asset loaders unique trace ids that startupCriticalPath accepts", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    try {
      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      const first = createAssetLoader({ model: async () => ({ scene: new Group() }) });
      const second = createAssetLoader({ model: async () => ({ scene: new Group() }) });
      await Promise.all([first.model("first.glb"), second.model("second.glb")]);
      const payloads = logged
        .filter((line) => line.startsWith("TN_ASSET:"))
        .map((line) => JSON.parse(line.slice("TN_ASSET:".length)) as Record<string, unknown>);
      expect(payloads).toHaveLength(2);
      expect(new Set(payloads.map((payload) => payload.id)).size).toBe(2);
      const records: IStartupTraceRecord[] = payloads.map((payload) => ({
        clock: payload.clock as string,
        endMs: payload.endMs as number,
        id: String(payload.id),
        parent: payload.parent as string,
        stage: payload.stage as string,
        startMs: payload.startMs as number,
      }));
      const ready = Math.max(...records.map((record) => record.endMs ?? 0)) + 1;
      expect(startupCriticalPath(records, ready).required).toHaveLength(2);
    } finally {
      Reflect.deleteProperty(globalThis, "__TN_ASSET_TRACE__");
      spy.mockRestore();
    }
  });

  it("keeps a soon load promoted to now on the startup path before reveal", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    let settle: (() => void) | undefined;
    try {
      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      const assets = createAssetLoader({
        model: async () => {
          await new Promise<void>((resolve) => {
            settle = resolve;
          });
          return { scene: new Group() };
        },
      });
      const soon = assets.model("promoted.glb", { priority: "soon" });
      await vi.waitUntil(() => settle !== undefined);
      const now = assets.model("promoted.glb", { priority: "now" });
      (settle as () => void)();
      await Promise.all([soon, now]);
      const marker = logged.find((line) => line.startsWith("TN_ASSET:"));
      expect(marker).toBeDefined();
      const payload = JSON.parse((marker as string).slice("TN_ASSET:".length));
      expect(payload).toMatchObject({ parent: "reveal", path: "promoted.glb" });
    } finally {
      Reflect.deleteProperty(globalThis, "__TN_ASSET_TRACE__");
      spy.mockRestore();
    }
  });

  it("emits the startup trace record when traced and the clock reads zero", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const nowSpy = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      const assets = createAssetLoader({ model: async () => ({ scene: new Group() }) });
      await assets.model("zero.glb");
      const marker = logged.find((line) => line.startsWith("TN_ASSET:"));
      expect(marker).toBeDefined();
      const payload = JSON.parse((marker as string).slice("TN_ASSET:".length));
      expect(payload).toMatchObject({
        clock: "performance",
        endMs: 0,
        parent: "reveal",
        path: "zero.glb",
        startMs: 0,
      });
    } finally {
      nowSpy.mockRestore();
      Reflect.deleteProperty(globalThis, "__TN_ASSET_TRACE__");
      spy.mockRestore();
    }
  });

  it("loads textures through fetch and createImageBitmap when Image is unavailable", async () => {
    const bitmap = { height: 16, width: 16 } as ImageBitmap;
    const createBitmap = vi.fn(async () => bitmap);
    // The loader probes for a compiled-asset manifest first; this game serves none.
    const fetchAsset = vi.fn(async (url: string) =>
      url === "assets.manifest.json"
        ? new Response("gone", { status: 404 })
        : new Response(new Uint8Array([137, 80, 78, 71]), { status: 200 }),
    );
    vi.stubGlobal("Image", undefined);
    vi.stubGlobal("createImageBitmap", createBitmap);
    vi.stubGlobal("fetch", fetchAsset);

    const texture = await createAssetLoader().texture("native-proof.png");

    expect(fetchAsset).toHaveBeenCalledWith("native-proof.png");
    expect(createBitmap).toHaveBeenCalledOnce();
    expect(texture.image).toBe(bitmap);
    expect(texture.version).toBe(1);
  });

  it("should decode a texture's pixels before resolving it in a browser", async () => {
    // A browser has `Image`, so before this the loader took `TextureLoader` and resolved on the
    // <img>'s onload — with the pixels still undecoded and the cost due later, on the main thread,
    // during play. `createImageBitmap` is the same choice three's own GLTFLoader already makes.
    const bitmap = { height: 2048, width: 2048 } as ImageBitmap;
    const createBitmap = vi.fn(async () => bitmap);
    vi.stubGlobal("Image", class {});
    vi.stubGlobal("createImageBitmap", createBitmap);
    vi.stubGlobal("fetch", noManifestFetch());

    const texture = await createAssetLoader().texture("rock.png");

    expect(createBitmap).toHaveBeenCalledOnce();
    expect(texture.image).toBe(bitmap);
  });

  it("should keep a WebGL2 texture in the orientation TextureLoader produced", async () => {
    // WebGL cannot flip an ImageBitmap and ignores `flipY` outright, so the browser has to decode
    // it flipped. Getting this wrong turns every standalone texture upside down, silently.
    const createBitmap = vi.fn(
      async (_blob: Blob, _options?: ImageBitmapOptions) =>
        ({ height: 4, width: 4 }) as ImageBitmap,
    );
    vi.stubGlobal("Image", class {});
    vi.stubGlobal("createImageBitmap", createBitmap);
    vi.stubGlobal("fetch", noManifestFetch());

    const texture = await createAssetLoader({
      renderer: { isWebGPURenderer: false },
    }).texture("rock.png");

    expect(createBitmap.mock.calls[0]?.[1]).toEqual({ imageOrientation: "flipY" });
    expect(texture.flipY).toBe(false);
  });

  it("should keep a WebGPURenderer WebGL2 fallback texture flipped like WebGL2", async () => {
    const createBitmap = vi.fn(
      async (_blob: Blob, _options?: ImageBitmapOptions) =>
        ({ height: 4, width: 4 }) as ImageBitmap,
    );
    vi.stubGlobal("Image", class {});
    vi.stubGlobal("createImageBitmap", createBitmap);
    vi.stubGlobal("fetch", noManifestFetch());

    const texture = await createAssetLoader({
      renderer: { backend: { isWebGLBackend: true }, isWebGPURenderer: true },
    }).texture("rock.png");

    expect(createBitmap.mock.calls[0]?.[1]).toEqual({ imageOrientation: "flipY" });
    expect(texture.flipY).toBe(false);
  });

  it("should let a WebGPU renderer flip the texture at upload", async () => {
    // WebGPU's copyExternalImageToTexture takes flipY natively, so the bitmap arrives unflipped
    // and `flipY` stays true — which is also what the native host has always done.
    const createBitmap = vi.fn(
      async (_blob: Blob, _options?: ImageBitmapOptions) =>
        ({ height: 4, width: 4 }) as ImageBitmap,
    );
    vi.stubGlobal("Image", class {});
    vi.stubGlobal("createImageBitmap", createBitmap);
    vi.stubGlobal("fetch", noManifestFetch());

    const texture = await createAssetLoader({
      renderer: { isWebGPURenderer: true },
    }).texture("rock.png");

    expect(createBitmap.mock.calls[0]?.[1]).toBeUndefined();
    expect(texture.flipY).toBe(true);
  });

  it("should weight progress by the bytes the manifest records", async () => {
    // One small asset out of two files is half the files and a hundredth of the download. A bar
    // reading the file count tells the player they are halfway through a 101 MB fetch.
    const manifest = {
      entries: {
        "huge.glb": { bytes: 100_000_000, kind: "model", output: "huge.aaaa.glb" },
        "tiny.png": { bytes: 1_000_000, kind: "texture", output: "tiny.bbbb.png" },
      },
      version: 1,
    };
    let releaseHuge = (): void => undefined;
    const assets = createAssetLoader({
      manifest: "m.json",
      model: async () =>
        new Promise<Group>((resolve) => {
          releaseHuge = () => resolve(new Group());
        }),
      texture: async () => new Texture(),
    });
    vi.stubGlobal("fetch", async () => Response.json(manifest));

    await assets.texture("tiny.png");
    const pending = assets.model<Group>("huge.glb");
    await vi.waitUntil(() => assets.progress.requestedBytes === 101_000_000);

    expect(assets.progress.settled / assets.progress.requested).toBe(0.5);
    expect(assets.progress.settledBytes / assets.progress.requestedBytes).toBeCloseTo(0.0099, 4);

    releaseHuge();
    await pending;
    await vi.waitUntil(() => assets.progress.settledBytes === 101_000_000);
  });

  it("should leave the byte ledger at zero when no manifest names a size", async () => {
    // A project that never ran the compile step keeps the file ratio; there is nothing else to
    // know before the bytes arrive, and a fabricated denominator would be worse than a count.
    const assets = createAssetLoader({ texture: async () => new Texture() });
    vi.stubGlobal("fetch", async () => new Response("gone", { status: 404 }));

    await assets.texture("rock.png");

    expect(assets.progress.settled).toBe(1);
    expect(assets.progress.requestedBytes).toBe(0);
    expect(assets.progress.settledBytes).toBe(0);
  });

  it("should enter the scene only after load resolves", async () => {
    const events: string[] = [];
    class OrderedScene extends Scene<{ loaded: boolean }> {
      override async load(_ctx: ICtx<{ loaded: boolean }>): Promise<void> {
        await Promise.resolve();
        events.push("load");
      }

      override enter(_ctx: ICtx<{ loaded: boolean }>): void {
        events.push("enter");
      }
    }

    const canvas = testCanvas();
    const game = defineGame<{ loaded: boolean }>({
      initialState: { loaded: false },
      renderer: {
        canvas,
        preferWebGPU: false,
        webgl2Factory: () => ({
          dispose: () => undefined,
          domElement: canvas,
          render: () => undefined,
          setSize: () => undefined,
        }),
      },
      scenes: { ordered: OrderedScene },
      start: "ordered",
    });

    await game.start();

    expect(events).toEqual(["load", "enter"]);
    game.stop();
  });
});

describe("IAssetLoader.texture options", () => {
  it("should apply the options to a copy and leave the cached instance untouched", async () => {
    const cached = new Texture();
    // What an image file arrives as: sRGB. A normal map is not, and asking for one must not say so
    // to every other material sharing the same bytes.
    cached.colorSpace = SRGBColorSpace;
    cached.anisotropy = 16;
    const assets = createAssetLoader({ texture: async () => cached });

    const configured = await assets.texture("normal.png", {
      anisotropy: 8,
      data: true,
      repeat: [2, 3],
      wrap: RepeatWrapping,
    });

    expect(configured).not.toBe(cached);
    expect(configured.image).toBe(cached.image);
    expect(configured.colorSpace).toBe(NoColorSpace);
    expect(configured.wrapS).toBe(RepeatWrapping);
    expect(configured.wrapT).toBe(RepeatWrapping);
    expect(configured.repeat.toArray()).toEqual([2, 3]);
    expect(configured.anisotropy).toBe(8);
    // The shared instance other callers of the same path hold.
    expect(cached.colorSpace).toBe(SRGBColorSpace);
    expect(cached.wrapS).not.toBe(RepeatWrapping);
    expect(cached.repeat.toArray()).toEqual([1, 1]);
    expect(cached.anisotropy).toBe(16);
    // And a configured load is not cached, so the next one is configured again from the same bytes.
    expect(await assets.texture("normal.png", { data: true })).not.toBe(configured);
    expect((await assets.texture("normal.png", { data: true })).colorSpace).toBe(NoColorSpace);
  });

  it("should treat one repeat number as both axes and sRGB as the explicit non-data space", async () => {
    const assets = createAssetLoader({ texture: async () => new Texture() });

    const tiled = await assets.texture("tile.png", { data: false, repeat: 5 });
    const wrapped = await assets.texture("tile.png", { wrap: MirroredRepeatWrapping });

    expect(tiled.colorSpace).toBe(SRGBColorSpace);
    expect(tiled.repeat.toArray()).toEqual([5, 5]);
    expect(tiled.wrapS).not.toBe(MirroredRepeatWrapping);
    expect(wrapped.wrapS).toBe(MirroredRepeatWrapping);
    expect(wrapped.wrapT).toBe(MirroredRepeatWrapping);
    // Options without `data` are colour: a loader's linear default must not wash out an albedo.
    expect(wrapped.colorSpace).toBe(SRGBColorSpace);
  });

  it("should hand back the same cached instance when no options are given", async () => {
    const cached = new Texture();
    const assets = createAssetLoader({ texture: async () => cached });

    const first = await assets.texture("albedo.png");
    const second = await assets.texture("albedo.png");

    expect(first).toBe(cached);
    expect(second).toBe(cached);
    expect(assets.progress.requested).toBe(1);
  });

  it("disposes the shared KTX2 decoder pool once on final dispose, never on clear", async () => {
    const loaderDispose = vi.spyOn(KTX2Loader.prototype, "dispose");
    try {
      const assets = createAssetLoader({
        renderer: {
          isWebGPURenderer: true,
          hasFeature: (name: string) => name === "texture-compression-astc",
        },
      });
      await assets.compressedTextures?.ready;
      assets.clear();
      expect(loaderDispose).not.toHaveBeenCalled();
      assets.dispose();
      assets.dispose();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(loaderDispose).toHaveBeenCalledTimes(1);
    } finally {
      loaderDispose.mockRestore();
    }
  });
});

describe("IAssetLoader through the asset manifest", () => {
  afterEach(() => vi.unstubAllGlobals());

  function manifestResponse(body: string | unknown, status = 200): Response {
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }

  it("should resolve a logical path to the manifest output when a manifest exists", async () => {
    const fetchAsset = vi.fn(async () =>
      manifestResponse({
        version: 1,
        entries: {
          "rock.png": { output: "rock.a1b2c3.png", kind: "texture", bytes: 184320, passes: [] },
        },
      }),
    );
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      manifest: "my-assets.json",
      texture: async (url) => {
        requests.push(url);
        return new Texture();
      },
    });

    const texture = await assets.texture("rock.png");

    expect(texture).toBeInstanceOf(Texture);
    expect(fetchAsset).toHaveBeenCalledWith("/assets/my-assets.json");
    expect(requests).toEqual(["/assets/rock.a1b2c3.png"]);
  });

  it("should record the manifest output that served a load", async () => {
    // `progress` counts loads and cannot say which url answered. A project whose manifest 404s
    // and one whose manifest named the output are indistinguishable from the game's own side,
    // which is how a silently-unreadable manifest became an invisible uncompiled fallback.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": { output: "rock.a1b2c3.png", kind: "texture", bytes: 1, passes: [] },
          },
        }),
      ),
    );
    const assets = createAssetLoader({ basePath: "/assets", texture: async () => new Texture() });

    await assets.texture("rock.png");

    expect(assets.resolved.get("rock.png")).toMatchObject({
      kind: "texture",
      url: "/assets/rock.a1b2c3.png",
      via: "manifest",
    });
  });

  it("should hand a game the served urls of a path its own loader has to fetch", async () => {
    // An HDR sky, a font, a data file: loaders this surface does not wrap. Without this a game
    // hard-codes the hashed output name and breaks on the next bake — Wildwood's sky did.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "hdri/sky.hdr": {
              output: "hdri/sky.da8e1984.hdr",
              kind: "other",
              bytes: 5,
              passes: [],
            },
          },
        }),
      ),
    );
    const assets = createAssetLoader({ basePath: "/", manifest: "assets.manifest.json" });
    await expect(assets.resolve("hdri/sky.hdr")).resolves.toEqual(["/hdri/sky.da8e1984.hdr"]);
    await expect(assets.resolve("hdri/missing.hdr")).rejects.toThrow(
      /not listed in the asset manifest/u,
    );
  });

  it("should count requested and settled loads for a loading view", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => manifestResponse("gone", 404)),
    );
    const assets = createAssetLoader({
      basePath: "/",
      // Settles on the next macrotask, so the counters can be read while the load is in flight.
      texture: (url) =>
        url.includes("nope")
          ? Promise.reject(new Error("no such texture"))
          : new Promise<Texture>((resolve) => setTimeout(() => resolve(new Texture()), 0)),
    });
    expect(assets.progress).toEqual({
      pending: [],
      requested: 0,
      requestedBytes: 0,
      settled: 0,
      settledBytes: 0,
    });
    const first = assets.texture("a.png");
    void assets.texture("a.png"); // cached: one request, not two
    // No manifest here, so no size is knowable and the byte ledger stays at zero throughout.
    // A loading view reads `pending` to say *what* it is waiting for, not just how much is left.
    expect(assets.progress).toEqual({
      pending: ["a.png"],
      requested: 1,
      requestedBytes: 0,
      settled: 0,
      settledBytes: 0,
    });
    await first;
    expect(assets.progress).toEqual({
      pending: [],
      requested: 1,
      requestedBytes: 0,
      settled: 1,
      settledBytes: 0,
    });
    await expect(assets.texture("nope.png")).rejects.toThrow(/no such texture/u);
    // A rejected load settles too: a bar that waits for a texture that failed never finishes.
    // A rejected load leaves `pending` too, or the bar names a file nothing is waiting for.
    expect(assets.progress).toEqual({
      pending: [],
      requested: 2,
      requestedBytes: 0,
      settled: 2,
      settledBytes: 0,
    });
  });

  it("should load the raw path when no manifest is served", async () => {
    const fetchAsset = vi.fn(async () => manifestResponse("gone", 404));
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    await expect(assets.model("rock.png")).resolves.toEqual({ url: "/assets/rock.png" });
    expect(fetchAsset).toHaveBeenCalledWith("/assets/assets.manifest.json");
    expect(fetchAsset).toHaveBeenCalledTimes(1);
    expect(requests).toEqual(["/assets/rock.png"]);
  });

  it("should load the raw path when the served manifest lists nothing", async () => {
    // An asset-free build serves `{ version: 1, entries: {} }` so the probe never 404s; files in
    // `public/` must still load verbatim instead of being rejected as unlisted.
    const fetchAsset = vi.fn(async () => manifestResponse({ version: 1, entries: {} }));
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    await expect(assets.model("rock.png")).resolves.toEqual({ url: "/assets/rock.png" });
    expect(requests).toEqual(["/assets/rock.png"]);
  });

  it("should fall back to the source directory when the compiled output is gone", async () => {
    // The delete-test: the bake produced `rock.a1b2c3.png` and the manifest that named it, both
    // were deleted, and only `assets/rock.png` is left. Before this the loader asked for
    // `/rock.png`, which exists nowhere in a compiled project, and the game did not boot.
    const fetchAsset = vi.fn(async () => manifestResponse("gone", 404));
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      model: async (url) => {
        requests.push(url);
        if (url === "assets/rock.png") return { url };
        throw new Error(`404: ${url}`);
      },
    });

    await expect(assets.model("rock.png")).resolves.toEqual({ url: "assets/rock.png" });
    // Verbatim first: a project with no pipeline at all keeps working, and pays nothing.
    expect(requests).toEqual(["rock.png", "assets/rock.png"]);
  });

  it("should record the candidate that actually answered, not the one that was tried first", async () => {
    // The delete-test's own shape: the verbatim path 404s and the source directory serves it. The
    // record names the winner, so a reader can tell this apart from a manifest-served load.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => manifestResponse("gone", 404)),
    );
    const assets = createAssetLoader({
      basePath: "/",
      model: async (url) => {
        if (url !== "/assets/rock.png") throw new Error(`404: ${url}`);
        return { url };
      },
    });

    await assets.model("rock.png");

    expect(assets.resolved.get("rock.png")).toEqual({
      kind: "model",
      url: "/assets/rock.png",
      via: "source",
    });
  });

  it("should not reach for the source directory when the verbatim path works", async () => {
    const fetchAsset = vi.fn(async () => manifestResponse("gone", 404));
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    await expect(assets.model("rock.png")).resolves.toEqual({ url: "rock.png" });
    expect(requests).toEqual(["rock.png"]);
  });

  it("should honour a project that moved its sources", async () => {
    const fetchAsset = vi.fn(async () => manifestResponse("gone", 404));
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      sourcePath: "art",
      model: async (url) => {
        requests.push(url);
        if (url === "art/rock.png") return { url };
        throw new Error(`404: ${url}`);
      },
    });

    await expect(assets.model("rock.png")).resolves.toEqual({ url: "art/rock.png" });
    expect(requests).toEqual(["rock.png", "art/rock.png"]);
  });

  it("should name every url it tried when none of them load", async () => {
    const fetchAsset = vi.fn(async () => manifestResponse("gone", 404));
    vi.stubGlobal("fetch", fetchAsset);
    const assets = createAssetLoader({
      model: async (url) => {
        throw new Error(`404: ${url}`);
      },
    });

    // One error naming both places, not a single last-url message that reads as one missing file.
    await expect(assets.model("rock.png")).rejects.toThrow(/TN_ASSETS_UNRESOLVED/u);
    await expect(assets.model("rock.png")).rejects.toThrow(/rock\.png.*assets\/rock\.png/su);
  });

  it("should keep a manifest miss an error rather than a search", async () => {
    const fetchAsset = vi.fn(async () =>
      manifestResponse({ version: 1, entries: { "other.png": { output: "other.a1b2c3.png" } } }),
    );
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    // A served manifest is authoritative: a path it does not list is a build mistake, and probing
    // the source directory behind its back would hide it.
    await expect(assets.model("rock.png")).rejects.toThrow(/is not listed in the asset manifest/u);
    expect(requests).toEqual([]);
  });

  it("should treat an SPA fallback page as an absent manifest", async () => {
    const fetchAsset = vi.fn(
      async () =>
        new Response("<!doctype html><html><body>app</body></html>", {
          headers: { "content-type": "text/html" },
        }),
    );
    vi.stubGlobal("fetch", fetchAsset);
    const requests: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async (url) => {
        requests.push(url);
        return { url };
      },
    });

    await expect(assets.model("rock.png")).resolves.toEqual({ url: "/assets/rock.png" });
    expect(fetchAsset).toHaveBeenCalledWith("/assets/assets.manifest.json");
    expect(requests).toEqual(["/assets/rock.png"]);
  });

  it("should throw when the manifest is present but the path is absent", async () => {
    // The manifest lists another file: an empty one is the asset-free fallback, not authority.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "tree.png": { output: "tree.a1b2c3.png", kind: "texture", bytes: 1024, passes: [] },
          },
        }),
      ),
    );
    const assets = createAssetLoader({ basePath: "/assets", model: async () => ({}) });

    await expect(assets.model("rock.png")).rejects.toThrow(/rock\.png/u);
  });

  it("should fail the load when a manifest entry points at a missing output", async () => {
    // The negative control for manifest trust: a corrupted `output` value must surface as a
    // broken load naming the compiled file, never silently fall through to the raw path.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": { output: "rock.deadbeef.png", kind: "texture", bytes: 1, passes: [] },
          },
        }),
      ),
    );
    const requested: string[] = [];
    const assets = createAssetLoader({
      basePath: "/assets",
      texture: async (url) => {
        requested.push(url);
        throw new Error(`404: ${url}`);
      },
    });

    await expect(assets.texture("rock.png")).rejects.toThrow(/rock\.deadbeef\.png/u);
    expect(requested).toEqual(["/assets/rock.deadbeef.png"]);
  });

  it("should throw when the manifest version is unknown", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => manifestResponse({ version: 2, entries: {} })),
    );
    const assets = createAssetLoader({ basePath: "/assets", model: async () => ({}) });

    await expect(assets.model("rock.png")).rejects.toThrow(/version/u);
  });

  it("should throw when the manifest body does not parse", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => manifestResponse("{not json")),
    );
    const assets = createAssetLoader({ basePath: "/assets", model: async () => ({}) });

    await expect(assets.model("rock.png")).rejects.toThrow(/manifest/u);
  });

  it("should throw when the manifest response is an error other than 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => manifestResponse("boom", 500)),
    );
    const assets = createAssetLoader({ basePath: "/assets", model: async () => ({}) });

    await expect(assets.model("rock.png")).rejects.toThrow(/500/u);
  });

  it("should memoise the manifest fetch across kinds and repeats", async () => {
    const fetchAsset = vi.fn(async () =>
      manifestResponse({
        version: 1,
        entries: {
          "a.png": { output: "a.111111.png" },
          "b.glb": { output: "b.222222.glb" },
          "c.ogg": { output: "c.333333.ogg" },
        },
      }),
    );
    vi.stubGlobal("fetch", fetchAsset);
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async () => ({}),
      texture: async () => new Texture(),
      audio: async () => ({ length: 0 }) as unknown as AudioBuffer,
    });

    await Promise.all([
      assets.texture("a.png"),
      assets.model("b.glb"),
      assets.audio("c.ogg"),
      assets.texture("a.png"),
    ]);

    expect(fetchAsset).toHaveBeenCalledTimes(1);
  });
});

describe("IAssetLoader compressed textures", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function manifestResponse(body: string | unknown, status = 200): Response {
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  }

  /** A WebGL-shaped renderer stub whose extension surface reports exactly `supported`. */
  function webglRenderer(supported: Record<string, boolean>): object {
    return { extensions: { has: (name: string) => supported[name] ?? false } };
  }

  const S3TC = { WEBGL_compressed_texture_s3tc: true };
  const ETC2 = { WEBGL_compressed_texture_etc: true };

  // Actual encoder/emitter capture at e49bb087f, shared with native-ktx2.spec.ts:
  // separate UNORM/sRGB 8x8 RGBA [240,20,40,128] UASTC cooks, all four mip levels.
  const rawAstcFixtures = [
    {
      vkFormat: 157,
      base64:
        "q0tUWCAyMLsNChoKnQAAAAEAAAAIAAAACAAAAAAAAAAAAAAAAQAAAAQAAAAAAAAAsAAAACwAAADcAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAwAQAAAAAAAEAAAAAAAAAAQAAAAAAAAAAgAQAAAAAAABAAAAAAAAAAEAAAAAAAAAAQAQAAAAAAABAAAAAAAAAAEAAAAAAAAAAAAQAAAAAAABAAAAAAAAAAEAAAAAAAAAAsAAAAAAAAAAIAKACiAQEAAwMAABAAAAAAAAAAAAB/AAAAAAAAAAAA/////xsAAABLVFh3cml0ZXIAS1RYLVBhcnNlIHYxLjEuMAAAAAAAAPz9////////8PAUFCgogID8/f////////DwFBQoKICA/P3////////w8BQUKCiAgPz9////////8PAUFCgogID8/f////////DwFBQoKICA/P3////////w8BQUKCiAgPz9////////8PAUFCgogIA=",
    },
    {
      vkFormat: 158,
      base64:
        "q0tUWCAyMLsNChoKngAAAAEAAAAIAAAACAAAAAAAAAAAAAAAAQAAAAQAAAAAAAAAsAAAACwAAADcAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAwAQAAAAAAAEAAAAAAAAAAQAAAAAAAAAAgAQAAAAAAABAAAAAAAAAAEAAAAAAAAAAQAQAAAAAAABAAAAAAAAAAEAAAAAAAAAAAAQAAAAAAABAAAAAAAAAAEAAAAAAAAAAsAAAAAAAAAAIAKACiAQIAAwMAABAAAAAAAAAAAAB/AAAAAAAAAAAA/////xsAAABLVFh3cml0ZXIAS1RYLVBhcnNlIHYxLjEuMAAAAAAAAPz9////////8PAUFCgogID8/f////////DwFBQoKICA/P3////////w8BQUKCiAgPz9////////8PAUFCgogID8/f////////DwFBQoKICA/P3////////w8BQUKCiAgPz9////////8PAUFCgogIA=",
    },
  ];
  it.each(rawAstcFixtures)(
    "EXT_texture_astc raw vkFormat $vkFormat parses without transcoder init",
    async ({ vkFormat, base64 }) => {
      const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
      expect(new DataView(bytes.buffer).getUint32(12, true)).toBe(vkFormat);
      const loader = new KTX2Loader();
      loader.detectSupport({
        isWebGPURenderer: true,
        hasFeature: (name: string) => name === "texture-compression-astc",
      } as unknown as Parameters<KTX2Loader["detectSupport"]>[0]);
      const init = vi.spyOn(loader, "init").mockImplementation(() => {
        throw new Error("unexpected transcoder init");
      });
      const texture = await new Promise<CompressedTexture>((resolve, reject) =>
        loader.parse(bytes.buffer, resolve, reject),
      );
      expect(texture.format).toBe(RGBA_ASTC_4x4_Format);
      expect(texture.image).toMatchObject({ width: 8, height: 8 });
      expect(texture.mipmaps.map((mip) => [mip.width, mip.height, mip.data.byteLength])).toEqual([
        [8, 8, 64],
        [4, 4, 16],
        [2, 2, 16],
        [1, 1, 16],
      ]);
      for (const mip of texture.mipmaps) {
        expect(Buffer.from(mip.data).toString("hex")).toBe(
          "fcfdfffffffffffff0f0141428288080".repeat(mip.data.byteLength / 16),
        );
      }
      expect(init).not.toHaveBeenCalled();
      texture.dispose();
      loader.dispose();
    },
  );

  it.each(
    rawAstcFixtures.flatMap((fixture) =>
      [false, true].flatMap((webgpu) =>
        ["bc", "etc2", "astc"].map((format) => ({ ...fixture, webgpu, format })),
      ),
    ),
  )(
    "standalone raw ASTC vk$vkFormat requires ASTC support ($webgpu/$format)",
    async ({ base64, webgpu, format }) => {
      const bytes = Uint8Array.from(Buffer.from(base64, "base64"));
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          manifestResponse({ version: 1, entries: { "raw.png": { output: "raw.ktx2" } } }),
        ),
      );
      const renderer = webgpu
        ? {
            isWebGPURenderer: true,
            hasFeature: (name: string) => name === `texture-compression-${format}`,
          }
        : {
            extensions: {
              has: (name: string) =>
                name ===
                {
                  bc: "WEBGL_compressed_texture_s3tc",
                  etc2: "WEBGL_compressed_texture_etc",
                  astc: "WEBGL_compressed_texture_astc",
                }[format],
              get: () => ({ getSupportedProfiles: () => ["ldr"] }),
            },
          };
      const disposed = vi.fn();
      let parsed: CompressedTexture | undefined;
      vi.spyOn(KTX2Loader.prototype, "load").mockImplementation(function (
        this: KTX2Loader,
        _url,
        onLoad,
        _onProgress,
        onError,
      ) {
        this.parse(
          bytes.buffer,
          (texture: CompressedTexture) => {
            parsed = texture;
            texture.addEventListener("dispose", disposed);
            onLoad?.(texture);
          },
          onError,
        );
        return undefined;
      });
      const init = vi.spyOn(KTX2Loader.prototype, "init").mockImplementation(() => {
        throw new Error("unexpected transcoder init");
      });
      const detect = vi.spyOn(KTX2Loader.prototype, "detectSupport");
      // This arm mocks `load`: opt out of streaming so the loader contract under test is the one
      // reached. The streamed path is covered by its own real-parser tests below this block.
      const assets = createAssetLoader({ basePath: "/assets", renderer, streamTextures: false });
      await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();
      const request = assets.texture("raw.png");
      if (format === "astc") {
        const texture = await request;
        expect(texture).toBe(parsed);
        expect(parsed?.mipmaps.map((mip) => [mip.width, mip.height, mip.data.byteLength])).toEqual([
          [8, 8, 64],
          [4, 4, 16],
          [2, 2, 16],
          [1, 1, 16],
        ]);
        expect(disposed).not.toHaveBeenCalled();
        assets.release("texture", "raw.png");
      } else {
        await expect(request).rejects.toThrow(/TN_ASSETS_ASTC_UNSUPPORTED:.*raw\.ktx2/u);
        expect(disposed).toHaveBeenCalledOnce();
      }
      expect(parsed?.format).toBe(RGBA_ASTC_4x4_Format);
      expect(init).not.toHaveBeenCalled();
      expect(detect).toHaveBeenCalledOnce();
    },
  );

  it("keeps BC-format decoded KTX2 results admissible without ASTC support", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({ version: 1, entries: { "basis.png": { output: "basis.ktx2" } } }),
      ),
    );
    const texture = new CompressedTexture(
      [{ width: 4, height: 4, data: new Uint8Array(8) }],
      4,
      4,
      RGBA_S3TC_DXT1_Format,
    );
    const disposed = vi.fn();
    texture.addEventListener("dispose", disposed);
    vi.spyOn(KTX2Loader.prototype, "load").mockImplementation((_url, onLoad) => {
      onLoad?.(texture);
      return undefined;
    });
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: webglRenderer(S3TC),
      // Mocked `load`: the whole-file branch, which is what this asserts.
      streamTextures: false,
    });
    await expect(assets.texture("basis.png")).resolves.toBe(texture);
    expect(disposed).not.toHaveBeenCalled();
    assets.release("texture", "basis.png");
    expect(disposed).toHaveBeenCalledOnce();
  });

  /**
   * A host serving one compiled `.ktx2`: the whole file with `200` (a static server that ignores
   * `Range`), or byte slices with `206` and a `content-range` when it honours it. Records the
   * `range` header of every read of that file.
   */
  function ktx2Host(
    bytes: Uint8Array,
    options: { readonly ranges?: boolean; readonly output?: string } = {},
  ) {
    const ranges: (string | null)[] = [];
    const output = options.output ?? "rock.a1b2c3d4.ktx2";
    const read = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      if (String(input).endsWith("assets.manifest.json"))
        return manifestResponse({ version: 1, entries: { "rock.png": { output } } });
      const range = new Headers(init?.headers).get("range");
      ranges.push(range);
      const bounds = /^bytes=(\d+)-(\d+)$/u.exec(range ?? "");
      if (options.ranges !== true || bounds === null) return new Response(bytes.slice());
      const start = Number(bounds[1]);
      const end = Math.min(Number(bounds[2]), bytes.byteLength - 1);
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: { "content-range": `bytes ${start}-${end}/${bytes.byteLength}` },
      });
    };
    return { ranges, read };
  }

  /** The retained stream a standalone texture kept, or a failure naming the missing label. */
  async function streamOf(texture: Texture): Promise<IKtx2Stream> {
    const streamed = streamedTextureOf(texture);
    if (streamed === undefined)
      throw new Error("the texture kept no stream: it did not resolve on a mip tail");
    return streamed.stream;
  }

  // PRD-963 Phase 1: a standalone `texture()` `.ktx2` resolves on the mip tail the first `Range`
  // read brings, not on the whole file, and the retained stream is where its finer levels come from.
  it("resolves a standalone .ktx2 on its resident mip tail and keeps the stream", async () => {
    const bytes = wholeKtx2(2048, 12, 0);
    const host = ktx2Host(bytes, { ranges: true });
    vi.stubGlobal("fetch", host.read);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();

    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const stream = await streamOf(texture);
    const resident = stream.residentLevels;
    // The tail is resident: fewer levels than the file holds, based on the finest one that arrived.
    expect(stream.ranged).toBe(true);
    expect(resident).toBeLessThan(12);
    expect(texture.mipmaps).toHaveLength(resident);
    expect(texture.image.width).toBe(2048 >> (12 - resident));
    expect(texture.image.width).toBeLessThan(2048);
    expect(streamedTextureOf(texture)?.levelCount).toBe(12);
    expect(streamedTextureOf(texture)?.url).toBe("/assets/rock.a1b2c3d4.ktx2");
    // One read ever touched byte 0; the finer levels come from the same stream, re-reading nothing.
    expect(host.ranges.filter((range) => range?.startsWith("bytes=0-"))).toHaveLength(1);
    expect(await stream.want(12)).toBeInstanceOf(Uint8Array);
    expect(stream.residentLevels).toBe(12);
    expect(host.ranges.filter((range) => range?.startsWith("bytes=0-"))).toHaveLength(1);
    expect(host.ranges).toHaveLength(2);
    // A configured copy is its own texture to the GPU, so the camera pass has to reach it too.
    const copy = await assets.texture("rock.png", { repeat: 3, wrap: RepeatWrapping });
    expect(copy).not.toBe(texture);
    expect(streamedTextureOf(copy)).toBe(streamedTextureOf(texture));
    expect(copy.repeat.x).toBe(3);
    expect(copy.wrapS).toBe(RepeatWrapping);
    assets.dispose();
  });

  it("refines visible standalone mips after reveal with the submitted camera", async () => {
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const initialWidth = texture.image.width;
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    const scene = new Group();
    scene.add(mesh);
    mesh.position.set(100, 0, -2);
    // A second mesh on the same material: one scan reads that material's slots once.
    const slot = vi.fn(() => null);
    Object.defineProperty(mesh.material, "clearcoatNormalMap", { get: slot });
    scene.add(mesh.clone());
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    scene.updateMatrixWorld(true);
    await assets.startBackgroundFill();
    assets.updateTextureMips?.(scene, camera, 2048);
    expect(slot).toHaveBeenCalledTimes(1);
    expect(host.ranges).toHaveLength(1);

    clock = 101;
    mesh.position.x = 0;
    scene.updateMatrixWorld(true);
    assets.updateTextureMips?.(scene, camera, 2048);
    await vi.waitFor(() => expect(texture.image.width).toBe(initialWidth * 2));
    expect(host.ranges).toHaveLength(2);
    expect(host.ranges[1]).not.toMatch(/^bytes=0-/u);
    assets.dispose();
  });

  it("projects a mesh once for a mip scan, however many streamed textures it has", async () => {
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const map = (await assets.texture("rock.png")) as CompressedTexture;
    const width = map.image.width;
    const bumpMap = await assets.texture("rock.png", { repeat: 3, wrap: RepeatWrapping });
    const mesh = new Mesh(new BoxGeometry(), new MeshStandardMaterial({ bumpMap, map }));
    mesh.position.z = -2;
    mesh.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    const projected = vi.spyOn(Sphere.prototype, "applyMatrix4");
    assets.updateTextureMips?.(mesh, camera, 2048);
    const projections = projected.mock.calls.length;
    projected.mockRestore();
    expect(projections).toBe(1);
    await vi.waitFor(() => expect(map.image.width).toBeGreaterThan(width));
    assets.dispose();
  });

  it("sizes a streamed texture by where an instanced mesh's instances are", async () => {
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    const clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const width = texture.image.width;
    // The field's node sits behind the camera; its two instances stand right in front of it.
    const field = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }), 2);
    field.position.z = 100;
    field.setMatrixAt(0, new Matrix4().makeTranslation(-1, 0, -102));
    field.setMatrixAt(1, new Matrix4().makeTranslation(1, 0, -102));
    field.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    assets.updateTextureMips?.(field, camera, 2048);
    await vi.waitFor(() => expect(texture.image.width).toBeGreaterThan(width));
    assets.dispose();
  });

  it.each([
    ["a replaced matrix attribute at the same version and count", true, false],
    ["a replaced matrix attribute and authored sphere", true, true],
    ["a replaced authored sphere alone", false, true],
  ])("sizes a streamed texture again after %s", async (_name, replaceMatrix, authored) => {
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const width = texture.image.width;
    const field = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }), 1);
    field.setMatrixAt(0, new Matrix4().makeTranslation(0, 0, replaceMatrix ? 100 : -2));
    if (authored) field.boundingSphere = new Sphere(new Vector3(0, 0, 100), 1);
    field.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    assets.updateTextureMips?.(field, camera, 2048);
    expect(texture.image.width).toBe(width);
    const moved = new InstancedBufferAttribute(new Float32Array(16), 16);
    new Matrix4().makeTranslation(0, 0, -2).toArray(moved.array);
    moved.version = field.instanceMatrix.version;
    if (replaceMatrix) field.instanceMatrix = moved;
    if (authored) field.boundingSphere = new Sphere(new Vector3(0, 0, -2), 1);
    clock += 1000;
    assets.updateTextureMips?.(field, camera, 2048);
    await vi.waitFor(() => expect(texture.image.width).toBeGreaterThan(width));
    assets.dispose();
  });

  it("refines what the spawn camera sees behind the cover once the scene has entered", async () => {
    // A scrolling ocean normal map on its 64 px tail kept auto exposure from settling, so Midway
    // waited out the 3 s startup image timeout on every launch.
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const initialWidth = texture.image.width;
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    mesh.updateMatrixWorld(true);
    // Still loading: the network belongs to the scene's own requests.
    assets.updateTextureMips?.(mesh, camera, 2048);
    expect(host.ranges).toHaveLength(1);
    assets.openTextureResidency?.();
    clock = 101;
    assets.updateTextureMips?.(mesh, camera, 2048);
    await vi.waitFor(() => expect(texture.image.width).toBe(initialWidth * 2));
    expect(host.ranges[1]).not.toMatch(/^bytes=0-/u);
    assets.dispose();
  });

  it("releases a standalone texture's stream once every level is on the GPU", async () => {
    const host = ktx2Host(wholeKtx2(512, 10, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    expect(streamedTextureOf(texture)).toBeDefined();
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.z = -2;
    mesh.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    for (const size of [128, 256, 512]) {
      clock += 101;
      assets.updateTextureMips?.(mesh, camera, 8192);
      await vi.waitFor(() => expect(texture.image.width).toBe(size));
    }
    // The stream's body is now the whole file: a second copy for the session if it stayed.
    await vi.waitFor(() => expect(streamedTextureOf(texture)).toBeUndefined());
    assets.dispose();
  });

  it("keeps the current mip when the next level's staging reservation exceeds 50 MB", async () => {
    const host = ktx2Host(wholeKtx2(4096, 13, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.z = -2;
    mesh.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    const scan = () => {
      clock += 101;
      assets.updateTextureMips?.(mesh, camera, 8192);
    };
    for (const size of [256, 512, 1024, 2048]) {
      scan();
      await vi.waitFor(() => expect(texture.image.width).toBe(size));
    }
    const reads = host.ranges.length;
    scan();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.ranges).toHaveLength(reads);
    expect(texture.image.width).toBe(2048);
    assets.dispose();
  });

  it("demotes the least recently visible texture before promoting another within the pool", async () => {
    const file = wholeKtx2(2048, 12, 0);
    const rock = ktx2Host(file, { ranges: true });
    const stone = ktx2Host(file, { ranges: true });
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("assets.manifest.json"))
        return manifestResponse({
          version: 1,
          entries: { "rock.png": { output: "rock.ktx2" }, "stone.png": { output: "stone.ktx2" } },
        });
      return (url.endsWith("/stone.ktx2") ? stone : rock).read(input, init);
    });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
      texturePoolBytes: 120_000,
    });
    const a = (await assets.texture("rock.png")) as CompressedTexture;
    const b = (await assets.texture("stone.png")) as CompressedTexture;
    const width = a.image.width;
    expect(b.image.width).toBe(width);
    const scene = new Group();
    const meshes = [a, b].map((map) => new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map })));
    scene.add(...meshes);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    const show = (visible: number) => {
      clock += 101;
      meshes.forEach((mesh, i) => mesh.position.set(i === visible ? 0 : 100, 0, -2));
      scene.updateMatrixWorld(true);
      assets.updateTextureMips?.(scene, camera, 2048);
    };
    show(0);
    await vi.waitFor(() => expect(a.image.width).toBe(width * 2));
    show(1);
    await vi.waitFor(() => expect(b.image.width).toBe(width * 2));
    expect(a.image.width).toBe(width);
    show(0);
    await vi.waitFor(() => expect(a.image.width).toBe(width * 2));
    expect(b.image.width).toBe(width);
    expect(rock.ranges).toHaveLength(2); // demotion keeps the downloaded bytes available
    assets.dispose();
  });

  /** Every live mip's compressed blocks, summed from the textures themselves: the pool's oracle. */
  const liveBlockBytes = (textures: readonly CompressedTexture[]): number =>
    textures.reduce(
      (sum, texture) =>
        sum +
        texture.mipmaps.reduce(
          (bytes, mip) => bytes + Math.ceil(mip.width / 4) * Math.ceil(mip.height / 4) * 16,
          0,
        ),
      0,
    );
  /** Ranged hosts for named `.ktx2` outputs behind one manifest, and every read each one saw. */
  function ktx2Hosts(
    names: readonly string[],
    side: number,
    levels: number,
    intercept?: (name: string, range: string | null) => Promise<Response | undefined> | undefined,
    aliases: Readonly<Record<string, string>> = {},
  ) {
    const file = wholeKtx2(side, levels, 0);
    const hosts = new Map(names.map((name) => [name, ktx2Host(file, { ranges: true })]));
    const entries = {
      ...Object.fromEntries(names.map((name) => [`${name}.png`, { output: `${name}.ktx2` }])),
      ...Object.fromEntries(
        Object.entries(aliases).map(([path, name]) => [path, { output: `${name}.ktx2` }]),
      ),
    };
    const read = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url.endsWith("assets.manifest.json")) return manifestResponse({ version: 1, entries });
      const name = /\/([^/]+)\.ktx2$/u.exec(url)?.[1] ?? "";
      const host = hosts.get(name);
      if (host === undefined) return new Response(null, { status: 404 });
      const intercepted = await intercept?.(name, new Headers(init?.headers).get("range"));
      if (intercepted !== undefined) {
        host.ranges.push(new Headers(init?.headers).get("range"));
        return intercepted;
      }
      return host.read(input, init);
    };
    const fine = (name: string) =>
      (hosts.get(name)?.ranges ?? []).filter((range) => !range?.startsWith("bytes=0-")).length;
    const opens = (name: string) =>
      (hosts.get(name)?.ranges ?? []).filter((range) => range?.startsWith("bytes=0-")).length;
    return { fine, opens, read };
  }
  const bcRenderer = {
    hasFeature: (name: string) => name === "texture-compression-bc",
    isWebGPURenderer: true,
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

  // PRD-975 AC-1: a failed upgrade leaves its usable mips bound, so they stay charged to the pool.
  it.each(["503", "decoder"] as const)(
    "keeps a failed upgrade's live mips charged to the pool (%s)",
    async (failure) => {
      let failNext = false;
      const hosts = ktx2Hosts(["a", "b", "c"], 2048, 12, (name, range) =>
        failure === "503" && name === "a" && range !== null && !range.startsWith("bytes=0-")
          ? Promise.resolve(new Response(null, { status: 503 }))
          : undefined,
      );
      vi.stubGlobal("fetch", hosts.read);
      if (failure === "decoder") {
        const parse = KTX2Loader.prototype.parse;
        vi.spyOn(KTX2Loader.prototype, "parse").mockImplementation(function (
          this: KTX2Loader,
          buffer,
          onLoad,
          onError,
        ) {
          if (!failNext) return parse.call(this, buffer, onLoad, onError);
          failNext = false;
          onError?.(new Error("decoder refused the level"));
          return Promise.resolve(undefined as never);
        });
      }
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const failures = () =>
        warn.mock.calls.filter(([line]) => String(line).startsWith("TN_ASSETS_STREAM_FAILED"));
      let clock = 0;
      vi.spyOn(performance, "now").mockImplementation(() => clock);
      const pool = 120_000;
      const assets = createAssetLoader({
        basePath: "/assets",
        cache: false,
        renderer: bcRenderer,
        texturePoolBytes: pool,
      });
      const scene = new Group();
      const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
      camera.updateMatrixWorld();
      const meshes = new Map<CompressedTexture, Mesh>();
      const add = async (name: string) => {
        const map = (await assets.texture(`${name}.png`)) as CompressedTexture;
        const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map }));
        meshes.set(map, mesh);
        scene.add(mesh);
        return map;
      };
      const show = (visible: CompressedTexture) => {
        clock += 101;
        for (const [map, mesh] of meshes) mesh.position.set(map === visible ? 0 : 100, 0, -2);
        scene.updateMatrixWorld(true);
        assets.updateTextureMips?.(scene, camera, 2048);
      };
      const a = await add("a");
      const b = await add("b");
      const tail = a.image.width;
      expect(tail).toBe(128);
      await assets.startBackgroundFill();
      failNext = true;
      show(a);
      await vi.waitFor(() => expect(failures()).toHaveLength(1));
      expect(a.image.width).toBe(tail); // the fallback still draws
      const c = await add("c");
      show(b);
      await settle();
      // A, B and C's tails plus B's next level do not fit: B waits instead of overrunning the pool.
      expect(b.image.width).toBe(tail);
      expect(hosts.fine("b")).toBe(0);
      expect(liveBlockBytes([a, b, c])).toBeLessThanOrEqual(pool);
      // Repeated scans never retry the failed level.
      for (let scan = 0; scan < 5; scan += 1) {
        show(a);
        await settle();
      }
      expect(hosts.fine("a")).toBe(1);
      expect(failures()).toHaveLength(1);
      // Releasing A frees its tail, and B's next level now fits.
      assets.release("texture", "a.png");
      scene.remove(meshes.get(a) as Mesh);
      meshes.delete(a);
      show(b);
      await vi.waitFor(() => expect(b.image.width).toBe(tail * 2));
      expect(liveBlockBytes([b, c])).toBeLessThanOrEqual(pool);
      assets.dispose();
    },
  );

  it("never retries a failed level and lets queued background fill run at once", async () => {
    vi.stubGlobal("caches", new FakeCacheStorage());
    vi.stubGlobal("navigator", {
      connection: { saveData: false },
      storage: { persist: async () => true },
    });
    const bytes = wholeKtx2(256, 9, 0);
    const host = ktx2Host(bytes, { ranges: true });
    let failFine: (() => void) | undefined;
    let bgStarts = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("assets.manifest.json"))
        return manifestResponse({
          version: 1,
          entries: {
            "bg.bin": { bytes: 4, kind: "texture", output: "bg.11223344.bin" },
            "rock.png": { bytes: bytes.byteLength, kind: "texture", output: "rock.a1b2c3d4.ktx2" },
          },
        });
      if (url.includes("bg.11223344.bin")) {
        bgStarts += 1;
        return new Response(new Uint8Array(4));
      }
      const range =
        init?.headers !== undefined
          ? new Headers(init.headers).get("range")
          : input instanceof Request
            ? input.headers.get("range")
            : null;
      if (range !== null && !range.startsWith("bytes=0-")) {
        host.ranges.push(range);
        await new Promise<void>((resolve) => {
          failFine = resolve;
        });
        return new Response(null, { status: 503 });
      }
      return host.read(input, init);
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({ basePath: "/assets", renderer: bcRenderer });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    mesh.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    assets.openTextureResidency?.();
    clock = 101;
    assets.updateTextureMips?.(mesh, camera, 2048);
    await vi.waitFor(() => expect(failFine).toBeDefined());
    const fill = assets.startBackgroundFill();
    await settle();
    expect(bgStarts).toBe(0); // held behind the visible upgrade
    failFine?.();
    // Well inside the 250 ms hold timer: the failure itself releases the queued fill.
    await vi.waitFor(() => expect(bgStarts).toBe(1), { timeout: 100 });
    await fill;
    const reads = host.ranges.length;
    for (let scan = 0; scan < 5; scan += 1) {
      clock += 101;
      assets.updateTextureMips?.(mesh, camera, 2048);
      await settle();
    }
    expect(host.ranges).toHaveLength(reads);
    expect(texture.image.width).toBe(128);
    assets.dispose();
  });

  // PRD-975 AC-2: a Range prefix lives while an owner holds it and is retired at the last release.
  it("shares one prefix between owners until the final release, then opens a fresh one", async () => {
    const file = wholeKtx2(2048, 12, 0);
    const host = ktx2Host(file, { ranges: true });
    const uri = "/assets/rock.ktx2";
    type HostedLoader = GLTFLoader & {
      imageSource?: (url: string) => Promise<Uint8Array | undefined>;
    };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === uri) return host.read(input, init);
      if (url.endsWith(".glb")) return new Response('{"asset":{"version":"2.0"}}');
      return manifestResponse({
        version: 1,
        entries: {
          "rock.png": { output: "rock.ktx2" },
          "alias.png": { output: "rock.ktx2" },
          "ship.glb": {
            kind: "model",
            output: "ship.glb",
            sharedImages: [{ codec: "uastc", output: "rock.ktx2" }],
          },
        },
      });
    });
    const prototype = GLTFLoader.prototype;
    Object.defineProperty(prototype, "imageSource", { configurable: true, writable: true });
    vi.spyOn(prototype, "parse").mockImplementation(function (
      this: HostedLoader,
      _bytes: ArrayBuffer,
      _path: string,
      onLoad: (result: unknown) => void,
      onError?: (reason: unknown) => void,
    ) {
      void Promise.resolve(this.imageSource?.(uri)).then(
        () => onLoad({ nativeImageUris: [uri], scene: new Group() }),
        onError,
      );
      return this;
    } as never);
    const opens = () => host.ranges.filter((range) => range?.startsWith("bytes=0-")).length;
    const assets = createAssetLoader({
      backgroundFill: false,
      basePath: "/assets",
      cache: false,
      renderer: bcRenderer,
    });
    try {
      // Two logical paths, one file: one prefix until both are released.
      const first = await assets.texture("rock.png");
      await assets.texture("alias.png");
      expect(opens()).toBe(1);
      assets.release("texture", "rock.png");
      await assets.texture("rock.png");
      expect(opens()).toBe(1);
      assets.release("texture", "rock.png");
      assets.release("texture", "alias.png");
      expect(streamedTextureOf(first)).toBeUndefined(); // nothing reachable keeps the old prefix
      await assets.texture("rock.png");
      expect(opens()).toBe(2);

      // A configured copy is an owner of its own while the game holds it.
      const copy = await assets.texture("rock.png", { repeat: 2 });
      assets.release("texture", "rock.png");
      await assets.texture("alias.png");
      expect(opens()).toBe(2);
      copy.dispose();
      assets.release("texture", "alias.png");
      await assets.texture("rock.png");
      expect(opens()).toBe(3);

      // A model sharing the image keeps the prefix after the texture's release.
      await assets.model("ship.glb");
      assets.release("texture", "rock.png");
      await assets.texture("rock.png");
      expect(opens()).toBe(3);
      assets.release("model", "ship.glb");
      assets.release("texture", "rock.png");
      await assets.texture("rock.png");
      expect(opens()).toBe(4);

      // Released before it settled: the late texture is disposed and its prefix retired.
      assets.release("texture", "rock.png");
      const early = assets.texture("alias.png");
      assets.release("texture", "alias.png");
      const late = await early;
      expect(streamedTextureOf(late)).toBeUndefined();
      await assets.texture("rock.png");
      expect(opens()).toBe(6);

      // Clear retires every prefix.
      assets.clear();
      await assets.texture("rock.png");
      expect(opens()).toBe(7);
    } finally {
      Reflect.deleteProperty(prototype, "imageSource");
      assets.dispose();
    }
  });

  it("reports the shared Range streams and their bytes, and drops a released one", async () => {
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", host.read);
    const lines: Array<{ streams?: number; streamBytes?: number }> = [];
    vi.spyOn(console, "info").mockImplementation((line: unknown) => {
      if (String(line).startsWith("TN_STREAMING_POOL "))
        lines.push(JSON.parse(String(line).slice("TN_STREAMING_POOL ".length)));
    });
    const assets = createAssetLoader({ basePath: "/assets", cache: false, renderer: bcRenderer });
    const texture = await assets.texture("rock.png");
    const bytes = (await streamOf(texture)).bytesRead;
    expect(bytes).toBeGreaterThan(0);
    await vi.waitFor(() => expect(lines.at(-1)).toMatchObject({ streams: 1, streamBytes: bytes }), {
      timeout: 4000,
    });
    assets.release("texture", "rock.png");
    await vi.waitFor(() => expect(lines.at(-1)).toMatchObject({ streams: 0, streamBytes: 0 }), {
      timeout: 4000,
    });
    assets.dispose();
  });

  it("keeps a replacement load's texture and stream from a late old read or rejection", async () => {
    const pending: { range: string | null; resolve: (fail: boolean) => void }[] = [];
    let defer = true;
    const hosts = ktx2Hosts(
      ["rock"],
      2048,
      12,
      (_name, range) =>
        defer
          ? new Promise<Response | undefined>((resolve) => {
              pending.push({
                range,
                resolve: (fail) => resolve(fail ? new Response(null, { status: 503 }) : undefined),
              });
            })
          : undefined,
      { "alias.png": "rock" },
    );
    vi.stubGlobal("fetch", hosts.read);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({ basePath: "/assets", cache: false, renderer: bcRenderer });
    // An open rejected after its owner left must not evict the replacement's stream.
    const stale = assets.texture("rock.png");
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    assets.release("texture", "rock.png");
    const replacement = assets.texture("rock.png");
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    pending[1]?.resolve(false);
    const texture = (await replacement) as CompressedTexture;
    pending[0]?.resolve(true);
    await expect(stale).rejects.toThrow(/TN_ASSETS_UNRESOLVED/u);
    expect(streamedTextureOf(texture)).toBeDefined();
    expect(hosts.opens("rock")).toBe(2);
    defer = false;
    await assets.texture("alias.png"); // joins the replacement's prefix: it was not evicted
    expect(hosts.opens("rock")).toBe(2);
    assets.release("texture", "alias.png");
    defer = true;

    // A finer read of a released texture lands after its replacement: it changes nothing there.
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    mesh.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    clock += 101;
    assets.updateTextureMips?.(mesh, camera, 2048);
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    const tail = texture.image.width;
    assets.release("texture", "rock.png");
    defer = false;
    const next = (await assets.texture("rock.png")) as CompressedTexture;
    expect(hosts.opens("rock")).toBe(3);
    pending[2]?.resolve(false);
    await settle();
    expect(next.image.width).toBe(tail);
    expect(streamedTextureOf(next)).toBeDefined();
    await assets.texture("alias.png");
    expect(hosts.opens("rock")).toBe(3);
    assets.dispose();
  });

  it("holds background fill downloads while visible streamed textures are promoting mips", async () => {
    vi.stubGlobal("caches", new FakeCacheStorage());
    vi.stubGlobal("navigator", {
      connection: { saveData: false },
      storage: { persist: async () => true },
    });
    const bytes = wholeKtx2(256, 9, 0);
    const host = ktx2Host(bytes, { ranges: true });
    let releaseFineMip: (() => void) | undefined;
    let fineStarted = false;
    let bgStarts = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("assets.manifest.json"))
        return manifestResponse({
          version: 1,
          entries: {
            "bg.bin": { bytes: 4, kind: "texture", output: "bg.11223344.bin" },
            "rock.png": { bytes: bytes.byteLength, kind: "texture", output: "rock.a1b2c3d4.ktx2" },
          },
        });
      if (url.includes("bg.11223344.bin")) {
        bgStarts += 1;
        return new Response(new Uint8Array(4));
      }
      const range =
        init?.headers !== undefined
          ? new Headers(init.headers).get("range")
          : input instanceof Request
            ? input.headers.get("range")
            : null;
      if (range !== null && !range.startsWith("bytes=0-")) {
        fineStarted = true;
        await new Promise<void>((resolve) => {
          releaseFineMip = resolve;
        });
      }
      return host.read(input, init);
    });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    expect(texture.image.width).toBe(128);
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    mesh.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();

    assets.openTextureResidency?.();
    clock = 101;
    assets.updateTextureMips?.(mesh, camera, 2048);
    await vi.waitFor(() => expect(fineStarted).toBe(true));

    const fill = assets.startBackgroundFill();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(bgStarts).toBe(0);

    releaseFineMip?.();
    await vi.waitFor(() => expect(texture.image.width).toBe(256));
    await fill;
    expect(bgStarts).toBe(1);
    assets.dispose();
  });

  it("prioritizes smaller next-mip reads ahead of larger textures when mip deficit ties", async () => {
    const file = wholeKtx2(1024, 11, 0);
    const big = ktx2Host(file, { ranges: true });
    const small = ktx2Host(file, { ranges: true });
    const order: string[] = [];
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("assets.manifest.json"))
        return manifestResponse({
          version: 1,
          entries: { "big.png": { output: "big.ktx2" }, "small.png": { output: "small.ktx2" } },
        });
      const range = new Headers(init?.headers).get("range") ?? "";
      if (!range.startsWith("bytes=0-") && url.endsWith(".ktx2")) order.push(url);
      return (url.endsWith("/small.ktx2") ? small : big).read(input, init);
    });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    const bigTex = (await assets.texture("big.png")) as CompressedTexture;
    const smallTex = (await assets.texture("small.png")) as CompressedTexture;
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();

    // Advance `bigTex` from 128 px to 256 px (resident = 9), so its next mip is 512 px (64 KB)
    // while `smallTex` stays at 128 px (resident = 8) with next mip 256 px (16 KB).
    const bigMesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: bigTex }));
    const smallMesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: smallTex }));
    const scene = new Group().add(bigMesh, smallMesh);
    bigMesh.position.set(0, 0, -2);
    smallMesh.position.set(100, 0, -3);
    scene.updateMatrixWorld(true);
    assets.openTextureResidency?.();
    clock = 101;
    assets.updateTextureMips?.(scene, camera, 256);
    await vi.waitFor(() => expect(bigTex.image.width).toBe(256));
    order.length = 0;

    // Both visible at height 256: `bigMesh` at z = -2 wants 512 px (target 10, deficit 1);
    // `smallMesh` at z = -3 wants 256 px (target 9, deficit 1). `small` must promote first.
    bigMesh.position.set(0, 0, -2);
    smallMesh.position.set(0, 0, -3);
    scene.updateMatrixWorld(true);
    clock = 202;
    assets.updateTextureMips?.(scene, camera, 256);
    await vi.waitFor(() => expect(order).toHaveLength(2));
    expect(order).toEqual(["/assets/small.ktx2", "/assets/big.ktx2"]);
    assets.dispose();
  });

  it("refines a glTF model's existing material texture without parsing the model again", async () => {
    const uri = "/assets/shared/images/atlas.ktx2";
    const host = ktx2Host(wholeKtx2(2048, 12, 0), { ranges: true });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === uri) return host.read(input, init);
      if (String(input).endsWith(".glb")) return new Response('{"asset":{"version":"2.0"}}');
      return manifestResponse({
        version: 1,
        entries: {
          "ship.glb": {
            kind: "model",
            output: "ship.full.glb",
            streamedLods: [{ bytes: 0, level: "coarsest", output: "ship.coarse.glb" }],
          },
        },
      });
    });
    type HostedLoader = GLTFLoader & {
      imageSource?: (url: string) => Promise<Uint8Array | undefined>;
    };
    const texture = Object.assign(new Texture(), {
      __tnGltfImageIndex: 1,
      __tnPrepareStreamedMips: vi.fn(() => true),
      __tnResidentMipCount: 0,
      __tnStreamKtx2Mip: undefined as Uint8Array | undefined,
    });
    const initial = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    initial.add(mesh);
    const full = new Group().add(new Mesh(new BoxGeometry(), new MeshBasicMaterial()));
    const prototype = GLTFLoader.prototype;
    Object.defineProperty(prototype, "imageSource", { configurable: true, writable: true });
    const parse = vi.spyOn(prototype, "parse").mockImplementation(function (
      this: HostedLoader,
      _bytes: ArrayBuffer,
      _path: string,
      onLoad: (result: unknown) => void,
      onError?: (reason: unknown) => void,
    ) {
      const coarse = parse.mock.calls.length === 1;
      void Promise.resolve(this.imageSource?.(uri)).then((bytes) => {
        if (coarse && bytes !== undefined)
          texture.__tnResidentMipCount = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
            40,
            true,
          );
        onLoad({ nativeImageUris: [undefined, uri], scene: coarse ? initial : full });
      }, onError);
      return this;
    } as never);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    initial.updateMatrixWorld(true);
    const assets = createAssetLoader({
      backgroundFill: false,
      basePath: "/assets",
      cache: false,
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    try {
      await assets.model("ship.glb");
      expect(texture.__tnPrepareStreamedMips).toHaveBeenCalledWith(2048, 2048, 12);
      assets.updateTextureMips?.(initial, camera, 2048);
      expect(host.ranges).toHaveLength(1);

      await assets.startBackgroundFill();
      await vi.waitFor(() => expect(parse).toHaveBeenCalledTimes(2)); // coarse and full geometry
      expect(host.ranges).toHaveLength(1);
      assets.updateTextureMips?.(initial, camera, 2048);
      await vi.waitFor(() => expect(texture.__tnStreamKtx2Mip).toBeInstanceOf(Uint8Array));
      expect(host.ranges).toHaveLength(2);
      expect(host.ranges[1]).not.toMatch(/^bytes=0-/u);
      expect(parse).toHaveBeenCalledTimes(2);
      expect(mesh.material.map).toBe(texture);
    } finally {
      Reflect.deleteProperty(prototype, "imageSource");
      assets.dispose();
    }
  });

  it("keeps a completed in-place streamed KTX2 texture when the full glTF upgrade lands", async () => {
    const uri = "/assets/shared/images/atlas.ktx2";
    const host = ktx2Host(wholeKtx2(256, 9, 0), { ranges: true });
    let releaseFull: (() => void) | undefined;
    const fullPending = new Promise<void>((resolve) => {
      releaseFull = resolve;
    });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === uri) return host.read(input, init);
      if (url.endsWith("ship.full.glb")) {
        await fullPending;
        return new Response('{"asset":{"version":"2.0"}}');
      }
      if (url.endsWith(".glb")) return new Response('{"asset":{"version":"2.0"}}');
      return manifestResponse({
        version: 1,
        entries: {
          "ship.glb": {
            kind: "model",
            output: "ship.full.glb",
            streamedLods: [{ bytes: 0, level: "coarsest", output: "ship.coarse.glb" }],
          },
        },
      });
    });
    type HostedLoader = GLTFLoader & {
      imageSource?: (url: string) => Promise<Uint8Array | undefined>;
    };
    const texture = Object.assign(new Texture(), {
      __tnGltfImageIndex: 1,
      __tnPrepareStreamedMips: vi.fn(() => true),
      __tnResidentMipCount: 0,
      __tnStreamKtx2Mip: undefined as Uint8Array | undefined,
    });
    const fullTexture = Object.assign(new Texture(), { __tnGltfImageIndex: 1 });
    const textureDispose = vi.spyOn(texture, "dispose");
    const fullTextureDispose = vi.spyOn(fullTexture, "dispose");
    const poolMessages: Array<{ upgraded?: number }> = [];
    vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      const line = String(args[0] ?? "");
      if (line.startsWith("TN_STREAMING_POOL "))
        poolMessages.push(JSON.parse(line.slice("TN_STREAMING_POOL ".length)));
    });
    const initial = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    initial.add(mesh);
    const full = new Group().add(
      new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: fullTexture })),
    );
    const prototype = GLTFLoader.prototype;
    Object.defineProperty(prototype, "imageSource", { configurable: true, writable: true });
    const parse = vi.spyOn(prototype, "parse").mockImplementation(function (
      this: HostedLoader,
      _bytes: ArrayBuffer,
      _path: string,
      onLoad: (result: unknown) => void,
      onError?: (reason: unknown) => void,
    ) {
      const coarse = parse.mock.calls.length === 1;
      void Promise.resolve(this.imageSource?.(uri)).then((bytes) => {
        if (coarse && bytes !== undefined)
          texture.__tnResidentMipCount = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
            40,
            true,
          );
        onLoad({ nativeImageUris: [undefined, uri], scene: coarse ? initial : full });
      }, onError);
      return this;
    } as never);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    initial.updateMatrixWorld(true);
    const assets = createAssetLoader({
      backgroundFill: false,
      basePath: "/assets",
      cache: false,
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    try {
      await assets.model("ship.glb");
      assets.openTextureResidency?.();
      assets.updateTextureMips?.(initial, camera, 256);
      await vi.waitFor(() => expect(texture.__tnStreamKtx2Mip).toBeInstanceOf(Uint8Array));
      await vi.waitFor(() => expect(streamedTextureOf(texture)).toBeUndefined());

      releaseFull?.();
      await assets.startBackgroundFill();
      await vi.waitFor(() => expect(parse).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(fullTextureDispose).toHaveBeenCalledTimes(1));

      expect(mesh.material.map).toBe(texture);
      expect(textureDispose).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(poolMessages.at(-1)?.upgraded).toBe(1), { timeout: 4000 });
    } finally {
      releaseFull?.();
      Reflect.deleteProperty(prototype, "imageSource");
      assets.dispose();
    }
  });

  it("keeps already-whole textures on coarse glTF models while swapping unstreamable partial ones", async () => {
    const wholeUri = "/assets/hull.png";
    const partialUri = "/assets/shared/images/part.ktx2";
    const host = ktx2Host(wholeKtx2(256, 9, 0), { ranges: true });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === partialUri) return host.read(input, init);
      if (url.endsWith(".glb")) return new Response('{"asset":{"version":"2.0"}}');
      return manifestResponse({
        version: 1,
        entries: {
          "ship.glb": {
            kind: "model",
            output: "ship.full.glb",
            streamedLods: [{ bytes: 0, level: "coarsest", output: "ship.coarse.glb" }],
          },
        },
      });
    });
    type HostedLoader = GLTFLoader & {
      imageSource?: (url: string) => Promise<Uint8Array | undefined>;
    };
    const wholeTex = Object.assign(new Texture(), { __tnGltfImageIndex: 0 });
    const fallbackTex = Object.assign(new Texture(), {
      __tnGltfImageIndex: 1,
      __tnPrepareStreamedMips: vi.fn(() => false),
      __tnResidentMipCount: 0,
    });
    const fullWholeTex = Object.assign(new Texture(), { __tnGltfImageIndex: 0 });
    const fullFallbackTex = Object.assign(new Texture(), { __tnGltfImageIndex: 1 });
    const wholeDispose = vi.spyOn(wholeTex, "dispose");
    const fullWholeDispose = vi.spyOn(fullWholeTex, "dispose");
    const fallbackDispose = vi.spyOn(fallbackTex, "dispose");
    const fullFallbackDispose = vi.spyOn(fullFallbackTex, "dispose");
    const wholeMesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: wholeTex }));
    const fallbackMesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: fallbackTex }));
    const initial = new Group().add(wholeMesh, fallbackMesh);
    const full = new Group().add(
      new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: fullWholeTex })),
      new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: fullFallbackTex })),
    );
    const prototype = GLTFLoader.prototype;
    Object.defineProperty(prototype, "imageSource", { configurable: true, writable: true });
    const parse = vi.spyOn(prototype, "parse").mockImplementation(function (
      this: HostedLoader,
      _bytes: ArrayBuffer,
      _path: string,
      onLoad: (result: unknown) => void,
      onError?: (reason: unknown) => void,
    ) {
      const coarse = parse.mock.calls.length === 1;
      void Promise.all([this.imageSource?.(wholeUri), this.imageSource?.(partialUri)]).then(
        ([, bytes]) => {
          if (coarse && bytes !== undefined)
            fallbackTex.__tnResidentMipCount = new DataView(
              bytes.buffer,
              bytes.byteOffset,
            ).getUint32(40, true);
          onLoad({ nativeImageUris: [wholeUri, partialUri], scene: coarse ? initial : full });
        },
        onError,
      );
      return this;
    } as never);
    const assets = createAssetLoader({
      backgroundFill: false,
      basePath: "/assets",
      cache: false,
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    try {
      await assets.model("ship.glb");
      await assets.startBackgroundFill();
      await vi.waitFor(() => expect(parse).toHaveBeenCalledTimes(2));
      await vi.waitFor(() => expect(fallbackMesh.material.map).toBe(fullFallbackTex));

      expect(wholeMesh.material.map).toBe(wholeTex);
      expect(wholeDispose).not.toHaveBeenCalled();
      expect(fullWholeDispose).toHaveBeenCalledTimes(1);
      expect(fallbackDispose).toHaveBeenCalledTimes(1);
      expect(fullFallbackDispose).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(prototype, "imageSource");
      assets.dispose();
    }
  });

  it("skips a coarse glTF companion whose byte size is at least 75% of the full model and has no KTX2 images", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.endsWith(".glb")) return new Response('{"asset":{"version":"2.0"}}');
      return manifestResponse({
        version: 1,
        entries: {
          "hornet.glb": {
            bytes: 100_000,
            kind: "model",
            output: "hornet.full.glb",
            sharedImages: [{ codec: "none", output: "shared/images/hull.jpg" }],
            streamedLods: [{ bytes: 86_500, level: "coarsest", output: "hornet.coarse.glb" }],
          },
        },
      });
    });
    const prototype = GLTFLoader.prototype;
    const parse = vi.spyOn(prototype, "parse").mockImplementation(((
      _bytes: ArrayBuffer,
      _path: string,
      onLoad: (result: unknown) => void,
    ) => {
      onLoad({
        scene: new Group().add(new Mesh(new BoxGeometry(), new MeshBasicMaterial())),
      });
      return undefined;
    }) as never);
    const assets = createAssetLoader({
      backgroundFill: false,
      basePath: "/assets",
      cache: false,
    });
    try {
      await assets.model("hornet.glb");
      await assets.startBackgroundFill();
      await Promise.resolve();

      expect(requestedUrls.filter((u) => u.endsWith(".coarse.glb"))).toHaveLength(0);
      expect(requestedUrls.filter((u) => u.endsWith("hornet.full.glb"))).toHaveLength(1);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      assets.dispose();
    }
  });

  it("keeps in-place KTX2 Range streaming when a >=75% coarse glTF companion is skipped", async () => {
    const uri = "/assets/shared/images/atlas.ktx2";
    const host = ktx2Host(wholeKtx2(256, 9, 0), { ranges: true });
    const glbUrls: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === uri) return host.read(input, init);
      if (url.endsWith(".glb")) {
        glbUrls.push(url);
        return new Response('{"asset":{"version":"2.0"}}');
      }
      return manifestResponse({
        version: 1,
        entries: {
          "sbd.glb": {
            bytes: 100_000,
            kind: "model",
            output: "sbd.full.glb",
            sharedImages: [{ codec: "uastc", output: "shared/images/atlas.ktx2" }],
            streamedLods: [{ bytes: 97_300, level: "coarsest", output: "sbd.coarse.glb" }],
          },
        },
      });
    });
    type HostedLoader = GLTFLoader & {
      imageSource?: (url: string) => Promise<Uint8Array | undefined>;
    };
    const texture = Object.assign(new Texture(), {
      __tnGltfImageIndex: 0,
      __tnPrepareStreamedMips: vi.fn(() => true),
      __tnResidentMipCount: 0,
      __tnStreamKtx2Mip: undefined as Uint8Array | undefined,
    });
    const initial = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    initial.add(mesh);
    const prototype = GLTFLoader.prototype;
    Object.defineProperty(prototype, "imageSource", { configurable: true, writable: true });
    const parse = vi.spyOn(prototype, "parse").mockImplementation(function (
      this: HostedLoader,
      _bytes: ArrayBuffer,
      _path: string,
      onLoad: (result: unknown) => void,
      onError?: (reason: unknown) => void,
    ) {
      void Promise.resolve(this.imageSource?.(uri)).then((bytes) => {
        if (bytes !== undefined)
          texture.__tnResidentMipCount = new DataView(bytes.buffer, bytes.byteOffset).getUint32(
            40,
            true,
          );
        onLoad({ nativeImageUris: [uri], scene: initial });
      }, onError);
      return this;
    } as never);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    initial.updateMatrixWorld(true);
    const assets = createAssetLoader({
      backgroundFill: false,
      basePath: "/assets",
      cache: false,
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    try {
      await assets.model("sbd.glb");
      expect(glbUrls).toEqual(["/assets/sbd.full.glb"]);
      expect(host.ranges.length).toBeGreaterThanOrEqual(1);
      expect(streamedTextureOf(texture)).toBeDefined();

      assets.openTextureResidency?.();
      assets.updateTextureMips?.(initial, camera, 256);
      await vi.waitFor(() => expect(texture.__tnStreamKtx2Mip).toBeInstanceOf(Uint8Array));
      await vi.waitFor(() => expect(streamedTextureOf(texture)).toBeUndefined());

      await assets.startBackgroundFill();
      await Promise.resolve();
      expect(glbUrls).toEqual(["/assets/sbd.full.glb"]);
      expect(parse).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(prototype, "imageSource");
      assets.dispose();
    }
  });
  // stream asks for, which is decoded whole and owed nothing — and a suffix must not change that.
  it("keeps a 200 host's single transfer for a standalone .ktx2 with a suffix", async () => {
    const bytes = wholeKtx2(256, 9, 0);
    const host = ktx2Host(bytes, { output: "rock.a1b2c3d4.ktx2?v=2" });
    vi.stubGlobal("fetch", host.read);
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-bc",
        isWebGPURenderer: true,
      },
    });
    await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();

    const texture = (await assets.texture("rock.png")) as CompressedTexture;
    expect(texture.mipmaps).toHaveLength(9);
    expect(texture.image.width).toBe(256);
    expect(streamedTextureOf(texture)).toBeUndefined();
    expect(host.ranges).toEqual(["bytes=0-8191"]);
    assets.dispose();
  });

  // The ASTC probe is ours, not the decoder's: raw ASTC 4x4 arrives from the stream like any other
  // KTX2 and has to be refused by name on a renderer three would happily build the texture for.
  it.each([true, false])(
    "probes a streamed standalone raw ASTC texture (supported: %s)",
    async (astc) => {
      const bytes = Uint8Array.from(Buffer.from(rawAstcFixtures[0]?.base64 ?? "", "base64"));
      const host = ktx2Host(bytes, { output: "raw.ktx2" });
      vi.stubGlobal("fetch", host.read);
      const assets = createAssetLoader({
        basePath: "/assets",
        renderer: astc
          ? {
              hasFeature: (name: string) => name === "texture-compression-astc",
              isWebGPURenderer: true,
            }
          : webglRenderer(S3TC),
      });
      await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();

      const request = assets.texture("rock.png");
      if (astc) {
        const texture = (await request) as CompressedTexture;
        expect(texture.format).toBe(RGBA_ASTC_4x4_Format);
        expect(streamedTextureOf(texture)).toBeUndefined();
      } else {
        await expect(request).rejects.toThrow(/TN_ASSETS_ASTC_UNSUPPORTED:.*raw\.ktx2/u);
      }
      expect(host.ranges).toHaveLength(1);
      assets.dispose();
    },
  );

  function astcFixture(required: boolean, fallback = true): string {
    return JSON.stringify({
      asset: { version: "2.0" },
      extensionsUsed: ["EXT_texture_astc"],
      ...(required ? { extensionsRequired: ["EXT_texture_astc"] } : {}),
      images: [
        { uri: "raw.ktx2", mimeType: "image/ktx2" },
        { uri: "fallback.png", mimeType: "image/png" },
      ],
      textures: [
        { ...(fallback ? { source: 1 } : {}), extensions: { EXT_texture_astc: { source: 0 } } },
      ],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      meshes: [{ primitives: [{ attributes: {}, material: 0 }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
      scene: 0,
    });
  }

  function astcImageIo(json: string) {
    vi.stubGlobal("self", globalThis);
    vi.stubGlobal("createImageBitmap", vi.fn());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".gltf")
          ? new Response(json)
          : manifestResponse({
              version: 1,
              entries: {
                "astc.gltf": { output: "astc.gltf", kind: "model", bytes: json.length, passes: [] },
              },
            }),
      ),
    );
    const texture = new Texture();
    const bitmap = { width: 4, height: 4 } as ImageBitmap;
    const astc = vi.spyOn(KTX2Loader.prototype, "load").mockImplementation((_url, onLoad) => {
      onLoad?.(texture as CompressedTexture);
      return undefined;
    });
    const fallback = vi
      .spyOn(ImageBitmapLoader.prototype, "load")
      .mockImplementation((_url, onLoad) => {
        onLoad?.(bitmap);
      });
    const detect = vi.spyOn(KTX2Loader.prototype, "detectSupport");
    const init = vi.spyOn(KTX2Loader.prototype, "init").mockImplementation(() => {
      throw new Error("unexpected transcoder init");
    });
    return { texture, bitmap, astc, fallback, detect, init };
  }

  it.each(["webgl", "webgpu"])(
    "EXT_texture_astc uses the shared loader on %s with one support detection",
    async (backend) => {
      const io = astcImageIo(astcFixture(true));
      const attach = vi.spyOn(GLTFLoader.prototype, "setKTX2Loader");
      const renderer =
        backend === "webgpu"
          ? {
              isWebGPURenderer: true,
              hasFeature: (name: string) => name === "texture-compression-astc",
            }
          : {
              extensions: {
                has: (name: string) => name === "WEBGL_compressed_texture_astc",
                get: () => ({ getSupportedProfiles: () => ["ldr"] }),
              },
            };
      const assets = createAssetLoader({ basePath: "/assets", renderer });
      const shared = await assets.compressedTextures?.loader;
      const value = await assets.model<{ scene: Group }>("astc.gltf");
      expect(((value.scene.children[0] as Mesh).material as MeshStandardMaterial).map).toBe(
        io.texture,
      );
      expect(io.astc).toHaveBeenCalledOnce();
      expect(io.astc.mock.contexts[0]).toBe(shared);
      expect(attach).toHaveBeenCalledWith(shared);
      expect(io.fallback).not.toHaveBeenCalled();
      expect(io.detect).toHaveBeenCalledOnce();
      expect(io.init).not.toHaveBeenCalled();
    },
  );

  it.each([S3TC, { WEBGL_compressed_texture_etc: true }])(
    "EXT_texture_astc required rejects other compressed-format support %#",
    async (formats) => {
      const io = astcImageIo(astcFixture(true));
      const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer(formats) });
      await expect(assets.model("astc.gltf")).rejects.toThrow(/TN_ASSETS_ASTC_UNSUPPORTED/u);
      expect(io.astc).not.toHaveBeenCalled();
      expect(io.fallback).not.toHaveBeenCalled();
    },
  );

  it.each([S3TC, {}, undefined])(
    "EXT_texture_astc optional uses ordinary fallback without ASTC support %#",
    async (formats) => {
      const io = astcImageIo(astcFixture(false));
      const assets = createAssetLoader({
        basePath: "/assets",
        ...(formats === undefined ? {} : { renderer: webglRenderer(formats) }),
      });
      const value = await assets.model<{ scene: Group }>("astc.gltf");
      expect(((value.scene.children[0] as Mesh).material as MeshStandardMaterial).map?.image).toBe(
        io.bitmap,
      );
      expect(io.astc).not.toHaveBeenCalled();
      expect(io.fallback).toHaveBeenCalledOnce();
      expect(io.init).not.toHaveBeenCalled();
      if (assets.compressedTextures !== undefined)
        await expect(assets.compressedTextures.ready).resolves.toBeUndefined();
    },
  );

  it.each([undefined, {}])(
    "EXT_texture_astc required rejects a missing loader %#",
    async (renderer) => {
      const io = astcImageIo(astcFixture(true));
      const assets = createAssetLoader({
        basePath: "/assets",
        ...(renderer === undefined ? {} : { renderer }),
      });
      await expect(assets.model("astc.gltf")).rejects.toThrow(/TN_ASSETS_ASTC_UNSUPPORTED/u);
      expect(io.astc).not.toHaveBeenCalled();
      expect(io.fallback).not.toHaveBeenCalled();
    },
  );

  it("EXT_texture_astc optional propagates arbitrary shared-loader failure", async () => {
    const io = astcImageIo(astcFixture(false));
    const failure = new Error("loader setup failed");
    vi.spyOn(KTX2Loader.prototype, "setWorkerLimit").mockImplementation(() => {
      throw failure;
    });
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer(S3TC) });
    await expect(assets.model("astc.gltf")).rejects.toThrow(
      /TN_ASSETS_UNRESOLVED:.*loader setup failed/u,
    );
    expect(io.astc).not.toHaveBeenCalled();
    expect(io.fallback).not.toHaveBeenCalled();
  });

  it.each([undefined, 99])(
    "EXT_texture_astc optional cannot invent an absent or invalid fallback %#",
    async (source) => {
      const json = JSON.parse(astcFixture(false, false));
      if (source !== undefined) json.textures[0].source = source;
      const io = astcImageIo(JSON.stringify(json));
      const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer(S3TC) });
      await expect(assets.model("astc.gltf")).rejects.toThrow();
      expect(io.astc).not.toHaveBeenCalled();
      expect(io.fallback).not.toHaveBeenCalled();
    },
  );

  it("EXT_texture_astc optional cannot swallow required Basis loader refusal", async () => {
    const json = JSON.parse(astcFixture(false));
    json.extensionsUsed.push("KHR_texture_basisu");
    json.extensionsRequired = ["KHR_texture_basisu"];
    const io = astcImageIo(JSON.stringify(json));
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });
    await expect(assets.model("astc.gltf")).rejects.toThrow(/TN_ASSETS_KTX2_UNSUPPORTED/u);
    expect(io.fallback).not.toHaveBeenCalled();
  });

  // PRD-867 review: the owned engine's loader transcodes KHR_texture_basisu itself (BC7, ETC2 or
  // RGBA8), so a device with no compressed format three's KTX2Loader accepts still loads the model.
  it("a Basis model loads on the engine's own glTF loader where three's KTX2Loader has no format", async () => {
    Object.defineProperty(GLTFLoader.prototype, "failClosed", { value: true, configurable: true });
    try {
      const setKtx2Spy = vi.spyOn(GLTFLoader.prototype, "setKTX2Loader");
      vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
        this: GLTFLoader,
        _data: ArrayBuffer,
        _path: string,
        onLoad: never,
      ) {
        (onLoad as (value: unknown) => void)({ scene: new Group(), animations: [] });
        return this;
      } as never);
      const json = JSON.stringify({
        asset: { version: "2.0" },
        extensionsUsed: ["KHR_texture_basisu"],
        extensionsRequired: ["KHR_texture_basisu"],
      });
      astcImageIo(json);
      const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });
      await expect(assets.model("astc.gltf")).resolves.toBeDefined();
      expect(setKtx2Spy).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(GLTFLoader.prototype, "failClosed");
    }
  });

  it("should not reject an unsupported renderer when the manifest has no KTX2 output", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": { output: "rock.a1b2c3d4.png" },
          },
        }),
      ),
    );
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });

    await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();
  });

  it("should throw when no compressed format is supported", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": { output: "rock.a1b2c3d4.ktx2" },
          },
        }),
      ),
    );
    // Nothing reports a compressed-texture extension: a build that actually publishes KTX2
    // must reject at construction rather than let three silently transcode to RGBA32 later.
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });

    await expect(assets.compressedTextures?.ready).rejects.toThrow(/TN_ASSETS_KTX2_UNSUPPORTED/u);
    await expect(assets.compressedTextures?.ready).rejects.toThrow(/webgl2/u);
  });

  it.each([
    {
      entry: { format: "astc4x4", output: "checker.ktx2" },
      logicalPath: "checker.png",
      output: "checker.ktx2",
    },
    {
      entry: {
        embeddedTextures: { formats: { albedo: "astc4x4" } },
        extensions: ["EXT_texture_astc"],
        output: "prop.12345678.glb",
      },
      logicalPath: "prop.glb",
      output: "prop.12345678.glb",
    },
    {
      entry: {
        extensions: ["EXT_texture_astc"],
        output: "prop.12345678.glb",
        sharedImages: [{ codec: "astc4x4", output: "shared/images/albedo.astc4x4.ktx2" }],
      },
      logicalPath: "prop.glb",
      output: "shared/images/albedo.astc4x4.ktx2",
    },
    {
      entry: {
        lightmaps: [
          {
            format: "astc4x4",
            materialTargets: ["Floor"],
            output: "room.lightmap.12345678.ktx2",
            texCoord: 1,
          },
        ],
        output: "room.12345678.glb",
      },
      logicalPath: "room.glb",
      output: "room.lightmap.12345678.ktx2",
    },
  ] as const)(
    "refuses $logicalPath raw ASTC at startup on BC/ETC2-only renderers",
    async ({ entry, logicalPath, output }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          manifestResponse({
            version: 1,
            entries: {
              [logicalPath]: entry,
              "later.png": { format: "astc4x4", output: "later.ktx2" },
            },
          }),
        ),
      );
      for (const formats of [S3TC, ETC2]) {
        const assets = createAssetLoader({
          basePath: "/assets",
          renderer: webglRenderer(formats),
        });

        await expect(assets.compressedTextures?.ready).rejects.toThrow(
          /TN_ASSETS_ASTC_UNSUPPORTED/u,
        );
        await expect(assets.compressedTextures?.ready).rejects.toThrow(logicalPath);
        await expect(assets.compressedTextures?.ready).rejects.toThrow(output);
      }
    },
  );

  it("allows optional pass-through ASTC startup with a PNG fallback on BC/ETC2 renderers", async () => {
    // This is the compiler's pass-through model entry: `extensions` preserves extensionsUsed,
    // while no cooked ASTC format is recorded in the manifest.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "optional.glb": {
              bytes: 512,
              extensions: ["EXT_texture_astc"],
              kind: "model",
              output: "optional.12345678.glb",
              passes: [],
            },
          },
        }),
      ),
    );

    for (const formats of [S3TC, ETC2]) {
      const assets = createAssetLoader({
        basePath: "/assets",
        renderer: webglRenderer(formats),
      });

      await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();
    }
  });

  it("allows raw ASTC startup when the renderer supports ASTC", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: { "checker.png": { format: "astc4x4", output: "checker.ktx2" } },
        }),
      ),
    );
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: {
        hasFeature: (name: string) => name === "texture-compression-astc",
        isWebGPURenderer: true,
      },
    });

    await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();
  });

  it("should configure the shared loader from the real detected support", async () => {
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: webglRenderer(S3TC),
    });

    const loader = (await assets.compressedTextures?.loader) as unknown as {
      transcoderPath: string;
      workerConfig: Record<string, boolean>;
    };
    expect(loader.workerConfig).toEqual(expect.objectContaining({ dxtSupported: true }));
    expect(loader.transcoderPath).toBe("/assets/basis/");
  });

  it("should call detectSupport exactly once for repeated loads", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": {
              output: "rock.a1b2c3d4.ktx2",
              kind: "texture",
              bytes: 9,
              passes: ["ktx2"],
            },
            "wall.png": {
              output: "wall.e5f6a7b8.ktx2",
              kind: "texture",
              bytes: 9,
              passes: ["ktx2"],
            },
          },
        }),
      ),
    );
    vi.spyOn(KTX2Loader.prototype, "load").mockImplementation(
      (_url: string, onLoad: (data: CompressedTexture) => void) => {
        onLoad(new Texture() as unknown as CompressedTexture);
        return undefined;
      },
    );
    const detectSpy = vi.spyOn(KTX2Loader.prototype, "detectSupport");
    // Mocked `load`: this counts support detections, not the stream (see the streamed tests above).
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: webglRenderer(S3TC),
      streamTextures: false,
    });

    // Two distinct textures: both go through the loader, detection must still run once.
    await Promise.all([assets.texture("rock.png"), assets.texture("wall.png")]);

    expect(detectSpy).toHaveBeenCalledTimes(1);
  });

  it("should throw when compiled compressed output loads without a renderer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": {
              output: "rock.a1b2c3d4.ktx2",
              kind: "texture",
              bytes: 9,
              passes: ["ktx2"],
            },
          },
        }),
      ),
    );
    const assets = createAssetLoader({ basePath: "/assets" });

    await expect(assets.texture("rock.png")).rejects.toThrow(/TN_ASSETS_KTX2_NO_RENDERER/u);
  });

  it("should share one KTX2 loader between model and texture loads", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "rock.png": {
              output: "rock.a1b2c3d4.ktx2",
              kind: "texture",
              bytes: 9,
              passes: ["ktx2"],
            },
            "b.glb": { output: "b.22222222.glb", kind: "model", bytes: 9, passes: [] },
          },
        }),
      ),
    );
    const detectSpy = vi.spyOn(KTX2Loader.prototype, "detectSupport");
    vi.spyOn(KTX2Loader.prototype, "load").mockImplementation(
      (_url: string, onLoad: (data: CompressedTexture) => void) => {
        onLoad(new Texture() as unknown as CompressedTexture);
        return undefined;
      },
    );
    const setKtx2Spy = vi.spyOn(GLTFLoader.prototype, "setKTX2Loader").mockReturnThis();
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ url: "loaded.glb" });
      return this;
    } as never);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(
              JSON.stringify({ asset: { version: "2.0" }, extensionsUsed: ["KHR_texture_basisu"] }),
            )
          : manifestResponse({
              version: 1,
              entries: {
                "rock.png": {
                  output: "rock.a1b2c3d4.ktx2",
                  kind: "texture",
                  bytes: 9,
                  passes: ["ktx2"],
                },
                "b.glb": { output: "b.22222222.glb", kind: "model", bytes: 9, passes: [] },
              },
            }),
      ),
    );
    const assets = createAssetLoader({
      basePath: "/assets",
      renderer: webglRenderer(S3TC),
      // Mocked `load`: the shared instance is what this asserts, not the stream.
      streamTextures: false,
    });
    const shared = await assets.compressedTextures?.loader;

    await Promise.all([assets.texture("rock.png"), assets.model("b.glb")]);

    expect(setKtx2Spy).toHaveBeenCalledTimes(1);
    expect(setKtx2Spy.mock.calls[0]?.[0]).toBe(shared);
    expect(detectSpy).toHaveBeenCalledTimes(1);
  });

  /**
   * `KHR_mesh_quantization` positions are normalized int16: every component means a value in
   * [-1, 1], and `BufferAttribute.setXYZ` re-normalizes with a **clamp**. So every three.js
   * geometry helper that writes back — `applyMatrix4`, `translate`, `scale`, `rotateY`, `center` —
   * silently flattens a quantized mesh onto the unit cube. Wildwood lost 99.7% of a pine's canopy
   * to exactly this, with zero errors, so the loader must widen positions before a game sees them.
   */
  const quantizedModel = (interleaved: boolean): { scene: Group } => {
    // A unit cube in quantized space; the node scale carries the real 5 m size.
    const corners = [
      [-1, -1, -1],
      [1, -1, -1],
      [1, 1, 1],
    ].flat();
    const raw = Int16Array.from(corners.map((value) => value * 32_767));
    const geometry = new BufferGeometry();
    if (interleaved) {
      geometry.setAttribute(
        "position",
        new InterleavedBufferAttribute(new InterleavedBuffer(raw, 3), 3, 0, true),
      );
    } else {
      geometry.setAttribute("position", new BufferAttribute(raw, 3, true));
    }
    // A cooked application scalar in [0, 1] — the vegetation wind weight — as the cook writes it.
    const weights = Uint16Array.from([0, 32_768, 65_535]);
    geometry.setAttribute(
      "_wind",
      interleaved
        ? new InterleavedBufferAttribute(new InterleavedBuffer(weights, 1), 1, 0, true)
        : new BufferAttribute(weights, 1, true),
    );
    const scene = new Group();
    const mesh = new Mesh(geometry, new MeshBasicMaterial());
    mesh.scale.setScalar(5);
    scene.add(mesh);
    scene.updateMatrixWorld(true);
    return { scene };
  };

  const loadQuantized = async (interleaved: boolean): Promise<{ scene: Group }> => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(
              JSON.stringify({
                asset: { version: "2.0" },
                extensionsUsed: ["KHR_mesh_quantization"],
              }),
            )
          : manifestResponse({
              version: 1,
              entries: {
                "b.glb": { output: "b.22222222.glb", kind: "model", bytes: 9, passes: [] },
              },
            }),
      ),
    );
    const model = quantizedModel(interleaved);
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)(model);
      return this;
    } as never);
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });
    return assets.model<{ scene: Group }>("b.glb");
  };

  it.each([
    ["a plain quantized attribute", false],
    ["a meshopt-interleaved quantized attribute", true],
  ])(
    "should widen %s so baking a node transform does not clamp the mesh",
    async (_name, interleaved) => {
      const loaded = await loadQuantized(interleaved as boolean);
      const mesh = loaded.scene.children[0] as Mesh;
      const position = mesh.geometry.getAttribute("position");

      expect(position.normalized).toBe(false);
      expect(position.array).toBeInstanceOf(Float32Array);

      // What the game does with an imported prop: bake the world matrix into a clone.
      const baked = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
      const bounds = new Box3().setFromBufferAttribute(
        baked.getAttribute("position") as BufferAttribute,
      );
      // The node scale is 5, so the baked cube must span 10 units — not the 2 units of the
      // quantization cube it collapses to when `setXYZ` clamps.
      expect(bounds.max.x - bounds.min.x).toBeCloseTo(10, 2);
      expect(bounds.max.y - bounds.min.y).toBeCloseTo(10, 2);
      expect(bounds.max.z - bounds.min.z).toBeCloseTo(10, 2);
    },
  );

  it.each([
    ["a plain quantized attribute", false],
    ["a meshopt-interleaved quantized attribute", true],
  ])(
    "should widen %s from its backing array, not one engine getX per vertex",
    async (_name, interleaved) => {
      // On the owned engine each getX is one engine call: per vertex, a streamed Midway carrier
      // spent ~80 ms of main thread here mid-flight. The values must still be getX's exactly.
      const expected = quantizedModel(interleaved as boolean).scene.children[0] as Mesh;
      const want = [0, 1, 2].flatMap((i) => {
        const p = expected.geometry.getAttribute("position");
        return [p.getX(i), p.getY(i), p.getZ(i)];
      });
      const reads = [
        vi.spyOn(BufferAttribute.prototype, "getX"),
        vi.spyOn(InterleavedBufferAttribute.prototype, "getX"),
      ];
      const loaded = await loadQuantized(interleaved as boolean);
      expect(reads.reduce((sum, spy) => sum + spy.mock.calls.length, 0)).toBe(0);
      for (const spy of reads) spy.mockRestore();
      const position = (loaded.scene.children[0] as Mesh).geometry.getAttribute("position");
      expect(Array.from(position.array)).toEqual(want);
    },
  );

  it.each([
    ["a plain normalized scalar", false],
    ["a meshopt-interleaved normalized scalar", true],
  ])("should widen %s, which WebGPU cannot fetch as a float", async (_name, interleaved) => {
    // three picks a one-component vertex format from the array type alone, so a normalized
    // uint16 stays `uint16` where a TSL float attribute expects a float and the pipeline fails.
    const loaded = await loadQuantized(interleaved as boolean);
    const weight = (loaded.scene.children[0] as Mesh).geometry.getAttribute("_wind");

    expect(weight.normalized).toBe(false);
    expect(weight.array).toBeInstanceOf(Float32Array);
    for (const [index, value] of [0, 32_768 / 65_535, 1].entries())
      expect(weight.getX(index)).toBeCloseTo(value, 6);
  });

  it("should leave a float model's positions untouched", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(JSON.stringify({ asset: { version: "2.0" } }))
          : manifestResponse({
              version: 1,
              entries: {
                "b.glb": { output: "b.22222222.glb", kind: "model", bytes: 9, passes: [] },
              },
            }),
      ),
    );
    const scene = new Group();
    const source = new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3);
    scene.add(new Mesh(new BufferGeometry().setAttribute("position", source)));
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ scene });
      return this;
    } as never);
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });

    const loaded = await assets.model<{ scene: Group }>("b.glb");

    expect((loaded.scene.children[0] as Mesh).geometry.getAttribute("position")).toBe(source);
  });

  it("should not require KTX2 support for a model that does not declare Basis textures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(JSON.stringify({ asset: { version: "2.0" } }))
          : manifestResponse({
              version: 1,
              entries: {
                "b.glb": { output: "b.22222222.glb", kind: "model", bytes: 9, passes: [] },
              },
            }),
      ),
    );
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ url: "loaded.glb" });
      return this;
    } as never);
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer({}) });

    await expect(assets.model("b.glb")).resolves.toEqual({ url: "loaded.glb" });
  });

  it("should assign a manifest lightmap through the shared KTX2 loader", async () => {
    const geometry = new BufferGeometry().setAttribute(
      "uv1",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2),
    );
    const material = new MeshStandardMaterial({ name: "stone" });
    const scene = new Group().add(new Mesh(geometry, material));
    const lightmap = new Texture();
    const dispose = vi.spyOn(lightmap, "dispose");
    vi.spyOn(KTX2Loader.prototype, "load").mockImplementation(
      (_url: string, onLoad: (data: CompressedTexture) => void) => {
        onLoad(lightmap as unknown as CompressedTexture);
        return undefined;
      },
    );
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ scene });
      return this;
    } as never);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(JSON.stringify({ asset: { version: "2.0" } }))
          : manifestResponse({
              version: 1,
              entries: {
                "level.glb": {
                  lightmaps: [
                    {
                      materialTargets: ["stone"],
                      output: "level.lightmap.11111111.ktx2",
                      texCoord: 1,
                    },
                  ],
                  output: "level.22222222.glb",
                },
              },
            }),
      ),
    );
    const detect = vi.spyOn(KTX2Loader.prototype, "detectSupport");
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer(S3TC) });

    await assets.model("level.glb");

    expect(material.lightMap).toBe(lightmap);
    expect(lightmap.channel).toBe(1);
    expect(detect).toHaveBeenCalledTimes(1);
    expect(assets.release("model", "level.glb")).toBe(true);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("should fail closed when manifest lightmap geometry has no UV2", async () => {
    const material = new MeshStandardMaterial({ name: "stone" });
    const scene = new Group().add(new Mesh(new BufferGeometry(), material));
    vi.spyOn(KTX2Loader.prototype, "load").mockImplementation(
      (_url: string, onLoad: (data: CompressedTexture) => void) => {
        onLoad(new Texture() as unknown as CompressedTexture);
        return undefined;
      },
    );
    vi.spyOn(GLTFLoader.prototype, "parse").mockImplementation(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      onLoad: never,
    ) {
      (onLoad as (value: unknown) => void)({ scene });
      return this;
    } as never);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith(".glb")
          ? new Response(JSON.stringify({ asset: { version: "2.0" } }))
          : manifestResponse({
              version: 1,
              entries: {
                "level.glb": {
                  lightmaps: [
                    {
                      materialTargets: ["stone"],
                      output: "level.lightmap.11111111.ktx2",
                      texCoord: 1,
                    },
                  ],
                  output: "level.22222222.glb",
                },
              },
            }),
      ),
    );
    const assets = createAssetLoader({ basePath: "/assets", renderer: webglRenderer(S3TC) });

    await expect(assets.model("level.glb")).rejects.toThrow("TN_ASSETS_LIGHTMAP_UV2_MISSING");
    expect(material.lightMap).toBeNull();
  });

  it("should fail closed when a manifest lightmap output is missing", async () => {
    const geometry = new BufferGeometry().setAttribute(
      "uv1",
      new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2),
    );
    const material = new MeshStandardMaterial({ name: "stone" });
    const scene = new Group().add(new Mesh(geometry, material));
    vi.spyOn(KTX2Loader.prototype, "load").mockImplementation(
      (
        _url: string,
        _onLoad: (data: CompressedTexture) => void,
        _onProgress: ((event: ProgressEvent<EventTarget>) => void) | undefined,
        onError: ((error: unknown) => void) | undefined,
      ) => {
        onError?.(new Error("404"));
        return undefined;
      },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        manifestResponse({
          version: 1,
          entries: {
            "level.glb": {
              lightmaps: [
                {
                  materialTargets: ["stone"],
                  output: "level.lightmap.missing.ktx2",
                  texCoord: 1,
                },
              ],
              output: "level.22222222.glb",
            },
          },
        }),
      ),
    );
    const assets = createAssetLoader({
      basePath: "/assets",
      model: async () => ({ scene }),
      renderer: webglRenderer(S3TC),
    });

    await expect(assets.model("level.glb")).rejects.toThrow("TN_ASSETS_LIGHTMAP_MISSING");
    expect(material.lightMap).toBeNull();
  });
});

describe("IAssetLoader model decoders", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /**
   * A genuinely meshopt-compressed `.glb` (quantized positions, required
   * EXT_meshopt_compression), built from the committed fixture generator minus its
   * textures so the parse runs in a bare-node environment.
   */
  async function compressedModelGlb(): Promise<ArrayBuffer> {
    const { EXTMeshoptCompression } = await import("@gltf-transform/extensions");
    const { MeshoptEncoder } = await import("meshoptimizer");
    const { NodeIO } = await import("@gltf-transform/core");
    const { buildFixtureDocument } = await import(
      "../../../test-support/generate-fixture-model.js"
    );
    const document = buildFixtureDocument({ textured: false });
    await MeshoptEncoder.ready;
    document
      .createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
    const binary = await new NodeIO()
      .registerExtensions([EXTMeshoptCompression])
      .registerDependencies({ "meshopt.encoder": MeshoptEncoder })
      .writeBinary(document);
    return binary.buffer.slice(
      binary.byteOffset,
      binary.byteOffset + binary.byteLength,
    ) as ArrayBuffer;
  }

  /** Serves the model bytes verbatim; no manifest, so the raw-path fallback applies. */
  function serveModel(data: ArrayBuffer): void {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | RequestInfo) =>
        String(url).endsWith("assets.manifest.json")
          ? new Response("gone", { status: 404 })
          : new Response(new Uint8Array(data), { status: 200 }),
      ),
    );
  }

  it("should configure the meshopt decoder before loading a compressed model", async () => {
    const data = await compressedModelGlb();
    serveModel(data);
    const setDecoderSpy = vi.spyOn(GLTFLoader.prototype, "setMeshoptDecoder");
    const assets = createAssetLoader();

    const gltf = await assets.model<{ scene: unknown }>("character.glb");

    // The decoder was wired and the file really parsed through it: the scene graph exists.
    expect(setDecoderSpy).toHaveBeenCalledTimes(1);
    expect(gltf.scene).toBeDefined();
  });

  it("should fail a compressed model when the decoder wiring is removed", async () => {
    const data = await compressedModelGlb();
    serveModel(data);
    // Simulate the revert check: with the wiring gone the loader never receives a decoder,
    // and three's own loader refuses the compressed file by name.
    vi.spyOn(GLTFLoader.prototype, "setMeshoptDecoder").mockImplementation(
      (() => undefined) as unknown as () => GLTFLoader,
    );
    const assets = createAssetLoader();

    await expect(assets.model("character.glb")).rejects.toThrow(
      /setMeshoptDecoder must be called/u,
    );
  });

  it("should wire the Draco decoder only when the model declares it", async () => {
    // A meshopt-only project must never construct a DRACOLoader.
    const data = await compressedModelGlb();
    serveModel(data);
    const { DRACOLoader } = await import("three/addons/loaders/DRACOLoader.js");
    const dracoSpy = vi.spyOn(DRACOLoader.prototype, "setDecoderPath");
    const assets = createAssetLoader({ basePath: "/assets" });

    await assets.model("character.glb");

    expect(dracoSpy).not.toHaveBeenCalled();
  });

  it("should point the Draco decoder at the served draco directory when declared", async () => {
    // A payload whose header declares KHR_draco_mesh_compression but whose body is not a
    // valid Draco file: the wiring is observable before the (expected) decode failure.
    const header = Buffer.from(
      JSON.stringify({
        asset: { version: "2.0" },
        scene: 0,
        scenes: [{ nodes: [0] }],
        nodes: [{ mesh: 0 }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
        extensionsUsed: ["KHR_draco_mesh_compression"],
        extensionsRequired: ["KHR_draco_mesh_compression"],
      }),
      "utf8",
    );
    const chunkHeader = Buffer.alloc(8 + header.length + ((4 - (header.length % 4)) % 4));
    chunkHeader.writeUInt32LE(header.length, 0);
    chunkHeader.write("JSON", 4, "ascii");
    header.copy(chunkHeader, 8);
    const total = 12 + chunkHeader.length;
    const glb = Buffer.alloc(total);
    glb.write("glTF", 0, "ascii");
    glb.writeUInt32LE(2, 4);
    glb.writeUInt32LE(total, 8);
    chunkHeader.copy(glb, 12);
    serveModel(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength));

    const { DRACOLoader } = await import("three/addons/loaders/DRACOLoader.js");
    const dracoSpy = vi.spyOn(DRACOLoader.prototype, "setDecoderPath");
    const assets = createAssetLoader({ basePath: "/assets" });

    await expect(assets.model("legacy.glb")).rejects.toThrow();

    expect(dracoSpy).toHaveBeenCalledWith("/assets/draco/");
  });
});

describe("fetchAsset", () => {
  it("walks the resolved urls past a 404 and a network error, and names every miss", async () => {
    const { fetchAsset } = await import("../src/assets.js");
    const original = globalThis.fetch;
    const served: Record<string, number> = { "/b/x.bin": 404, "/c/x.bin": 200 };
    globalThis.fetch = (async (url: string) => {
      if (url === "/a/x.bin") throw new Error("offline");
      return new Response("ok", { status: served[url] ?? 404 });
    }) as typeof fetch;
    try {
      const assets = { resolve: async () => ["/a/x.bin", "/b/x.bin", "/c/x.bin"] };
      expect(await (await fetchAsset(assets, "x.bin")).text()).toBe("ok");
      const missing = { resolve: async () => ["/a/x.bin", "/b/x.bin"] };
      await expect(fetchAsset(missing, "x.bin")).rejects.toThrow(
        "TN_ASSET_NOT_SERVED: 'x.bin' is not served by any of 2 candidate url(s): /a/x.bin (offline); /b/x.bin (status 404).",
      );
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("compiled model aliases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const glb = readFileSync(
    new URL("../../../test-support/fixtures/native-proof.glb", import.meta.url),
  );
  const output = "a/model.01234567.glb";
  const modelEntry = { bytes: glb.length, kind: "model", output };
  type AliasModel = { scene: Group; scenes?: Group[] };
  function liveDecodedBytes(models: readonly AliasModel[]): number {
    const seen = new Set<ArrayBufferLike>();
    let bytes = 0;
    for (const model of models) {
      const roots = new Set<Group>([model.scene, ...(model.scenes ?? [])]);
      for (const root of roots)
        root.traverse((object) => {
          if (!(object instanceof Mesh)) return;
          for (const attribute of [
            object.geometry.index,
            ...Object.values(object.geometry.attributes),
          ]) {
            const array = (attribute as { array?: ArrayBufferView } | undefined)?.array;
            if (array === undefined || seen.has(array.buffer)) continue;
            seen.add(array.buffer);
            bytes += array.buffer.byteLength;
          }
        });
    }
    return bytes;
  }

  function serveManifest(
    entries: Record<string, unknown>,
    body: Uint8Array = new Uint8Array(glb),
  ): ReturnType<typeof vi.fn> {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith(".json")
        ? Response.json({ entries, version: 1 })
        : new Response(new Uint8Array(body)),
    );
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("shares one decode across concurrent compiled aliases while keeping distinct instances", async () => {
    const fetch = serveManifest({ "a/model.glb": modelEntry, "b/model.glb": modelEntry });
    const parse = vi.spyOn(GLTFLoader.prototype, "parse");
    const assets = createAssetLoader();
    const first = assets.model<{ scene: Group }>("a/model.glb");
    const second = assets.model<{ scene: Group }>("b/model.glb");
    expect(assets.model("a/model.glb")).toBe(first);
    const [a, b] = await Promise.all([first, second]);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.filter(([url]) => url === output)).toHaveLength(1);
    expect(a).not.toBe(b);
    expect(a.scene).not.toBe(b.scene);
    const firstMesh = a.scene.children[0] as Mesh;
    const secondMesh = b.scene.children[0] as Mesh;
    expect(firstMesh.geometry).not.toBe(secondMesh.geometry);
    expect(firstMesh.material).not.toBe(secondMesh.material);
    expect(assets.modelDecode).toEqual({
      instantiateMs: expect.any(Number),
      parseMs: expect.any(Number),
      parses: 1,
      requests: 3,
      retainedBytes: 0,
    });
    expect(assets.release("model", "a/model.glb")).toBe(true);
    expect(assets.modelDecode?.retainedBytes).toBe(0);
    expect(assets.release("model", "b/model.glb")).toBe(true);
    expect(assets.modelDecode?.retainedBytes).toBe(0);
    assets.dispose();
  });

  it("holds only the two alias copies like bypass and parses a later alias again", async () => {
    serveManifest({
      "a/model.glb": modelEntry,
      "b/model.glb": modelEntry,
      "c/model.glb": modelEntry,
    });
    const parse = vi.spyOn(GLTFLoader.prototype, "parse");
    const shared = createAssetLoader();
    const [a, b] = await Promise.all([
      shared.model<AliasModel>("a/model.glb"),
      shared.model<AliasModel>("b/model.glb"),
    ]);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(shared.modelDecode?.retainedBytes).toBe(0);
    const one = liveDecodedBytes([a]);
    const sharedTwo = liveDecodedBytes([a, b]);
    expect(one).toBeGreaterThan(0);
    expect(sharedTwo).toBe(one * 2);
    const c = await shared.model<AliasModel>("c/model.glb");
    expect(parse).toHaveBeenCalledTimes(2);
    expect(liveDecodedBytes([a, b, c])).toBe(one * 3);
    expect(shared.modelDecode?.retainedBytes).toBe(0);
    parse.mockClear();
    const bypass = createAssetLoader({ shareModelDecode: false });
    const [ba, bb] = await Promise.all([
      bypass.model<AliasModel>("a/model.glb"),
      bypass.model<AliasModel>("b/model.glb"),
    ]);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(liveDecodedBytes([ba, bb])).toBe(sharedTwo);
    expect(bypass.modelDecode?.retainedBytes).toBe(0);
    shared.clear();
    bypass.clear();
    shared.dispose();
    bypass.dispose();
  });

  it("keeps incompatible requests on their current paths", async () => {
    const seen: string[] = [];
    const custom = createAssetLoader({
      model: async (url) => {
        seen.push(url);
        return { scene: new Group() };
      },
    });
    await Promise.all([custom.model("a/model.glb"), custom.model("b/model.glb")]);
    expect(seen).toHaveLength(2);
    expect(custom.modelDecode).toEqual({
      instantiateMs: 0,
      parseMs: 0,
      parses: 0,
      requests: 2,
      retainedBytes: 0,
    });

    const fetch = serveManifest({
      "a/model.glb": {
        ...modelEntry,
        sharedImages: [{ bytes: 1, output: "shared/images/x.png" }],
      },
      "b/model.glb": modelEntry,
    });
    const parse = vi.spyOn(GLTFLoader.prototype, "parse");
    const assets = createAssetLoader();
    await Promise.all([assets.model("a/model.glb"), assets.model("b/model.glb")]);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalled();
    expect(assets.modelDecode?.parses).toBe(2);
    expect(assets.modelDecode?.retainedBytes).toBe(0);
    assets.clear();
    assets.dispose();
  });

  it("leaves unique compiled models on their original parse count with no retained copy", async () => {
    const fetch = serveManifest({
      "a/model.glb": modelEntry,
      "b/model.glb": { ...modelEntry, output: "b/model.89abcdef.glb" },
    });
    const parse = vi.spyOn(GLTFLoader.prototype, "parse");
    const assets = createAssetLoader();
    await Promise.all([assets.model("a/model.glb"), assets.model("b/model.glb")]);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.filter(([url]) => url.endsWith(".glb"))).toHaveLength(2);
    expect(assets.modelDecode?.parses).toBe(2);
    expect(assets.modelDecode?.retainedBytes).toBe(0);
    assets.clear();
    assets.dispose();
  });

  it("validates the bypass and keeps one parse per logical name when it is off", async () => {
    expect(() => createAssetLoader({ shareModelDecode: "no" as never })).toThrow(TypeError);
    const logged: string[] = [];
    const info = vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    serveManifest({ "a/model.glb": modelEntry, "b/model.glb": modelEntry });
    const parse = vi.spyOn(GLTFLoader.prototype, "parse");
    const assets = createAssetLoader({ shareModelDecode: false });
    await Promise.all([assets.model("a/model.glb"), assets.model("b/model.glb")]);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(assets.modelDecode).toEqual({
      instantiateMs: 0,
      parseMs: expect.any(Number),
      parses: 2,
      reason: "assets.shareModelDecode is false",
      requests: 2,
      retainedBytes: 0,
    });
    expect(logged.filter((line) => line.startsWith("TN_ASSETS_MODEL_DECODE_OFF"))).toEqual([
      "TN_ASSETS_MODEL_DECODE_OFF: assets.shareModelDecode is false",
    ]);
    assets.clear();
    assets.dispose();
  });

  it("rejects malformed inputs as today and evicts a failed shared decode for retry", async () => {
    serveManifest(
      { "a/model.glb": modelEntry, "b/model.glb": modelEntry },
      new Uint8Array([1, 2, 3]),
    );
    const malformedParse = vi.spyOn(GLTFLoader.prototype, "parse");
    const broken = createAssetLoader();
    await expect(
      Promise.all([broken.model("a/model.glb"), broken.model("b/model.glb")]),
    ).rejects.toThrow();
    expect(malformedParse).toHaveBeenCalledTimes(2);
    expect(broken.modelDecode?.retainedBytes).toBe(0);
    broken.dispose();

    malformedParse.mockRestore();
    serveManifest({ "a/model.glb": modelEntry, "b/model.glb": modelEntry });
    const failed = vi.spyOn(GLTFLoader.prototype, "parse").mockImplementationOnce(function (
      this: GLTFLoader,
      _data: ArrayBuffer,
      _path: string,
      _loaded: unknown,
      error: (reason: Error) => void,
    ) {
      error(new Error("shared decode failed"));
      return this;
    } as never);
    const assets = createAssetLoader();
    await expect(assets.model("a/model.glb")).rejects.toThrow("shared decode failed");
    expect(assets.modelDecode?.parses).toBe(1);
    expect(assets.modelDecode?.retainedBytes).toBe(0);
    failed.mockRestore();
    const retried = await assets.model<{ scene: Group }>("a/model.glb");
    expect(retried.scene).toBeInstanceOf(Group);
    expect(assets.modelDecode?.parses).toBe(2);
    expect(assets.modelDecode?.retainedBytes).toBe(0);
    assets.clear();
    assets.dispose();
  });
});
