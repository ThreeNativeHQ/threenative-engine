import {
  type EngineValue,
  type IBrowserRuntime,
  type IEngineRef,
  engineRef,
} from "./browser-backend.js";
/**
 * three's texture sources on the browser back end: the typed array a `DataTexture` was built
 * from, a 2D canvas, and an image (`ImageBitmap`, `<img>`, `ImageData`). The engine holds a copy of
 * the texels, so the JS-side source is re-sent on `needsUpdate`, as three re-reads `texture.image`
 * before an upload. The V8 player's equivalent is `runtime-native/src/engine/player/core-textures.mjs`;
 * the browser decodes images itself, so no bitmap needs the engine decoder here.
 */
import { defineCompressedTexture } from "./compressed-texture.js";
import { decodePicture } from "./decode-picture.js";
import { createTextureImages, dimensionImage } from "./object-surface.js";

type EngineClass = new (...args: unknown[]) => object;

interface IPixels {
  readonly data: ArrayLike<number>;
  readonly width: number;
  readonly height: number;
}

interface ICanvasLike {
  readonly width: number;
  readonly height: number;
  getContext(kind: "2d"): {
    getImageData(x: number, y: number, w: number, h: number): IPixels;
    getContextAttributes?(): { willReadFrequently?: boolean };
  } | null;
}

/** three's Texture defaults: an image is flipped, linear-filtered and mipmapped, unlike DataTexture's. */
const IMAGE_DEFAULTS = { flipY: true, generateMipmaps: true, magFilter: 1006, minFilter: 1008 };

function isCanvas(image: unknown): image is ICanvasLike {
  return typeof (image as Partial<ICanvasLike>)?.getContext === "function";
}

function isPixels(image: unknown): image is IPixels {
  const candidate = image as Partial<IPixels> | null;
  return ArrayBuffer.isView(candidate?.data) && typeof candidate?.width === "number";
}

/** An image's RGBA pixels: its own `data`, a CPU-backed canvas read directly, or a drawable copied. */
function pixelsOf(image: unknown): IPixels {
  if (isPixels(image)) return image;
  const own = isCanvas(image) ? image.getContext("2d") : null;
  // A canvas made `willReadFrequently` is CPU-backed, so its own readback is exact and needs no copy,
  // which keeps a canvas redrawn and re-sent each frame at one getImageData.
  if (own?.getContextAttributes?.().willReadFrequently === true)
    return own.getImageData(0, 0, (image as ICanvasLike).width, (image as ICanvasLike).height);
  const drawable = image as { width?: number; height?: number } | null;
  if (typeof OffscreenCanvas !== "undefined" && drawable?.width && drawable.height) {
    // A GPU-backed canvas does not hand its pixels back: measured on Chromium over Vulkan,
    // `getImageData` of a red `fillRect` reads 0/0/0 there and 255/0/0 in a `willReadFrequently`
    // canvas, which uploaded every `assets.texture()` as black (the Strata tundra ground). A canvas
    // made with `document.createElement` and a default 2D context is GPU-backed, and a webgl canvas
    // has no 2D context at all. Drawing either into a CPU-backed canvas is a plain copy the browser
    // performs correctly, whatever context the caller created.
    const context = new OffscreenCanvas(drawable.width, drawable.height).getContext("2d", {
      willReadFrequently: true,
    });
    context?.drawImage(image as CanvasImageSource, 0, 0);
    const pixels = context?.getImageData(0, 0, drawable.width, drawable.height);
    if (pixels !== undefined) return pixels;
  }
  if (own !== null) {
    // No OffscreenCanvas to copy into: the caller's canvas is the only readback left.
    const { width, height } = image as ICanvasLike;
    return own.getImageData(0, 0, width, height);
  }
  throw new TypeError(
    "TN_BROWSER_TEXTURE_SOURCE: expected ImageData, a canvas with a 2D context, or an image OffscreenCanvas can draw",
  );
}

