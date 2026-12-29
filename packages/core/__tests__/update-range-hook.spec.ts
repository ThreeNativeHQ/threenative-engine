import { describe, expect, it } from "vitest";
import { MERGE_UPDATE_RANGE_HOOK } from "../src/engine-hooks.js";
import { InstancedBatch } from "../src/instanced-batch.js";
import { addRange } from "../src/world-gpu-types.js";

function hookedAttribute(width: number, count: number) {
  const calls: [number, number][] = [];
  let reads = 0;
  let clears = 0;
  let adds = 0;
  const attribute = {
    itemSize: width,
    count,
    meshPerAttribute: 1,
    needsUpdate: false,
    get updateRanges() {
      reads += 1;
      return [];
    },
    addUpdateRange() {
      adds += 1;
    },
    clearUpdateRanges() {
      clears += 1;
    },
    [MERGE_UPDATE_RANGE_HOOK](start: number, total: number) {
      calls.push([start, total]);
    },
  };
  return {
    attribute,
    calls,
    counts: () => ({ reads, clears, adds }),
  };
}

describe("the engine's update-range hook", () => {
  it("queues addRange through one hook call and never reads updateRanges", () => {
    const { attribute, calls, counts } = hookedAttribute(3, 8);
    addRange(attribute, 12, 6);
    addRange(attribute, 18, 6);
    expect(calls).toEqual([
      [12, 6],
      [18, 6],
    ]);
    expect(counts()).toEqual({ reads: 0, clears: 0, adds: 0 });
  });

  it("queues uploadAt and uploadPrefix through the hook without reading updateRanges", () => {
    const matrices = hookedAttribute(16, 8);
    const turns = hookedAttribute(3, 8);
    const mesh = { count: 8, instanceMatrix: matrices.attribute };
    InstancedBatch.uploadAt(mesh as never, 2, turns.attribute as never);
    expect(matrices.calls).toEqual([[32, 16]]);
    expect(turns.calls).toEqual([[6, 3]]);
    expect(matrices.counts()).toEqual({ reads: 0, clears: 0, adds: 0 });
    expect(turns.counts()).toEqual({ reads: 0, clears: 0, adds: 0 });

    InstancedBatch.uploadPrefix(mesh as never, turns.attribute as never);
    expect(matrices.calls).toEqual([
      [32, 16],
      [0, 128],
    ]);
    expect(turns.counts()).toEqual({ reads: 0, clears: 1, adds: 0 });
    expect(turns.calls).toEqual([
      [6, 3],
      [0, 24],
    ]);
  });

  it("still merges through updateRanges when the hook is absent", () => {
    const ranges: { start: number; count: number }[] = [];
    const attribute = {
      updateRanges: ranges,
      addUpdateRange(start: number, count: number) {
        ranges.push({ start, count });
      },
    };
    addRange(attribute, 0, 24);
    addRange(attribute, 24, 24);
    expect(ranges).toEqual([{ start: 0, count: 48 }]);
  });
});
