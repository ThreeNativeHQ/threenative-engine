import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bundleNativeEngine } from "../scripts/bundle-native-engine.mjs";

// PRD-1017: core's `enableFullSkin` patches upstream three's materials with TSL and depth materials the
// owned engine does not bind; the engine skin shader reads every JOINTS_n set itself, so the native
// bundle routes that patch module to the engine stub instead of refusing the game.
test("a game that calls enableFullSkin bundles for the owned engine with the stub material patch", async () => {
  const root = await makeTempDir("threenative-bundle-multi-skin-");
  const entry = path.join(root, "game.ts");
  await writeFile(
    entry,
    'import { enableFullSkin } from "@threenative/core";\n(globalThis as Record<string, unknown>).fullSkin = enableFullSkin;\n',
  );
  const outfile = path.join(root, "game.js");
  await bundleNativeEngine({ entry, boot: false, outfile });
  const output = await readFile(outfile, "utf8");
  expect(output).toContain("TN_NATIVE_MULTI_SKIN_PATCH");
  expect(output).not.toContain("TN_NATIVE_ENGINE_UNBOUND");
}, 120_000);
