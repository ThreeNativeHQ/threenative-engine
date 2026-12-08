/**
 * A GPU that exposes no BC, ETC2 or ASTC feature still loads compiled KTX2 textures: three's
 * transcoder targets RGBA32, and core hands that result to the renderer as an uncompressed
 * `DataTexture`. The owned engine uploads only BC7 and ETC2 blocks as a `CompressedTexture`. The
 * Chromebook launch failure was `TN_ASSETS_KTX2_UNSUPPORTED` on `ocean-normal.png`.
 *
 * The bytes are real: the committed UASTC fixture goes through the installed Basis transcoder. Only
 * the transcoder worker is replaced, because the node environment has no `Worker`.
 */
import { readFileSync } from "node:fs";
import {
  CompressedTexture,
  DataTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  RGBAFormat,
  RGBA_BPTC_Format,
  type Texture,
  UnsignedByteType,
} from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { WorkerPool } from "three/addons/utils/WorkerPool.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssetLoader, createKtx2Loader } from "../src/assets.js";
import { transcodeKtx2ToBc7, transcodeKtx2ToRgba32 } from "./support/basis-transcode.js";

const FIXTURE = new Uint8Array(
  readFileSync(new URL("./fixtures/compressed-upload.ktx2", import.meta.url)),
);
/**
 * The same file with a linear transfer function, as a normal map's data format descriptor reads:
 * byte 14 of the descriptor is `transferFunction` (KHR_DF_TRANSFER_LINEAR 1; the fixture's is sRGB 2).
 */
const LINEAR = FIXTURE.slice();
LINEAR[new DataView(LINEAR.buffer).getUint32(48, true) + 14] = 1;
/** One 30 px level, encoded by the asset pipeline's Basis encoder: sides that are not a multiple of 4. */
const SINGLE_LEVEL_30PX = new Uint8Array(
  readFileSync(new URL("./fixtures/single-level-30px.ktx2", import.meta.url)),
);
const OUTPUT = "ocean-normal.5cbca7f5.ktx2";

/** The Chromebook shape: a WebGPU renderer whose device reports no compressed texture feature. */
const webgpuWithout = { isWebGPURenderer: true, hasFeature: () => false };
const webgpuWithBc = {
  isWebGPURenderer: true,
  hasFeature: (name: string) => name === "texture-compression-bc",
};
const webglWithout = { extensions: { has: () => false } };

/** The compiled build's manifest and one `.ktx2`, served whole or by `Range`. */
function serve(bytes: Uint8Array, ranges = false): void {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("assets.manifest.json"))
      return new Response(
        JSON.stringify({ version: 1, entries: { "ocean-normal.png": { output: OUTPUT } } }),
      );
    const bounds = /^bytes=(\d+)-(\d+)$/u.exec(new Headers(init?.headers).get("range") ?? "");
    if (!ranges || bounds === null) return new Response(bytes.slice());
    const end = Math.min(Number(bounds[2]), bytes.byteLength - 1);
    return new Response(bytes.slice(Number(bounds[1]), end + 1), {
      status: 206,
      headers: { "content-range": `bytes ${bounds[1]}-${String(end)}/${bytes.byteLength}` },
    });
  });
}

/**
 * Replaces the transcoder worker with the same reply the real worker posts (KTX2Loader.js
 * `self.postMessage({ type: 'transcode', ... })`), built from a real Basis transcode of the bytes
 * to the target the worker would pick: BC7 with `texture-compression-bc`, else RGBA32.
 */
function transcodeInProcess(bc7: boolean): void {
  vi.spyOn(KTX2Loader.prototype, "init").mockResolvedValue(undefined as never);
  vi.spyOn(WorkerPool.prototype, "postMessage").mockImplementation(async (message: unknown) => {
    const bytes = new Uint8Array((message as { buffer: ArrayBuffer }).buffer);
    const result = bc7 ? await transcodeKtx2ToBc7(bytes) : await transcodeKtx2ToRgba32(bytes);
    return {
      data: {
        type: "transcode",
        data: {
          faces: [{ mipmaps: result.mipmaps, width: result.width, height: result.height }],
          width: result.width,
          height: result.height,
          hasAlpha: false,
          format: bc7 ? RGBA_BPTC_Format : RGBAFormat,
          type: UnsignedByteType,
          dfdFlags: 0,
        },
      },
    } as never;
  });
}

async function load(renderer: object, ranges = false, bytes = FIXTURE): Promise<Texture> {
  serve(bytes, ranges);
  transcodeInProcess(renderer === webgpuWithBc);
  const assets = createAssetLoader({ basePath: "/assets", renderer });
  await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();
  return assets.texture("ocean-normal.png");
}

