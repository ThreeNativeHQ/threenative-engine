import type {
  Bone as ScriptwBone,
  BufferAttribute as ScriptwBufferAttribute,
  Material as ScriptwMaterial,
  NumberKeyframeTrack as ScriptwNumberTrack,
  Object3D as ScriptwObject,
  QuaternionKeyframeTrack as ScriptwQuaternionTrack,
  VectorKeyframeTrack as ScriptwVectorTrack,
} from "./bindings.js";
import { Lent, pushAllLent } from "./runtime.js";

export function pushAttributes(attributes: readonly ScriptwBufferAttribute[]): void {
  pushAllLent(attributes.map((attribute) => new Lent(attribute.handle.id, 0, null)));
}

export function pushBones(bones: ScriptwBone[]): void {
  pushAllLent(bones.map((bone) => new Lent(bone.handle.id, 0, null)));
}

export function pushObjects(objects: readonly ScriptwObject[]): void {
  pushAllLent(objects.map((object) => new Lent(object.handle.id, 0, null)));
}

export function pushMaterials(materials: ScriptwMaterial[]): void {
  pushAllLent(materials.map((material) => new Lent(material.handle.id, 0, null)));
}

export function pushTracks(
  tracks: (ScriptwNumberTrack | ScriptwQuaternionTrack | ScriptwVectorTrack)[],
): void {
  pushAllLent(tracks.map((track) => new Lent(track.handle.id, 0, null)));
}

export class ScriptGradient {
  constructor(
    readonly owner: number,
    readonly index: number,
    private readonly stop: (offset: number, color: string) => void,
  ) {}
  addColorStop(offset: number, color: string): void {
    if (!(offset >= 0 && offset <= 1)) throw new RangeError("TN_CANVAS_GRADIENT_OFFSET");
    this.stop(offset, color);
  }
}
export class ScriptImageData {
  readonly data: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
    pixels?: number[],
  ) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > 8192 ||
      height > 8192
    )
      throw new RangeError("TN_CANVAS_IMAGE_SIZE");
    this.data =
      pixels === undefined
        ? new Uint8ClampedArray(width * height * 4)
        : new Uint8ClampedArray(pixels);
    if (this.data.length !== width * height * 4) throw new Error("TN_CANVAS_IMAGE_LENGTH");
  }
}

export class Box2 {
  readonly isBox2 = true;
  constructor(
    public min: Vector2 = new Vector2(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY),
    public max: Vector2 = new Vector2(Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY),
  ) {}
  set(min: Vector2, max: Vector2): this {
    this.min.copy(min);
    this.max.copy(max);
    return this;
  }
  setFromPoints(points: readonly Vector2[]): this {
    this.makeEmpty();
    for (const point of points) this.expandByPoint(point);
    return this;
  }
  setFromCenterAndSize(center: Vector2, size: Vector2): this {
    const halfX = size.x * 0.5;
    const halfY = size.y * 0.5;
    this.min.set(center.x - halfX, center.y - halfY);
    this.max.set(center.x + halfX, center.y + halfY);
    return this;
  }
  clone(): Box2 {
    return new Box2(this.min.clone(), this.max.clone());
  }
  copy(box: Box2): this {
    this.min.copy(box.min);
    this.max.copy(box.max);
    return this;
  }
  makeEmpty(): this {
    this.min.x = this.min.y = Number.POSITIVE_INFINITY;
    this.max.x = this.max.y = Number.NEGATIVE_INFINITY;
    return this;
  }
  isEmpty(): boolean {
    return this.max.x < this.min.x || this.max.y < this.min.y;
  }
  getCenter(target: Vector2): Vector2 {
    return this.isEmpty()
      ? target.set(0, 0)
      : target.set((this.min.x + this.max.x) * 0.5, (this.min.y + this.max.y) * 0.5);
  }
  getSize(target: Vector2): Vector2 {
    return this.isEmpty()
      ? target.set(0, 0)
      : target.set(this.max.x - this.min.x, this.max.y - this.min.y);
  }
  expandByPoint(point: Vector2): this {
    if (point.x < this.min.x) this.min.x = point.x;
    if (point.y < this.min.y) this.min.y = point.y;
    if (point.x > this.max.x) this.max.x = point.x;
    if (point.y > this.max.y) this.max.y = point.y;
    return this;
  }
  expandByVector(vector: Vector2): this {
    this.min.x -= vector.x;
    this.min.y -= vector.y;
    this.max.x += vector.x;
    this.max.y += vector.y;
    return this;
  }
  expandByScalar(scalar: number): this {
    this.min.x -= scalar;
    this.min.y -= scalar;
    this.max.x += scalar;
    this.max.y += scalar;
    return this;
  }
  containsPoint(point: Vector2): boolean {
    return (
      point.x >= this.min.x &&
      point.x <= this.max.x &&
      point.y >= this.min.y &&
      point.y <= this.max.y
    );
  }
  containsBox(box: Box2): boolean {
    return (
      this.min.x <= box.min.x &&
      box.max.x <= this.max.x &&
      this.min.y <= box.min.y &&
      box.max.y <= this.max.y
    );
  }
  getParameter(point: Vector2, target: Vector2): Vector2 {
    return target.set(
      (point.x - this.min.x) / (this.max.x - this.min.x),
      (point.y - this.min.y) / (this.max.y - this.min.y),
    );
  }
  intersectsBox(box: Box2): boolean {
    return !(
      box.max.x < this.min.x ||
      box.min.x > this.max.x ||
      box.max.y < this.min.y ||
      box.min.y > this.max.y
    );
  }
  clampPoint(point: Vector2, target: Vector2): Vector2 {
    return target.set(
      Math.max(this.min.x, Math.min(this.max.x, point.x)),
      Math.max(this.min.y, Math.min(this.max.y, point.y)),
    );
  }
  distanceToPoint(point: Vector2): number {
    const cx = Math.max(this.min.x, Math.min(this.max.x, point.x));
    const cy = Math.max(this.min.y, Math.min(this.max.y, point.y));
    return Math.hypot(cx - point.x, cy - point.y);
  }
  intersect(box: Box2): this {
    this.min.x = Math.max(this.min.x, box.min.x);
    this.min.y = Math.max(this.min.y, box.min.y);
    this.max.x = Math.min(this.max.x, box.max.x);
    this.max.y = Math.min(this.max.y, box.max.y);
    if (this.isEmpty()) this.makeEmpty();
    return this;
  }
  union(box: Box2): this {
    this.min.x = Math.min(this.min.x, box.min.x);
    this.min.y = Math.min(this.min.y, box.min.y);
    this.max.x = Math.max(this.max.x, box.max.x);
    this.max.y = Math.max(this.max.y, box.max.y);
    return this;
  }
  translate(offset: Vector2): this {
    this.min.x += offset.x;
    this.min.y += offset.y;
    this.max.x += offset.x;
    this.max.y += offset.y;
    return this;
  }
  equals(box: Box2): boolean {
    return (
      box.min.x === this.min.x &&
      box.min.y === this.min.y &&
      box.max.x === this.max.x &&
      box.max.y === this.max.y
    );
  }
}

