import { describe, expect, it } from "vitest";
import { partitionByWeight } from "../balanced-sequencer.js";

const GLTF = "packages/procedural-environment/__tests__/gltf-valid.spec.ts";
const HEAVY = [
  GLTF,
  "packages/procedural-environment/__tests__/city.spec.ts",
  "packages/terrain/__tests__/terrain-mcp.spec.ts",
  "packages/create-threenative/__tests__/template-assets-compile-1.spec.ts",
  "packages/create-threenative/__tests__/template-assets-compile-2.spec.ts",
];
const LIGHT = Array.from({ length: 31 }, (_, i) => `packages/light/__tests__/light-${i}.spec.ts`);
const files = [...HEAVY, ...LIGHT].map((moduleId) => ({ moduleId }));

describe("partitionByWeight", () => {
  it("partitions every file exactly once with the default shard sizes", () => {
    for (const count of [2, 3, 4, 8]) {
      const shards = Array.from({ length: count }, (_, i) =>
        partitionByWeight(files, i + 1, count).map((spec) => spec.moduleId),
      );
      const sizes = shards.map((shard) => shard.length);
      expect(new Set(sizes).size).toBeLessThanOrEqual(2);
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      expect(shards.flat().sort()).toEqual(files.map((spec) => spec.moduleId).sort());
    }
  });

  it("spreads the heavy specs instead of leaving them in one shard", () => {
    const shards = Array.from({ length: 4 }, (_, i) =>
      partitionByWeight(files, i + 1, 4).map((spec) => spec.moduleId),
    );
    const gltf = shards.findIndex((shard) => shard.includes(GLTF));
    expect(gltf).toBeGreaterThanOrEqual(0);
    expect((shards[gltf] ?? []).filter((id) => HEAVY.includes(id))).toEqual([GLTF]);
    const otherHeavy = HEAVY.filter((id) => id !== GLTF);
    for (const shard of shards)
      expect(shard.filter((id) => otherHeavy.includes(id)).length).toBeLessThanOrEqual(2);
    expect(shards.flat().filter((id) => otherHeavy.includes(id))).toHaveLength(4);
  });

  it("gives the same partition whatever order file discovery returned", () => {
    const reversed = [...files].reverse();
    const rotated = [...files.slice(7), ...files.slice(0, 7)];
    for (let index = 1; index <= 4; index += 1) {
      const expected = partitionByWeight(files, index, 4).map((spec) => spec.moduleId);
      expect(partitionByWeight(reversed, index, 4).map((spec) => spec.moduleId)).toEqual(expected);
      expect(partitionByWeight(rotated, index, 4).map((spec) => spec.moduleId)).toEqual(expected);
    }
  });
});
