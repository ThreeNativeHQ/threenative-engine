/**
 * PRD-784 P5-9: animation-composition's character builds `new Uint16BufferAttribute(indices, 4)`, which the
 * native profile did not bind. Each typed attribute converts its array and hands the engine three's
 * default `normalized = false`: the V8 engine's constructor refuses an explicit undefined argument.
 */
import { describe, expect, it } from "vitest";

import {
  defineBulkWrites,
  defineFloat16BufferAttribute,
  defineTypedBufferAttribute,
  defineUploadCallbacks,
} from "../src/buffer-attributes.js";

class StrictAttribute {
  readonly args: unknown[];
  constructor(...args: unknown[]) {
    if (args.includes(undefined)) throw new TypeError("TN_NATIVE_UNSUPPORTED expected a number");
    this.args = args;
  }
}

describe("typed BufferAttributes", () => {
  it("rejects a bulk span before reading the source or changing the destination", () => {
    class Target {
      array = new Uint8Array([42, 43]);
      calls = 0;
      set(values: ArrayLike<number>, offset = 0) {
        this.calls++;
        this.array.set(values, offset);
        return this;
      }
      copyArray(values: ArrayLike<number>) {
        return this.set(values);
      }
    }
    defineBulkWrites(Target.prototype, (target) => (target as Target).array.length);
    const value = new Target();
    const oversized = {
      get 0(): number {
        throw new Error("read before length check");
      },
      length: 3,
    };
    expect(() => value.copyArray(oversized)).toThrow(RangeError);
    expect(() => value.set([3, 4], 1)).toThrow(RangeError);
    expect(() => value.set([], -1)).toThrow(RangeError);
    expect(value.calls).toBe(0);
    expect(Array.from(value.array)).toEqual([42, 43]);
    expect(value.set({ 0: 7, length: 1 }, 1.75)).toBe(value);
    expect(Array.from(value.array)).toEqual([42, 7]);
  });

  it("convert the array and pass three's normalized default", () => {
    for (const storage of [Uint8Array, Uint16Array, Uint32Array]) {
      const Typed = defineTypedBufferAttribute(StrictAttribute, storage);
      const [array, itemSize, normalized] = (new Typed([1, 2, 3, 4], 2) as StrictAttribute).args;
      expect(array).toBeInstanceOf(storage);
      expect(Array.from(array as ArrayLike<number>)).toEqual([1, 2, 3, 4]);
      expect([itemSize, normalized]).toEqual([2, false]);
      expect((new Typed([1], 1, true) as StrictAttribute).args[2]).toBe(true);
    }
  });
});

describe("Float16BufferAttribute and the upload callback (PRD-960)", () => {
  class Plain {
    readonly array: ArrayLike<number>;
    constructor(
      array: ArrayLike<number>,
      readonly itemSize: number,
      readonly normalized = false,
    ) {
      this.array = array;
    }
  }

  it("holds plain float values, not half bits, as three r188 does", () => {
    const Half = defineFloat16BufferAttribute(Plain);
    const half = new Half([1.5, -2, 15872], 1) as InstanceType<typeof Half> & Plain;
    expect(half.array).toBeInstanceOf(Float32Array);
    expect(Array.from(half.array)).toEqual([1.5, -2, 15872]);
    expect([half.itemSize, half.normalized]).toEqual([1, false]);
    expect(half.isFloat16BufferAttribute).toBe(true);
  });

  it("onUpload keeps the callback and onUploadCallback is a no-op until then", () => {
    class Target {}
    defineUploadCallbacks([Target, undefined]);
    const target = new Target() as {
      onUploadCallback(): unknown;
      onUpload(fn: () => void): unknown;
    };
    expect(target.onUploadCallback()).toBeUndefined();
    const callback = () => {};
    expect(target.onUpload(callback)).toBe(target);
    expect(target.onUploadCallback).toBe(callback);
  });
});
