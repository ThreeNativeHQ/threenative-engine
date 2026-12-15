import type { Document, Texture } from "@gltf-transform/core";
import { EXTTextureWebP, KHRTextureBasisu } from "@gltf-transform/extensions";
import { getTextureColorSpace, listTextureInfo, listTextureSlots } from "@gltf-transform/functions";
import { KHR_DF_MODEL_UASTC, read as readKTX2 } from "ktx-parse";
import { PNG } from "pngjs";
import { EXTTextureAstc, isRawAstc } from "../gltf-io.js";
import { textureStats } from "../health.js";
import {
  COLOUR_SLOTS,
  type IImageQualityFloor,
  type IImageQualityOptions,
  type ITextureQuality,
  decodeBasisKtx2,
  imageQuality,
  measureKtx2,
  transcodeKtx2ToAstc,
} from "../image-quality.js";
import { MAX_SOURCE_TEXELS, encodeToKTX2 } from "../ktx2-encoder.js";
import { decodeImageBytes } from "./decode-image.js";
import { repackImage } from "./exact-image.js";
import { smallerWebP } from "./lossless-web.js";
import { resampleRgba } from "./resample.js";
import type { TextureCodec, TextureSkipReason } from "./texture.js";

export { resampleRgba };

/**
 * Compresses the images embedded *inside* a `.glb` — the half of a model the geometry passes
 * never touched. A prop carrying three 2048x2048 JPEGs is a small file and 67 MB of VRAM once
 * the driver decodes it; meshopt shrinks the other, cheaper half. This stage transcodes each
 * embedded image to KTX2/Basis and declares `KHR_texture_basisu`, so the GPU stores blocks
 * instead of RGBA, and caps the resolution so a 4K texture an image model produced cannot
 * silently eat a phone's whole budget.
 *
 * Slot constraints feed one measured ladder: normal/data slots retain UASTC/none, while
 * colour escalates from ETC1S through RDO and plain UASTC. Alpha coverage is checked separately;
 * a forced codec must still meet the floor. Colour space comes from the slot too — `getTextureColorSpace`
 * knows base colour and emissive are sRGB and that metallic-roughness and normals are data —
 * so a linear map is never encoded through a perceptual metric.
 *
 * The encoder is the same in-process Basis WASM the standalone texture pass uses, so no new
 * dependency and nothing extra to install. Everything fails closed: an image no decoder reads,
 * an image whose dimensions are not a whole number of 4x4 blocks, and a texture whose binding
 * did not survive the round trip all throw naming the model and the image.
 */

/**
 * What the runtime downloads once for any KTX2 output: three's `basis_transcoder.js` plus
 * `basis_transcoder.wasm`. Measured at 575,519 bytes on three 0.180; rounded up so a build
 * switches to decoder-free only when it is certain to save bytes.
 */
export const BASIS_TRANSCODER_BYTES = 600 * 1024;

export interface IModelTextureOverride {
  readonly codec: TextureCodec;
  /** glTF slot the override applies to, e.g. `normalTexture` or `baseColorTexture`. */
  readonly slot: string;
}

export type TextureMaxSize = number | Readonly<Record<string, number>>;

export interface IModelTexturesOptions {
  /** Internal target-selected raw ASTC output. */
  readonly astc?: boolean;
  /**
   * Internal: every runtime of this target decodes WebP (the web: browsers and the owned Wasm
   * engine), so an authored WebP is a source the cook may keep, and a KTX2 must undercut its bytes
   * to replace it, as it must a JPEG or PNG. PRD-867: without it, Midway's 300 KB WebP
   * metallic-roughness and normal maps became 4 MB UASTC files.
   */
  readonly webp?: boolean;
  readonly floor?: Partial<IImageQualityFloor>;
  /** Internal reporting switch; selection still measures and enforces the floor. */
  readonly measureQuality?: boolean;
  /**
   * Resolved by the compiler from the target's runtime capabilities, never by a project: the
   * target has no KTX2 decoder, so an over-cap embedded image is box-resampled and re-emitted as
   * a PNG instead of being encoded. Everything else — authored-byte retention under the cap,
   * per-image deduplication, colour space — is unchanged.
   */
  readonly decoderFree?: boolean;
  /**
   * Bytes the runtime pays once for the Basis transcoder (`basis_transcoder.js` plus
   * `basis_transcoder.wasm`) when any model publishes KTX2. An image is encoded only when its
   * KTX2 output saves at least this many bytes against the authored container, so one small
   * texture can never make every game download a transcoder larger than the saving. Defaults to
   * {@link BASIS_TRANSCODER_BYTES}. `compileAssets` passes 0 when the whole build repays it
   * (see {@link IEmbeddedTextureSummary.transcoderSavings}).
   */
  readonly transcoderBytes?: number;
  /**
   * Internal switch for the authored-container JPEG rung (default on). A caller that needs the
   * KTX2 ladder alone, such as a test of rung selection, turns it off.
   */
  readonly jpeg?: boolean;
  /**
   * Longest edge an embedded image may keep, default 2048. Larger images are box-resampled
   * down preserving aspect ratio; smaller ones are never upscaled.
   */
  readonly maxSize?: TextureMaxSize;
  readonly overrides?: readonly IModelTextureOverride[];
  /** ETC1S encoder quality 1–255, default 150. Ignored for UASTC. */
  readonly quality?: number;
}

