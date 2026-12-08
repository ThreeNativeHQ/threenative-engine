/**
 * three's CompressedTexture on the browser back end (PRD-867): BC7 or ETC2 levels built from
 * three's `mipmaps`, each crossing to the engine once, coarse first, so a streamed finer level goes
 * up alone.
 */
import {
  type EngineValue,
  type IBrowserRuntime,
  type IEngineRef,
  engineRef,
} from "./browser-backend.js";

type EngineClass = new (...args: unknown[]) => object;

/** three's `RGB_ETC2_Format`, which KTX2Loader picks for an opaque file on an ETC2 device. */
const RGB_ETC2 = 37492;
/** three's `RGBA_ETC2_EAC_Format`, the ETC2 block the engine uploads. */
const RGBA_ETC2_EAC = 37496;
/**
 * The EAC alpha half of an ETC2 RGBA block that reads 255 at every texel: base 255, multiplier 1, table 13,
 * every index 4 (a positive modifier, clamped to 255). Basis writes these 8 bytes for an opaque file's ETC2
 * RGBA transcode, whose other 8 bytes are its RGB_ETC2 block unchanged.
 */
const OPAQUE_ALPHA = Uint8Array.of(0xff, 0x1d, 0x92, 0x49, 0x24, 0x92, 0x49, 0x24);

/**
 * An ETC2 level as the engine takes it, ETC2 RGBA. Its length says which block three gave: 16 bytes per
 * 4x4 block is ETC2 RGBA, sent as it is; 8 is RGB_ETC2, each block put behind an opaque alpha block, so the
 * texels are the same and the GPU holds 16 bytes per block, as a BC7 level does. Deciding per level covers
 * every way a level arrives: the constructor, a streamed level, and a chain rebuilt from `format`, which
 * reads the engine's ETC2 RGBA.
 */
function etc2Level(data: ArrayLike<number>, width: number, height: number): ArrayLike<number> {
  if (ArrayBuffer.isView(data) && !(data instanceof Uint8Array))
    throw new TypeError(
      `TN_BROWSER_TEXTURE_INVALID: an ETC2 level is bytes, not a ${data.constructor.name}.`,
    );
  const blocks = Math.ceil(width / 4) * Math.ceil(height / 4);
  if (data.length === blocks * 16) return data;
  if (data.length !== blocks * 8)
    throw new TypeError(
      `TN_BROWSER_TEXTURE_INVALID: a ${String(width)}x${String(height)} ETC2 level takes ${String(blocks * 8)} (RGB) or ${String(blocks * 16)} (RGBA) bytes, not ${String(data.length)}.`,
    );
  const out = new Uint8Array(blocks * 16);
  for (let rgb = 0, at = 0; rgb < data.length; rgb += 8, at += 16) {
    out.set(OPAQUE_ALPHA, at);
    for (let byte = 0; byte < 8; byte += 1) out[at + 8 + byte] = data[rgb + byte] ?? 0;
  }
  return out;
}

/** One of three's `CompressedTexture.mipmaps`: a level's blocks, or null while it is not resident. */
interface ICompressedLevel {
  data: ArrayLike<number> | null;
  readonly width: number;
  readonly height: number;
}

/**
 * three's CompressedTexture(mipmaps, width, height, format) over the engine's (PRD-867), or undefined
 * when the engine binds none. The engine takes the level count; each level then crosses as one
 * `mipmaps.N.data`, coarse first.
 */
export function defineCompressedTexture(
  BaseCompressed: EngineClass | undefined,
  runtime: IBrowserRuntime,
): unknown {
  if (BaseCompressed === undefined) return undefined;
  const Base: EngineClass = BaseCompressed;
  /** A typed array as the runtime takes it: itself when typed arrays cross, else its numbers. */
  const crossing = (data: ArrayLike<number>): EngineValue =>
    runtime.typedArrays === true && ArrayBuffer.isView(data) && !(data instanceof DataView)
      ? (data as EngineValue)
      : Array.from(data);
  // Each CompressedTexture's `mipmaps`, and the `data` of each level the engine already holds.
  const levels = new WeakMap<object, ICompressedLevel[]>();
  const sent = new WeakMap<object, unknown[]>();
  // Textures the engine holds as ETC2 RGBA, whatever ETC2 format three built them with.
  const etc2 = new WeakSet<object>();
  /** Sends the levels whose `data` changed, coarse first: the engine keeps the finest resident level as the base. */
  const sendLevels = (texture: object): void => {
    const mipmaps = levels.get(texture) ?? [];
    const held = sent.get(texture) ?? [];
    for (let level = mipmaps.length - 1; level >= 0; level -= 1) {
      const mip = mipmaps[level];
      const data = mip?.data;
      if (mip === undefined || data == null) {
        held[level] = undefined;
        continue;
      }
      if (held[level] === data) continue;
      runtime.set(
        engineRef(texture) as IEngineRef,
        `mipmaps.${String(level)}.data`,
        crossing(etc2.has(texture) ? etc2Level(data, mip.width, mip.height) : data),
      );
      held[level] = data;
    }
    sent.set(texture, held);
  };

  /**
   * three's CompressedTexture(mipmaps, width, height, format) over the engine's (PRD-867): BC7
   * (`RGBA_BPTC_Format`) or ETC2 RGBA (`RGBA_ETC2_EAC_Format`) levels, finest first. Opaque ETC2
   * (`RGB_ETC2_Format`) becomes ETC2 RGBA level by level as it crosses (etc2Level); three's `mipmaps` keep
   * their own blocks, and `format` then reads the engine's ETC2 RGBA. A level whose `data` is null is not resident yet: set
   * it and `needsUpdate`, and that level alone goes up, as a stream does.
   */
  function CompressedTexture(
    this: unknown,
    mipmaps: ICompressedLevel[] = [],
    width = 1,
    height = 1,
    format = 1023,
  ) {
    const texture = Reflect.construct(
      Base,
      [mipmaps.length, width, height, format === RGB_ETC2 ? RGBA_ETC2_EAC : format],
      new.target ?? CompressedTexture,
    ) as object;
    if (format === RGB_ETC2 || format === RGBA_ETC2_EAC) etc2.add(texture);
    levels.set(texture, mipmaps);
    sendLevels(texture);
    return texture;
  }
  {
    CompressedTexture.prototype = BaseCompressed.prototype;
    const needsUpdate = Object.getOwnPropertyDescriptor(
      BaseCompressed.prototype,
      "needsUpdate",
    )?.set;
    if (needsUpdate === undefined)
      throw new TypeError("TN_BROWSER_UNBOUND: CompressedTexture.needsUpdate");
    Object.defineProperties(BaseCompressed.prototype, {
      mipmaps: {
        configurable: true,
        get(this: object) {
          return levels.get(this) ?? [];
        },
        set(this: object, mipmaps: ICompressedLevel[]) {
          levels.set(this, mipmaps);
        },
      },
      image: {
        configurable: true,
        get(this: object) {
          const base = levels.get(this)?.[0];
          return { width: base?.width ?? 0, height: base?.height ?? 0 };
        },
      },
      needsUpdate: {
        configurable: true,
        set(this: object, value: unknown) {
          // A level the engine holds already is not re-sent: after one new level, the engine writes that one.
          if (value) sendLevels(this);
          needsUpdate.call(this, value);
        },
      },
    });
  }

  return CompressedTexture;
}
