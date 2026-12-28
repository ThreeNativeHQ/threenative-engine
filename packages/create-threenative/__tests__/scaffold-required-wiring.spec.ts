import { resolveConfig } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";

/**
 * The checkout itself is exempt from the scaffold check, so every other spec stays green when a
 * caller drops it. Here the check always refuses, and each real entry point must pass that on.
 */
const refuse = vi.hoisted(() =>
  vi.fn(async () => Promise.reject(new Error("TN_SCAFFOLD_REQUIRED"))),
);
const build = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../src/index.js", async (original) => ({
  ...(await original<typeof import("../src/index.js")>()),
  assertScaffoldedGame: refuse,
}));
vi.mock("../src/build.js", async (original) => ({
  ...(await original<typeof import("../src/build.js")>()),
  build,
}));

afterEach(() => vi.clearAllMocks());

describe("the scaffold check is wired", () => {
  it.each(["serve", "build"] as const)(
    "into vite %s, ahead of the config check",
    async (command) => {
      const { threenative } = await import("../src/kit-plugins.js");
      // No threenative.config.ts here: TN_CONFIG_MISSING would mean another plugin ran first.
      const root = await makeTempDir("tn-unscaffolded-");
      await expect(
        resolveConfig({ configFile: false, plugins: [threenative()], root }, command),
      ).rejects.toThrow("TN_SCAFFOLD_REQUIRED");
      expect(refuse).toHaveBeenCalledWith(root);
    },
  );

  it("into threenative build, before the build starts", async () => {
    const { main } = await import("../src/threenative.js");
    build.mockClear();
    await expect(main(["build", "--target", "desktop"])).rejects.toThrow("TN_SCAFFOLD_REQUIRED");
    expect(build).not.toHaveBeenCalled();
  });
});
