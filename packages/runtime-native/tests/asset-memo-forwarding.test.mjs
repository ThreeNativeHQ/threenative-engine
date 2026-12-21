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

test("only a benchmark build opts the launcher into the TN_ASSET_MEMO intent extra", () => {
  const manifest = read("android/app/src/main/AndroidManifest.xml");
  assert.match(
    manifest,
    /android:name="TN_ASSET_MEMO_BYPASS"\s+android:value="\$\{tnAssetMemoBypass\}"/u,
    "the manifest must carry the TN_ASSET_MEMO_BYPASS placeholder",
  );
  const gradle = read("android/app/build.gradle.kts");
  assert.match(
    gradle,
    /gradleProperty\("threenativeAssetMemoBypass"\)\.orElse\("false"\)/u,
    "the standard build must default the memo bypass opt-in to false",
  );
  assert.match(
    gradle,
    /manifestPlaceholders\["tnAssetMemoBypass"\] = assetMemoBypass/u,
    "the opt-in must reach the manifest placeholder",
  );
  const activity = read("android/app/src/main/java/com/mystral/engine/MystralActivity.java");
  assert.match(
    activity,
    /metadata\.getBoolean\("TN_ASSET_MEMO_BYPASS", false\)/u,
    "the launcher must gate the memo extra on the manifest opt-in",
  );
});
