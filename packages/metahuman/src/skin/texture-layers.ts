import { MetaHumanAssetError } from "../errors.js";
import { bodyVariationMap } from "./body-variation.js";
import {
  type ISkinAssetEntry,
  type ISkinAssetLoadOptions,
  SKIN_ASSETS,
  loadSkinAsset,
} from "./r2-assets.js";

/** Side of the 3-layer dermis array and its face-map photo layer, in texels. */
export const SKIN_MAP_SIZE = 384;
/** Largest allowed side for a packed `DataArrayTexture`. */
export const SKIN_LIBRARY_MAX_SIZE = 2048;

/** The eight chest and collar overlay slots the 8-layer `DataArrayTexture` carries. */
export const SKIN_LAYER_SLOTS = [
  "mapChestBaseColor",
  "mapChestNormal",
  "mapChestCavity",
  "mapBodyUnderwearBaseColor",
  "mapBodyUnderwearNormal",
  "mapBodyUnderwearMask",
  "mapChestUnderwearBaseColor",
  "mapChestUnderwearNormal",
] as const;

/** One image plane offered to the layer packer: RGBA8 pixels, row-major. */
export interface ISkinLayerSource {
  readonly key: string;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** A packed same-size layer stack ready for one `DataArrayTexture`. */
export interface IPackedSkinLayers {
  readonly data: Uint8Array;
  readonly size: number;
  readonly depth: number;
  readonly indices: Readonly<Record<string, number>>;
}

/** The optional inputs of the 3-layer 384² dermis array: layer 0 stamp, layer 1 face photo map, layer 2 variation. */
export interface IDermisLayers {
  /** Dermal stamp atlas, 384² RGBA8. Omitted leaves layer 0 empty. */
  readonly stamp?: Uint8Array | Uint8ClampedArray | null;
  /** Photo pigment/cavity/roughness map, 384² RGB8. Omitted leaves layer 1 empty. */
  readonly faceMap?: Uint8Array | null;
  /** Body-variation atlas, 384² RGBA8. Default `bodyVariationMap()`. */
  readonly variation?: Uint8Array | null;
}

/** The packed 3-layer dermis `DataArrayTexture` payload. */
export interface IPackedDermis {
  readonly data: Uint8Array;
  readonly size: number;
  readonly depth: number;
}

/** A cosine-blended, overlapping library sample: layer 0 colour+roughness, layer 1 authored slopes. */
export interface IPackedLibrarySample {
  readonly data: Uint8Array;
  readonly width: number;
  readonly mean: readonly number[];
}

/** The three verified Soft Porcelain v1 PNG payloads. */
export interface ISoftPorcelainMaps {
  readonly color: Uint8Array;
  readonly gray: Uint8Array;
  readonly normal: Uint8Array;
}

/** Which Soft Porcelain v1 map assets a load verifies against. */
export interface ISoftPorcelainAssets {
  readonly color: ISkinAssetEntry;
  readonly gray: ISkinAssetEntry;
  readonly normal: ISkinAssetEntry;
}

/** Options for the lazy Soft Porcelain v1 load, with test/override asset entries. */
export interface ISoftPorcelainLoadOptions extends ISkinAssetLoadOptions {
  readonly assets?: ISoftPorcelainAssets;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_INDEX = new Map([...BASE64].map((char, index) => [char, index] as const));
const BASE64_SHAPE = /^[A-Za-z0-9+/]*={0,2}$/u;

function encodeBase64(bytes: Uint8Array): string {
  let output = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    output += BASE64[a >> 2] ?? "";
    output += BASE64[((a & 3) << 4) | ((b ?? 0) >> 4)] ?? "";
    output += b === undefined ? "=" : (BASE64[((b & 15) << 2) | ((c ?? 0) >> 6)] ?? "");
    output += c === undefined ? "=" : (BASE64[c & 63] ?? "");
  }
  return output;
}

function decodeBase64(text: string): Uint8Array {
  if (text.length % 4 !== 0 || !BASE64_SHAPE.test(text))
    throw new MetaHumanAssetError("TN_MH_SCHEMA", "face map is not valid base64");
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const output = new Uint8Array((text.length / 4) * 3 - padding);
  let cursor = 0;
  for (let i = 0; i < text.length; i += 4) {
    const a = BASE64_INDEX.get(text[i] ?? "") ?? -1;
    const b = BASE64_INDEX.get(text[i + 1] ?? "") ?? -1;
    const c = text[i + 2] === "=" ? 0 : (BASE64_INDEX.get(text[i + 2] ?? "") ?? -1);
    const d = text[i + 3] === "=" ? 0 : (BASE64_INDEX.get(text[i + 3] ?? "") ?? -1);
    if (a < 0 || b < 0 || c < 0 || d < 0)
      throw new MetaHumanAssetError("TN_MH_SCHEMA", "face map is not valid base64");
    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (cursor < output.length) output[cursor++] = (triple >> 16) & 255;
    if (cursor < output.length) output[cursor++] = (triple >> 8) & 255;
    if (cursor < output.length) output[cursor++] = triple & 255;
  }
  return output;
}

/**
 * Packs the 384² three-channel face photo map (pigment absorption, red chroma, roughness) into a
 * portable base64 string, so the stored look carries no binary asset.
 *
 * @situation store a face photo pigment/cavity/roughness map inside a project look document
 * @constraint the payload must be exactly 384×384×3 bytes; encoding never touches a platform base64 global
 * @requires npm i @threenative/metahuman
 * @example const stored = packFaceMap(new Uint8Array(384 * 384 * 3));
 */
export function packFaceMap(data: Uint8Array): string {
  if (data.length !== SKIN_MAP_SIZE * SKIN_MAP_SIZE * 3)
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `face map is ${data.length} bytes, expected ${SKIN_MAP_SIZE * SKIN_MAP_SIZE * 3}`,
    );
  return encodeBase64(data);
}