/** What the stage did, recorded in the manifest and printed by the size report. */
export interface IEmbeddedTextureSummary {
  readonly quality: Readonly<Record<string, ITextureQuality>>;
  readonly bytesAfter: number;
  readonly bytesBefore: number;
  readonly count: number;
  /** Chosen codec per embedded image, keyed by texture name. */
  readonly formats: Readonly<Record<string, string>>;
  readonly gpuBytesAfter: number;
  readonly gpuBytesBefore: number;
  /** How many images the resolution cap actually downsampled. */
  readonly resized: number;
  /** Images retained at their authored bytes, by name, with the reason each one was not cooked. */
  readonly skippedCompression: Readonly<Record<string, TextureSkipReason>>;
  /**
   * The texture budget this model exceeded, and what the cook did about it. Absent for a model
   * within the budget — the number is only recorded when it changed a decision.
   */
  readonly budget?: {
    /** Longest edge every image was capped to, when the budget applied the cap. */
    readonly cappedSize?: number;
    readonly maxTextures: number;
    readonly textures: number;
  };
  /**
   * Texture-projection images, keyed like `formats`, valued with the atlas edge the asset MCP
   * marked: the marker kept the authored size and skipped ETC1S, so a flat row stays explained.
   */
  readonly projected?: Readonly<Record<string, number>>;
  /**
   * Bytes KTX2 saves over the decoder-free container across this model's automatic images,
   * whether or not the transcoder charge let it ship. The build sums it over every model to
   * decide once whether the shared transcoder pays for itself. Absent when zero.
   */
  readonly transcoderSavings?: number;
  /** Some image ships Basis KTX2 whatever the charge (a codec override, a resize, authored KTX2). */
  readonly transcoderRequired?: true;
  /**
   * What each image contributed to the two fields above, keyed like `formats`. Internal: the
   * shared-image store replays it so a warm cook reports the same summary as a cold one.
   */
  readonly transcoderByImage?: Readonly<
    Record<string, { readonly savings?: number; readonly required?: true }>
  >;
}

/** One embedded image as the verification compares it, source against re-read output. */
export interface IModelTextureBinding {
  readonly height: number;
  readonly key: string;
  /** The image came unnamed; the cook may name it by its shared file, which is not a rename. */
  readonly unnamed: boolean;
  /** KTX2 mip levels; 1 for a still-uncompressed source image. */
  readonly levels: number;
  readonly mimeType: string;
  readonly slots: readonly string[];
  readonly texCoords: readonly number[];
  readonly width: number;
}

export interface IModelTextureBindings {
  /** `material -> slot=textureIndex@uvN` for the five core glTF slots, in document order. */
  readonly materials: readonly string[];
  readonly textures: readonly IModelTextureBinding[];
}

type RootOf = ReturnType<Document["getRoot"]>;

const DEFAULT_MAX_SIZE = 2048;

/**
 * What a single model may cost before the cook treats it as a background prop.
 *
 * A city pack of nine GLBs carried 148 textures between them — sixteen apiece at 2048 px — and a
 * software-rendered preview spent 55 s compiling them. Nothing about a prop that fills a few
 * thousand pixels of the frame needs a 2048 px map, so a model past this budget has its images
 * capped at {@link EMBEDDED_TEXTURE_BUDGET.maxSize} and the cook says so by name. A project that
 * needs the authored resolution sets `assets.models.textures.maxSize` and the budget steps aside:
 * a named override always wins over an automatic one.
 */
export const EMBEDDED_TEXTURE_BUDGET = { maxSize: 1024, maxTextures: 12 } as const;
/**
 * Authored size a texture-projection atlas keeps. The marker (glTF `textures[i].extras`
 * `threenative.textureProjection`) says the image is a painted atlas the asset MCP generated:
 * a first-person surface seen up close, where the 2048 cap blurs and ETC1S blocks. The cap is the
 * KTX2 encoder's square ceiling (4096): a larger atlas is box-resampled to it, never shipped raw.
 */
export const PROJECTION_MAX_SIZE = Math.floor(Math.sqrt(MAX_SOURCE_TEXELS));
const DEFAULT_ETC1S_QUALITY = 150;
/** BC1, BC7, ETC2 and ASTC 4x4 all address pixels in 4x4 blocks. */
const BLOCK_SIZE = 4;
/** A full mip pyramid is 4/3 of the base level. */
const MIP_FACTOR = 4 / 3;
/** Bytes per pixel of the format each codec transcodes to on a desktop GPU. */
const GPU_BYTES_PER_PIXEL: Readonly<Record<string, number>> = {
  // BC1 from ETC1S, BC7 from UASTC, RGBA8 for anything left uncompressed.
  astc4x4: 1,
  etc1s: 0.5,
  none: 4,
  uastc: 1,
};

/** Slots whose content is a tangent-space normal: data, and ETC1S destroys it. */
const NORMAL_SLOTS: ReadonlySet<string> = new Set(["clearcoatNormalTexture", "normalTexture"]);

/**
 * Containers every target of this build decodes on its own, so keeping the authored bytes costs a
 * reader nothing. `image/webp` is deliberately absent: it is only reachable through
 * `EXT_texture_webp`, which a target without a WebP decoder cannot satisfy — retaining one would
 * hand back a model the very requirement this stage removes.
 */
const UNIVERSAL_IMAGE_CONTAINERS: ReadonlySet<string> = new Set(["image/jpeg", "image/png"]);

/** The five slots every glTF material declares directly; extension slots are covered by
 * the per-texture `slots` snapshot, which walks whatever parents actually reference it. */
const CORE_SLOTS = [
  "baseColorTexture",
  "emissiveTexture",
  "metallicRoughnessTexture",
  "normalTexture",
  "occlusionTexture",
] as const;

/** Slot names supported by the installed glTF material extensions. */
export const TEXTURE_SIZE_SLOTS: ReadonlySet<string> = new Set([
  ...CORE_SLOTS,
  ...NORMAL_SLOTS,
  "diffuseTexture",
  "specularColorTexture",
  "sheenColorTexture",
  "anisotropyTexture",
  "clearcoatRoughnessTexture",
  "clearcoatTexture",
  "diffuseTransmissionColorTexture",
  "diffuseTransmissionTexture",
  "iridescenceTexture",
  "iridescenceThicknessTexture",
  "sheenRoughnessTexture",
  "specularGlossinessTexture",
  "specularTexture",
  "thicknessTexture",
  "transmissionTexture",
]);

type CoreSlot = (typeof CORE_SLOTS)[number];

type MaterialOf = ReturnType<RootOf["listMaterials"]>[number];

function coreSlotTexture(material: MaterialOf, slot: CoreSlot): Texture | null {
  switch (slot) {
    case "baseColorTexture":
      return material.getBaseColorTexture();
    case "emissiveTexture":
      return material.getEmissiveTexture();
    case "metallicRoughnessTexture":
      return material.getMetallicRoughnessTexture();
    case "normalTexture":
      return material.getNormalTexture();
    default:
      return material.getOcclusionTexture();
  }
}

