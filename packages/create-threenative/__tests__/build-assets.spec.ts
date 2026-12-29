import type { SpawnSyncReturns } from "node:child_process";
import { mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rgbaPng } from "../../../test-support/png.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { sine, wavClip } from "../../assets/__tests__/audio-fixtures.js";
import { build } from "../src/build.js";

const { calls, compiled, spawned, realCompile } = vi.hoisted(() => ({
  calls: [] as string[],
  compiled: [] as Record<string, unknown>[],
  spawned: [] as (readonly string[])[],
  realCompile: { enabled: false },
}));

vi.mock("@threenative/assets", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@threenative/assets")>();
  return {
    ...actual,
    compileAssets: async (options: Record<string, unknown>) => {
      compiled.push(options);
      calls.push("compile");
      return realCompile.enabled
        ? actual.compileAssets(options as Parameters<typeof actual.compileAssets>[0])
        : { skipped: 0, written: 0 };
    },
  };
});

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const { EventEmitter } = await import("node:events");
  const spawn = ((command: string, args: readonly string[]) => {
    const script = path.basename(args[0] ?? command);
    calls.push(`spawn:${script}`);
    spawned.push(args);
    const child = new EventEmitter();
    queueMicrotask(async () => {
      if (script === "bundle.mjs") {
        child.emit("exit", 23);
        return;
      }
      // A real Vite build creates the outDir it was pointed at, and the web build refuses to
      // publish one that is still missing — so the stub has to be as complete as what it replaces.
      const index = args.indexOf("--outDir");
      const out = args[index + 1];
      if (index >= 0 && out !== undefined) await mkdir(path.resolve(out), { recursive: true });
      child.emit("exit", 0);
    });
    return child;
  }) as typeof actual.spawn;
  const spawnSync = (): SpawnSyncReturns<string> => ({
    pid: 0,
    output: [null, "fixture + v8 build", ""],
    signal: null,
    status: 0,
    stderr: "",
    stdout: "fixture + v8 build",
  });
  return { ...actual, spawn, spawnSync };
});

afterEach(() => {
  calls.splice(0);
  compiled.splice(0);
  spawned.splice(0);
  realCompile.enabled = false;
});

async function writeProject(root: string, engine = "threejs"): Promise<void> {
  await mkdir(path.join(root, "src"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "asset-order" }));
  await writeFile(path.join(root, "src/game.ts"), "export default { start: async () => {} };\n");
  await writeFile(
    path.join(root, "threenative.config.ts"),
    `export default { engine: "${engine}" };\n`,
  );
}

async function writeRuntime(root: string, available = true): Promise<void> {
  const runtime = path.join(root, "node_modules/@threenative/runtime-native");
  await mkdir(path.join(runtime, "scripts"), { recursive: true });
  const binary = path.join(runtime, "fixture-runtime");
  await writeFile(binary, "fixture runtime identity");
  await writeFile(
    path.join(runtime, "package.json"),
    JSON.stringify({ name: "@threenative/runtime-native", type: "module" }),
  );
  await writeFile(
    path.join(runtime, "scripts/package-desktop.mjs"),
    `export async function resolveDesktopRuntime() { ${available ? `return ${JSON.stringify(binary)};` : 'throw new Error("TN_TEST_RUNTIME_UNAVAILABLE");'} }\n`,
  );
}

describe("threenative build asset compilation", () => {
  it("should compile assets before invoking vite", async () => {
    const root = await makeTempDir("threenative-build-assets-web-");
    await writeProject(root);

    await build({ cwd: root, target: "web" });

    const compileIndex = calls.indexOf("compile");
    const spawnIndex = calls.findIndex((call) => call.startsWith("spawn:"));
    expect(compileIndex).toBeGreaterThanOrEqual(0);
    expect(spawnIndex).toBeGreaterThan(compileIndex);
  });

  it("should cook Meshopt models and KTX2 textures for the web native engine", async () => {
    const root = await makeTempDir("threenative-build-assets-web-native-");
    await writeProject(root, "threenative");

    await build({ cwd: root, target: "web" });

    // The Wasm engine's glTF loader decodes Meshopt (PRD-861) and transcodes KTX2 (PRD-867).
    expect(compiled[0]?.runtimeDecoders).toEqual({ acl: true, ktx2: true, meshopt: true });
    expect(compiled[0]?.runtimeIdentity).toBe("web:native-engine");
  });

  it("should keep the decoders for the legacy web engine", async () => {
    const root = await makeTempDir("threenative-build-assets-web-legacy-");
    await writeProject(root);

    await build({ cwd: root, target: "web" });

    expect(compiled[0]?.runtimeDecoders).toEqual({ acl: false, ktx2: true, meshopt: true });
  });

  it("should reject an unavailable desktop runtime before cooking assets", async () => {
    const root = await makeTempDir("threenative-build-assets-unavailable-runtime-");
    await writeProject(root);
    await writeRuntime(root, false);

    await expect(build({ cwd: root, target: "desktop" })).rejects.toThrow(
      "TN_TEST_RUNTIME_UNAVAILABLE",
    );
    expect(calls).toEqual([]);
  });

  it("should compile assets before native packaging", async () => {
    const root = await makeTempDir("threenative-build-assets-native-");
    await writeProject(root);

    await writeRuntime(root);

    // Runtime preflight succeeds; the controlled bundler failure must happen after cooking,
    // before packaging, rather than an unrelated missing-runtime error satisfying the test.
    await expect(build({ cwd: root, target: "desktop" })).rejects.toThrow(
      `${path.basename(process.execPath)} exited with code 23.`,
    );
    expect(calls).toEqual(["compile", "spawn:bundle.mjs"]);
  });

  it("names the game and engine of a native bundle for telemetry (PRD-905)", async () => {
    const root = await makeTempDir("threenative-build-assets-brand-");
    await writeProject(root);
    await writeRuntime(root);

    await expect(build({ cwd: root, target: "desktop" })).rejects.toThrow(/exited with code 23/u);
    // Native builds wrote neither global before, so every native event said `game: "unknown"`.
    const args = spawned.find((argv) => path.basename(argv[0] ?? "") === "bundle.mjs") ?? [];
    expect(args[args.indexOf("--game-name") + 1]).toBe("asset-order");
    expect(args[args.indexOf("--engine-name") + 1]).toBe("threejs");
  });
});

