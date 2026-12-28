// three's typed BufferAttribute subclasses, ported from three r188 src/core/BufferAttribute.js (MIT).
// Each one only converts its array: the engine BufferAttribute keeps the array's own storage type
// (Int8, Uint8, Int16, Uint16, Int32, Uint32; a Uint8ClampedArray stores as bytes).

type Attribute = new (array: ArrayLike<number>, itemSize: number, normalized?: boolean) => object;
type Storage = new (array: ArrayLike<number>) => ArrayLike<number>;

/** `Uint16BufferAttribute` is `defineTypedBufferAttribute(BufferAttribute, Uint16Array)`. */
export function defineTypedBufferAttribute(base: Attribute, storage: Storage): Attribute {
  return class extends base {
    constructor(array: ArrayLike<number>, itemSize: number, normalized = false) {
      // three's default, explicit: the engine constructor refuses an undefined `normalized`.
      super(new storage(array), itemSize, normalized);
    }
    clone() {
      // C++ owns the storage copy. Its base wrapper lacks the public typed subclass.
      return Object.setPrototypeOf(base.prototype.clone.call(this), Object.getPrototypeOf(this));
    }
  };
}

/**
 * three r188's `Float16BufferAttribute(array, itemSize, normalized)`: plain float values, no half bits.
 * A host with a half-precision array view can supply it. The native engine view uses float32.
 */
export function defineFloat16BufferAttribute(base: Attribute, storage: Storage = Float32Array) {
  return class Float16BufferAttribute extends defineTypedBufferAttribute(base, storage) {
    get isFloat16BufferAttribute() {
      return true;
    }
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

/** Plain array-like inputs need numeric slots, not the ABI's options-object encoding. */
export function defineBulkWrites(prototype: object, length: (target: object) => number): void {
  for (const name of ["set", "copyArray"]) {
    const write = Object.getOwnPropertyDescriptor(prototype, name)?.value;
    if (typeof write !== "function") continue;
    Object.defineProperty(prototype, name, {
      value(this: object, input: ArrayLike<number>, offset = 0) {
        const at = name === "set" ? Math.trunc(offset) || 0 : 0;
        const count = Math.max(0, Math.trunc(input.length) || 0);
        const capacity = length(this);
        if (at < 0 || at > capacity || count > capacity - at)
          throw new RangeError("Source exceeds buffer attribute");
        const source =
          Array.isArray(input) || (ArrayBuffer.isView(input) && !(input instanceof DataView))
            ? input
            : Array.from({ length: count }, (_, i) => Number(input[i]));
        return name === "set" ? write.call(this, source, at) : write.call(this, source);
      },
    });
  }
}