function coreSlotTexCoord(material: MaterialOf, slot: CoreSlot): number | undefined {
  switch (slot) {
    case "baseColorTexture":
      return material.getBaseColorTextureInfo()?.getTexCoord();
    case "emissiveTexture":
      return material.getEmissiveTextureInfo()?.getTexCoord();
    case "metallicRoughnessTexture":
      return material.getMetallicRoughnessTextureInfo()?.getTexCoord();
    case "normalTexture":
      return material.getNormalTextureInfo()?.getTexCoord();
    default:
      return material.getOcclusionTextureInfo()?.getTexCoord();
  }
}

/** Stable per-texture key: the authored name, disambiguated by index when it is not unique. */
export function textureKeys(root: RootOf): readonly string[] {
  const textures = root.listTextures();
  const seen = new Map<string, number>();
  return textures.map((texture, index) => {
    const name = texture.getName();
    const base = name === "" ? `texture#${String(index)}` : name;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}#${String(index)}`;
  });
}

/** Dimensions and mip levels of an embedded image, whichever container it is in. */
function imageShape(
  bytes: Uint8Array,
  mimeType: string,
): { height: number; levels: number; width: number } {
  if (mimeType === "image/ktx2") {
    const container = readKTX2(bytes);
    return {
      height: container.pixelHeight,
      levels: container.levelCount,
      width: container.pixelWidth,
    };
  }
  const stats = textureStats(
    Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    mimeType,
  );
  return { height: stats.height, levels: 1, width: stats.width };
}

/**
 * Snapshot of every embedded image and the material slots that bind it. Taken before the
 * stage runs and again from the re-read output, so a texture the encoder or the writer
 * silently dropped, rebound or moved to another UV set fails the build.
 */
export function textureBindings(root: RootOf): IModelTextureBindings {
  const textures = root.listTextures();
  const keys = textureKeys(root);
  return {
    materials: root.listMaterials().flatMap((material, materialIndex) => {
      const name = material.getName();
      const label = name === "" ? `material#${String(materialIndex)}` : name;
      return CORE_SLOTS.flatMap((slot) => {
        const texture = coreSlotTexture(material, slot);
        if (texture === null) return [];
        const index = textures.indexOf(texture);
        const texCoord = coreSlotTexCoord(material, slot) ?? 0;
        return [`${label}.${slot}=${String(index)}@uv${String(texCoord)}`];
      });
    }),
    textures: textures.map((texture, index) => {
      const image = texture.getImage();
      const mimeType = texture.getMimeType();
      const shape =
        image === null ? { height: 0, levels: 0, width: 0 } : imageShape(image, mimeType);
      return {
        height: shape.height,
        key: keys[index] ?? `texture#${String(index)}`,
        unnamed: texture.getName() === "",
        levels: shape.levels,
        mimeType,
        slots: [...listTextureSlots(texture)].sort(),
        texCoords: [...new Set(listTextureInfo(texture).map((info) => info.getTexCoord()))].sort(
          (left, right) => left - right,
        ),
        width: shape.width,
      };
    }),
  };
}

function describeBinding(binding: IModelTextureBinding): string {
  return `${binding.key} (${binding.mimeType} ${String(binding.width)}x${String(binding.height)}, slots ${binding.slots.join("+") || "none"}, uv ${binding.texCoords.join("+") || "none"})`;
}

/**
 * Compares the re-read output against what went in and throws naming the difference. The
 * existing geometry self-verify proves no mesh was lost; this proves no *image* was, and
 * that every one is still bound to the same slot on the same material with the same UV set.
 */
export function assertNoTextureDrift(
  source: IModelTextureBindings,
  output: IModelTextureBindings,
  logicalPath: string,
): void {
  const failures: string[] = [];
  if (source.textures.length !== output.textures.length) {
    failures.push(
      `texture count ${String(source.textures.length)} -> ${String(output.textures.length)}`,
    );
  }
  const count = Math.min(source.textures.length, output.textures.length);
  for (let index = 0; index < count; index += 1) {
    const before = source.textures[index];
    const after = output.textures[index];
    if (before === undefined || after === undefined) continue;
    if (before.key !== after.key && !before.unnamed) {
      failures.push(`texture ${String(index)} renamed ${before.key} -> ${after.key}`);
      continue;
    }
    if (after.levels === 0) {
      failures.push(`${before.key} lost its image`);
      continue;
    }
    if (before.slots.join(",") !== after.slots.join(",")) {
      failures.push(`${describeBinding(before)} -> slots ${after.slots.join("+") || "none"}`);
    }
    if (before.texCoords.join(",") !== after.texCoords.join(",")) {
      failures.push(`${describeBinding(before)} -> uv ${after.texCoords.join("+") || "none"}`);
    }
  }
  const missing = source.materials.filter((binding) => !output.materials.includes(binding));
  const added = output.materials.filter((binding) => !source.materials.includes(binding));
  if (missing.length > 0) failures.push(`material bindings lost: ${missing.join(", ")}`);
  if (added.length > 0) failures.push(`material bindings appeared: ${added.join(", ")}`);
  if (failures.length > 0) {
    throw new Error(
      `TN_ASSETS_MODEL_TEXTURE_DRIFT: embedded-texture self-verification failed for '${logicalPath}': ${failures.join("; ")}.`,
    );
  }
}

/** Shared images retain the largest consuming slot cap; unlisted slots keep the caller's default. */
export function resolveTextureMaxSize(
  maxSize: TextureMaxSize | undefined,
  slots: readonly string[],
  fallback = DEFAULT_MAX_SIZE,
): number {
  if (typeof maxSize === "number") return maxSize;
  return Math.max(
    ...(slots.length === 0 ? [fallback] : slots.map((slot) => maxSize?.[slot] ?? fallback)),
  );
}

/**
 * The atlas edge a texture-projection marker declares, or undefined for an unmarked texture.
 * A marker that exists but cannot be read fails closed: quietly capping a painted atlas is the
 * blur this marker exists to prevent. `runId` rides along in the glTF but the cook never needs it.
 */
