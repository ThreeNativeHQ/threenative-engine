/**
 * three's render-target surface on the renderer, shared by both back ends (PRD-551): which target a
 * renderer draws into, the cube-face and mip refusals, and readRenderTargetPixelsAsync's typed array.
 * The engine draws a target and reads it back as RGBA16Float rows (top row first); each back end
 * supplies those two calls, so the renderer facades differ only in how they reach the engine.
 */

const HALF_FLOAT_TYPE = 1016; // three's HalfFloatType
const FLOAT_TYPE = 1015; // three's FloatType
const RG_FORMAT = 1030; // three's RGFormat

interface IRenderTargetLike {
  readonly texture: { readonly type: number };
}

/** IEEE binary16 bits to a number. */
function halfToFloat(bits: number): number {
  const exponent = (bits >> 10) & 31;
  const mantissa = bits & 1023;
  const magnitude =
    exponent === 0
      ? mantissa * 2 ** -24
      : exponent === 31
        ? mantissa === 0
          ? Number.POSITIVE_INFINITY
          : Number.NaN
        : (mantissa + 1024) * 2 ** (exponent - 25);
  return bits & 0x8000 ? -magnitude : magnitude;
}

/** Bytes a pixel in the rows `read` returns: float32 channels for FloatType, else half; two for RGFormat, else four. */
export function targetTexelBytes(type: number, format?: number): number {
  return (type === FLOAT_TYPE ? 4 : 2) * (format === RG_FORMAT ? 2 : 4);
}

/**
 * The engine's rows as three's readRenderTargetPixelsAsync types them for the target's texture type:
 * the half bits as a Uint16Array (HalfFloatType), the float32 values as stored (FloatType), or bytes
 * (UnsignedByteType, each channel clamped to [0, 1] and rounded, as an RGBA8 target stores it).
 */
export function pixelsOfType(
  bytes: Uint8Array,
  type: number,
): Uint8Array | Uint16Array | Float32Array {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (type === FLOAT_TYPE) return new Float32Array(copy);
  const halves = new Uint16Array(copy);
  if (type === HALF_FLOAT_TYPE) return halves;
  return Uint8Array.from(halves, (bits) =>
    Math.round(Math.min(1, Math.max(0, halfToFloat(bits))) * 255),
  );
}

/** The engine's two calls for a back end's render targets. */
export interface IRenderTargetEngine {
  /**
   * Draws `root` through `camera` into `layer` of `target` (over its contents when the renderer's autoClear is false);
   * throws the engine's refusal, which names a layer outside the target's `depth`.
   */
  draw(target: unknown, root: unknown, camera: unknown, layer: number): void;
  /** Clears `target`'s colour (to the renderer's clear colour) and/or depth. */
  clear(target: unknown, color: boolean, depth: boolean): void;
  /**
   * The region's rows in the target's format (see targetTexelBytes), top row first, of colour
   * attachment `textureIndex` (three's index into `target.textures`).
   */
  read(
    target: unknown,
    x: number,
    y: number,
    width: number,
    height: number,
    textureIndex?: number,
  ): Promise<Uint8Array>;
}

type Listener = (event: { type: string; target?: unknown }) => void;
const listeners = new WeakMap<object, Map<string, Listener[]>>();

/** three's EventDispatcher (core/EventDispatcher.js, r187): the base the JS-defined layered targets share, as RenderTarget has it. */
export class Dispatcher {
  addEventListener(type: string, listener: Listener): void {
    const map = listeners.get(this) ?? new Map<string, Listener[]>();
    listeners.set(this, map);
    const list = map.get(type) ?? [];
    map.set(type, list);
    if (!list.includes(listener)) list.push(listener);
  }

  hasEventListener(type: string, listener: Listener): boolean {
    return listeners.get(this)?.get(type)?.includes(listener) ?? false;
  }

  removeEventListener(type: string, listener: Listener): void {
    const list = listeners.get(this)?.get(type);
    const at = list?.indexOf(listener) ?? -1;
    if (at !== -1) list?.splice(at, 1);
  }

  dispatchEvent(event: { type: string; target?: unknown }): void {
    const list = listeners.get(this)?.get(event.type);
    if (list === undefined) return;
    event.target = this;
    // A copy, so a listener that removes itself does not skip the next one.
    for (const listener of list.slice()) listener.call(this, event);
    event.target = null;
  }
}

