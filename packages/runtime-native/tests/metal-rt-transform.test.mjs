// Source contract: metal_rt.mm builds only on Apple. RTTLASInstance.transform is column-major, and
// MTLPackedFloat4x3 is four columns of three, so column c row r is transform[c * 4 + r].
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

const source = readFileSync(new URL("../src/raytracing/metal_rt.mm", import.meta.url), "utf8");

test("both Metal instance writes copy the column-major transform without transposing it", () => {
  const writes = source.match(/transform\.columns\[\w+\]\[row\] = inst\.transform\[[^\]]+\]/gu) ?? [];
  assert.deepEqual(writes, Array(2).fill("transform.columns[col][row] = inst.transform[col * 4 + row]"));
});