export function textureProjectionAtlas(texture: Texture): number | undefined {
  const threenative = texture.getExtras().threenative;
  if (typeof threenative !== "object" || threenative === null) return undefined;
  const marker = (threenative as Record<string, unknown>).textureProjection;
  if (marker === undefined) return undefined;
  const atlas =
    typeof marker === "object" && marker !== null
      ? (marker as Record<string, unknown>).atlas
      : undefined;
  if (typeof atlas !== "number" || !Number.isSafeInteger(atlas) || atlas <= 0)
    throw new Error(
      `TN_ASSETS_TEXTURE_PROJECTION: embedded texture '${texture.getName() === "" ? "unnamed" : texture.getName()}' carries a threenative.textureProjection marker whose atlas is not a positive integer.`,
    );
  return atlas;
}

/**
 * Longest edge one embedded texture may keep. A projected atlas keeps its authored size up to
 * {@link PROJECTION_MAX_SIZE}; a `maxSize` the project declared for one of its slots still wins.
 */
export function textureMaxSize(
  texture: Texture,
  maxSize: TextureMaxSize | undefined,
  slots = listTextureSlots(texture),
  fallback?: number,
): number {
  return resolveTextureMaxSize(
    maxSize,
    slots,
    fallback ??
      (textureProjectionAtlas(texture) === undefined ? DEFAULT_MAX_SIZE : PROJECTION_MAX_SIZE),
  );
}

/** Longest edge clamped to the cap, aspect preserved, each edge a whole number of blocks. */
export function cappedSize(
  width: number,
  height: number,
  maxSize: number,
): { height: number; width: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSize) return { height, width };
  const scale = maxSize / longest;
  const snap = (value: number): number =>
    Math.max(BLOCK_SIZE, Math.round((value * scale) / BLOCK_SIZE) * BLOCK_SIZE);
  return { height: snap(height), width: snap(width) };
}

interface ICodecRung {
  readonly codec: TextureCodec;
  readonly rdoLambda?: number;
}

/** Unvalidated data slots retain UASTC/none until a slot-appropriate metric exists. */
export function codecLadder(
  slots: readonly string[],
  forced?: TextureCodec,
  /** A projected atlas: ETC1S blocks a painted surface, so colour keeps the UASTC rungs only. */
  projected = false,
): readonly ICodecRung[] {
  const data = slots.length === 0 || slots.some((slot) => !COLOUR_SLOTS.has(slot));
  if (forced !== undefined) {
    if (forced === "etc1s" && data)
      throw new Error("TN_ASSETS_TEXTURE_SLOT_CODEC: ETC1S is forbidden for normal/data slots.");
    return [{ codec: forced }];
  }
  if (data) return [{ codec: "uastc" }, { codec: "none" }];
  const uastcRungs: readonly ICodecRung[] = [
    { codec: "uastc", rdoLambda: 3 },
    { codec: "uastc", rdoLambda: 1 },
    { codec: "uastc" },
    { codec: "none" },
  ];
  return projected ? uastcRungs : [{ codec: "etc1s" }, ...uastcRungs];
}

/** Above this, a source ETC1S cannot beat skips the UASTC rungs; the RDO bound uses the same size. */
const LARGE_LADDER_TEXELS = 256 * 256;

/** Both compression passes retain the smallest eligible encoded candidate that passes. */
export async function encodeTextureLadder(
  data: Uint8Array,
  width: number,
  height: number,
  options: IImageQualityOptions & {
    readonly astc?: boolean;
    readonly gltfColorPrimaries?: 0 | 1;
    readonly forced?: TextureCodec;
    /** Automatic source retention: candidates that cannot save bytes need no quality score. */
    readonly maxBytes?: number;
    /** Projected atlas: colour skips ETC1S (see {@link codecLadder}). */
    readonly projected?: boolean;
    readonly srgb: boolean;
    readonly quality: number;
  },
): Promise<{
  readonly encoded?: Uint8Array;
  readonly codec: TextureCodec;
  readonly quality: ITextureQuality;
}> {
  const slots = options.slots ?? ["baseColorTexture"];
  let smallest: { encoded: Uint8Array; codec: TextureCodec; quality: ITextureQuality } | undefined;
  let smallerThanSource = options.maxBytes === undefined;
  let sourceWins = false;
  for (const candidate of codecLadder(slots, options.forced, options.projected === true)) {
    if (candidate.codec === "none" && smallest !== undefined) return smallest;
    if (sourceWins && candidate.codec !== "none") continue;
    // ETC1S has one global codebook, so a source over one encoder pass cannot be tiled; the
    // automatic ladder starts at UASTC, and a forced ETC1S fails naming the size.
    if (
      candidate.codec === "etc1s" &&
      options.forced === undefined &&
      width * height > MAX_SOURCE_TEXELS
    )
      continue;
    const rung =
      candidate.codec === "etc1s"
        ? `etc1s@${options.quality}`
        : candidate.rdoLambda === undefined
          ? candidate.codec
          : `uastc+rdo λ${candidate.rdoLambda} +zstd`;
    const basis =
      candidate.codec === "none"
        ? undefined
        : await encodeToKTX2(new Uint8Array([0]), {
            generateMipmap: true,
            imageDecoder: async () => ({ data, height, width }),
            isUASTC: candidate.codec === "uastc",
            isNormalMap: slots.some((slot) => NORMAL_SLOTS.has(slot)),
            isPerceptual: options.srgb,
            isSetKTX2SRGBTransferFunc: options.srgb,
            qualityLevel: options.quality,
            needSupercompression: true,
            ...(candidate.rdoLambda === undefined ? {} : { rdoLambda: candidate.rdoLambda }),
          });
    const encoded =
      options.astc === true && basis !== undefined
        ? await transcodeKtx2ToAstc(basis, options.gltfColorPrimaries)
        : basis;
    if (encoded !== undefined && options.maxBytes !== undefined) {
      if (encoded.byteLength >= options.maxBytes) {
        // ponytail: ETC1S is the ladder's lowest bitrate, so on a large image the UASTC rungs it
        // cannot beat are not encoded: the starter's 4096x2048 sky spent 50 s on three of them to
        // ship its source anyway. Ceiling: a smooth image whose UASTC+RDO+zstd would undercut both
        // ETC1S and the source ships the source; walk the full ladder if that case is measured.
        if (candidate.codec === "etc1s" && width * height > LARGE_LADDER_TEXELS) sourceWins = true;
        continue;
      }
      smallerThanSource = true;
    }
    // A larger candidate cannot replace the passing minimum, regardless of its score.
    if (
      encoded !== undefined &&
      smallest !== undefined &&
      encoded.byteLength >= smallest.encoded.byteLength
    )
      continue;
    // Admission and quality both observe the exact buffer that will be written.
    const score =
      encoded === undefined
        ? imageQuality(data, data, width, height, options)
        : await measureKtx2(data, encoded, width, height, options);
    if (
      score.status !== "below-floor" &&
      ((options.alphaThresholds?.length ?? 0) > 0 || score.alpha.meanAbsoluteError === 0)
    ) {
      const quality: ITextureQuality = {
        ...score,
        rung,
        codec: candidate.codec,
        sourceWidth: width,
        sourceHeight: height,
        ...(encoded === undefined
          ? {
              compressionSkipped: smallerThanSource
                ? ("below-floor" as const)
                : ("not-smaller" as const),
            }
          : {}),
      };
      if (encoded === undefined) return { codec: candidate.codec, quality };
      if (smallest === undefined || encoded.byteLength < smallest.encoded.byteLength)
        smallest = { encoded, codec: candidate.codec, quality };
    }
  }
  if (smallest !== undefined) return smallest;
  throw new Error("TN_ASSETS_TEXTURE_FLOOR: forced codec fails its configured floor.");
}