/** A cube or 3D target's 2D layer target and its layer count (see defineLayeredTargets). */
const layered = new WeakMap<
  object,
  { readonly layer: { readonly width: number; readonly height: number }; readonly layers: number }
>();

// A target can be resized after setRenderTarget. Check again before recording any GPU work.
function activeLayer(face: number, target: object) {
  const entry = layered.get(target);
  if (!entry) return undefined;
  const { width, height, isCubeRenderTarget } = target as {
    width: number;
    height: number;
    isCubeRenderTarget?: boolean;
  };
  if (
    !width ||
    !height ||
    width !== entry.layer.width ||
    height !== entry.layer.height ||
    (isCubeRenderTarget && width !== height)
  )
    throw new Error(
      "TN_NATIVE_TEXTURE_INVALID: a layer requires a nonempty extent and square cube faces",
    );
  if (face >= entry.layers)
    throw new RangeError("TN_NATIVE_RENDER_TARGET_LAYER: inactive layer after resize");
  return entry;
}

interface IViewportLike {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly w: number;
}

/** A layered target draws whole layers: a partial viewport or a scissor is refused, not ignored. */
function assertWholeLayer(target: {
  readonly width: number;
  readonly height: number;
  readonly viewport: IViewportLike;
  readonly scissorTest: boolean;
}): void {
  const { viewport } = target;
  if (
    target.scissorTest ||
    viewport.x !== 0 ||
    viewport.y !== 0 ||
    viewport.z !== target.width ||
    viewport.w !== target.height
  )
    throw new Error(
      "TN_NATIVE_RENDER_TARGET_UNSUPPORTED: a cube or 3D target draws whole layers natively (full viewport, no scissor)",
    );
}
/** The layered textures each renderer has created on the GPU (three's initTexture before the first copy). */
const initialized = new WeakMap<object, WeakSet<object>>();

interface ILayeredRenderer {
  initTexture(texture: unknown): void;
  copyTextureToTexture(
    source: unknown,
    destination: unknown,
    srcRegion: IRegionLike | null,
    dstPosition: IPositionLike | null,
  ): void;
}

/** Copies a layered target's layer target into its texture at `face` (a cube face or a 3D slice). */
function copyLayer(
  renderer: object,
  target: { readonly texture: object },
  layer: object,
  face: number,
): void {
  const gpu = renderer as ILayeredRenderer;
  const created = initialized.get(renderer) ?? new WeakSet<object>();
  initialized.set(renderer, created);
  // The texture wrapper survives a resize. Its layer record tracks the current allocation.
  const allocation = layered.get(target);
  if (!allocation || face >= allocation.layers)
    throw new RangeError("TN_NATIVE_RENDER_TARGET_LAYER: inactive layer after resize");
  if (!created.has(allocation)) {
    gpu.initTexture(target.texture);
    created.add(allocation);
  }
  const texture = (layer as { readonly texture: object }).texture;
  gpu.copyTextureToTexture(texture, target.texture, null, { x: 0, y: 0, z: face });
}

/**
 * Adds three's setRenderTarget, getRenderTarget, getActiveCubeFace, getActiveMipmapLevel, getMRT, setMRT,
 * initRenderTarget, clear, clearColor, clearDepth, clearStencil and readRenderTargetPixelsAsync to a renderer facade's prototype,
 * and routes its render() into the current target. `engineOf(renderer)` reaches the engine for that renderer.
 * A cube face or 3D slice (`activeCubeFace`) draws into the target's 2D layer target, then is copied into
 * its texture at that layer.
 * ponytail: one layer copy per draw; render into a layer view when a profile shows cube or volume
 * captures cost.
 */
