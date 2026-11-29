import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "../package.json"), "utf8"),
) as { dependencies: Record<string, string> };

describe("runtime-native package pins", () => {
  // `workspace:*` publishes the exact assets version. When assets 0.3.28 lost its jspeg tarball
  // (2026-11-28), the assets 0.3.29 fix could not reach a kit until runtime-native was republished.
  // `workspace:^` publishes `^<version>`, so a later assets patch reaches every kit on its own.
  it("takes a later assets patch without a runtime-native republish", () => {
    expect(manifest.dependencies["@threenative/assets"]).toBe("workspace:^");
  });
});
