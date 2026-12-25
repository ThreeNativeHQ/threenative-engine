// X044: source contract. These two files build only for Android.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the per-second thread sweep does not run on the game thread", () => {
  const main = read("src/platform/android_main.cpp");
  const frame = main.slice(main.indexOf("void noteGameFrameWork("), main.indexOf("void noteGameFrameWaitEnded("));
  assert.match(frame, /std::async\(std::launch::async, sweep\)/u);
  assert.doesNotMatch(frame, /\bsweep\(\);/u);
});

test("the overlay report is logged when it changes, not for each page message", () => {
  const overlay = read("src/platform/ui_overlay.cpp");
  const report = overlay.slice(overlay.indexOf("TnUiOverlay_nativeUiOverlayAttached("));
  assert.match(report.slice(0, report.indexOf("\n}")), /if \(logged\.exchange\(now\) == now\) return;[\s\S]*TN_UI_OVERLAY/u);
});
