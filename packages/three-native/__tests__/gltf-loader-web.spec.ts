import { LoadingManager } from "three/src/loaders/LoadingManager.js";
import { afterEach, describe, expect, it, vi } from "vitest";

// PRD-617: the web GLTFLoader hands a model to the engine's own loader, which reads no files. A cooked
// model names its shared images by relative uri, so the page fetches them and passes the bytes along;
// without them the engine refused the model (TN_NATIVE_GLTF_IMAGE_UNSUPPORTED) and the game never booted.
const loadGltf = vi.hoisted(() =>
  vi.fn(
    (
      _bytes: Uint8Array,
      _files: ReadonlyMap<string, Uint8Array>,
      _immutableFiles?: ReadonlySet<string>,
    ) => ({
      animations: [],
      scene: { name: "scene" },
      scenes: [{ name: "scene" }],
    }),
  ),
);
// PRD-964: the engine answers whether it already holds a cooked shared image's decoded bytes.
const hasDecodedImage = vi.hoisted(() => vi.fn((_uri: string) => false));
vi.mock("three", async () => ({
  DefaultLoadingManager: (await import("three/src/loaders/LoadingManager.js"))
    .DefaultLoadingManager,
  __tnHasDecodedImage: hasDecodedImage,
  __tnLoadGltf: loadGltf,
}));

const { GLTFLoader, externalImageUris } = await import("../src/addons/gltf-loader-web.js");

function glb(json: object): ArrayBuffer {
  const text = new TextEncoder().encode(JSON.stringify(json));
  const padded = new Uint8Array(Math.ceil(text.length / 4) * 4).fill(0x20);
  padded.set(text);
  const out = new Uint8Array(20 + padded.length);
  const view = new DataView(out.buffer);
  out.set([0x67, 0x6c, 0x54, 0x46]);
  view.setUint32(4, 2, true);
  view.setUint32(8, out.length, true);
  view.setUint32(12, padded.length, true);
  view.setUint32(16, 0x4e4f534a, true);
  out.set(padded, 20);
  return out.buffer;
}

const MODEL = glb({
  asset: { version: "2.0" },
  images: [
    { uri: "shared/images/a%20b.jpg" },
    { uri: "data:image/png;base64,AAAA" },
    { bufferView: 0 },
    { uri: "shared/images/a%20b.jpg" },
  ],
});

// The asset cook's shared image: content-addressed, so the engine can key it by name (PRD-964).
const COOKED_URI = "shared/images/0123456789abcdef.uastc.ktx2";
const COOKED = glb({ asset: { version: "2.0" }, images: [{ uri: COOKED_URI }] });

afterEach(() => {
  vi.unstubAllGlobals();
  loadGltf.mockClear();
  hasDecodedImage.mockClear();
  hasDecodedImage.mockReturnValue(false);
});

describe("the web GLTFLoader's scenes", () => {
  // PRD-762: each LOD level of a cooked model is a named scene; core finds `fir_lod1` in `scenes`.
  it("returns every scene the engine loaded, the default scene among them", async () => {
    const scene = { name: "fir" };
    const levels = [scene, { name: "fir_lod1" }, { name: "fir_lod2" }];
    loadGltf.mockReturnValueOnce({ animations: [], scene, scenes: levels });
    const gltf = await new GLTFLoader().parseAsync(glb({ asset: { version: "2.0" } }), "assets/");
    expect(gltf.scenes.map((s) => (s as { name: string }).name)).toEqual([
      "fir",
      "fir_lod1",
      "fir_lod2",
    ]);
    expect(gltf.scenes).toContain(gltf.scene);
  });
});

describe("the web GLTFLoader's extras", () => {
  it("copies node and mesh extras to userData, as three assigns them", async () => {
    const object = (children: object[] = []) => ({ children, userData: {} as object });
    const [primitive, twin, child, root] = [object(), object(), object(), object()];
    const parent = object([primitive, twin, child]);
    const scene = { ...object([root, parent]), name: "s" };
    loadGltf.mockReturnValueOnce({ animations: [], scene, scenes: [scene] });
    const file = glb({
      asset: { version: "2.0" },
      meshes: [{ extras: { cloth: 1 }, primitives: [{}, {}] }],
      nodes: [{ extras: { plant: "oak" } }, { children: [2], mesh: 0 }, { extras: { seat: true } }],
      scenes: [{ nodes: [0, 1] }],
    });
    await new GLTFLoader().parseAsync(file, "assets/");
    expect(root.userData).toEqual({ plant: "oak" });
    expect(parent.userData).toEqual({});
    expect(child.userData).toEqual({ seat: true });
    expect(primitive.userData).toEqual({ cloth: 1 });
    expect(twin.userData).toEqual({ cloth: 1 });
  });
});

