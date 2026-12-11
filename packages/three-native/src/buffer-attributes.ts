// three's typed BufferAttribute subclasses, ported from three r187 src/core/BufferAttribute.js (MIT).
// Each one only converts its array: the engine BufferAttribute keeps the array's own storage type
// (Int8, Uint8, Int16, Uint16, Int32, Uint32; a Uint8ClampedArray stores as bytes). Float16 keeps
// its half bits in a Uint16Array and converts on every read and write, as three does.

import { fromHalfFloat, toHalfFloat } from "./addons/data-utils.js";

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

interface IHalfArray {
  readonly array: Uint16Array;
  readonly itemSize: number;
  readonly normalized: boolean;
}

/** The lane at `index`, as three's Float16BufferAttribute getX..getW read it. */
function readLane(self: object, index: number, lane: number): number {
  const { array, itemSize, normalized } = self as IHalfArray;
  const x = fromHalfFloat(array[index * itemSize + lane] as number);
  // three's denormalize over the Uint16Array it holds.
  return normalized ? x / 65535 : x;
}

/** Writes `values` into the lanes from 0 at `index`, as setX..setXYZW do (setY..setW pass `first`). */
function writeLanes(self: object, index: number, first: number, values: readonly number[]): void {
  const { array, itemSize, normalized } = self as IHalfArray;
  values.forEach((value, at) => {
    // three's normalize over the Uint16Array it holds.
    array[index * itemSize + first + at] = toHalfFloat(
      normalized ? Math.round(value * 65535) : value,
    );
  });
}

/** three's `Float16BufferAttribute(array, itemSize, normalized)`: a Uint16Array of half-float bits. */
export function defineFloat16BufferAttribute(base: Attribute) {
  return class Float16BufferAttribute extends base {
    readonly isFloat16BufferAttribute = true;

    constructor(array: ArrayLike<number>, itemSize: number, normalized = false) {
      super(new Uint16Array(array), itemSize, normalized);
    }

    getX(index: number): number {
      return readLane(this, index, 0);
    }
    getY(index: number): number {
      return readLane(this, index, 1);
    }
    getZ(index: number): number {
      return readLane(this, index, 2);
    }
    getW(index: number): number {
      return readLane(this, index, 3);
    }
    setX(index: number, x: number): this {
      writeLanes(this, index, 0, [x]);
      return this;
    }
    setY(index: number, y: number): this {
      writeLanes(this, index, 1, [y]);
      return this;
    }
    setZ(index: number, z: number): this {
      writeLanes(this, index, 2, [z]);
      return this;
    }
    setW(index: number, w: number): this {
      writeLanes(this, index, 3, [w]);
      return this;
    }
    setXY(index: number, x: number, y: number): this {
      writeLanes(this, index, 0, [x, y]);
      return this;
    }
    setXYZ(index: number, x: number, y: number, z: number): this {
      writeLanes(this, index, 0, [x, y, z]);
      return this;
    }
    setXYZW(index: number, x: number, y: number, z: number, w: number): this {
      writeLanes(this, index, 0, [x, y, z, w]);
      return this;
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