export class LoadingManager {
  private isLoading = false;
  private itemsLoaded = 0;
  private itemsTotal = 0;
  private urlModifier: ((url: string) => string) | undefined;
  private handlers: Array<{ regex: RegExp; loader: unknown }> = [];
  onStart: ((url: string, itemsLoaded: number, itemsTotal: number) => void) | undefined;
  onLoad: (() => void) | undefined;
  onProgress: ((url: string, itemsLoaded: number, itemsTotal: number) => void) | undefined;
  onError: ((url: string) => void) | undefined;
  constructor(
    onLoad?: () => void,
    onProgress?: (url: string, itemsLoaded: number, itemsTotal: number) => void,
    onError?: (url: string) => void,
  ) {
    this.onLoad = onLoad;
    this.onProgress = onProgress;
    this.onError = onError;
  }
  itemStart(url: string): void {
    this.itemsTotal++;
    if (!this.isLoading) this.onStart?.(url, this.itemsLoaded, this.itemsTotal);
    this.isLoading = true;
  }
  itemEnd(url: string): void {
    this.itemsLoaded++;
    this.onProgress?.(url, this.itemsLoaded, this.itemsTotal);
    if (this.itemsLoaded === this.itemsTotal) {
      this.isLoading = false;
      this.onLoad?.();
    }
  }
  itemError(url: string): void {
    this.onError?.(url);
  }
  resolveURL(url: string): string {
    return this.urlModifier ? this.urlModifier(url) : url;
  }
  setURLModifier(transform?: (url: string) => string): this {
    this.urlModifier = transform;
    return this;
  }
  addHandler(regex: RegExp, loader: unknown): this {
    this.handlers.push({ regex, loader });
    return this;
  }
  removeHandler(regex: RegExp): this {
    this.handlers = this.handlers.filter(
      (h) => h.regex.source !== regex.source || h.regex.flags !== regex.flags,
    );
    return this;
  }
  getHandler(file: string): unknown {
    for (const h of this.handlers) if (h.regex.test(file)) return h.loader;
    return null;
  }
}

export const DefaultLoadingManager = new LoadingManager();

export const AudioContext = {
  getContext(): unknown {
    return null;
  },
  setContext(_value: unknown): void {},
};

