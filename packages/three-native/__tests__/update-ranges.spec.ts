import { describe, expect, it } from "vitest";

import { tslOf } from "../src/browser-abi-types.js";
import {
  forgetUploadRanges,
  noteUpload,
  uploadRanges,
  withUpdateRanges,
} from "../src/update-ranges.js";

/** An attribute stand-in with the engine's shape: a JSON getter plus add and clear. */
class FakeAttribute {
  reads = 0;
  clears = 0;
  adds = 0;
  ranges: { start: number; count: number }[] = [];
  get updateRanges(): string {
    this.reads += 1;
    return JSON.stringify(this.ranges);
  }
  addUpdateRange(start: number, count: number): this {
    this.adds += 1;
    this.ranges.push({ start, count });
    return this;
  }
  clearUpdateRanges(): this {
    this.clears += 1;
    this.ranges = [];
    return this;
  }
  __tnMergeUpdateRange(start: number, count: number): this {
    const last = this.ranges[this.ranges.length - 1];
    if (last === undefined || start > last.start + last.count || start + count < last.start) {
      this.ranges.push({ start, count });
    } else {
      const newStart = Math.min(last.start, start);
      last.count = Math.max(last.start + last.count, start + count) - newStart;
      last.start = newStart;
    }
    return this;
  }
  version = 0;
  set needsUpdate(value: boolean) {
    if (value === true) this.version += 1;
  }
}
/** The engine's own members, before the facade wraps them. */
const raw = Object.defineProperties({}, Object.getOwnPropertyDescriptors(FakeAttribute.prototype));
withUpdateRanges(FakeAttribute.prototype);
const ranges = (attribute: FakeAttribute) =>
  attribute.updateRanges as unknown as { start: number; count: number }[];

describe("updateRanges on the web facade", () => {
  it("reads the engine's records as an array", () => {
    const attribute = new FakeAttribute();
    attribute.addUpdateRange(2, 5);
    expect(ranges(attribute)).toEqual([{ start: 2, count: 5 }]);
    expect(ranges(attribute).length).toBe(1);
  });

  it("writes push back to the engine, spreading another attribute's ranges", () => {
    const source = new FakeAttribute();
    source.addUpdateRange(0, 16);
    source.addUpdateRange(32, 16);
    const derived = new FakeAttribute();
    ranges(derived).push(...ranges(source));
    expect(derived.ranges).toEqual([
      { start: 0, count: 16 },
      { start: 32, count: 16 },
    ]);
  });

  it("writes splice and index writes back, and refuses a record that is not a count", () => {
    const attribute = new FakeAttribute();
    attribute.addUpdateRange(0, 4);
    attribute.addUpdateRange(8, 4);
    ranges(attribute).splice(0, 1);
    expect(attribute.ranges).toEqual([{ start: 8, count: 4 }]);
    expect(() => ranges(attribute).push({ start: -1, count: 2 })).toThrow(/TN_NATIVE_UNSUPPORTED/u);
    expect(attribute.ranges).toEqual([{ start: 8, count: 4 }]);
  });

  // PRD-857: core's addRange widens the last record in place, as three's live records allow; the
  // edit reached nothing, so a grown GPU world scene uploaded only its first rows.
  it("sends a record edited in place when needsUpdate publishes it", () => {
    const attribute = new FakeAttribute();
    attribute.addUpdateRange(0, 4);
    const last = ranges(attribute)[0] as { start: number; count: number };
    last.count = 12;
    last.start = 0;
    Reflect.set(attribute, "needsUpdate", 1);
    expect(attribute.ranges).toEqual([{ start: 0, count: 4 }]);
    expect(attribute.version).toBe(0);
    attribute.needsUpdate = true;
    expect(attribute.ranges).toEqual([{ start: 0, count: 12 }]);
    expect(attribute.version).toBe(1);
    const writes = attribute.clears;
    attribute.needsUpdate = true;
    expect(attribute.clears).toBe(writes);
  });

  it("keeps a range queued through the hook for the next upload", () => {
    const attribute = new FakeAttribute();
    attribute.clearUpdateRanges();
    attribute.addUpdateRange(0, 4);
    const live = ranges(attribute);
    expect(live).toHaveLength(1);
    attribute.__tnMergeUpdateRange(4, 4);
    expect(uploadRanges(attribute)).toEqual([{ start: 0, count: 8 }]);
    attribute.needsUpdate = true;
    expect(attribute.ranges).toEqual([{ start: 0, count: 8 }]);
  });

  it("does not let a stale mirror overwrite a range the hook queued", () => {
    const attribute = new FakeAttribute();
    attribute.addUpdateRange(0, 4);
    const live = ranges(attribute);
    (live[0] as { count: number }).count = 8;
    attribute.__tnMergeUpdateRange(8, 4);
    attribute.needsUpdate = true;
    expect(attribute.ranges).toEqual([{ start: 0, count: 12 }]);
  });

  it("follows a clear the engine made", () => {
    const attribute = new FakeAttribute();
    attribute.addUpdateRange(0, 4);
    expect(ranges(attribute)).toHaveLength(1);
    attribute.clearUpdateRanges();
    expect(ranges(attribute)).toHaveLength(0);
  });
});