/**
 * The smallest JPEG quality that still passes the same floor as every other rung. A colour map
 * authored as a JPEG or PNG often has 25 to 40 percent of its bytes to give at SSIM 0.95, and
 * JPEG needs no runtime decoder. Data slots (normal, occlusion, metallic-roughness) never enter
 * this ladder: lossy chroma on those is a shading error the floor does not model.
 */
const JPEG_QUALITY_RUNGS = [75, 80, 85, 90] as const;

async function encodeJpegCandidate(
  data: Uint8Array,
  width: number,
  height: number,
  options: IImageQualityOptions & { readonly floor?: Partial<IImageQualityFloor> },
): Promise<{ readonly buffer: Buffer; readonly quality: ITextureQuality } | undefined> {
  const sharp = (await import("sharp")).default;
  for (const quality of JPEG_QUALITY_RUNGS) {
    const buffer = await sharp(Buffer.from(data), {
      raw: { channels: 4, height, width },
    })
      .jpeg({ mozjpeg: true, quality })
      .toBuffer();
    const decoded = await decodeImageBytes(buffer, "jpeg-candidate");
    const score = imageQuality(data, decoded.data, width, height, options);
    if (score.status !== "pass" || score.alpha.meanAbsoluteError !== 0) continue;
    return {
      buffer,
      quality: {
        ...score,
        codec: "jpeg",
        rung: `jpeg@${String(quality)}`,
        sourceHeight: height,
        sourceWidth: width,
      },
    };
  }
  return undefined;
}