/**
 * Reverses {@link packFaceMap}, refusing a wrong length or a malformed base64 payload.
 *
 * @situation restore the 384² face photo pigment map from a saved look
 * @constraint a wrong string length, malformed base64 or decoded length mismatch throws TN_MH_SCHEMA
 * @requires npm i @threenative/metahuman
 * @example const pixels = unpackFaceMap(stored);
 */
export function unpackFaceMap(value: string): Uint8Array {
  const bytes = SKIN_MAP_SIZE * SKIN_MAP_SIZE * 3;
  if (typeof value !== "string" || value.length !== 4 * Math.ceil(bytes / 3))
    throw new MetaHumanAssetError("TN_MH_SCHEMA", "face map has the wrong encoded length");
  const data = decodeBase64(value);
  if (data.length !== bytes)
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      `face map decoded to ${data.length} bytes, expected ${bytes}`,
    );
  return data;
}

/**
 * Packs a 2048² Soft Porcelain library sample, overlap-blended at the opposite edges in both
 * directions, into a two-layer texel block: layer 0 holds sRGB colour plus roughness, layer 1
 * holds the authored normal slopes and a second derivative from the gray map. The returned mean
 * carries the six channel averages the shader calibrates against.
 *
 * @situation build the repeating two-layer library detail texture from a color, gray and normal photo
 * @constraint all three maps are square RGBA buffers of `size`; overlap is 2..size/2 and the output side is `size - overlap`
 * @requires npm i @threenative/metahuman
 * @example const sample = packLibrarySample(color, gray, normal, 2048, 144);
 */