export function defineRenderTargets(
  prototype: { render(scene: unknown, camera: unknown): void },
  engineOf: (renderer: object) => IRenderTargetEngine,
): void {
  const targets = new WeakMap<object, unknown>();
  // three's activeCubeFace: a cube face, a 3D slice, or the layer of an array target (`depth` > 1).
  const faces = new WeakMap<object, number>();
  const mrts = new WeakMap<object, unknown>();
  const render = prototype.render;
  Object.assign(prototype, {
    // three's WebGPURenderer works in WebGPU clip space (z in [0, 1]); CubeCamera orients its faces by it.
    coordinateSystem: 2001,
    setRenderTarget(
      this: object,
      target: unknown = null,
      activeCubeFace = 0,
      activeMipmapLevel = 0,
    ): void {
      const layers =
        typeof target === "object" && target !== null ? layered.get(target)?.layers : undefined;
      if (activeMipmapLevel !== 0)
        throw new Error(
          "TN_NATIVE_RENDER_TARGET_UNSUPPORTED: a mip level other than 0 is not drawn natively",
        );
      if (
        layers === undefined &&
        (!Number.isInteger(activeCubeFace) || activeCubeFace < 0 || activeCubeFace > 255)
      )
        throw new Error(
          `TN_NATIVE_RENDER_TARGET_UNSUPPORTED: layer ${activeCubeFace} is not 0 to 255 natively`,
        );
      if (
        layers !== undefined &&
        !(Number.isInteger(activeCubeFace) && activeCubeFace >= 0 && activeCubeFace < layers)
      )
        throw new RangeError(
          `TN_NATIVE_RENDER_TARGET_LAYER: layer ${activeCubeFace} is outside 0 to ${layers - 1}`,
        );
      targets.set(this, target);
      faces.set(this, activeCubeFace);
    },
    getRenderTarget(this: object): unknown {
      return targets.get(this) ?? null;
    },
    getActiveCubeFace(this: object): number {
      return faces.get(this) ?? 0;
    },
    getActiveMipmapLevel(): number {
      return 0;
    },
    render(this: object, scene: unknown, camera: unknown): void {
      const target = targets.get(this);
      const layer = target ? activeLayer(faces.get(this) ?? 0, target)?.layer : undefined;
      if (target === null || target === undefined) render.call(this, scene, camera);
      // A cube face or 3D slice draws its 2D layer target and copies it in; an array target's layer
      // draws natively.
      else if (layer === undefined)
        engineOf(this).draw(target, scene, camera, faces.get(this) ?? 0);
      else {
        assertWholeLayer(target as Parameters<typeof assertWholeLayer>[0]);
        engineOf(this).draw(layer, scene, camera, 0);
        copyLayer(this, target as { texture: object }, layer, faces.get(this) ?? 0);
      }
    },
    // three's renderer-wide MRT. A material's own mrtNode draws natively; a renderer-wide one is refused by name.
    getMRT(this: object): unknown {
      return mrts.get(this) ?? null;
    },
    setMRT(this: object, mrt: unknown): object {
      if (mrt !== null && mrt !== undefined)
        throw new Error(
          "TN_NATIVE_MRT_UNSUPPORTED: renderer.setMRT takes null natively; set mrtNode on the material or the pass",
        );
      mrts.set(this, null);
      return this;
    },
    // three allocates the target's textures here; the engine allocates them on the first draw.
    initRenderTarget(): void {},
    // ponytail: on the canvas clear() is a no-op, because the canvas render clears every frame. A target has no stencil.
    clear(this: object, color = true, depth = true): void {
      const target = targets.get(this);
      if (target === null || target === undefined) return;
      const layer = activeLayer(faces.get(this) ?? 0, target as object)?.layer;
      engineOf(this).clear(layer ?? target, color, depth);
      if (layer !== undefined && color)
        copyLayer(this, target as { texture: object }, layer, faces.get(this) ?? 0);
    },
    clearColor(this: { clear(color: boolean, depth: boolean): void }): void {
      this.clear(true, false);
    },
    clearDepth(this: { clear(color: boolean, depth: boolean): void }): void {
      this.clear(false, true);
    },
    clearStencil(): void {},
    async readRenderTargetPixelsAsync(
      this: object,
      target: IRenderTargetLike,
      x: number,
      y: number,
      width: number,
      height: number,
      textureIndex = 0,
      faceIndex = 0,
    ): Promise<Uint8Array | Uint16Array | Float32Array> {
      if (faceIndex !== 0 || layered.has(target))
        throw new Error(
          "TN_NATIVE_RENDER_TARGET_UNSUPPORTED: a cube or 3D target is not read natively",
        );
      const bytes = await engineOf(this).read(target, x, y, width, height, textureIndex);
      // The engine crops tightly, and so does three 0.187.0 (copyTextureToBuffer removes the row
      // padding), so the array a game reads has the same tight stride on both back ends.
      return pixelsOfType(bytes, target.texture.type);
    },
  });
}

