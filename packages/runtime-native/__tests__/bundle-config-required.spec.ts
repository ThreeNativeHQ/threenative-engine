import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { runInNewContext } from "node:vm";
import { describe, expect, test } from "vitest";
import { linkConfigLoader } from "../../../test-support/config-loader.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
// @ts-expect-error -- plain ESM module without declarations
import { loadParityProject } from "../conformance/project-mode.mjs";
import { bundleNativeEngine } from "../scripts/bundle-native-engine.mjs";
// @ts-expect-error -- plain ESM module without declarations
import { loadProjectConfig } from "../scripts/project-config.mjs";

const run = promisify(execFile);
const bundlerScript = path.resolve("packages/runtime-native/scripts/bundle.mjs");
const engineBundlerScript = path.resolve(
  "packages/runtime-native/scripts/bundle-native-engine.mjs",
);
// `bundle.mjs` builds with the game's pinned Vite, so the fixture borrows the scaffolder's.
const viteInstall = path.resolve("packages/create-threenative/node_modules/vite");

async function project(
  config: string | undefined,
  { loader = true }: { readonly loader?: boolean } = {},
): Promise<string> {
  const root = await makeTempDir("threenative-bundle-config-");
  await mkdir(path.join(root, "src"), { recursive: true });
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(viteInstall, path.join(root, "node_modules/vite"));
  if (loader) await linkConfigLoader(root);
  await writeFile(path.join(root, "package.json"), '{"name":"fox-game","type":"module"}\n');
  await writeFile(
    path.join(root, "src/game.ts"),
    "export default { start: () => Promise.resolve() };\n",
  );
  if (config !== undefined) await writeFile(path.join(root, "threenative.config.ts"), config);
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

/** Runs a bundle's head (the statements ahead of the game) in a fresh realm. */
async function head(file: string, lines: number): Promise<Record<string, unknown>> {
  const realm: Record<string, unknown> = {};
  runInNewContext((await readFile(file, "utf8")).split("\n").slice(0, lines).join("\n"), realm);
  return realm;
}

/** The desktop bundle is a minified IIFE: evaluate the two boot globals it assigns first. */
async function bootGlobals(file: string): Promise<Record<string, unknown>> {
  const source = await readFile(file, "utf8");
  const realm: Record<string, unknown> = {};
  for (const name of ["__TN_INIT__", "__TN_GAME__"]) {
    const value = source.match(
      new RegExp(`globalThis\\.${name}\\s*=\\s*(\\{[^}]*\\}|\`[^\`]*\`|"[^"]*")`, "u"),
    );
    if (value) realm[name] = runInNewContext(`(${value[1]})`);
  }
  return realm;
}

// Each one is a file that exists, so existence alone used to mint a project record (parent probe,
// 2026-12-16). Each must stop at create-threenative's own loader, with its own code.
const invalidConfigs = [
  ["a syntax error", "export default !!! invalid !!!;\n", /TN_CONFIG_LOAD_FAILED/u],
  [
    "a config that throws",
    'throw new Error("CONFIG_MUST_BE_LOADED");\nexport default {};\n',
    /TN_CONFIG_LOAD_FAILED[\s\S]*CONFIG_MUST_BE_LOADED/u,
  ],
  [
    "an invalid engine",
    'export default { engine: "definitely-not-supported" };\n',
    /TN_CONFIG_ENGINE_INVALID/u,
  ],
  ["no default export", "export const config = {};\n", /TN_CONFIG_DEFAULT_MISSING/u],
] as const;

describe("bundle.mjs (native bundle of a project)", () => {
  test("a fixture inside create-threenative resolves the package's own loader", async () => {
    const fixture = path.resolve("packages/create-threenative/__tests__/fixtures/auto-exposure");
    expect((await loadProjectConfig(fixture)).app.name).toBe("prd339-exposure-fixture");
  }, 60_000);

  test("refuses a project that has no threenative.config.ts", async () => {
    const root = await project(undefined);
    await expect(bundle(root)).rejects.toMatchObject({
      stderr: expect.stringContaining("TN_CONFIG_MISSING"),
    });
  }, 60_000);

  test.each(invalidConfigs)(
    "refuses %s and writes no bundle",
    async (_name, config, code) => {
      const root = await project(config);
      await expect(bundle(root)).rejects.toMatchObject({ stderr: expect.stringMatching(code) });
      expect(existsSync(path.join(root, "dist/game.js"))).toBe(false);
    },
    60_000,
  );

  test("refuses a config that no create-threenative in the project can load", async () => {
    const root = await project("export default {};\n", { loader: false });
    await expect(bundle(root)).rejects.toMatchObject({
      stderr: expect.stringContaining("TN_CONFIG_LOADER_MISSING"),
    });
    expect(existsSync(path.join(root, "dist/game.js"))).toBe(false);
  }, 60_000);

  test("writes the init record from the loaded config: default name is the package name", async () => {
    const root = await project("export default {};\n");
    await bundle(root);
    const realm = await bootGlobals(path.join(root, "dist/game.js"));
    expect(realm.__TN_INIT__).toEqual({ route: "project", game: "fox-game" });
  }, 60_000);

  test("the record carries the config's own app.name, and an explicit engine choice loads", async () => {
    const root = await project(
      'export default { engine: "threejs", app: { name: "Named Fox" } };\n',
    );
    await bundle(root, ["--game-name", "telemetry-label"]);
    const realm = await bootGlobals(path.join(root, "dist/game.js"));
    expect(realm.__TN_INIT__).toEqual({ route: "project", game: "Named Fox" });
    expect(realm.__TN_GAME__).toBe("telemetry-label");
  }, 60_000);
});

describe("bundleNativeEngine (engine player bundle of a project)", () => {
  const entryOf = async (root: string) => {
    const entry = path.join(root, "entry.ts");
    await writeFile(entry, "export default { start: async () => {} };");
    return entry;
  };

  test.each(invalidConfigs)(
    "the API refuses %s",
    async (_name, config, code) => {
      const root = await project(config);
      const outfile = path.join(root, "game.js");
      await expect(
        bundleNativeEngine({ entry: await entryOf(root), host: false, outfile, project: root }),
      ).rejects.toThrow(code);
      expect(existsSync(outfile)).toBe(false);
    },
    60_000,
  );

  test("the API writes the record from the loaded config's app.name", async () => {
    const root = await project('export default { app: { name: "Named Fox" } };\n');
    const outfile = path.join(root, "game.js");
    await bundleNativeEngine({ entry: await entryOf(root), host: false, outfile, project: root });
    const realm = await head(outfile, 2);
    expect(realm.__TN_INIT__).toEqual({ route: "project", game: "Named Fox" });
    expect(realm.__TN_GAME__).toBe("Named Fox");
  }, 60_000);

  test("the game reads the define values of its own Vite config, as its web build does", async () => {
    const root = await project('export default { app: { name: "Named Fox" } };\n');
    await writeFile(
      path.join(root, "vite.config.js"),
      `export default ({ command, mode }) => ({ define: {
        "import.meta.env.HAS_VOICES": JSON.stringify(command === "build" && mode === "production"),
        "import.meta.env.STAGE": '"file"',
        "import.meta.env.FLAG": "globalThis.flag",
        __BUILD__: { number: 7 },
        "import.meta.env.COUNT": "(globalThis.count += 1)",
        __SUM__: "[1, 2].length + 1",
      } });\n`,
    );
    const entry = await entryOf(root);
    await writeFile(
      entry,
      `const env = import.meta.env;
      globalThis.seen = JSON.stringify([
        [import.meta.env.HAS_VOICES, import.meta.env.STAGE, import.meta.env.FLAG, import.meta.env.COUNT],
        [env.HAS_VOICES, env.STAGE, env.FLAG, env.COUNT], env.OTHER ?? "none", __BUILD__, __SUM__,
      ]);
      export default { start: async () => {} };`,
    );
    const outfile = path.join(root, "game.js");
    await bundleNativeEngine({
      entry,
      boot: false,
      // A caller's own value wins, however the game reads it.
      define: { "import.meta.env.STAGE": '"caller"' },
      outfile,
      project: root,
    });
    const realm: Record<string, unknown> = { flag: "on", count: 0 };
    runInNewContext(await readFile(outfile, "utf8"), realm);
    const env = [true, "caller", "on", 1];
    expect(JSON.parse(String(realm.seen))).toEqual([env, env, "none", { number: 7 }, 3]);
  }, 60_000);

  test.each(invalidConfigs)(
    "the CLI (--assets) refuses %s",
    async (_name, config, code) => {
      const root = await project(config);
      const outfile = path.join(root, "game.js");
      const args = [engineBundlerScript, "--engine", "native", "--game-runtime", "v8"];
      await expect(
        run(process.execPath, [
          ...args,
          "--entry",
          await entryOf(root),
          "--out",
          outfile,
          "--assets",
          root,
        ]),
      ).rejects.toMatchObject({ stderr: expect.stringMatching(code) });
      expect(existsSync(outfile)).toBe(false);
    },
    60_000,
  );
});

describe("parity project mode", () => {
  test.each(invalidConfigs)(
    "refuses %s",
    async (_name, config, code) => {
      await expect(loadParityProject(await project(config))).rejects.toThrow(code);
    },
    60_000,
  );

  test("names the loaded config's game", async () => {
    const root = await project('export default { app: { name: "Named Fox" } };\n');
    expect((await loadParityProject(root)).game).toBe("Named Fox");
  }, 60_000);
});

describe("the loader itself", () => {
  /** A project whose create-threenative is installed but is not a working loader. */
  async function brokenLoader(source: string): Promise<string> {
    const root = await project("export default {};\n", { loader: false });
    const installed = path.join(root, "node_modules/create-threenative");
    await mkdir(path.join(installed, "dist"), { recursive: true });
    await writeFile(
      path.join(installed, "package.json"),
      JSON.stringify({
        name: "create-threenative",
        type: "module",
        exports: { ".": { import: "./dist/index.js" }, "./package.json": "./package.json" },
      }),
    );
    await writeFile(path.join(installed, "dist/index.js"), source);
    return root;
  }

  test("a create-threenative that fails to import names its cause, not 'install it'", async () => {
    const root = await brokenLoader('throw new Error("DIST_IMPORT_BROKE");\n');
    await expect(bundle(root)).rejects.toMatchObject({
      stderr: expect.stringMatching(/TN_CONFIG_LOADER_FAILED[\s\S]*DIST_IMPORT_BROKE/u),
    });
    expect(existsSync(path.join(root, "dist/game.js"))).toBe(false);
  }, 60_000);

  test("a create-threenative without loadConfig is named too old", async () => {
    const root = await brokenLoader("export const threenative = () => ({});\n");
    await expect(bundle(root)).rejects.toMatchObject({
      stderr: expect.stringMatching(/TN_CONFIG_LOADER_MISSING[\s\S]*too old/u),
    });
  }, 60_000);

  test("no create-threenative refuses every writer: engine API, CLI and parity", async () => {
    const root = await project("export default {};\n", { loader: false });
    const entry = path.join(root, "entry.ts");
    await writeFile(entry, "export default { start: async () => {} };");
    const outfile = path.join(root, "game.js");
    await expect(
      bundleNativeEngine({ entry, host: false, outfile, project: root }),
    ).rejects.toThrow(/TN_CONFIG_LOADER_MISSING/u);
    const args = [engineBundlerScript, "--engine", "native", "--game-runtime", "v8"];
    await expect(
      run(process.execPath, [...args, "--entry", entry, "--out", outfile, "--assets", root]),
    ).rejects.toMatchObject({ stderr: expect.stringContaining("TN_CONFIG_LOADER_MISSING") });
    await expect(loadParityProject(root)).rejects.toThrow(/TN_CONFIG_LOADER_MISSING/u);
    expect(existsSync(outfile)).toBe(false);
  }, 60_000);
});
