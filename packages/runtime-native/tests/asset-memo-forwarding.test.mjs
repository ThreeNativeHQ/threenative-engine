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

test("only the benchmark variant reads TN_ASSET_MEMO from the launch intent", () => {
  const activity = read("android/app/src/main/java/com/mystral/engine/MystralActivity.java");
  assert.match(
    activity,
    /AssetMemo\.value\(getIntent\(\)\)/u,
    "the activity must take the memo argument from the variant's AssetMemo helper",
  );
  assert.doesNotMatch(
    activity,
    /getStringExtra\("TN_ASSET_MEMO"\)/u,
    "the shared activity must not read the bypass intent extra",
  );
  const standard = read("android/app/src/standard/java/com/threenative/runtime/AssetMemo.java");
  assert.doesNotMatch(
    standard,
    /TN_ASSET_MEMO|getStringExtra/u,
    "standard and release variants ship a no-op AssetMemo that ignores the intent",
  );
  const benchmark = read("android/app/src/benchmark/java/com/threenative/runtime/AssetMemo.java");
  assert.match(
    benchmark,
    /getStringExtra\("TN_ASSET_MEMO"\)/u,
    "the benchmark helper must forward TN_ASSET_MEMO from the launch intent",
  );
  const gradle = read("android/app/build.gradle.kts");
  assert.match(gradle, /create\("benchmark"\)\s*\{/u, "the benchmark build type must exist");
  assert.doesNotMatch(
    gradle,
    /threenativeAssetMemoBypass|tnAssetMemoBypass/u,
    "no shared Gradle switch may enable the memo bypass",
  );
  for (const variant of ["debug", "release"]) {
    assert.match(
      gradle,
      new RegExp(`getByName\\("${variant}"\\)\\s*\\{\\s*java\\.srcDir\\("src/standard/java"\\)\\s*\\}`, "u"),
      `the ${variant} variant must compile the standard no-op AssetMemo`,
    );
  }
  const manifest = read("android/app/src/main/AndroidManifest.xml");
  assert.doesNotMatch(
    manifest,
    /TN_ASSET_MEMO_BYPASS/u,
    "no manifest metadata may enable the memo bypass",
  );
  const packed = JSON.parse(read("package.json"));
  for (const dir of [
    "android/app/src/main/java",
    "android/app/src/standard/java",
    "android/app/src/benchmark/java",
  ]) {
    assert.ok(
      (packed.files ?? []).includes(dir),
      `the published package must carry ${dir}; the Android project cannot compile without it`,
    );
  }
  const packaging = read("scripts/package-android.mjs");
  assert.match(
    packaging,
    /resolvedMode === 'benchmark'\s*\?\s*'assembleBenchmark'/u,
    "the packager must build the benchmark type only on explicit --mode benchmark",
  );
});