/** three's Box2 and Box3 as a texture copy reads them: a region by its corners. */
export interface IRegionLike {
  readonly isBox3?: boolean;
  readonly min: { readonly x: number; readonly y: number; readonly z?: number };
  readonly max: { readonly x: number; readonly y: number; readonly z?: number };
}

/** A Vector2 or Vector3: the destination origin of a texture copy, z the array layer. */
export interface IPositionLike {
  readonly x: number;
  readonly y: number;
  readonly z?: number;
}

/**
 * three's copyTextureToTexture arguments as both back ends' engine call takes them: the source origin and extent
 * (a negative width takes the source's image size), the destination origin (z the array layer), and the two levels.
 */
export function textureCopyArguments(
  srcRegion: IRegionLike | null,
  dstPosition: IPositionLike | null,
  srcLevel: number,
  dstLevel: number,
): [number, number, number, number, number, number, number, number, number, number, number] {
  const { min, max } = srcRegion ?? {};
  // A Box2 has no z: its depth is one layer, a Box3's its own.
  const size =
    min && max ? [max.x - min.x, max.y - min.y, (max.z ?? 1) - (min.z ?? 0)] : [-1, -1, 1];
  return [
    min?.x ?? 0,
    min?.y ?? 0,
    min?.z ?? 0,
    size[0] as number,
    size[1] as number,
    srcRegion?.isBox3 ? (size[2] as number) : 1,
    dstPosition?.x ?? 0,
    dstPosition?.y ?? 0,
    dstPosition?.z ?? 0,
    srcLevel,
    dstLevel,
  ];
}

type Constructor = new (...args: never[]) => object;

interface IObject3DLike {
  readonly children: readonly object[];
  readonly layers: { mask: number };
  parent: object | null;
  add(object: object): void;
  remove(object: object): void;
  updateMatrixWorld(force?: boolean): void;
}

interface ICubeFaceCamera {
  readonly layers: { mask: number };
  readonly up: { set(x: number, y: number, z: number): void };
  lookAt(x: number, y: number, z: number): void;
  updateMatrixWorld(force?: boolean): void;
}

interface IRendererLike {
  coordinateSystem?: number;
  autoClear?: boolean;
  reversedDepthBuffer?: boolean;
  xr?: { enabled: boolean };
  getRenderTarget(): unknown;
  getActiveCubeFace(): number;
  getActiveMipmapLevel(): number;
  setRenderTarget(target: unknown, activeCubeFace?: number, activeMipmapLevel?: number): void;
  render(scene: unknown, camera: unknown): void;
  clearDepth(): void;
}

interface ITargetTexture {
  readonly source?: object;
  image?: object;
  type: number;
  minFilter: number;
  magFilter: number;
  generateMipmaps: boolean;
  isRenderTargetTexture?: boolean;
  needsPMREMUpdate?: boolean;
  mipmapsAutoUpdate?: boolean;
  dispose(): void;
}

interface ITargetOptions {
  readonly type?: number;
  readonly minFilter?: number;
  readonly magFilter?: number;
  readonly generateMipmaps?: boolean;
  readonly [option: string]: unknown;
}

const LINEAR_FILTER = 1006; // three's LinearFilter
const UNSIGNED_BYTE_TYPE = 1009; // three's UnsignedByteType
const WEBGL_COORDINATES = 2000; // three's WebGLCoordinateSystem
const WEBGPU_COORDINATES = 2001; // three's WebGPUCoordinateSystem

/** RenderTarget._setTextureOptions (three r187 core/RenderTarget.js): the options a target's texture takes. */
function setTextureOptions(texture: ITargetTexture, options: ITargetOptions): void {
  texture.type = options.type ?? UNSIGNED_BYTE_TYPE;
  texture.minFilter = options.minFilter ?? LINEAR_FILTER;
  if (options.magFilter !== undefined) texture.magFilter = options.magFilter;
  texture.generateMipmaps = options.generateMipmaps ?? false;
}

/**
 * three r187's CubeRenderTarget, RenderTarget3D and CubeCamera over the engine classes, shared by both back
 * ends (PRD-854). Each target draws a layer into a 2D engine RenderTarget of the same options, which the
 * renderer copies into the texture at that layer (defineRenderTargets): a CubeTexture of six faces, or a
 * Data3DTexture of `depth` slices. CubeCamera is three's own, over the engine Object3D and PerspectiveCamera.
 */
