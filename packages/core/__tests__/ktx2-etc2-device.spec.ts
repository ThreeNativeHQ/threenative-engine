/**
 * A compiled KTX2 texture on a device whose only block format is ETC2, as an ARM GPU (a Chromebook) is:
 * KTX2Loader transcodes to ETC2 and the texture stays compressed and streamed. The launch failure this
 * guards was `TN_ASSETS_KTX2_UNSUPPORTED` on `ocean-normal.png`, when the owned renderer answered ETC2
 * false. A device with no block format at all still refuses by name.
 *
 * The bytes are real: the committed UASTC fixture goes through the installed Basis transcoder. Only the
 * transcoder worker is replaced, because the node environment has no `Worker`.
 */
import { readFileSync } from "node:fs";
import {
  BoxGeometry,
  CompressedTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  RGBA_BPTC_Format,
  RGB_ETC2_Format,
  type Texture,
  UnsignedByteType,
} from "three";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { WorkerPool } from "three/addons/utils/WorkerPool.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssetLoader } from "../src/assets.js";
import { transcodeKtx2 } from "./support/basis-transcode.js";

const FIXTURE = new Uint8Array(
  readFileSync(new URL("./fixtures/compressed-upload.ktx2", import.meta.url)),
);
/**
 * The same file with a linear transfer function, as a normal map's data format descriptor reads:
 * byte 14 of the descriptor is `transferFunction` (KHR_DF_TRANSFER_LINEAR 1; the fixture's is sRGB 2).
 */
const LINEAR = FIXTURE.slice();
LINEAR[new DataView(LINEAR.buffer).getUint32(48, true) + 14] = 1;
/** A 512 px linear normal map of ten UASTC levels: its 128 px and finer levels lie past the first read. */
const NORMAL = new Uint8Array(
  readFileSync(new URL("./fixtures/bumps-normal-512.ktx2", import.meta.url)),
);
const OUTPUT = "ocean-normal.5cbca7f5.ktx2";
/** Basis TranscoderFormat: ETC1 (three's RGB_ETC2 for an opaque file) and BC7_M5. */
const BASIS = { etc2: 0, bc: 7 } as const;

/** WebGPU devices by the block format the renderer reports: the Chromebook shape, a desktop, none. */
const devices = {
  etc2: {
    isWebGPURenderer: true,
    hasFeature: (name: string) => name === "texture-compression-etc2",
  },
  bc: { isWebGPURenderer: true, hasFeature: (name: string) => name === "texture-compression-bc" },
  none: { isWebGPURenderer: true, hasFeature: () => false },
};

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
 * Replaces the transcoder worker with the reply the real worker posts (KTX2Loader.js
 * `self.postMessage({ type: 'transcode', ... })`), from a real Basis transcode to the block the
 * worker picks for an opaque file: ETC1 as RGB_ETC2 on ETC2, BC7 on BC.
 */
function transcodeInProcess(block: "etc2" | "bc"): void {
  vi.spyOn(KTX2Loader.prototype, "init").mockResolvedValue(undefined as never);
  vi.spyOn(WorkerPool.prototype, "postMessage").mockImplementation(async (message: unknown) => {
    const bytes = new Uint8Array((message as { buffer: ArrayBuffer }).buffer);
    const result = await transcodeKtx2(bytes, BASIS[block]);
    return {
      data: {
        type: "transcode",
        data: {
          faces: [{ mipmaps: result.mipmaps, width: result.width, height: result.height }],
          width: result.width,
          height: result.height,
          hasAlpha: false,
          format: block === "etc2" ? RGB_ETC2_Format : RGBA_BPTC_Format,
          type: UnsignedByteType,
          dfdFlags: 0,
        },
      },
    } as never;
  });
}

async function load(
  device: "etc2" | "bc",
  bytes = FIXTURE,
  ranges = false,
  texturePoolBytes?: number,
): Promise<{
  texture: Texture;
  config: Record<string, boolean> | undefined;
  assets: ReturnType<typeof createAssetLoader>;
}> {
  serve(bytes, ranges);
  transcodeInProcess(device);
  const assets = createAssetLoader({
    basePath: "/assets",
    renderer: devices[device],
    ...(texturePoolBytes === undefined ? {} : { texturePoolBytes }),
  });
  await expect(assets.compressedTextures?.ready).resolves.toBeUndefined();
  const loader = (await assets.compressedTextures?.loader) as unknown as {
    workerConfig?: Record<string, boolean>;
  };
  return {
    texture: await assets.texture("ocean-normal.png"),
    config: loader?.workerConfig,
    assets,
  };
}

