import { execFile } from "node:child_process";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";

const run = promisify(execFile);
const bundlerScript = path.resolve("packages/runtime-native/scripts/bundle.mjs");
// `bundle.mjs` builds with the game's pinned Vite, so the fixture borrows the scaffolder's.
const viteInstall = path.resolve("packages/create-threenative/node_modules/vite");

async function project(withConfig: boolean): Promise<string> {
  const root = await makeTempDir("threenative-bundle-config-");
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(viteInstall, path.join(root, "node_modules/vite"));
  await writeFile(path.join(root, "package.json"), '{"name":"fox-game","type":"module"}\n');
  await writeFile(
    path.join(root, "src/game.ts"),
    "export default { start: () => Promise.resolve() };\n",
  );
  if (withConfig) await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
  return root;
}

const bundle = (root: string, extra: readonly string[] = []) =>
  run(process.execPath, [
    bundlerScript,
    "--project",
    root,
    "--entry",
    "src/game.ts",
    "--target",
    "desktop",
    "--output",
    path.join(root, "dist/game.js"),
    ...extra,
  ]);

test("refuses to bundle a project that has no threenative.config.ts", async () => {
  const root = await project(false);
  await expect(bundle(root)).rejects.toMatchObject({
    stderr: expect.stringContaining("TN_CONFIG_MISSING"),
  });
}, 60_000);

test("writes the init record core's game.start() checks, from the package name when none is passed", async () => {
  const root = await project(true);
  await bundle(root);
  // The mobile and desktop bundles are minified, so the quote style is the minifier's.
  expect(await readFile(path.join(root, "dist/game.js"), "utf8")).toMatch(
    /globalThis\.__TN_INIT__\s*=\s*\{\s*"?route"?\s*:\s*["`]project["`]\s*,\s*"?game"?\s*:\s*["`]fox-game["`]\s*\}/u,
  );
}, 60_000);
