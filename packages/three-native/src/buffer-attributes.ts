// three's typed BufferAttribute subclasses, ported from three r188 src/core/BufferAttribute.js (MIT).
// Each one only converts its array: the engine BufferAttribute keeps the array's own storage type
// (Int8, Uint8, Int16, Uint16, Int32, Uint32; a Uint8ClampedArray stores as bytes).

type Attribute = new (array: ArrayLike<number>, itemSize: number, normalized?: boolean) => object;
type Storage = new (array: ArrayLike<number>) => ArrayLike<number>;

/** `Uint16BufferAttribute` is `defineTypedBufferAttribute(BufferAttribute, Uint16Array)`. */
export function defineTypedBufferAttribute(base: Attribute, storage: Storage) {
  return class extends base {
    constructor(array: ArrayLike<number>, itemSize: number, normalized = false) {
      // three's default, explicit: the engine constructor refuses an undefined `normalized`.
      super(new storage(array), itemSize, normalized);
    }
  };
}

/**
 * three r188's `Float16BufferAttribute(array, itemSize, normalized)`: plain float values, no half bits.
 * three holds a Float16Array where the host has one and falls back to a Float32Array. The engine has no
 * float16 vertex storage, so it always takes three's fallback.
 */
export function defineFloat16BufferAttribute(base: Attribute) {
  return class Float16BufferAttribute extends defineTypedBufferAttribute(base, Float32Array) {
    readonly isFloat16BufferAttribute = true;
  };
}

/**
 * three's `onUpload(callback)` and its no-op `onUploadCallback()`. Only three's WebGL attribute upload
 * calls it (WebGLAttributes.js); the WebGPU backend never does, so the engine keeps and returns the
 * callback and never invokes it, as three's WebGPU path does.
 */
export function defineUploadCallbacks(classes: readonly unknown[]): void {
  for (const cls of classes) {
    if (typeof cls !== "function") continue;
    const prototype = cls.prototype as Record<string, unknown>;
    if (!Object.hasOwn(prototype, "onUploadCallback"))
      Object.defineProperty(prototype, "onUploadCallback", {
        configurable: true,
        writable: true,
        value() {},
      });
    if (!Object.hasOwn(prototype, "onUpload"))
      Object.defineProperty(prototype, "onUpload", {
        configurable: true,
        writable: true,
        value(this: Record<string, unknown>, callback: unknown) {
          this.onUploadCallback = callback;
          return this;
        },
      });
  }
}
