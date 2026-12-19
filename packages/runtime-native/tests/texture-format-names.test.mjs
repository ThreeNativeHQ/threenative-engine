import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

// Every GPUTextureFormat string the pinned three.js can request must map both ways in the native
// bindings. An unmapped name became "bgra8unorm" (string -> enum: a wrong texture, enum -> string:
// a compressed texture counted as 4 bytes per texel in the memory report). Ported from
// basicer/mystralnative 3e48aa5d. The behaviour half runs in webgpu_comprehensive_test.cpp.

const root = fileURLToPath(new URL("../", import.meta.url));
const threeRoot = join(dirname(createRequire(import.meta.url).resolve("three")), "..");
const constants = readFileSync(join(threeRoot, "src/renderers/webgpu/utils/WebGPUConstants.js"), "utf8");
const bindings = readFileSync(join(root, "src/webgpu/bindings_resources.cpp"), "utf8");

function threeTextureFormats() {
  const start = constants.indexOf("export const GPUTextureFormat");
  assert.ok(start >= 0, "three's WebGPUConstants.js no longer exports GPUTextureFormat");
  const block = constants.slice(start, constants.indexOf("};", start));
  const names = [...block.matchAll(/:\s*'([a-z0-9-]+)'/gu)].map((match) => match[1]);
  assert.ok(names.length >= 90, `read only ${names.length} formats from three`);
  return names;
}

function nativeTableNames() {
  const start = bindings.indexOf("kTextureFormats[] = {");
  assert.ok(start >= 0, "bindings_resources.cpp has no kTextureFormats table");
  const block = bindings.slice(start, bindings.indexOf("};", start));
  return new Set([...block.matchAll(/\{"([a-z0-9-]+)",\s*WGPUTextureFormat_\w+\}/gu)].map((match) => match[1]));
}

function functionBody(signature) {
  const start = bindings.indexOf(signature);
  assert.ok(start >= 0, `missing ${signature}`);
  return bindings.slice(start, bindings.indexOf("\n}\n", start));
}

test("the native format table names every GPUTextureFormat three.js can request", () => {
  const table = nativeTableNames();
  const missing = threeTextureFormats().filter((name) => !table.has(name));
  assert.deepEqual(missing, [], `formats three can request that the native table cannot name`);
});

test("both format conversions read the one table", () => {
  assert.match(functionBody("const char* formatToString(WGPUTextureFormat format)"), /kTextureFormats/u);
  assert.match(functionBody("WGPUTextureFormat stringToFormat(const std::string& format)"), /kTextureFormats/u);
});