async function installThree(root: string): Promise<void> {
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(
    path.resolve(import.meta.dirname, "../../core/node_modules/three"),
    path.join(root, "node_modules/three"),
  );
}

async function walkFiles(root: string, directory = ""): Promise<string[]> {
  const found: string[] = [];
  for (const item of await readdir(path.join(root, directory), { withFileTypes: true })) {
    const relative = directory === "" ? item.name : `${directory}/${item.name}`;
    if (item.isDirectory()) found.push(...(await walkFiles(root, relative)));
    else found.push(relative);
  }
  return found;
}

describe("threenative build standalone asset reuse (PRD-994 AC-1)", () => {
  async function buildProject(bypass: boolean) {
    const root = await makeTempDir(
      `threenative-build-standalone-${bypass ? "bypass" : "default"}-`,
    );
    await writeProject(root);
    if (bypass) {
      await writeFile(
        path.join(root, "threenative.config.ts"),
        'export default { engine: "threejs", assets: { deduplicateStandalone: false } };\n',
      );
    }
    await installThree(root);
    const png = rgbaPng({
      blue: (x, y) => ((x + y) * 3) % 256,
      green: (x, y) => (x * 7 + y * 29) % 256,
      height: 128,
      red: (x, y) => (x * 13 + y * 11) % 256,
      width: 128,
    });
    const wav = wavClip({ frames: 4_410, sample: sine(440) });
    for (const logical of ["textures/a/rock.png", "textures/b/rock.png"]) {
      const target = path.join(root, "assets", logical);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, png);
    }
    for (const logical of ["sounds/a/chime.wav", "sounds/b/chime.wav"]) {
      const target = path.join(root, "assets", logical);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, wav);
    }
    realCompile.enabled = true;
    await build({ cwd: root, target: "web" });
    const manifest = JSON.parse(
      await readFile(path.join(root, "public", "assets.manifest.json"), "utf8"),
    ) as { entries: Record<string, { bytes: number; output: string }> };
    return {
      entries: manifest.entries,
      files: await walkFiles(path.join(root, "public")),
      root,
    };
  }

  it("loads both names with the same bytes as bypass and emits one encoded payload per pair", async () => {
    const normal = await buildProject(false);
    const bypass = await buildProject(true);
    realCompile.enabled = false;

    expect(normal.entries["textures/a/rock.png"]?.output).toBe(
      normal.entries["textures/b/rock.png"]?.output,
    );
    expect(normal.entries["sounds/a/chime.wav"]?.output).toBe(
      normal.entries["sounds/b/chime.wav"]?.output,
    );
    expect(bypass.entries["textures/a/rock.png"]?.output).not.toBe(
      bypass.entries["textures/b/rock.png"]?.output,
    );
    expect(bypass.entries["sounds/a/chime.wav"]?.output).not.toBe(
      bypass.entries["sounds/b/chime.wav"]?.output,
    );
    expect(normal.entries["textures/a/rock.png"]?.output).toMatch(
      /^textures\/a\/rock\.[0-9a-f]{8}\.ktx2$/u,
    );
    expect(normal.entries["sounds/a/chime.wav"]?.output).toMatch(
      /^sounds\/a\/chime\.[0-9a-f]{8}\.ogg$/u,
    );

    const ofExtension = (files: readonly string[], extension: string): readonly string[] =>
      files.filter((file) => file.endsWith(extension));
    expect(ofExtension(normal.files, ".ktx2")).toHaveLength(1);
    expect(ofExtension(normal.files, ".ogg")).toHaveLength(1);
    expect(ofExtension(bypass.files, ".ktx2")).toHaveLength(2);
    expect(ofExtension(bypass.files, ".ogg")).toHaveLength(2);

    for (const logical of [
      "textures/a/rock.png",
      "textures/b/rock.png",
      "sounds/a/chime.wav",
      "sounds/b/chime.wav",
    ]) {
      const normalEntry = normal.entries[logical];
      const bypassEntry = bypass.entries[logical];
      expect(normalEntry, logical).toBeDefined();
      expect(bypassEntry, logical).toBeDefined();
      const normalBytes = await readFile(
        path.join(normal.root, "public", normalEntry?.output ?? "missing"),
      );
      const bypassBytes = await readFile(
        path.join(bypass.root, "public", bypassEntry?.output ?? "missing"),
      );
      expect(normalBytes, logical).toEqual(bypassBytes);
      expect(normalEntry?.bytes, logical).toBe(bypassEntry?.bytes);
    }
    expect(
      compiled.some((options) => {
        const config = options.config as { deduplicateStandalone?: boolean } | undefined;
        return config?.deduplicateStandalone === false;
      }),
    ).toBe(true);
  });
});