export function packLibrarySample(
  color: Uint8Array,
  gray: Uint8Array,
  normal: Uint8Array,
  size: number,
  overlap: number,
): IPackedLibrarySample {
  const planes = size * size * 4;
  if (
    !Number.isInteger(size) ||
    !Number.isInteger(overlap) ||
    overlap < 2 ||
    2 * overlap >= size ||
    [color, gray, normal].some((plane) => plane.length !== planes)
  )
    throw new MetaHumanAssetError(
      "TN_MH_SCHEMA",
      "skin library sample maps must all be size × size RGBA with 2 <= overlap < size / 2",
    );
  const width = size - overlap;
  const plane = width * width * 4;
  const pixels = new Uint8ClampedArray(plane * 2);
  const blend = Float32Array.from({ length: width }, (_, i) =>
    i < overlap ? 0.5 - 0.5 * Math.cos((Math.PI * i) / overlap) : 1,
  );
  const sums = new Float64Array(6);
  const maps = [color, color, color, gray, normal, normal];
  const channels = [0, 1, 2, 1, 0, 1];
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = blend[x] ?? 1;
      const b = blend[y] ?? 1;
      const o = (x + y * width) * 4;
      const i = (x + y * size) * 4;
      const j = x < overlap ? i + 4 * width : i;
      const k = y < overlap ? i + 4 * width * size : i;
      const l = k + j - i;
      for (let u = 0; u < 6; u += 1) {
        const source = maps[u] as Uint8Array;
        const h = channels[u] ?? 0;
        const dest = o + (u < 4 ? u : plane + u - 4);
        const value =
          b * (a * (source[i + h] ?? 0) + (1 - a) * (source[j + h] ?? 0)) +
          (1 - b) * (a * (source[k + h] ?? 0) + (1 - a) * (source[l + h] ?? 0));
        pixels[dest] = value;
        sums[u] = (sums[u] ?? 0) + pixels[dest];
      }
    }
  }
  const mean = Array.from(sums, (sum) => sum / (width * width * 255));
  // Differentiate after tiling so the gradient wraps at the boundary.
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4 + 3;
      const right = x === width - 1 ? i + 4 - 4 * width : i + 4;
      const left = x === 0 ? i + 4 * width - 4 : i - 4;
      const down = y === width - 1 ? i + 4 * width - plane : i + 4 * width;
      const up = y === 0 ? i + plane - 4 * width : i - 4 * width;
      pixels[i - 1 + plane] = 128 + 2 * ((pixels[right] ?? 0) - (pixels[left] ?? 0));
      pixels[i + plane] = 128 + 2 * ((pixels[down] ?? 0) - (pixels[up] ?? 0));
    }
  }
  return { data: new Uint8Array(pixels.buffer), width, mean };
}

/**
 * Packs several RGBA8 planes into one same-size `DataArrayTexture` payload, scaling each plane to
 * the largest side (nearest-neighbour, deterministic) and recording its layer index. One array
 * sampler carries every chest, collar and underlay map, keeping the fragment texture-unit count
 * low.
 *
 * @situation upload the eight chest and collar overlay maps as one DataArrayTexture and one sampler
 * @constraint every plane carries width × height × 4 bytes; duplicate keys, empty input and oversized sides throw
 * @requires npm i @threenative/metahuman
 * @example const { data, size, depth } = packTextureLayers(layers);
 */
export function packTextureLayers(
  layers: readonly ISkinLayerSource[],
  maxSize: number = SKIN_LIBRARY_MAX_SIZE,
): IPackedSkinLayers {
  if (layers.length === 0)
    throw new MetaHumanAssetError("TN_MH_SCHEMA", "packTextureLayers needs at least one layer");
  if (!Number.isInteger(maxSize) || maxSize <= 0)
    throw new MetaHumanAssetError("TN_MH_SCHEMA", "maxSize must be a positive integer");
  const indices: Record<string, number> = {};
  let widest = 0;
  for (const layer of layers) {
    if (
      !Number.isInteger(layer.width) ||
      !Number.isInteger(layer.height) ||
      layer.width <= 0 ||
      layer.height <= 0 ||
      layer.data.length !== layer.width * layer.height * 4
    )
      throw new MetaHumanAssetError(
        "TN_MH_LENGTH",
        `layer ${layer.key} must hold width × height × 4 RGBA bytes`,
      );
    if (Object.hasOwn(indices, layer.key))
      throw new MetaHumanAssetError("TN_MH_SCHEMA", `duplicate layer key ${layer.key}`);
    indices[layer.key] = Object.keys(indices).length;
    widest = Math.max(widest, layer.width, layer.height);
  }
  const size = Math.min(maxSize, SKIN_LIBRARY_MAX_SIZE, widest);
  const depth = layers.length;
  const data = new Uint8Array(size * size * 4 * depth);
  for (const [layerIndex, layer] of layers.entries()) {
    const base = layerIndex * size * size * 4;
    for (let y = 0; y < size; y += 1) {
      const sy = Math.min(layer.height - 1, Math.floor((y * layer.height) / size));
      for (let x = 0; x < size; x += 1) {
        const sx = Math.min(layer.width - 1, Math.floor((x * layer.width) / size));
        const source = (sy * layer.width + sx) * 4;
        const dest = base + (y * size + x) * 4;
        data[dest] = layer.data[source] ?? 0;
        data[dest + 1] = layer.data[source + 1] ?? 0;
        data[dest + 2] = layer.data[source + 2] ?? 0;
        data[dest + 3] = layer.data[source + 3] ?? 0;
      }
    }
  }
  return { data, size, depth, indices };
}

