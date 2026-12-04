/**
 * PRD-784 P5-9: animation-composition's character builds `new Uint16BufferAttribute(indices, 4)`, which the
 * native profile did not bind. Each typed attribute converts its array and hands the engine three's
 * default `normalized = false`: the V8 engine's constructor refuses an explicit undefined argument.
 */
import { describe, expect, it } from "vitest";

import {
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

  it("keeps half-float bits and converts on every read and write, as three does", () => {
    const Half = defineFloat16BufferAttribute(Plain);
    const half = new Half([0, 0, 0, 0], 2) as InstanceType<typeof Half> & { array: Uint16Array };
    expect(half.array).toBeInstanceOf(Uint16Array);
    half.setXY(1, 1.5, -2).setX(0, 3.25);
    expect(Array.from(half.array)).toEqual([17024, 0, 15872, 49152]);
    expect([half.getX(0), half.getX(1), half.getY(1)]).toEqual([3.25, 1.5, -2]);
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