describe("the web GLTFLoader's loading manager", () => {
  it("resolves a model URL and tracks the model until decode completes", async () => {
    const manager = new LoadingManager();
    const done = vi.fn(() => expect(loadGltf).toHaveBeenCalledOnce());
    manager.onLoad = done;
    manager.onStart = vi.fn();
    manager.setURLModifier((url) => (url.endsWith(".glb") ? "/models/cached.glb" : url));
    const fetchModel = vi.fn(async (url: string) => {
      expect(done).not.toHaveBeenCalled();
      const bytes = url === "/models/cached.glb" ? MODEL : new Uint8Array([1]).buffer;
      return new Response(bytes);
    });
    vi.stubGlobal("fetch", fetchModel);

    await new GLTFLoader(manager).setPath("/assets/").loadAsync("level.glb");

    expect(fetchModel.mock.calls).toEqual([
      ["/models/cached.glb"],
      ["/assets/shared/images/a%20b.jpg"],
    ]);
    expect(loadGltf).toHaveBeenCalledOnce();
    expect(manager.onStart).toHaveBeenCalledOnce();
    expect(done).toHaveBeenCalledOnce();
  });

  it("stages external buffers and images from resolved URLs under their decoded file names", async () => {
    const manager = new LoadingManager();
    manager.setURLModifier((url) => url.replace("/models/", "/fixtures/"));
    const model = glb({
      asset: { version: "2.0" },
      buffers: [{ uri: "mesh%20data.bin", byteLength: 3 }],
      images: [{ uri: "shared/pixel.png" }],
    });
    const fetchFile = vi.fn(async (url: string) => {
      if (url === "/fixtures/model.glb") return new Response(model);
      if (url === "/fixtures/mesh%20data.bin") return new Response(new Uint8Array([1, 2, 3]));
      if (url === "/fixtures/shared/pixel.png") return new Response(new Uint8Array([4]));
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchFile);

    await new GLTFLoader(manager).loadAsync("/models/model.glb");

    const files = loadGltf.mock.calls[0]?.[1];
    expect(files?.get("mesh data.bin")).toEqual(new Uint8Array([1, 2, 3]));
    expect(files?.get("shared/pixel.png")).toEqual(new Uint8Array([4]));
    expect(hasDecodedImage).not.toHaveBeenCalled();
  });

  it("reports a decode failure and completes its tracked item", async () => {
    const manager = new LoadingManager();
    const error = new Error("decode failed");
    manager.onError = vi.fn();
    manager.onLoad = vi.fn();
    vi.stubGlobal("fetch", async () => new Response(glb({ asset: { version: "2.0" } })));
    loadGltf.mockImplementationOnce(() => {
      throw error;
    });

    await expect(new GLTFLoader(manager).loadAsync("broken.glb")).rejects.toBe(error);

    expect(manager.onError).toHaveBeenCalledExactlyOnceWith("broken.glb");
    expect(manager.onLoad).toHaveBeenCalledOnce();
  });
});

describe("the web GLTFLoader's image files", () => {
  it("names only the relative uris, once each", () => {
    expect(externalImageUris(MODEL)).toEqual(["shared/images/a%20b.jpg"]);
    expect(externalImageUris(JSON.stringify({ images: [{ uri: "x.png" }] }))).toEqual(["x.png"]);
    expect(externalImageUris(new ArrayBuffer(3))).toEqual([]);
  });

  it("fetches them beside the model and hands the engine their bytes by decoded uri", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return {
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
        headers: new Headers({ "content-type": "image/jpeg" }),
        ok: true,
        status: 200,
      };
    });
    const gltf = await new GLTFLoader().parseAsync(MODEL, "assets/");
    expect(gltf.nativeImageUris).toEqual([
      "assets/shared/images/a%20b.jpg",
      undefined,
      undefined,
      "assets/shared/images/a%20b.jpg",
    ]);
    expect(fetched).toEqual(["assets/shared/images/a%20b.jpg"]);
    expect(loadGltf).toHaveBeenCalledTimes(1);
    const files = loadGltf.mock.calls[0]?.[1];
    expect([...(files?.keys() ?? [])]).toEqual(["shared/images/a b.jpg"]);
    expect([...(files?.get("shared/images/a b.jpg") ?? [])]).toEqual([1, 2, 3]);
  });

  // PRD-860: core serves a KTX2's resident mips here; an image it declines is fetched as usual.
  it("takes an image's bytes from imageSource when it answers, and fetches when it does not", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return {
        arrayBuffer: async () => new Uint8Array([9]).buffer,
        headers: new Headers({ "content-type": "image/jpeg" }),
        ok: true,
        status: 200,
      };
    });
    const served = new GLTFLoader();
    served.imageSource = async () => new Uint8Array([7, 7]);
    await served.parseAsync(MODEL, "image-source/a/");
    expect(fetched).toEqual([]);
    expect([...(loadGltf.mock.calls.at(-1)?.[1]?.get("shared/images/a b.jpg") ?? [])]).toEqual([
      7, 7,
    ]);

    const declined = new GLTFLoader();
    declined.imageSource = async () => undefined;
    await declined.parseAsync(MODEL, "image-source/b/");
    expect(fetched).toEqual(["image-source/b/shared/images/a%20b.jpg"]);
  });

  // The Strata forest loads ten spruce models at once that share one 12 MB atlas: ten fetches of it,
  // 835 MB of a 1,051 MB load, before this.
  it("fetches an image once while models that share it load at the same time", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return {
        arrayBuffer: async () => new Uint8Array([7]).buffer,
        headers: new Headers({ "content-type": "image/png" }),
        ok: true,
        status: 200,
      };
    });
    await Promise.all([
      new GLTFLoader().parseAsync(MODEL, "shared-load/a/"),
      new GLTFLoader().parseAsync(MODEL, "shared-load/a/"),
      new GLTFLoader().parseAsync(MODEL, "shared-load/b/../a/"),
    ]);
    expect(fetched).toEqual(["shared-load/a/shared/images/a%20b.jpg"]);
    expect(loadGltf).toHaveBeenCalledTimes(3);
    for (const call of loadGltf.mock.calls)
      expect([...(call[1].get("shared/images/a b.jpg") ?? [])]).toEqual([7]);
  });

  // PRD-964 AC-1: a cooked shared image the engine has already decoded costs no fetch and no Wasm copy.
  it("fetches a cooked shared image once when the engine does not hold it, and never when it does", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return {
        arrayBuffer: async () => new Uint8Array([4, 5]).buffer,
        headers: new Headers({ "content-type": "image/ktx2" }),
        ok: true,
        status: 200,
      };
    });

    await new GLTFLoader().parseAsync(COOKED, "cooked/miss/");
    expect(fetched).toEqual([`cooked/miss/${COOKED_URI}`]);
    expect(hasDecodedImage).toHaveBeenCalledExactlyOnceWith(COOKED_URI);
    const missed = loadGltf.mock.calls.at(-1);
    expect([...(missed?.[1].get(COOKED_URI) ?? [])]).toEqual([4, 5]);
    // The fetched bytes are the cook's whole file, so the engine may keep them as the resident image.
    expect(missed?.[2]?.has(COOKED_URI)).toBe(true);

    hasDecodedImage.mockReturnValue(true);
    vi.stubGlobal("fetch", () => {
      throw new Error("no fetch expected for a resident image");
    });
    await new GLTFLoader().parseAsync(COOKED, "cooked/hit/");
    const hit = loadGltf.mock.calls.at(-1);
    expect(hit?.[1].get(COOKED_URI)?.byteLength).toBe(0);
    expect(hit?.[2]?.has(COOKED_URI)).toBe(true);
  });

  // A host-supplied partial image is not the cook's whole file: the loader never probes for it and must
  // not tell the engine it is immutable (it would be adopted as the resident cook output).
  it("takes imageSource bytes for a cooked image without probing and without the immutable marker", async () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("no fetch expected");
    });
    hasDecodedImage.mockReturnValue(true);
    const loader = new GLTFLoader();
    loader.imageSource = async () => new Uint8Array([7, 7]);
    await loader.parseAsync(COOKED, "supplied/");
    expect(hasDecodedImage).not.toHaveBeenCalled();
    const call = loadGltf.mock.calls.at(-1);
    expect([...(call?.[1].get(COOKED_URI) ?? [])]).toEqual([7, 7]);
    expect(call?.[2]).toBeUndefined();
  });

  // The engine can drop a shared image between the probe and its staging; the loader fetches it and retries.
  it("fetches an evicted image and loads the model again rather than failing", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return {
        arrayBuffer: async () => new Uint8Array([3]).buffer,
        headers: new Headers({ "content-type": "image/ktx2" }),
        ok: true,
        status: 200,
      };
    });
    hasDecodedImage.mockReturnValue(true);
    loadGltf.mockRejectedValueOnce(new Error("TN_WASM_GLTF_IMAGE_EVICTED"));
    const gltf = await new GLTFLoader().parseAsync(COOKED, "evicted/");
    expect(gltf.scene).toBeDefined();
    expect(fetched).toEqual([`evicted/${COOKED_URI}`]);
    expect(loadGltf).toHaveBeenCalledTimes(2);
    const retried = loadGltf.mock.calls.at(-1);
    expect([...(retried?.[1].get(COOKED_URI) ?? [])]).toEqual([3]);
    expect(retried?.[2]?.has(COOKED_URI)).toBe(true);
  });

  it("fails by name when an image file is missing, rather than loading the model bare", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 404 }));
    await expect(new GLTFLoader().parseAsync(MODEL, "assets/")).rejects.toThrow(
      "TN_WASM_GLTF_FETCH: 404 assets/shared/images/a%20b.jpg",
    );
    expect(loadGltf).not.toHaveBeenCalled();
  });

  // PRD-637: a dev server answers a missing file with its index.html and a 200 (Vite's SPA fallback).
  // Those bytes reached the engine as the image, which then refused the model as "undecoded images".
  it("fails by name when the server answers an image with a page, rather than handing the engine HTML", async () => {
    vi.stubGlobal("fetch", async () => ({
      arrayBuffer: async () => new TextEncoder().encode("<!doctype html>").buffer,
      headers: new Headers({ "content-type": "text/html" }),
      ok: true,
      status: 200,
    }));
    await expect(new GLTFLoader().parseAsync(MODEL, "assets/")).rejects.toThrow(
      "TN_WASM_GLTF_FETCH: text/html assets/shared/images/a%20b.jpg",
    );
    expect(loadGltf).not.toHaveBeenCalled();
  });

  it("loads a model with no image files without a fetch", async () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("no fetch expected");
    });
    await new GLTFLoader().parseAsync(glb({ asset: { version: "2.0" } }), "");
    expect(loadGltf).toHaveBeenCalledWith(expect.any(Uint8Array), new Map());
  });

  // PRD-861: core wires three's MeshoptDecoder for every model that declares meshopt, and the web bake
  // emits meshopt for this engine. The engine's own loader decodes the mesh; the JS decoder reads only a
  // hosted LOD chain's compressed index views (model-lod-engine-loader.spec.ts).
  it("takes a meshopt decoder and hands a meshopt model to the engine", async () => {
    const loader = new GLTFLoader();
    const decoder = { decodeGltfBuffer: () => undefined, ready: Promise.resolve() };
    expect(loader.setMeshoptDecoder(decoder)).toBe(loader);
    await loader.parseAsync(
      glb({ asset: { version: "2.0" }, extensionsUsed: ["EXT_meshopt_compression"] }),
      "",
    );
    expect(loadGltf).toHaveBeenCalledTimes(1);
  });

  it("takes a KTX2 loader and hands a KHR_texture_basisu model to the engine", async () => {
    const loader = new GLTFLoader();
    expect(loader.setKTX2Loader({})).toBe(loader);
    await loader.parseAsync(
      glb({ asset: { version: "2.0" }, extensionsUsed: ["KHR_texture_basisu"] }),
      "",
    );
    expect(loadGltf).toHaveBeenCalledTimes(1);
  });

  it("refuses a plugin it does not host by name, rather than skipping it", async () => {
    const loader = new GLTFLoader().register(() => ({ name: "KHR_other" }));
    await expect(loader.parseAsync(glb({ asset: { version: "2.0" } }), "")).rejects.toThrow(
      "TN_NATIVE_GLTF_PLUGIN_UNSUPPORTED",
    );
    expect(loadGltf).not.toHaveBeenCalled();
  });
});
