import { existsSync } from "node:fs";
import { readFile, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { createProject } from "../src/index.js";

/**
 * A game starts only when it was built through `threenative.config.ts` (owner, 2026-12-15): the
 * `threenative()` Vite plugin loads the file and writes the `__TN_GAME__` marker core's
 * `game.start()` checks. So every kit ships both, or its scaffold dies on first boot with
 * `TN_CONFIG_MISSING`.
 */
const TEMPLATE_ROOT = path.resolve("packages/create-threenative/templates");
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

const kits = async (): Promise<readonly string[]> =>
  (await readdir(TEMPLATE_ROOT, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

describe("every scaffold ships the config the game needs to start", () => {
  it("has a threenative.config.ts that default-exports, and the threenative() plugin, in every template", async () => {
    const kitNames = await kits();
    expect(kitNames.length).toBeGreaterThan(30);
    const missing: string[] = [];
    for (const kit of kitNames) {
      const config = await readFile(
        path.join(TEMPLATE_ROOT, kit, "threenative.config.ts"),
        "utf8",
      ).catch(() => "");
      if (!/export default\b/u.test(config)) missing.push(`${kit}: threenative.config.ts`);
      const vite = await readFile(path.join(TEMPLATE_ROOT, kit, "vite.config.ts"), "utf8").catch(
        () => "",
      );
      if (!/import\s*\{[^}]*\bthreenative\b[^}]*\}\s*from\s*"create-threenative"/u.test(vite))
        missing.push(`${kit}: threenative import`);
      if (!/plugins:\s*\[\s*threenative\(/u.test(vite))
        missing.push(`${kit}: threenative() plugin`);
    }
    expect(missing).toEqual([]);
  });

  it("writes both into a project created by createProject", async () => {
    const cwd = await makeTempDir("threenative-config-required-");
    roots.push(cwd);
    const { target } = await createProject({ install: false, target: "fox-game" }, cwd);
    expect(existsSync(path.join(target, "threenative.config.ts"))).toBe(true);
    expect(await readFile(path.join(target, "vite.config.ts"), "utf8")).toMatch(
      /plugins:\s*\[\s*threenative\(/u,
    );
  }, 120_000);
});