export class ImageBitmapLoader {
  manager: LoadingManager;
  options: { imageOrientation?: string; premultiplyAlpha?: string } = { premultiplyAlpha: "none" };
  path = "";
  crossOrigin = "anonymous";
  withCredentials = false;
  requestHeader: Record<string, string> = {};
  constructor(manager: LoadingManager = DefaultLoadingManager) {
    this.manager = manager;
  }
  setOptions(options: { imageOrientation?: string; premultiplyAlpha?: string }): this {
    this.options = options;
    return this;
  }
  setPath(path: string): this {
    this.path = path;
    return this;
  }
  setCrossOrigin(crossOrigin: string): this {
    this.crossOrigin = crossOrigin;
    return this;
  }
  setWithCredentials(value: boolean): this {
    this.withCredentials = value;
    return this;
  }
  setRequestHeader(requestHeader: Record<string, string>): this {
    this.requestHeader = requestHeader;
    return this;
  }
  load(
    url: string,
    _onLoad?: (data: unknown) => void,
    _onProgress?: (event: unknown) => void,
    onError?: (error: unknown) => void,
  ): void {
    const resolved = this.manager.resolveURL(this.path + url);
    this.manager.itemStart(resolved);
    this.manager.itemError(resolved);
    this.manager.itemEnd(resolved);
    onError?.(new Error(`TN_NATIVE_UNSUPPORTED ImageBitmapLoader: ${resolved}`));
  }
  async loadAsync(url: string): Promise<never> {
    const resolved = this.manager.resolveURL(this.path + url);
    this.manager.itemStart(resolved);
    this.manager.itemError(resolved);
    this.manager.itemEnd(resolved);
    throw new Error(`TN_NATIVE_UNSUPPORTED ImageBitmapLoader: ${resolved}`);
  }
}

export const AnimationUtils = {
  convertArray(array: ArrayLike<number>, forceClone = false): Float32Array {
    if (!forceClone && array instanceof Float32Array) {
      return array;
    }
    const out = new Float32Array(array.length);
    for (let i = 0; i < array.length; i++) out[i] = array[i] ?? 0;
    return out;
  },
  isTypedArray(object: unknown): boolean {
    return ArrayBuffer.isView(object) && !(object instanceof DataView);
  },
  getKeyframeOrder(times: ArrayLike<number>): number[] {
    const order = new Array<number>(times.length);
    for (let i = 0; i < times.length; i++) order[i] = i;
    order.sort((a, b) => (times[a] ?? 0) - (times[b] ?? 0));
    return order;
  },
  sortedArray(values: ArrayLike<number>, stride: number, order: readonly number[]): Float32Array {
    const out = new Float32Array(values.length);
    for (let i = 0; i < order.length; i++) {
      const srcOffset = (order[i] ?? 0) * stride;
      const dstOffset = i * stride;
      for (let j = 0; j < stride; j++) out[dstOffset + j] = values[srcOffset + j] ?? 0;
    }
    return out;
  },
  flattenJSON(
    jsonKeys: readonly Record<string, unknown>[],
    times: number[],
    values: number[],
    valuePropertyName: string,
  ): void {
    for (const key of jsonKeys) {
      times.push(Number(key.time ?? 0));
      const v = key[valuePropertyName];
      if (typeof v === "number") values.push(v);
      else if (Array.isArray(v)) for (const item of v) values.push(Number(item));
      else if (v && typeof v === "object") {
        const rec = v as { x?: number; y?: number; z?: number; w?: number };
        if (rec.x !== undefined) values.push(rec.x);
        if (rec.y !== undefined) values.push(rec.y);
        if (rec.z !== undefined) values.push(rec.z);
        if (rec.w !== undefined) values.push(rec.w);
      }
    }
  },
  subclip<
    TTrack extends {
      times: Float32Array;
      values: Float32Array;
      getValueSize(): number;
      trim?(startTime: number, endTime: number): unknown;
      shift?(offset: number): unknown;
      clone?(): TTrack;
    },
    TClip extends { name: string; duration: number; tracks: TTrack[]; clone?(): TClip },
  >(sourceClip: TClip, name: string, startFrame: number, endFrame: number, fps = 30): TClip {
    const startTime = startFrame / fps;
    const endTime = endFrame / fps;
    const clip = sourceClip.clone
      ? sourceClip.clone()
      : { ...sourceClip, tracks: sourceClip.tracks.map((t) => (t.clone ? t.clone() : t)) };
    clip.name = name;
    for (const track of clip.tracks) {
      track.trim?.(startTime, endTime);
      track.shift?.(-startTime);
    }
    clip.duration = Math.max(0, endTime - startTime);
    return clip;
  },
  makeClipAdditive<
    TClip extends {
      tracks: ArrayLike<{ times: Float32Array; values: Float32Array; getValueSize(): number }>;
    },
  >(targetClip: TClip, _referenceFrame = 0, _referenceClip: TClip = targetClip, _fps = 30): TClip {
    return targetClip;
  },
};
