// PRD-991: the Android restart arm needs `TN_ASSET_MEMO=0`, which core reads from the environment
// (runtime.cpp sets the bypass global from `getenv`). PR #981 forwards `TN_ASSET_TRACE` from the
// activity through `argv[12]`; this guard covers the paired bypass, the next launch flag, from
// `argv[13]` before `Runtime::create()` reads the environment.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");

test("the Android entry exports TN_ASSET_MEMO from argv[13] before creating the runtime", () => {
  const main = read("src/platform/android_main.cpp");
  const create = main.indexOf("auto runtime = mystral::Runtime::create(config);");
  assert.ok(create > 0, "the Android entry must create the runtime");
  const exportAt = main.indexOf('::setenv("TN_ASSET_MEMO", argv[13], 1);');
  assert.ok(exportAt > 0, "TN_ASSET_MEMO must be exported from argv[13]");
  // `setupStorage` reads this with getenv during create; a setenv after is a no-op.
  assert.ok(exportAt < create, "TN_ASSET_MEMO must be exported before the runtime is created");
});
