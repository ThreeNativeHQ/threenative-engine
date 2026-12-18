import type { IFlowMap } from "./types.js";

/**
 * Keep a grayscale copy of the color map for strand direction estimation.
 * The native solver uses at most 1024 pixels on the long edge in this mode.
 * UVs belong to triangle corners even where geometric vertices are welded.
 */
export function packFlowMap(
  image: { width: number; height: number },
  coords: Float32Array,
): IFlowMap | undefined {
  for (let i = 0; i < coords.length; i += 1) {
    const t = coords[i] as number;
    if (!Number.isFinite(t) || t < -0.00001 || t > 1.00001) return undefined;
  }
  if (typeof document === "undefined") return undefined;
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, k = 0; i < gray.length; i += 1, k += 4) {
    gray[i] = Math.round(
      0.2126 * (pixels[k] as number) +
        0.7152 * (pixels[k + 1] as number) +
        0.0722 * (pixels[k + 2] as number),
    );
  }
  const uv = Uint16Array.from(coords, (t) => Math.round(Math.max(0, Math.min(1, t)) * 65535));
  return { width, height, gray, uv };
}

export function validFlowMap(
  map: Partial<IFlowMap> | undefined,
  indexCount: number,
): map is IFlowMap {
  if (map === undefined) return false;
  const { width, height, gray, uv, coverage } = map;
  return (
    (coverage === undefined ||
      (coverage instanceof Uint8Array && coverage.length === indexCount / 3)) &&
    typeof width === "number" &&
    Number.isInteger(width) &&
    width > 0 &&
    width <= 1024 &&
    typeof height === "number" &&
    Number.isInteger(height) &&
    height > 0 &&
    height <= 1024 &&
    gray instanceof Uint8Array &&
    gray.length === width * height &&
    uv instanceof Uint16Array &&
    uv.length === 2 * indexCount
  );
}

/** Expand only the solver/worker payload. Refitting and undo keep the original map. */
export function unpackFlowMap(
  map: IFlowMap,
  indexCount: number,
): {
  triangleUv: Float32Array;
  baseColorTex: { width: number; height: number; rgba8: Uint8Array };
} {
  if (!validFlowMap(map, indexCount)) throw new Error("Invalid hair flow map.");
  const { width, height, gray, uv } = map;
  const rgba8 = new Uint8Array(gray.length * 4);
  for (let i = 0, k = 0; i < gray.length; i += 1, k += 4) {
    const value = gray[i] as number;
    rgba8[k] = value;
    rgba8[k + 1] = value;
    rgba8[k + 2] = value;
    rgba8[k + 3] = 255;
  }
  return {
    triangleUv: Float32Array.from(uv, (t) => t / 65535),
    baseColorTex: { width, height, rgba8 },
  };
}