describe("compiled KTX2 on a GPU with no compressed texture format", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { renderer: webgpuWithout, kind: "webgpu", ranges: false, bytes: FIXTURE, space: "srgb" },
    { renderer: webgpuWithout, kind: "webgpu", ranges: true, bytes: FIXTURE, space: "srgb" },
    { renderer: webgpuWithout, kind: "webgpu", ranges: false, bytes: LINEAR, space: "srgb-linear" },
    { renderer: webglWithout, kind: "webgl2", ranges: false, bytes: FIXTURE, space: "srgb" },
  ])("loads as uncompressed RGBA8 and says so ($kind, ranged $ranges, $space)", async (arm) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const control = await load(webgpuWithBc, false, arm.bytes);
    vi.restoreAllMocks();
    const fallbackWarn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const texture = await load(arm.renderer, arm.ranges, arm.bytes);
    const level0 = (await transcodeKtx2ToRgba32(FIXTURE)).mipmaps[0];

    expect(texture).toBeInstanceOf(DataTexture);
    expect((texture as CompressedTexture).isCompressedTexture).not.toBe(true);
    expect(texture.format).toBe(RGBAFormat);
    expect(texture.type).toBe(UnsignedByteType);
    // Every texel the transcoder produced reaches the GPU: no blank or missing texture.
    const image = (texture as DataTexture).image;
    expect(image.width).toBe(level0?.width);
    expect(image.height).toBe(level0?.height);
    expect(Array.from(image.data as Uint8Array)).toEqual(Array.from(level0?.data ?? []));
    expect(level0?.data.some((value) => value !== 0)).toBe(true);
    // Same sampling semantics as the compressed texture: colour space, orientation, a mip chain.
    expect(control.colorSpace).toBe(arm.space);
    expect(texture.colorSpace).toBe(control.colorSpace);
    expect(texture.flipY).toBe(control.flipY);
    expect(texture.premultiplyAlpha).toBe(control.premultiplyAlpha);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.minFilter).toBe(LinearMipmapLinearFilter);
    expect(fallbackWarn).toHaveBeenCalledWith(
      expect.stringMatching(
        new RegExp(`^TN_ASSETS_KTX2_UNCOMPRESSED: the ${arm.kind} renderer .*RGBA8`, "u"),
      ),
    );
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/TN_ASSETS_KTX2_UNCOMPRESSED/u));
  });

  it("keeps the compressed fast path where the device has a block format", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const texture = (await load(webgpuWithBc)) as CompressedTexture;
    const bc7 = await transcodeKtx2ToBc7(FIXTURE);

    expect(texture).toBeInstanceOf(CompressedTexture);
    expect(texture.format).toBe(RGBA_BPTC_Format);
    expect(texture.mipmaps.map((mip) => mip.data.byteLength)).toEqual(
      bc7.mipmaps.map((mip) => mip.data.byteLength),
    );
    expect(warn).not.toHaveBeenCalledWith(expect.stringMatching(/TN_ASSETS_KTX2_UNCOMPRESSED/u));
  });

  // three reports a single level's block-rounded size (32 px) while RGBA32 carries 30x30 texels.
  it("sizes a single-level texture by its texels, not three's block-rounded level", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const texture = (await load(webgpuWithout, false, SINGLE_LEVEL_30PX)) as DataTexture;
    const level0 = (await transcodeKtx2ToRgba32(SINGLE_LEVEL_30PX)).mipmaps[0];

    expect([level0?.width, level0?.data.byteLength]).toEqual([32, 30 * 30 * 4]);
    expect(texture).toBeInstanceOf(DataTexture);
    expect([texture.image.width, texture.image.height]).toEqual([30, 30]);
    expect(texture.image.data?.byteLength).toBe(30 * 30 * 4);
    expect(texture.generateMipmaps).toBe(false);
    expect(texture.minFilter).toBe(LinearFilter);
  });

  it("fails by name when three's loader no longer has the hook the fallback needs", async () => {
    const hook = Reflect.get(KTX2Loader.prototype, "_createTextureFrom");
    Reflect.deleteProperty(KTX2Loader.prototype, "_createTextureFrom");
    try {
      await expect(createKtx2Loader({ renderer: webgpuWithout })).rejects.toThrow(
        /TN_ASSETS_KTX2_LOADER_CHANGED/u,
      );
    } finally {
      Reflect.set(KTX2Loader.prototype, "_createTextureFrom", hook);
    }
  });

  it("still rejects a corrupt compiled texture by name", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    serve(new Uint8Array(64));
    transcodeInProcess(false);
    const assets = createAssetLoader({ basePath: "/assets", renderer: webgpuWithout });
    await expect(assets.texture("ocean-normal.png")).rejects.toThrow(
      /TN_ASSETS_UNRESOLVED: 'ocean-normal\.png' could not be loaded/u,
    );
  });

  it("still rejects a transcoder failure by name", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    serve(FIXTURE);
    vi.spyOn(KTX2Loader.prototype, "init").mockResolvedValue(undefined as never);
    vi.spyOn(WorkerPool.prototype, "postMessage").mockResolvedValue({
      data: { type: "error", error: "transcode failed", data: {} },
    } as never);
    const assets = createAssetLoader({ basePath: "/assets", renderer: webgpuWithout });
    await expect(assets.texture("ocean-normal.png")).rejects.toThrow(/transcode failed/u);
  });
});