/**
 * Packs the 3-layer 384² dermis `DataArrayTexture`: layer 0 the optional dermal stamp atlas,
 * layer 1 the three-channel face photo overlay (expanded to RGBA with opaque alpha) and layer 2
 * the volumetric body-variation atlas. Rows and layers are 256-byte aligned.
 *
 * @situation assemble the single dermis array texture the dermal shader samples
 * @constraint all layers are 384² and the body-variation layer defaults to `bodyVariationMap()`
 * @requires npm i @threenative/metahuman
 * @example const { data, size, depth } = packDermisArray({ faceMap: unpackFaceMap(stored) });
 */
export function packDermisArray(layers: IDermisLayers = {}): IPackedDermis {
  const size = SKIN_MAP_SIZE;
  const layerBytes = size * size * 4;
  const data = new Uint8Array(layerBytes * 3);
  if (layers.stamp !== undefined && layers.stamp !== null) {
    if (layers.stamp.length !== layerBytes)
      throw new MetaHumanAssetError(
        "TN_MH_LENGTH",
        `dermal stamp atlas is ${layers.stamp.length} bytes, expected ${layerBytes}`,
      );
    data.set(layers.stamp, 0);
  }
  if (layers.faceMap !== undefined && layers.faceMap !== null) {
    const expected = size * size * 3;
    if (layers.faceMap.length !== expected)
      throw new MetaHumanAssetError(
        "TN_MH_LENGTH",
        `face map is ${layers.faceMap.length} bytes, expected ${expected}`,
      );
    const layer = layerBytes;
    for (let i = 0, pixel = 0; i < expected; i += 3, pixel += 4) {
      data[layer + pixel] = layers.faceMap[i] ?? 0;
      data[layer + pixel + 1] = layers.faceMap[i + 1] ?? 0;
      data[layer + pixel + 2] = layers.faceMap[i + 2] ?? 0;
      data[layer + pixel + 3] = 255;
    }
  }
  const variation =
    layers.variation === undefined || layers.variation === null
      ? bodyVariationMap()
      : layers.variation;
  if (variation.length !== layerBytes)
    throw new MetaHumanAssetError(
      "TN_MH_LENGTH",
      `body-variation atlas is ${variation.length} bytes, expected ${layerBytes}`,
    );
  data.set(variation, layerBytes * 2);
  return { data, size, depth: 3 };
}

/**
 * Lazily fetches and SHA-256 verifies the three Soft Porcelain v1 maps (MIT, Humanoit) from the
 * Cloudflare R2 public cache. No bytes are read until called, and each verified payload is cached
 * by digest.
 *
 * @situation load the Soft Porcelain v1 colour, gray and normal skin maps without committing binaries
 * @constraint every map is verified against its published digest and byte length before resolving
 * @requires npm i @threenative/metahuman
 * @example const { color, gray, normal } = await loadSoftPorcelainV1();
 */
export async function loadSoftPorcelainV1(
  options: ISoftPorcelainLoadOptions = {},
): Promise<ISoftPorcelainMaps> {
  const assets = options.assets ?? {
    color: SKIN_ASSETS.porcelainColor,
    gray: SKIN_ASSETS.porcelainGray,
    normal: SKIN_ASSETS.porcelainNormal,
  };
  const [color, gray, normal] = await Promise.all([
    loadSkinAsset(assets.color, options),
    loadSkinAsset(assets.gray, options),
    loadSkinAsset(assets.normal, options),
  ]);
  return { color, gray, normal };
}