describe("compiled KTX2 on a device whose only block format is ETC2", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { bytes: FIXTURE, ranges: false, space: "srgb" },
    { bytes: FIXTURE, ranges: true, space: "srgb" },
    { bytes: LINEAR, ranges: false, space: "srgb-linear" },
    { bytes: LINEAR, ranges: true, space: "srgb-linear" },
  ])("stays a compressed ETC2 texture (ranged $ranges, $space)", async (arm) => {
    const { texture: control } = await load("bc", arm.bytes);
    vi.restoreAllMocks();
    const { texture, config } = await load("etc2", arm.bytes, arm.ranges);
    const etc2 = await transcodeKtx2(arm.bytes, BASIS.etc2);

    // KTX2Loader was told ETC2 alone, so it transcodes to ETC2 instead of refusing or going to RGBA32.
    expect(Object.entries(config ?? {}).filter(([, on]) => on)).toEqual([["etc2Supported", true]]);
    expect(texture).toBeInstanceOf(CompressedTexture);
    expect(texture.format).toBe(RGB_ETC2_Format);
    const levels = (texture as CompressedTexture).mipmaps as { data: Uint8Array | null }[];
    // Every authored level, byte for byte; a streamed load may hold its finest levels for later.
    expect(levels).toHaveLength(etc2.mipmaps.length);
    for (const [level, mip] of levels.entries())
      if (mip.data !== null || !arm.ranges)
        expect(Array.from(mip.data ?? [])).toEqual(Array.from(etc2.mipmaps[level]?.data ?? []));
    expect(levels.at(-1)?.data).not.toBeNull();
    // Same sampling semantics as the BC7 texture: colour space (a normal map stays linear), orientation.
    expect(control.colorSpace).toBe(arm.space);
    expect(texture.colorSpace).toBe(control.colorSpace);
    expect(texture.flipY).toBe(control.flipY);
    expect(texture.premultiplyAlpha).toBe(control.premultiplyAlpha);
  });

  it("counts RGB_ETC2 levels at 8 bytes a block in the texture pool, so a level that fits is promoted", async () => {
    // Resident 64 px tail: 343 blocks. The 128 px level adds 1024: 10 936 bytes at RGB_ETC2's 8 a
    // block fit a 12 000-byte pool; counted at 16 (21 872) they would not, and the level never comes.
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { texture, assets } = await load("etc2", NORMAL, true, 12_000);
    // Node's three holds only the resident levels: the finest one's width is the resident extent.
    const finest = () => (texture as CompressedTexture).image.width;
    expect(texture.format).toBe(RGB_ETC2_Format);
    expect(finest()).toBe(64);
    const scene = new Group();
    const mesh = new Mesh(new BoxGeometry(), new MeshBasicMaterial({ map: texture }));
    mesh.position.set(0, 0, -2);
    scene.add(mesh);
    scene.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(60, 1, 0.1, 1000);
    camera.updateMatrixWorld();
    await assets.startBackgroundFill();
    const show = () => {
      clock += 101;
      assets.updateTextureMips?.(scene, camera, 2048);
    };
    show();
    await vi.waitFor(() => {
      show();
      expect(finest()).toBe(128);
    });
    // The level that arrived is Basis's own ETC1 transcode of it; the 256 px level does not fit.
    const etc2 = await transcodeKtx2(NORMAL, BASIS.etc2);
    const promoted = (texture as CompressedTexture).mipmaps[0]?.data;
    expect(Array.from(promoted ?? [])).toEqual(Array.from(etc2.mipmaps[2]?.data ?? []));
    for (let frame = 0; frame < 5; frame += 1) show();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(finest()).toBe(128);
    assets.dispose();
  });

  it("keeps BC7 where the device reports BC", async () => {
    const { texture, config } = await load("bc");
    expect(Object.entries(config ?? {}).filter(([, on]) => on)).toEqual([["bptcSupported", true]]);
    expect(texture.format).toBe(RGBA_BPTC_Format);
  });

  it("refuses by name on a device that reports no block format", async () => {
    serve(FIXTURE);
    const assets = createAssetLoader({ basePath: "/assets", renderer: devices.none });
    await expect(assets.compressedTextures?.ready).rejects.toThrow(
      /^TN_ASSETS_KTX2_UNSUPPORTED: the webgpu renderer .* supports no compressed texture format/u,
    );
  });

  it("still rejects a corrupt compiled texture by name", async () => {
    serve(new Uint8Array(64));
    transcodeInProcess("etc2");
    const assets = createAssetLoader({ basePath: "/assets", renderer: devices.etc2 });
    await expect(assets.texture("ocean-normal.png")).rejects.toThrow(
      /TN_ASSETS_UNRESOLVED: 'ocean-normal\.png' could not be loaded/u,
    );
  });
});