function gpuBytes(width: number, height: number, codec: string): number {
  return Math.round(width * height * (GPU_BYTES_PER_PIXEL[codec] ?? 4) * MIP_FACTOR);
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Transcodes every embedded image in place and returns what it did. Mutates the document:
 * each compressed texture gets KTX2 bytes and the `image/ktx2` mime type, and the document
 * declares `KHR_texture_basisu` as required — a loader without a transcoder cannot read the
 * result, and saying so is the honest declaration.
 */
/** An image the shared store supplied already encoded, with what its source measured. */
export interface IRecalledTexture {
  readonly quality?: ITextureQuality;
  readonly codec: string;
  readonly sourceBytes: number;
  readonly transcoderSavings?: number;
  readonly transcoderRequired?: true;
}

export async function compressEmbeddedTextures(
  document: Document,
  logicalPath: string,
  options: IModelTexturesOptions = {},
  recalled: ReadonlyMap<number, IRecalledTexture> = new Map(),
): Promise<IEmbeddedTextureSummary | undefined> {
  const root = document.getRoot();
  const textures = root.listTextures();
  if (textures.length === 0) return undefined;
  const decoderFree = options.decoderFree === true;
  const overBudget = textures.length > EMBEDDED_TEXTURE_BUDGET.maxTextures;
  // The cap never lowers a size the project named: a declared `maxSize` — as a number, or as a
  // per-slot record — is the project's own decision about those slots. It only fills in where the
  // project said nothing, so a record naming one slot does not switch the budget off for the rest.
  const automaticCap =
    overBudget && typeof options.maxSize !== "number" ? EMBEDDED_TEXTURE_BUDGET.maxSize : undefined;
  let budgetCapped = false;
  /** A container every runtime of this target reads, so its authored bytes may stay as they are. */
  const retainable = (mime: string): boolean =>
    UNIVERSAL_IMAGE_CONTAINERS.has(mime) || (mime === "image/webp" && options.webp === true);
  const transcoderBytes = Math.max(0, options.transcoderBytes ?? BASIS_TRANSCODER_BYTES);
  const quality = Math.min(255, Math.max(1, Math.round(options.quality ?? DEFAULT_ETC1S_QUALITY)));
  const keys = textureKeys(root);
  const formats: Record<string, string> = {};
  const scores: Record<string, ITextureQuality> = {};
  const skippedCompression: Record<string, TextureSkipReason> = {};
  // Authored atlas edge per texture-projection image; reported so the row is never silent.
  const projected: Record<string, number> = {};
  let bytesBefore = 0;
  let bytesAfter = 0;
  let gpuBytesBefore = 0;
  let gpuBytesAfter = 0;
  let resized = 0;
  let compressed = 0;
  let transcoderSavings = 0;
  let transcoderRequired = false;
  const transcoderByImage: Record<string, { savings?: number; required?: true }> = {};

  for (const [index, texture] of textures.entries()) {
    const key = keys[index] ?? `texture#${String(index)}`;
    // Read before any store hit: a recalled image reports the same marker as a cold one.
    const projectedAtlas = textureProjectionAtlas(texture);
    if (projectedAtlas !== undefined) projected[key] = projectedAtlas;
    const image = texture.getImage();
    if (image === null) {
      throw new Error(
        `TN_ASSETS_MODEL_TEXTURE_MISSING: '${logicalPath}' declares texture '${key}' with no image data.`,
      );
    }
    // Store hits replay the complete decision, including an uncompressed fallback, without a decode.
    const fromStore = recalled.get(index);
    if (fromStore !== undefined) {
      const shape = imageShape(image, texture.getMimeType());
      bytesBefore += fromStore.sourceBytes;
      bytesAfter += image.byteLength;
      const score = fromStore.quality;
      gpuBytesBefore += gpuBytes(
        score?.sourceWidth ?? shape.width,
        score?.sourceHeight ?? shape.height,
        "none",
      );
      gpuBytesAfter += gpuBytes(shape.width, shape.height, fromStore.codec);
      formats[key] = fromStore.codec;
      if (score !== undefined) {
        if (options.measureQuality !== false) scores[key] = score;
        if (score.compressionSkipped !== undefined)
          skippedCompression[key] = score.compressionSkipped;
        if (shape.width !== score.sourceWidth || shape.height !== score.sourceHeight) resized += 1;
      }
      if (fromStore.codec !== "none") compressed += 1;
      if (fromStore.transcoderSavings !== undefined)
        transcoderSavings += fromStore.transcoderSavings;
      if (fromStore.transcoderRequired === true) transcoderRequired = true;
      if (fromStore.transcoderSavings !== undefined || fromStore.transcoderRequired === true) {
        transcoderByImage[key] = {
          ...(fromStore.transcoderSavings === undefined
            ? {}
            : { savings: fromStore.transcoderSavings }),
          ...(fromStore.transcoderRequired === true ? { required: true as const } : {}),
        };
      }
      continue;
    }
    const slots = listTextureSlots(texture);
    const forced = options.overrides?.find((override) => slots.includes(override.slot))?.codec;
    let authoredBasis = false;
    if (
      texture.getMimeType() === "image/ktx2" &&
      options.astc === true &&
      !decoderFree &&
      forced !== "none"
    ) {
      try {
        authoredBasis = readKTX2(image).vkFormat === 0;
      } catch (error) {
        throw new Error(
          `TN_ASSETS_MODEL_BASIS_ASTC: invalid authored KTX2 '${key}': ${messageOf(error)}`,
        );
      }
    }
    // Already compressed upstream: left exactly as authored, and still counted so the
    // reported GPU total is the whole model rather than only the part this stage touched.
    if (texture.getMimeType() === "image/ktx2" && !authoredBasis) {
      if (!isRawAstc(texture)) {
        transcoderRequired = true;
        transcoderByImage[key] = { ...transcoderByImage[key], required: true };
      }
      const shape = imageShape(image, "image/ktx2");
      bytesBefore += image.byteLength;
      bytesAfter += image.byteLength;
      const already = gpuBytes(shape.width, shape.height, "uastc");
      gpuBytesBefore += already;
      gpuBytesAfter += already;
      continue;
    }

    const authoredCodec =
      authoredBasis && readKTX2(image).dataFormatDescriptor[0]?.colorModel === KHR_DF_MODEL_UASTC
        ? "uastc"
        : "etc1s";
    const projectSize = textureMaxSize(texture, options.maxSize, slots);
    // A projection atlas keeps its own authored edge: the marker exists to stop that blur.
    const maxSize =
      automaticCap === undefined || textureProjectionAtlas(texture) !== undefined
        ? projectSize
        : textureMaxSize(texture, options.maxSize, slots, automaticCap);
    if (maxSize < projectSize) budgetCapped = true;
    let decoded: { data: Uint8Array; height: number; width: number };
    try {
      if (authoredBasis) {
        const shape = imageShape(image, "image/ktx2");
        decoded = { ...shape, data: await decodeBasisKtx2(image, shape.width, shape.height, true) };
      } else {
        decoded = await decodeImageBytes(
          Buffer.from(image.buffer, image.byteOffset, image.byteLength),
          `${logicalPath}#${key}`,
        );
      }
    } catch (error) {
      throw new Error(
        `TN_ASSETS_MODEL_TEXTURE_UNDECODABLE: ${authoredBasis ? "TN_ASSETS_MODEL_BASIS_ASTC: " : ""}could not decode embedded texture '${key}' of '${logicalPath}': ${messageOf(error)}`,
      );
    }
    const explicit = (options.overrides ?? []).some((override) => slots.includes(override.slot));
    const codec = codecLadder(slots, forced, projectedAtlas !== undefined)[0]?.codec ?? "none";
    bytesBefore += image.byteLength;
    gpuBytesBefore += gpuBytes(
      decoded.width,
      decoded.height,
      authoredBasis ? authoredCodec : "none",
    );
    if (codec === "none") {
      bytesAfter += image.byteLength;
      gpuBytesAfter += gpuBytes(decoded.width, decoded.height, "none");
      formats[key] = "none";
      if (options.measureQuality !== false)
        scores[key] = {
          ...imageQuality(decoded.data, decoded.data, decoded.width, decoded.height, {
            ...textureQualitySemantics(texture),
            floor: options.floor,
          }),
          rung: "none",
          codec: "none",
          sourceWidth: decoded.width,
          sourceHeight: decoded.height,
        };
      continue;
    }
    if (decoderFree) {
      // No Basis transcoder on this target, so the cap is honoured by resampling and re-emitting
      // a PNG. An image already within the cap keeps its authored bytes — unless its container is
      // one only an extension-reading loader understands, where keeping them would ship the very
      // requirement this path exists to remove. KHR_texture_basisu is never declared.
      const target = cappedSize(decoded.width, decoded.height, maxSize);
      const downsampled = target.width !== decoded.width || target.height !== decoded.height;
      if (!downsampled && UNIVERSAL_IMAGE_CONTAINERS.has(texture.getMimeType())) {
        bytesAfter += image.byteLength;
        gpuBytesAfter += gpuBytes(decoded.width, decoded.height, "none");
        formats[key] = "none";
        continue;
      }
      const data = downsampled
        ? resampleRgba(
            decoded.data,
            decoded.width,
            decoded.height,
            target.width,
            target.height,
            getTextureColorSpace(texture) === "srgb",
          )
        : decoded.data;
      const png = new PNG({ height: target.height, width: target.width });
      png.data = Buffer.from(data);
      const encoded = PNG.sync.write(png);
      texture.setImage(encoded).setMimeType("image/png");
      bytesAfter += encoded.byteLength;
      gpuBytesAfter += gpuBytes(target.width, target.height, "none");
      formats[key] = "none";
      if (downsampled) resized += 1;
      continue;
    }

    const target = cappedSize(decoded.width, decoded.height, maxSize);
    const srgb = getTextureColorSpace(texture) === "srgb";
    let data = decoded.data;
    if (target.width !== decoded.width || target.height !== decoded.height) {
      data = resampleRgba(
        decoded.data,
        decoded.width,
        decoded.height,
        target.width,
        target.height,
        srgb,
      );
      resized += 1;
    }
    if (!authoredBasis && (target.width % BLOCK_SIZE !== 0 || target.height % BLOCK_SIZE !== 0)) {
      // Same split as the standalone pass: a codec named per slot is a request no block format
      // can satisfy, while an automatic choice retains the image untouched. `cappedSize` only
      // ever returns multiples of four, so an unaligned target means nothing was resampled and
      // `image` is still the bytes and dimensions the model was authored with.
      if (explicit) {
        throw new Error(
          `TN_ASSETS_MODEL_TEXTURE_BLOCK_SIZE: embedded texture '${key}' of '${logicalPath}' is ${String(target.width)}x${String(target.height)}, which is not a multiple of the ${String(BLOCK_SIZE)}x${String(BLOCK_SIZE)} block the ${codec} codec transcodes to; WebGPU rejects such a texture at draw time. Resize the source to a multiple of ${String(BLOCK_SIZE)} inside the model, or declare an override with codec "none" for its slot.`,
        );
      }
      bytesAfter += image.byteLength;
      gpuBytesAfter += gpuBytes(decoded.width, decoded.height, "none");
      formats[key] = "none";
      skippedCompression[key] = "block-size";
      if (options.measureQuality !== false)
        scores[key] = {
          ...imageQuality(decoded.data, decoded.data, decoded.width, decoded.height, {
            ...textureQualitySemantics(texture),
            floor: options.floor,
          }),
          rung: "none",
          codec: "none",
          compressionSkipped: "block-size",
          sourceWidth: decoded.width,
          sourceHeight: decoded.height,
        };
      continue;
    }

    // A colour map needs no runtime decoder in its authored container. Pick the smallest JPEG
    // rung the floor allows; KTX2 then has to beat that, plus the shared transcoder, to win.
    // A projected atlas never enters that contest: JPEG wins its download bytes and ships RGBA8
    // with no stored mips, 4x the GPU memory of UASTC on the largest texture of the level.
    const authoredContainer =
      !explicit &&
      projectedAtlas === undefined &&
      !authoredBasis &&
      options.jpeg !== false &&
      options.astc !== true &&
      target.width === decoded.width &&
      target.height === decoded.height &&
      UNIVERSAL_IMAGE_CONTAINERS.has(texture.getMimeType()) &&
      slots.some((slot) => COLOUR_SLOTS.has(slot));
    const jpeg = authoredContainer
      ? await encodeJpegCandidate(data, target.width, target.height, {
          ...textureQualitySemantics(texture),
          floor: options.floor,
        })
      : undefined;
    const jpegLimit =
      jpeg !== undefined && jpeg.buffer.byteLength < image.byteLength
        ? jpeg.buffer.byteLength
        : image.byteLength;
    // An automatic choice keeps the decoder-free bytes unless KTX2 undercuts them. Raw ASTC needs
    // no Basis transcoder, so only a Basis target is charged for it.
    const automatic =
      !explicit &&
      projectedAtlas === undefined &&
      target.width === decoded.width &&
      target.height === decoded.height &&
      retainable(texture.getMimeType());
    const charged = automatic && options.astc !== true;

    let selected: Awaited<ReturnType<typeof encodeTextureLadder>>;
    try {
      if (authoredBasis && target.width === decoded.width && target.height === decoded.height) {
        const encoded = await transcodeKtx2ToAstc(image, srgb ? 1 : 0);
        const score = await measureKtx2(data, encoded, target.width, target.height, {
          ...textureQualitySemantics(texture),
          floor: options.floor,
        });
        if (
          score.status === "below-floor" ||
          ((textureQualitySemantics(texture).alphaThresholds?.length ?? 0) === 0 &&
            score.alpha.meanAbsoluteError !== 0)
        )
          throw new Error(
            "TN_ASSETS_TEXTURE_FLOOR: authored Basis to ASTC fails its configured floor.",
          );
        selected = {
          encoded,
          codec: authoredCodec,
          quality: {
            ...score,
            codec: authoredCodec,
            sourceWidth: decoded.width,
            sourceHeight: decoded.height,
          },
        };
      } else {
        selected = await encodeTextureLadder(data, target.width, target.height, {
          ...textureQualitySemantics(texture),
          floor: options.floor,
          srgb,
          quality,
          ...(options.astc === true
            ? { astc: true, gltfColorPrimaries: srgb ? (1 as const) : (0 as const) }
            : {}),
          ...(automatic ? { maxBytes: jpegLimit } : {}),
          ...(forced === undefined ? {} : { forced }),
          ...(projectedAtlas === undefined ? {} : { projected: true }),
        });
      }
      if (authoredBasis && selected.encoded === undefined)
        throw new Error(
          "TN_ASSETS_TEXTURE_FLOOR: authored Basis cannot retain a decoder-dependent fallback.",
        );
    } catch (error) {
      if (!authoredBasis) throw error;
      throw new Error(`TN_ASSETS_MODEL_BASIS_ASTC: '${logicalPath}#${key}': ${messageOf(error)}`);
    }
    let encoded = selected.encoded;
    if (charged && encoded !== undefined) {
      // Measured before the charge, so the build can sum what KTX2 would save across every model
      // and drop the charge when the total repays the one transcoder download.
      const savings = jpegLimit - encoded.byteLength;
      transcoderSavings += savings;
      if (savings > 0) transcoderByImage[key] = { ...transcoderByImage[key], savings };
      if (encoded.byteLength >= jpegLimit - transcoderBytes) encoded = undefined;
    }
    if (encoded === undefined && jpeg !== undefined && jpeg.buffer.byteLength < image.byteLength) {
      texture.setImage(jpeg.buffer).setMimeType("image/jpeg");
      bytesAfter += jpeg.buffer.byteLength;
      gpuBytesAfter += gpuBytes(target.width, target.height, "none");
      formats[key] = "none";
      if (options.measureQuality !== false) scores[key] = jpeg.quality;
      continue;
    }
    // A tiny source can cost less than the KTX2 container alone. Keep its exact bytes when
    // encoding cannot save download bytes *and* the authored container needs no extension to be
    // read; a WebP costs a decoder-free target the whole model, which is never the smaller cost.
    // A named codec override still requests GPU compression either way. The size increase is
    // reported by the existing `bytes before -> after` row of the build report.
    if (
      encoded === undefined ||
      (encoded.byteLength >= image.byteLength &&
        target.width === decoded.width &&
        target.height === decoded.height &&
        !explicit &&
        retainable(texture.getMimeType()))
    ) {
      const downsampled = target.width !== decoded.width || target.height !== decoded.height;
      let retained: Uint8Array = image;
      if (downsampled) {
        const png = new PNG({ height: target.height, width: target.width });
        png.data = Buffer.from(data);
        retained = PNG.sync.write(png);
        texture.setImage(retained).setMimeType("image/png");
      } else if (automatic && UNIVERSAL_IMAGE_CONTAINERS.has(texture.getMimeType())) {
        const source = Buffer.from(image.buffer, image.byteOffset, image.byteLength);
        const packed = await repackImage(source, decoded);
        const webp =
          options.webp && texture.getMimeType() === "image/png"
            ? await smallerWebP(source)
            : undefined;
        if (webp && webp.length < packed.length) {
          retained = webp;
          texture.setImage(webp).setMimeType("image/webp");
        } else if (packed !== source) {
          retained = packed;
          texture.setImage(packed);
        }
      }
      bytesAfter += retained.byteLength;
      gpuBytesAfter += gpuBytes(target.width, target.height, "none");
      formats[key] = "none";
      const reason = selected.quality.compressionSkipped ?? "not-smaller";
      skippedCompression[key] = reason;
      if (options.measureQuality !== false)
        scores[key] = {
          ...imageQuality(data, data, target.width, target.height, {
            ...textureQualitySemantics(texture),
            floor: options.floor,
          }),
          rung: "none",
          codec: "none",
          compressionSkipped: reason,
          sourceWidth: decoded.width,
          sourceHeight: decoded.height,
        };
      continue;
    }
    const container = readKTX2(encoded);
    if (container.levelCount < 2 && !authoredBasis) {
      throw new Error(
        `TN_ASSETS_MIP_CHAIN_INCOMPLETE: embedded texture '${key}' of '${logicalPath}' encoded without a mip chain (${String(container.levelCount)} level(s)).`,
      );
    }
    if (options.measureQuality !== false) {
      scores[key] = {
        ...selected.quality,
        sourceWidth: decoded.width,
        sourceHeight: decoded.height,
      };
    }
    texture.setImage(encoded).setMimeType("image/ktx2");
    if (!charged && options.astc !== true) {
      transcoderRequired = true;
      transcoderByImage[key] = { ...transcoderByImage[key], required: true };
    }
    formats[key] = options.astc === true ? "astc4x4" : selected.codec;
    bytesAfter += encoded.byteLength;
    gpuBytesAfter += gpuBytes(target.width, target.height, formats[key] ?? selected.codec);
    compressed += 1;
  }

  const hasAstc = textures.some(isRawAstc);
  if (hasAstc) document.createExtension(EXTTextureAstc).setRequired(true);
  else document.disposeExtension(EXTTextureAstc.EXTENSION_NAME);
  if (options.astc === true || hasAstc) {
    if (textures.some((texture) => texture.getMimeType() === "image/ktx2" && !isRawAstc(texture)))
      document.createExtension(KHRTextureBasisu).setRequired(true);
    else document.disposeExtension(KHRTextureBasisu.EXTENSION_NAME);
  } else if (compressed > 0) {
    document.createExtension(KHRTextureBasisu).setRequired(true);
  }
  // A glTF writer emits every extension still attached, so a model authored with WebP images
  // would keep *requiring* EXT_texture_webp after the cook replaced those images. Dropped only
  // once no image is left in the container: an over-cap image the project chose to keep as
  // authored is still a WebP a reader has to understand.
  if (!textures.some((texture) => texture.getMimeType() === "image/webp")) {
    document.disposeExtension(EXTTextureWebP.EXTENSION_NAME);
  } else if (options.webp) {
    document.createExtension(EXTTextureWebP).setRequired(true);
  }
  return {
    quality: scores,
    bytesAfter,
    bytesBefore,
    count: textures.length,
    formats,
    gpuBytesAfter,
    gpuBytesBefore,
    resized,
    skippedCompression,
    ...(Object.keys(projected).length === 0 ? {} : { projected }),
    ...(transcoderSavings > 0 ? { transcoderSavings } : {}),
    ...(transcoderRequired ? { transcoderRequired: true as const } : {}),
    ...(Object.keys(transcoderByImage).length === 0 ? {} : { transcoderByImage }),
    ...(overBudget
      ? {
          budget: {
            // The cap is reported when it lowered an image, or when it was in force everywhere
            // because the project declared nothing; a record that covered every slot reports above.
            ...(budgetCapped || options.maxSize === undefined
              ? { cappedSize: EMBEDDED_TEXTURE_BUDGET.maxSize }
              : {}),
            maxTextures: EMBEDDED_TEXTURE_BUDGET.maxTextures,
            textures: textures.length,
          },
        }
      : {}),
  };
}

/** Every consuming slot and MASK cutoff participates, including shared colour/data images. */
export function textureQualitySemantics(texture: Texture): {
  slots: string[];
  alphaThresholds: number[];
} {
  return {
    slots: [...listTextureSlots(texture)].sort(),
    alphaThresholds: [
      ...new Set(
        texture.listParents().flatMap((parent) => {
          if (parent.propertyType !== "Material") return [];
          const material = parent as import("@gltf-transform/core").Material;
          return material.getBaseColorTexture() === texture && material.getAlphaMode() === "MASK"
            ? [material.getAlphaCutoff()]
            : [];
        }),
      ),
    ].sort((a, b) => a - b),
  };
}