export function defineLayeredTargets(
  classes: Readonly<
    Record<
      | "RenderTarget"
      | "CubeTexture"
      | "Data3DTexture"
      | "Object3D"
      | "PerspectiveCamera"
      | "Vector4",
      Constructor
    >
  >,
  markLayerOwner?: (texture: object, pass: object) => void,
) {
  // C++ stores the engine pass. Translate only its identity, including on a standalone
  // texture copied from a layered attachment, without shadowing the engine property.
  const publicLayers = new WeakMap<object, object>();
  // A texture keeps the owner's wrapper alive, while C++ owns the attachment.
  // The collector can then see the cycle and free both after the last JS reference.
  const owners = new WeakMap<object, object | null>();
  function attach(texture: object, pass: object) {
    if (!owners.has(texture)) owners.set(texture, pass);
    markLayerOwner?.(texture, pass);
  }
  for (const name of [
    "Texture",
    "DataTexture",
    "CubeTexture",
    "Data3DTexture",
    "DataArrayTexture",
    "DepthTexture",
    "CanvasTexture",
    "CompressedTexture",
    "StorageTexture",
    "Storage3DTexture",
    "FramebufferTexture",
  ]) {
    const prototype = (classes as Record<string, Constructor>)[name]?.prototype;
    if (!prototype) continue;
    const field = Object.getOwnPropertyDescriptor(prototype, "renderTarget");
    if (!field?.get || !field.set) continue;
    const { get, set } = field;
    Object.defineProperty(prototype, "renderTarget", {
      ...field,
      get(this: object) {
        const pass = get.call(this);
        return publicLayers.get(pass) ?? pass;
      },
      set(this: object, owner: object | null) {
        const pass = owner ? (layered.get(owner)?.layer ?? owner) : owner;
        set.call(this, pass);
        owners.set(this, pass);
      },
    });
    for (const method of ["clone", "copy"]) {
      const field = Object.getOwnPropertyDescriptor(prototype, method);
      if (!field?.value) continue;
      Object.defineProperty(prototype, method, {
        ...field,
        value(this: object, ...args: object[]) {
          const result = field.value.apply(this, args);
          const source = method === "clone" ? this : args[0];
          if (source) owners.set(result, owners.get(source) ?? null);
          return result;
        },
      });
    }
  }
  const Vector4 = classes.Vector4 as new (
    x: number,
    y: number,
    z: number,
    w: number,
  ) => IViewportLike & { set(x: number, y: number, z: number, w: number): void };
  const BaseRenderTarget = classes.RenderTarget as new (
    width: number,
    height: number,
    options: ITargetOptions,
  ) => {
    readonly width: number;
    readonly height: number;
    readonly __tnLayerTextures: ITargetTexture[];
    __tnCopyLayer(source: object): void;
    setSize(width: number, height: number, depth: number): boolean;
    dispose(): void;
  };
  // three's RenderTarget.viewport, which r188's SkyMesh reads for its pixel size. A draw fills the target, so it is
  // the full extent and frozen: an edit throws instead of being ignored.
  Object.defineProperty(BaseRenderTarget.prototype, "viewport", {
    configurable: true,
    get(this: { width: number; height: number }): IViewportLike {
      return Object.freeze({ x: 0, y: 0, z: this.width, w: this.height });
    },
  });
  const CubeTexture = classes.CubeTexture as new (images: readonly object[]) => ITargetTexture;
  const Data3DTexture = classes.Data3DTexture as new (
    data: null,
    width: number,
    height: number,
    depth: number,
  ) => ITargetTexture;
  const Object3D = classes.Object3D as new () => IObject3DLike;
  const PerspectiveCamera = classes.PerspectiveCamera as new (
    fov: number,
    aspect: number,
    near: number,
    far: number,
  ) => ICubeFaceCamera;

  const layerFields = [
    "depthBuffer",
    "stencilBuffer",
    "resolveColorBuffer",
    "resolveDepthBuffer",
    "resolveStencilBuffer",
    "storeMultisampledColorBuffer",
    "storeMultisampledDepthBuffer",
    "storeMultisampledStencilBuffer",
    "multiview",
    "useArrayDepthTexture",
    "samples",
  ] as const;

  class LayeredTarget extends Dispatcher {
    static {
      for (const field of layerFields) {
        const key = `__tnLayer_${field}`;
        Object.defineProperty(LayeredTarget.prototype, field, {
          configurable: true,
          get(this: LayeredTarget) {
            return Reflect.get(this.#layer, key);
          },
          set(this: LayeredTarget, value: unknown) {
            Reflect.set(this.#layer, key, value);
          },
        });
      }
    }
    readonly isRenderTarget = true;
    readonly texture: ITargetTexture;
    readonly viewport: InstanceType<typeof Vector4>;
    readonly scissor: InstanceType<typeof Vector4>;
    scissorTest = false;
    readonly #layer: InstanceType<typeof BaseRenderTarget>;
    readonly #cube: boolean;
    #depth: number;
    // Three allows assigning the public dimensions without reallocating attachments.
    #width: number | undefined;
    #height: number | undefined;
    #image: { width: number; height: number; depth: number };
    #textures?: ITargetTexture[];

    constructor(
      width: number,
      height: number,
      depth: number,
      cube: boolean,
      options: ITargetOptions,
    ) {
      super();
      if (!Number.isInteger(depth) || depth <= 0 || depth > 16384)
        throw new RangeError("TN_NATIVE_RENDER_TARGET_LAYER: invalid initial depth");
      this.#cube = cube;
      this.#depth = depth;
      this.viewport = new Vector4(0, 0, width, height);
      this.scissor = new Vector4(0, 0, width, height);
      const image = cube ? { width, height, depth } : { width, height, depth, data: null };
      this.#image = image;
      const faces = [image, image, image, image, image, image];
      this.texture = cube ? new CubeTexture(faces) : new Data3DTexture(null, width, height, depth);
      setTextureOptions(this.texture, options);
      // r188 uses the same face record six times. Keep references held before setSize live.
      const data = cube ? faces : image;
      // Register the volume through its image setter. Both facades re-read this record on needsUpdate.
      if (!cube) this.texture.image = image;
      Object.defineProperty(this.texture, "image", { configurable: true, value: data });
      if (this.texture.source)
        Object.defineProperty(this.texture.source, "data", {
          configurable: true,
          value: data,
        });
      if (cube) Object.defineProperty(this.texture, "images", { configurable: true, value: data });
      Object.defineProperty(this.texture, "isArrayTexture", {
        configurable: true,
        get: () => cube && this.#depth > 1,
      });
      const pass: Record<string, unknown> = { ...options };
      for (const field of layerFields) delete pass[field];
      this.#layer = new BaseRenderTarget(width, height, {
        ...pass,
        generateMipmaps: false,
        __tnLayerTexture: this.texture,
      });
      for (const field of layerFields)
        if (options[field] !== undefined) Reflect.set(this, field, options[field]);
      publicLayers.set(this.#layer, this);
      attach(this.texture, this.#layer);
      if (Number(options.count) > 1) void this.textures;
      layered.set(this, { layer: this.#layer, layers: cube ? 6 : depth });
    }

    get textures(): ITargetTexture[] {
      if (this.#textures) return this.#textures;
      const textures = this.#layer.__tnLayerTextures;
      for (const texture of textures.slice(1)) {
        const image = { ...this.#image };
        if (!this.#cube) texture.image = image;
        Object.defineProperty(texture, "image", { configurable: true, value: image });
        if (texture.source)
          Object.defineProperty(texture.source, "data", { configurable: true, value: image });
        Object.defineProperty(texture, "isArrayTexture", {
          configurable: true,
          get: () => this.#cube && this.#depth > 1,
        });
        attach(texture, this.#layer);
      }
      this.#textures = textures;
      return textures;
    }

    clone(): this {
      const result = new (this.constructor as new () => this)();
      result.#layer.__tnCopyLayer(this.#layer);
      result.#depth = this.#depth;
      result.#width = this.#width;
      result.#height = this.#height;
      result.scissorTest = this.scissorTest;
      for (const key of ["viewport", "scissor"] as const) {
        const { x, y, z, w } = this[key];
        result[key].set(x, y, z, w);
      }
      // r188 RenderTarget.copy shallow-copies image into a fresh record. Cube
      // records retain the six face references, while a volume owns its dimensions.
      if (this.#cube) {
        const image = Object.assign({}, this.texture.image);
        result.#image = this.#image;
        for (const key of ["images", "image"])
          Object.defineProperty(result.texture, key, { configurable: true, value: image });
        if (result.texture.source)
          Object.defineProperty(result.texture.source, "data", {
            configurable: true,
            value: image,
          });
      } else Object.assign(result.#image, this.#image);
      for (let i = 1; i < (this.#textures?.length ?? 0); ++i) {
        const src = this.textures[i]?.image;
        const dst = result.textures[i]?.image;
        if (src && dst) Object.assign(dst, src);
      }
      layered.set(result, { layer: result.#layer, layers: this.#cube ? 6 : this.#depth });
      return result;
    }

    get width(): number {
      return this.#width ?? this.#layer.width;
    }

    set width(value: number) {
      this.#width = value;
    }

    get height(): number {
      return this.#height ?? this.#layer.height;
    }

    set height(value: number) {
      this.#height = value;
    }

    get depth(): number {
      return this.#depth;
    }

    setSize(width: number, height: number, depth = 1): void {
      const edited = this.#width !== undefined || this.#height !== undefined;
      const changed =
        !edited || width !== this.width || height !== this.height || depth !== this.depth;
      const resized = changed && this.#layer.setSize(width, height, depth);
      if (resized || (changed && edited)) {
        // An edit to a public dimension can leave the engine extent unchanged. Retire that allocation too.
        if (!resized) this.#layer.dispose();
        this.#width = this.#height = undefined;
        this.#depth = depth;
        Object.assign(this.#image, { width, height, depth });
        for (const texture of this.#textures?.slice(1) ?? [])
          if (texture.image) Object.assign(texture.image, { width, height, depth });
        layered.set(this, { layer: this.#layer, layers: this.#cube ? 6 : depth });
        this.dispatchEvent({ type: "dispose" });
      }
      this.viewport.set(0, 0, width, height);
      this.scissor.set(0, 0, width, height);
    }

    dispose(): void {
      this.#layer.dispose();
      layered.set(this, { layer: this.#layer, layers: this.#cube ? 6 : this.#depth });
      this.dispatchEvent({ type: "dispose" });
    }
  }

  class CubeRenderTarget extends LayeredTarget {
    readonly isWebGLCubeRenderTarget = true;
    readonly isCubeRenderTarget = true;

    constructor(size = 1, options: ITargetOptions = {}) {
      super(size, size, 1, true, options);
    }

    fromEquirectangularTexture(): never {
      throw new Error(
        "TN_NATIVE_UNSUPPORTED_CUBERENDERTARGET: fromEquirectangularTexture is not available natively; set the equirectangular texture as the scene background",
      );
    }
  }

  class RenderTarget3D extends LayeredTarget {
    readonly isRenderTarget3D = true;

    constructor(width = 1, height = 1, depth = 1, options: ITargetOptions = {}) {
      super(width, height, depth, false, options);
    }
  }

  const fov = -90; // negative fov to not invert the faces (three's CubeCamera)
  const aspect = 1;

  /** three r187's CubeCamera (cameras/CubeCamera.js), ported as written. */
  class CubeCamera extends Object3D {
    readonly type = "CubeCamera";
    renderTarget: CubeRenderTarget;
    coordinateSystem: number | null = null;
    activeMipmapLevel = 0;

    constructor(near: number, far: number, renderTarget: CubeRenderTarget) {
      super();
      this.renderTarget = renderTarget;
      for (let face = 0; face < 6; face += 1) {
        const camera = new PerspectiveCamera(fov, aspect, near, far);
        // three shares the CubeCamera's Layers with each face; an engine camera owns its Layers, so the mask is
        // copied here and again on update().
        camera.layers.mask = this.layers.mask;
        this.add(camera);
      }
    }

    updateCoordinateSystem(): void {
      const coordinateSystem = this.coordinateSystem;
      const cameras = this.children.concat() as ICubeFaceCamera[];
      const [cameraPX, cameraNX, cameraPY, cameraNY, cameraPZ, cameraNZ] = cameras as [
        ICubeFaceCamera,
        ICubeFaceCamera,
        ICubeFaceCamera,
        ICubeFaceCamera,
        ICubeFaceCamera,
        ICubeFaceCamera,
      ];
      for (const camera of cameras) this.remove(camera as object);
      if (coordinateSystem === WEBGL_COORDINATES) {
        cameraPX.up.set(0, 1, 0);
        cameraPX.lookAt(1, 0, 0);
        cameraNX.up.set(0, 1, 0);
        cameraNX.lookAt(-1, 0, 0);
        cameraPY.up.set(0, 0, -1);
        cameraPY.lookAt(0, 1, 0);
        cameraNY.up.set(0, 0, 1);
        cameraNY.lookAt(0, -1, 0);
        cameraPZ.up.set(0, 1, 0);
        cameraPZ.lookAt(0, 0, 1);
        cameraNZ.up.set(0, 1, 0);
        cameraNZ.lookAt(0, 0, -1);
      } else if (coordinateSystem === WEBGPU_COORDINATES) {
        cameraPX.up.set(0, -1, 0);
        cameraPX.lookAt(-1, 0, 0);
        cameraNX.up.set(0, -1, 0);
        cameraNX.lookAt(1, 0, 0);
        cameraPY.up.set(0, 0, 1);
        cameraPY.lookAt(0, 1, 0);
        cameraNY.up.set(0, 0, -1);
        cameraNY.lookAt(0, -1, 0);
        cameraPZ.up.set(0, -1, 0);
        cameraPZ.lookAt(0, 0, 1);
        cameraNZ.up.set(0, -1, 0);
        cameraNZ.lookAt(0, 0, -1);
      } else {
        throw new Error(
          `THREE.CubeCamera.updateCoordinateSystem(): Invalid coordinate system: ${coordinateSystem}`,
        );
      }
      for (const camera of cameras) {
        this.add(camera as object);
        camera.updateMatrixWorld();
      }
    }

    update(renderer: IRendererLike, scene: unknown): void {
      if (this.parent === null) this.updateMatrixWorld();
      const { renderTarget, activeMipmapLevel } = this;
      if (this.coordinateSystem !== renderer.coordinateSystem) {
        this.coordinateSystem = renderer.coordinateSystem ?? null;
        this.updateCoordinateSystem();
      }
      const cameras = this.children;
      for (const camera of cameras as readonly ICubeFaceCamera[])
        camera.layers.mask = this.layers.mask;
      const currentRenderTarget = renderer.getRenderTarget();
      const currentActiveCubeFace = renderer.getActiveCubeFace();
      const currentActiveMipmapLevel = renderer.getActiveMipmapLevel();
      const currentXrEnabled = renderer.xr?.enabled;
      if (renderer.xr !== undefined) renderer.xr.enabled = false;
      const reversedDepthBuffer = renderer.reversedDepthBuffer === true;
      for (let face = 0; face < 6; face += 1) {
        renderer.setRenderTarget(renderTarget, face, activeMipmapLevel);
        if (reversedDepthBuffer && renderer.autoClear === false) renderer.clearDepth();
        renderer.render(scene, cameras[face]);
      }
      renderer.setRenderTarget(
        currentRenderTarget,
        currentActiveCubeFace,
        currentActiveMipmapLevel,
      );
      if (renderer.xr !== undefined && currentXrEnabled !== undefined)
        renderer.xr.enabled = currentXrEnabled;
      renderTarget.texture.needsPMREMUpdate = true;
    }
  }

  for (const name of ["texture", "textures", "depthTexture"]) {
    const field = Object.getOwnPropertyDescriptor(BaseRenderTarget.prototype, name);
    if (!field?.get) continue;
    const { get, set } = field;
    const depth = name === "depthTexture";
    Object.defineProperty(BaseRenderTarget.prototype, name, {
      ...field,
      get(this: object) {
        const value = get.call(this);
        if (name === "textures") {
          for (const texture of value) if (!owners.has(texture)) attach(texture, this);
        } else if (value && !owners.has(value)) attach(value, this);
        if (name === "texture" && value && !Object.hasOwn(this, name))
          Object.defineProperty(this, name, { value });
        return value;
      },
      set:
        !depth || !set
          ? set
          : function (this: object, texture: object | null) {
              const previous = get.call(this);
              set.call(this, texture);
              if (previous && owners.get(previous) === this) owners.delete(previous);
              if (texture) {
                owners.set(texture, Reflect.get(texture, "renderTarget"));
                markLayerOwner?.(texture, this);
              }
            },
    });
  }
  const RenderTarget = new Proxy(BaseRenderTarget, {
    construct(base, args, type) {
      const target = Reflect.construct(base, args, type);
      if (args[2] && Object.hasOwn(args[2], "depthTexture")) {
        const depth = target.depthTexture;
        if (depth) owners.set(depth, depth.renderTarget);
      }
      return target;
    },
  });
  return { RenderTarget, CubeRenderTarget, RenderTarget3D, CubeCamera };
}