/** `DataTexture`, `CanvasTexture`, `Texture` and `ImageBitmapLoader` over the engine's classes. */
export function defineTextureSources(
  classes: Readonly<Record<string, unknown>>,
  runtime: IBrowserRuntime,
): Record<string, unknown> {
  const BaseTexture = classes.Texture as EngineClass;
  const BaseVolume = classes.Data3DTexture as EngineClass | undefined;
  const BaseLayers = classes.DataArrayTexture as EngineClass | undefined;
  const BaseData = classes.DataTexture as EngineClass;
  const BaseCanvas = classes.CanvasTexture as EngineClass | undefined;
  const CompressedTexture = defineCompressedTexture(
    classes.CompressedTexture as EngineClass | undefined,
    runtime,
  );
  if (BaseCanvas === undefined) throw new TypeError("TN_BROWSER_UNBOUND: CanvasTexture");
  const sources = createTextureImages();
  // The ImageBitmap whose pixels a texture's engine copy already holds. A bitmap never changes, so one read is
  // enough: the read back is the costly part of a texture load, and every loader sets `needsUpdate` after the build.
  const bitmaps = new WeakMap<object, unknown>();
  const isBitmap = (image: unknown): image is ImageBitmap =>
    typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap;
  const holds = (texture: object, image: unknown): void => {
    if (isBitmap(image)) bitmaps.set(texture, image);
    else bitmaps.delete(texture);
  };
  const prototype = BaseData.prototype as object;
  for (const Native of [BaseCanvas, BaseVolume]) {
    if (Native === undefined) continue;
    const target = Native.prototype as { clone(): object };
    const clone = target.clone;
    target.clone = function (this: object): object {
      const result = clone.call(this);
      if (sources.has(this)) sources.set(result, sources.get(this));
      return result;
    };
  }
  const send = (texture: object, image: unknown) => {
    if (image === undefined || image === null || bitmaps.get(texture) === image) return;
    if (isBitmap(image) && runtime.textureImage !== undefined) {
      runtime.textureImage(engineRef(texture) as IEngineRef, image);
    } else {
      const data = pixelsOf(image).data;
      const pixels =
        runtime.typedArrays === true && ArrayBuffer.isView(data) && !(data instanceof DataView)
          ? (data as EngineValue)
          : Array.from(data);
      runtime.set(engineRef(texture) as IEngineRef, "image.data", pixels);
    }
    holds(texture, image);
  };
  const publish = (texture: object) => {
    if (!(texture instanceof BaseData || (BaseLayers && texture instanceof BaseLayers))) return;
    const image = sources.get(texture);
    if (isBitmap(image) || (isPixels(image) && image.data.length > 0)) send(texture, image);
  };
  /** `image` is the JS source; `needsUpdate` re-sends its pixels, as three re-reads `texture.image`. */
  const followSource = (target: object, name: string): void => {
    const needsUpdate = Object.getOwnPropertyDescriptor(target, "needsUpdate")?.set;
    if (needsUpdate === undefined) throw new TypeError(`TN_BROWSER_UNBOUND: ${name}.needsUpdate`);
    Object.defineProperties(target, {
      image: {
        configurable: true,
        get(this: object) {
          return sources.get(this);
        },
        set(this: object, image: unknown) {
          sources.set(this, image);
        },
      },
      needsUpdate: {
        configurable: true,
        set(this: object, value: unknown) {
          const image = value === true ? sources.get(this) : undefined;
          const empty =
            (name === "DataTexture" || name === "Data3DTexture" || name === "DataArrayTexture") &&
            (image as { data?: unknown } | undefined)?.data === null;
          if (!empty) send(this, image);
          needsUpdate.call(this, value);
        },
      },
    });
  };
  followSource(prototype, "DataTexture");
  if (BaseVolume !== undefined) followSource(BaseVolume.prototype as object, "Data3DTexture");
  if (BaseLayers !== undefined) followSource(BaseLayers.prototype as object, "DataArrayTexture");
  followSource(BaseCanvas.prototype as object, "CanvasTexture");

  for (const Native of [BaseTexture, BaseData, BaseLayers]) {
    if (Native)
      sources.install(Native.prototype, (from, to) => holds(to, bitmaps.get(from)), publish);
  }

  /** An engine DataTexture holding `pixels`, re-read from `image` on every needsUpdate. */
  const fromImage = (image: unknown, target: object): object => {
    let texture: object;
    if (isBitmap(image) && runtime.textureImage !== undefined) {
      texture = new BaseData();
      runtime.textureImage(engineRef(texture) as IEngineRef, image);
    } else {
      const pixels = pixelsOf(image);
      texture = new BaseData(pixels.data, pixels.width, pixels.height);
    }
    Object.setPrototypeOf(texture, target);
    runtime.set(engineRef(texture) as IEngineRef, "__tnImagePixels", true);
    Object.assign(texture, IMAGE_DEFAULTS);
    sources.set(texture, image);
    holds(texture, image);
    return texture;
  };

  function DataTexture(
    this: unknown,
    data?: ArrayLike<number> | null,
    width = 1,
    height = 1,
    ...rest: unknown[]
  ) {
    const texture = Reflect.construct(
      BaseData,
      [data ?? undefined, width, height, ...rest],
      new.target ?? DataTexture,
    );
    sources.set(texture, { data: data ?? null, width, height });
    return texture;
  }
  DataTexture.prototype = prototype;

  function Data3DTexture(
    this: unknown,
    data?: ArrayLike<number> | null,
    width = 1,
    height = 1,
    depth = 1,
  ) {
    if (BaseVolume === undefined) throw new TypeError("TN_BROWSER_UNBOUND: Data3DTexture");
    // The engine's constructor takes bytes or floats. A Uint16Array holds half-float bits, so the engine
    // gets zero floats of the same size and the bits go in on needsUpdate, after `type` says HalfFloat.
    const bits = data instanceof Uint16Array;
    const texture = Reflect.construct(
      BaseVolume,
      [bits ? new Float32Array(data.length) : (data ?? undefined), width, height, depth],
      new.target ?? Data3DTexture,
    );
    sources.set(texture, { data: data ?? null, width, height, depth });
    return texture;
  }
  if (BaseVolume !== undefined) Data3DTexture.prototype = BaseVolume.prototype;

  /** three's DataArrayTexture(data, width, height, depth): the engine's own class, `depth` layers of RGBA texels. */
  function DataArrayTexture(
    this: unknown,
    data?: ArrayLike<number> | null,
    width = 1,
    height = 1,
    depth = 1,
  ) {
    if (BaseLayers === undefined) throw new TypeError("TN_BROWSER_UNBOUND: DataArrayTexture");
    const texture = Reflect.construct(
      BaseLayers,
      [data ?? undefined, width, height, depth],
      new.target ?? DataArrayTexture,
    );
    sources.set(texture, { data: data ?? null, width, height, depth });
    return texture;
  }
  if (BaseLayers !== undefined) DataArrayTexture.prototype = BaseLayers.prototype;

  /** three's CanvasTexture: the engine's own class over the canvas's pixels, with a full mip chain. */
  function CanvasTexture(this: unknown, canvas: unknown, ...rest: unknown[]) {
    const pixels = pixelsOf(canvas);
    const texture = Reflect.construct(
      BaseCanvas as EngineClass,
      [pixels.data, pixels.width, pixels.height, ...rest],
      new.target ?? CanvasTexture,
    ) as object;
    sources.set(texture, canvas);
    return texture;
  }
  CanvasTexture.prototype = BaseCanvas.prototype;
  if (!Object.hasOwn(BaseCanvas.prototype, "isCanvasTexture"))
    Object.defineProperty(BaseCanvas.prototype, "isCanvasTexture", { value: true });

  /** `new Texture(image)` uploads the image's pixels; with no image it is the engine's Texture. */
  function Texture(this: unknown, image?: unknown, ...rest: unknown[]) {
    if (image === undefined || image === null || (!isBitmap(image) && dimensionImage(image))) {
      const args = image === undefined || image === null ? rest : [image, ...rest];
      const texture = Reflect.construct(BaseTexture, args, new.target ?? Texture);
      sources.set(texture, image ?? null);
      return texture;
    }
    return fromImage(image, prototype);
  }
  Texture.prototype = BaseTexture.prototype;

  /** three's ImageBitmapLoader: fetch, then the browser's own createImageBitmap. */
  class ImageBitmapLoader {
    options: ImageBitmapOptions = { premultiplyAlpha: "none" };
    path = "";
    setOptions(options: ImageBitmapOptions): this {
      this.options = options;
      return this;
    }
    setPath(path: string): this {
      this.path = path;
      return this;
    }
    load(
      url: string,
      onLoad?: (bitmap: ImageBitmap) => void,
      _onProgress?: unknown,
      onError?: (error: unknown) => void,
    ) {
      this.loadAsync(url).then(onLoad, (error) => {
        if (onError === undefined) throw error;
        onError(error);
      });
    }
    async loadAsync(url: string): Promise<ImageBitmap> {
      const response = await fetch(this.path + url);
      if (!response.ok)
        throw new Error(
          `TN_BROWSER_IMAGE_FETCH: ${this.path + url} answered ${String(response.status)}`,
        );
      const type = response.headers.get("content-type") ?? "";
      return decodePicture(new Uint8Array(await response.arrayBuffer()), type, this.options);
    }
  }

  /**
   * three's TextureLoader: the browser decodes the file, and the texture is a Texture over its
   * pixels with three's image defaults (flipY true), as an `<img>` upload would be.
   * ponytail: `load()` hands the texture to `onLoad` and returns nothing, since the engine texture
   * exists only once the pixels do; add a resizable placeholder if a game uses the return value.
   */
  class TextureLoader {
    path = "";
    setPath(path: string): this {
      this.path = path;
      return this;
    }
    setCrossOrigin(): this {
      return this;
    }
    load(
      url: string,
      onLoad?: (texture: object) => void,
      _onProgress?: unknown,
      onError?: (error: unknown) => void,
    ): void {
      this.loadAsync(url).then(onLoad, (error) => {
        if (onError === undefined) throw error;
        onError(error);
      });
    }
    async loadAsync(url: string): Promise<object> {
      const bitmap = await new ImageBitmapLoader().setPath(this.path).loadAsync(url);
      return Reflect.construct(Texture, [bitmap]) as object;
    }
  }

  return {
    CanvasTexture,
    ...(CompressedTexture === undefined ? {} : { CompressedTexture }),
    DataTexture,
    ...(BaseVolume === undefined ? {} : { Data3DTexture }),
    ...(BaseLayers === undefined ? {} : { DataArrayTexture }),
    ImageBitmapLoader,
    Texture,
    TextureLoader,
  };
}
