import { type Camera, Color, HalfFloatType, RenderTarget, type Scene } from "three";
import { linearPng } from "./linear-png.js";

/** The renderer calls an alpha capture makes: three's WebGPURenderer and the owned engine both have them. */
export interface IAlphaCaptureRenderer {
  getRenderTarget(): unknown;
  setRenderTarget(target: RenderTarget | null): void;
  getClearColor(target: Color): Color;
  getClearAlpha(): number;
  setClearColor(color: Color, alpha: number): void;
  clear(): void;
  render(scene: Scene, camera: Camera): void;
  readRenderTargetPixelsAsync(
    target: RenderTarget,
    x: number,
    y: number,
    width: number,
    height: number,
  ): Promise<ArrayLike<number>>;
}

export interface IAlphaFrame {
  readonly width: number;
  readonly height: number;
  /** Straight (not premultiplied) RGBA8, sRGB-encoded, top row first. */
  readonly rgba: Uint8Array;
  readonly png: Uint8Array;
}

/** IEEE half bits to a number; three's DataUtils is not on the owned engine. */
const half = (bits: number) => {
  const exponent = (bits >> 10) & 31;
  const value =
    exponent === 0
      ? (bits & 1023) * 2 ** -24
      : exponent === 31
        ? Number.POSITIVE_INFINITY
        : (1 + (bits & 1023) / 1024) * 2 ** (exponent - 15);
  return bits & 32768 ? -value : value;
};

const encode = (linear: number) =>
  Math.round(255 * (linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055));

/**
 * Renders `scene` into a half-float target cleared to alpha 0 and reads it back as a transparent PNG.
 * The target is `supersample` times the frame on each side, with no MSAA (the owned engine has no
 * multisampled target), and each block of texels is averaged into one pixel: 2 gives 4 coverage
 * samples a pixel. Blending into the zero clear and the average both leave colour premultiplied by
 * coverage, so each pixel is divided by its alpha: the edge keeps the surface colour instead of a
 * dark fringe. The frame is scene-linear at `exposure`, with no tone curve,
 * sRGB-encoded. The background is hidden for the capture and restored, as are the renderer's
 * target and clear colour. Hide opaque backdrops before the call; they are scene content.
 * @situation export a portrait or turntable frame with a transparent background for compositing
 * @requires npm i @threenative/metahuman
 * @example const { png } = await captureAlphaFrame(renderer, scene, camera, 1280, 720);
 */
export async function captureAlphaFrame(
  renderer: IAlphaCaptureRenderer,
  scene: Scene,
  camera: Camera,
  width: number,
  height: number,
  { supersample = 2, exposure = 1 }: { supersample?: number; exposure?: number } = {},
): Promise<IAlphaFrame> {
  const k = supersample;
  if (
    !(exposure > 0) ||
    !Number.isInteger(k) ||
    k < 1 ||
    k > 4 ||
    !Number.isSafeInteger(width) ||
    width < 1 ||
    !Number.isSafeInteger(height) ||
    height < 1
  )
    throw Error("Invalid alpha capture options.");
  const target = new RenderTarget(width * k, height * k, { type: HalfFloatType });
  const previous = renderer.getRenderTarget() as RenderTarget | null;
  const clearColor = renderer.getClearColor(new Color());
  const clearAlpha = renderer.getClearAlpha();
  const background = scene.background;
  try {
    // Restored before the readback await: the game keeps drawing frames while it is in flight.
    try {
      scene.background = null;
      renderer.setClearColor(new Color(0, 0, 0), 0);
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, camera);
    } finally {
      scene.background = background;
      renderer.setRenderTarget(previous);
      renderer.setClearColor(clearColor, clearAlpha);
    }
    const read = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width * k, height * k);
    if (read.length !== width * height * k * k * 4)
      throw Error("Alpha capture read the wrong size.");
    // A half-float target reads back as its raw half bits.
    const value =
      read instanceof Uint16Array
        ? (i: number) => half(read[i] as number)
        : (i: number) => read[i] as number;
    const rgba = new Uint8Array(width * height * 4);
    const sum = [0, 0, 0, 0];
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        sum.fill(0);
        for (let sy = 0; sy < k; sy++)
          for (let sx = 0; sx < k; sx++) {
            const t = ((y * k + sy) * width * k + x * k + sx) * 4;
            for (let c = 0; c < 4; c++) sum[c] = (sum[c] as number) + Math.max(0, value(t + c));
          }
        const alpha = Math.min(1, (sum[3] as number) / (k * k));
        if (alpha * 255 < 0.5) continue;
        const i = (y * width + x) * 4;
        for (let c = 0; c < 3; c++)
          rgba[i + c] = encode(Math.min(1, ((sum[c] as number) * exposure) / (k * k) / alpha));
        rgba[i + 3] = Math.round(alpha * 255);
      }
    return { width, height, rgba, png: linearPng(rgba, width, height, 4) };
  } finally {
    target.dispose();
  }
}
