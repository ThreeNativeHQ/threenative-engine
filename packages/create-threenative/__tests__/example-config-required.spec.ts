import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A game starts only when `threenative.config.ts` and the brand plugin built it (owner, 2026-12-15),
 * so every in-repo example that boots a core game carries both. `examples/abyss-vanilla/` is the
 * frozen control: it is plain three and never calls `defineGame`, so it is outside the rule.
 */
const EXAMPLES = path.resolve("examples");
const GAME_CALL = /\bdefineGame\s*(?:<[^>]*>)?\s*\(/u;

async function sources(directory: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (["node_modules", "dist", "artifacts", "__tests__"].includes(entry.name)) continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await sources(file)));
    else if (/\.(?:ts|tsx|js|mjs)$/u.test(entry.name)) found.push(file);
  }
  return found;
}

async function bootsACoreGame(example: string): Promise<boolean> {
  for (const file of await sources(path.join(EXAMPLES, example, "src"))) {
    const code = (await readFile(file, "utf8")).split("\n");
    if (code.some((line) => !/^\s*(?:\*|\/\/)/u.test(line) && GAME_CALL.test(line))) return true;
  }
  return false;
}

describe("every example that boots a core game ships its config and the brand plugin", () => {
  it("has threenative.config.ts and a Vite config that mounts the plugin", async () => {
    const problems: string[] = [];
    let checked = 0;
    for (const entry of await readdir(EXAMPLES, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === "abyss-vanilla") continue;
      if (!(await bootsACoreGame(entry.name).catch(() => false))) continue;
      // `prd162-replay` pins the published 0.2.0 cohort: it runs that core, which has no guard.
      const manifest = JSON.parse(
        await readFile(path.join(EXAMPLES, entry.name, "package.json"), "utf8"),
      ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const core = { ...manifest.devDependencies, ...manifest.dependencies }["@threenative/core"];
      if (core !== undefined && !core.startsWith("workspace:")) continue;
      checked += 1;
      const root = path.join(EXAMPLES, entry.name);
      const files = await readdir(root);
      if (!files.includes("threenative.config.ts"))
        problems.push(`${entry.name}: threenative.config.ts`);
      const viteConfigs = files.filter((file) => /vite\.config\.[cm]?[jt]s$/u.test(file));
      const mounted = (
        await Promise.all(
          viteConfigs.map((file) =>
            readFile(path.join(root, file), "utf8").then((text) =>
              /createWebBrandPlugin\(\)|threenative\(/u.test(text),
            ),
          ),
        )
      ).some(Boolean);
      if (!mounted)
        problems.push(
          `${entry.name}: a vite config that mounts createWebBrandPlugin() or threenative()`,
        );
    }
    expect(checked).toBeGreaterThan(20);
    expect(problems).toEqual([]);
  });
});