it("clear then push performs one clear, one add and no JSON reads", () => {
  const attribute = new FakeAttribute();
  for (let frame = 0; frame < 3; frame += 1) {
    attribute.clearUpdateRanges();
    ranges(attribute).push({ start: frame, count: 16 });
  }
  expect([attribute.clears, attribute.adds, attribute.reads]).toEqual([3, 3, 0]);
  expect(attribute.ranges).toEqual([{ start: 2, count: 16 }]);
  // The upload consumes ranges without going through the JS wrapper.
  attribute.ranges = [];
  expect(ranges(attribute)).toHaveLength(0);
});

it("validates an entire push before adding any ranges", () => {
  const attribute = new FakeAttribute();
  attribute.clearUpdateRanges();
  expect(() => ranges(attribute).push({ start: 0, count: 1 }, { start: -1, count: 2 })).toThrow();
  expect(attribute.ranges).toEqual([]);
  expect(attribute.adds).toBe(0);
});

it("refreshes a saved push when a native upload consumed the previous ranges", () => {
  const attribute = new FakeAttribute();
  attribute.addUpdateRange(0, 4);
  const push = ranges(attribute).push;
  attribute.ranges = [];
  expect(push({ start: 8, count: 4 })).toBe(1);
  expect(attribute.ranges).toEqual([{ start: 8, count: 4 }]);
});

it("observes an add between clear and push", () => {
  const attribute = new FakeAttribute();
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, 4);
  expect(ranges(attribute).push({ start: 8, count: 4 })).toBe(2);
  expect(attribute.ranges).toEqual([
    { start: 0, count: 4 },
    { start: 8, count: 4 },
  ]);
});

it("preserves native add and clear return values", () => {
  const attribute = new FakeAttribute();
  expect(attribute.clearUpdateRanges()).toBe(attribute);
  expect(attribute.addUpdateRange(0, 4)).toBe(attribute);
});

it("publishes what the frame cleared and added with no JSON read, and asks the engine after a draw", () => {
  class Drawn extends FakeAttribute {}
  for (const name of ["updateRanges", "addUpdateRange", "clearUpdateRanges", "needsUpdate"])
    Object.defineProperty(
      Drawn.prototype,
      name,
      Object.getOwnPropertyDescriptor(raw, name) as PropertyDescriptor,
    );
  withUpdateRanges(Drawn.prototype);
  const attribute = new Drawn();
  for (let draws = 0; draws < 3; draws += 1) {
    attribute.clearUpdateRanges();
    if (draws === 1) attribute.addUpdateRange(draws, 16);
    else ranges(attribute).push({ start: draws, count: 16 });
    expect(uploadRanges(attribute)).toEqual([{ start: draws, count: 16 }]);
    noteUpload();
  }
  expect(attribute.reads).toBe(0);
  attribute.ranges = []; // the draw uploaded them
  expect(uploadRanges(attribute)).toEqual([]);
  expect(attribute.reads).toBe(1);
  // An engine record stream declares its own ranges in C++, with no call through the facade.
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, 4);
  attribute.ranges = [{ start: 32, count: 16 }];
  forgetUploadRanges(attribute);
  expect(uploadRanges(attribute)).toEqual([{ start: 32, count: 16 }]);
});

it("asks the engine again after a storage read ran the queued kernels, and keeps no list that ended", async () => {
  class Stored extends FakeAttribute {}
  for (const name of ["updateRanges", "addUpdateRange", "clearUpdateRanges", "needsUpdate"])
    Object.defineProperty(
      Stored.prototype,
      name,
      Object.getOwnPropertyDescriptor(raw, name) as PropertyDescriptor,
    );
  withUpdateRanges(Stored.prototype);
  const attribute = new Stored();
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, 1);
  const ended = uploadRanges(attribute);
  const none = () => 0;
  const host = tslOf(
    {
      _tn_tsl_call: none,
      _tn_tsl_release: none,
      _tn_tsl_set: none,
      _tn_tsl_set_uniform: none,
      _tn_tsl_effect_parameter: none,
      _tnw_web_read_storage: () => 1,
      _tnw_web_read_storage_size: () => 4,
      _tnw_web_read_storage_take: () => 1,
      _tnw_web_compute_flush: () => {
        attribute.ranges = []; // the kernels' upload sent them
      },
      _tnw_web_poll: none,
      _tnw_web_error: none,
      _malloc: none,
      _free: none,
      HEAPU8: new Uint8Array(8),
    } as unknown as Parameters<typeof tslOf>[0],
    0,
    { scoped: (work: () => unknown) => work(), alloc: none, writeHandle: none } as never,
  );
  await host?.tsl.readStorage({ key: 1 } as never);
  expect(uploadRanges(attribute)).toEqual([]);
  attribute.addUpdateRange(8, 1);
  expect(uploadRanges(attribute)).toEqual([{ start: 8, count: 1 }]);
  expect(ended).toHaveLength(1);
});
