import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { copyFile, cp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import * as zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { linkConfigLoader } from "../../../test-support/config-loader.js";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { bundleNativeEngine } from "../../runtime-native/scripts/bundle-native-engine.mjs";
// @ts-expect-error The library fetcher is a plain .mjs script with no declaration file.
import { WPE_WEBKIT, carriedWebkit } from "../../runtime-native/scripts/carry-wpe.mjs";
import {
  GSTREAMER_PLUGINS,
  collectGstreamer,
  downloadGstreamer,
  // @ts-expect-error The collector is a plain .mjs script with no declaration file.
} from "../../runtime-native/scripts/collect-gstreamer.mjs";
import {
  launchConfig,
  launcher,
  packageEngineDesktop,
  // @ts-expect-error The packager is a plain .mjs script with no declaration file.
} from "../../runtime-native/scripts/package-engine-desktop.mjs";
import { build, engineDesktopPlayer, enginePlayerSupportsWebUi } from "../src/build.js";

const roots: string[] = [];
// A package with a page carries WPE WebKit: no test downloads it.
beforeEach(() => vi.stubEnv("THREENATIVE_WPE_WEBKIT", "none"));
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

async function temp(prefix: string): Promise<string> {
  const root = await makeTempDir(prefix);
  roots.push(root);
  return root;
}

describe("engine player web-UI support", () => {
  it("is Linux and Windows, matching the release matrix's player_ui flags", () => {
    // `native-release.yml` builds the player with TN_ENGINE_PLAYER_UI_OVERLAY=ON on Linux and win32
    // and OFF on darwin. A "web" HUD on macOS would download the player and die at
    // TN_UI_LOAD_FAILED, so the build refuses first.
    expect(enginePlayerSupportsWebUi("linux")).toBe(true);
    expect(enginePlayerSupportsWebUi("win32")).toBe(true);
    expect(enginePlayerSupportsWebUi("darwin")).toBe(false);
  });
});

describe("engine: native on desktop", () => {
  it.each(["no-git", "no-repo", "consumer-git", "dirty-engine"])(
    "bundles outside the engine checkout (%s)",
    async (state) => {
      const root = await temp("threenative-installed-bundler-");
      const native = path.join(root, "packages/runtime-native");
      await mkdir(path.join(native, "scripts"), { recursive: true });
      for (const name of [
        "bundle-native-engine.mjs",
        "carry-wpe.mjs",
        "package-engine-desktop.mjs",
        "project-config.mjs",
      ])
        await copyFile(
          path.resolve("packages/runtime-native/scripts", name),
          path.join(native, "scripts", name),
        );
      for (const name of ["src", "node_modules", "package.json"])
        await symlink(path.resolve("packages/runtime-native", name), path.join(native, name));
      for (const name of ["core", "create-threenative", "three-native"])
        await symlink(path.resolve("packages", name), path.join(root, "packages", name));
      await writeFile(
        path.join(root, "package.json"),
        JSON.stringify({
          name: state === "dirty-engine" ? "threenative" : "unrelated-consumer",
          type: "module",
        }),
      );
      // packageEngineDesktop bundles a project, which needs a config its create-threenative loads.
      await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
      await linkConfigLoader(root);
      if (state === "consumer-git" || state === "dirty-engine") {
        execFileSync("git", ["init", "--quiet", root]);
        execFileSync("git", ["add", "."], { cwd: root });
        execFileSync(
          "git",
          [
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.com",
            "commit",
            "--quiet",
            "--allow-empty",
            "-m",
            "consumer",
          ],
          { cwd: root },
        );
      }
      if (state === "dirty-engine") {
        const script = path.join(native, "scripts/bundle-native-engine.mjs");
        await writeFile(script, `${readFileSync(script, "utf8")}\n// dirty source fixture\n`);
      }
      await writeFile(path.join(root, "game.ts"), "export default {};\n");
      await writeFile(path.join(root, "player"), "player");
      const result = execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
      import { bundleNativeEngine } from ${JSON.stringify(path.join(native, "scripts/bundle-native-engine.mjs"))};
      import { packageEngineDesktop } from ${JSON.stringify(path.join(native, "scripts/package-engine-desktop.mjs"))};
      const result = await bundleNativeEngine({ entry: 'game.ts', outfile: 'game.js', boot: false });
      if (result.engineCommit !== undefined) throw new Error('consumer HEAD stamped as engine');
      await packageEngineDesktop({ project: '.', entry: 'game.ts', player: 'player', output: 'out' }, {
        bundle: (options) => bundleNativeEngine({ ...options, boot: false }), cook: async () => {},
      });
    `,
        ],
        {
          cwd: root,
          env: { ...process.env, ...(state === "no-git" ? { PATH: root } : {}) },
          encoding: "utf8",
        },
      );
      expect(result).toContain("ThreeNative desktop artifact");
      expect(existsSync(path.join(root, "out/game.js"))).toBe(true);
      expect(existsSync(path.join(root, "out/midway-provenance.json"))).toBe(false);
    },
  );

  it("accepts installed playtest's three directory but refuses the actual upstream package", async () => {
    const root = await temp("threenative-installed-playtest-");
    const playtest = path.join(
      root,
      "node_modules/.pnpm/@threenative+playtest@1/node_modules/@threenative/playtest",
    );
    await mkdir(path.join(playtest, "dist/three"), { recursive: true });
    await writeFile(
      path.join(playtest, "package.json"),
      JSON.stringify({
        name: "@threenative/playtest",
        type: "module",
        exports: "./dist/three/index.js",
      }),
    );
    await writeFile(path.join(playtest, "dist/three/index.js"), "export const marker = 42;");
    await mkdir(path.join(root, "node_modules/@threenative"), { recursive: true });
    await symlink(playtest, path.join(root, "node_modules/@threenative/playtest"));
    const entry = path.join(root, "game.ts");
    const outfile = path.join(root, "game.js");
    await writeFile(
      entry,
      'import { marker } from "@threenative/playtest"; globalThis.installedMarker = marker; export default { marker };',
    );
    await bundleNativeEngine({ entry, outfile, boot: false });
    expect(readFileSync(outfile, "utf8")).toContain("42");
    const upstream = path.join(root, "node_modules/.pnpm/three@1/node_modules/three");
    await mkdir(upstream, { recursive: true });
    await writeFile(path.join(upstream, "index.js"), "export const marker = 43;");
    await writeFile(
      entry,
      'import { marker } from "./node_modules/.pnpm/three@1/node_modules/three/index.js"; globalThis.installedMarker = marker; export default { marker };',
    );
    await expect(bundleNativeEngine({ entry, outfile, boot: false })).rejects.toThrow(
      /TN_NATIVE_ENGINE_UPSTREAM/u,
    );
  });

  it("resolves player facade siblings from installed dependencies", async () => {
    const root = await temp("threenative-installed-facades-");
    const native = path.join(root, "node_modules/@threenative/runtime-native");
    await mkdir(path.join(native, "scripts"), { recursive: true });
    for (const name of ["bundle-native-engine.mjs", "project-config.mjs"])
      await copyFile(
        path.resolve("packages/runtime-native/scripts", name),
        path.join(native, "scripts", name),
      );
    await cp(
      path.resolve("packages/runtime-native/src/engine/player"),
      path.join(native, "src/engine/player"),
      { recursive: true },
    );
    for (const name of ["node_modules", "package.json"])
      await symlink(path.resolve("packages/runtime-native", name), path.join(native, name));
    const { bundleNativeEngine: installedBundle } = await import(
      path.join(native, "scripts/bundle-native-engine.mjs")
    );
    const entry = path.join(root, "game.ts");
    const outfile = path.join(root, "game.js");
    await writeFile(
      entry,
      'import { Vector3 } from "three"; globalThis.installedVector = new Vector3(1, 2, 3); export default {};',
    );
    await installedBundle({ entry, outfile, boot: false });
    expect(readFileSync(outfile, "utf8")).toContain("installedVector");
  });

  it("routes the build to the engine player, never to the legacy host's prebuilt", async () => {
    const root = await temp("threenative-engine-desktop-");
    // An installed runtime-native with no engine bundler: the build must name that, not install a prebuilt.
    await mkdir(path.join(root, "node_modules/@threenative/runtime-native"), { recursive: true });
    await writeFile(
      path.join(root, "node_modules/@threenative/runtime-native/package.json"),
      JSON.stringify({ name: "@threenative/runtime-native", version: "0.0.0" }),
    );
    await mkdir(path.join(root, "src"), { recursive: true });
    await writeFile(path.join(root, "src/game.ts"), "export default {};\n");
    await writeFile(path.join(root, "package.json"), JSON.stringify({ name: "engine-game" }));
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { engine: "threenative" };\n',
    );
    await expect(build({ cwd: root, target: "desktop" })).rejects.toThrow(
      /TN_ENGINE_BUNDLER_MISSING/u,
    );
  });

  it("finds the player through THREENATIVE_ENGINE_PLAYER, checkout, then installed prebuilt", async () => {
    expect(engineDesktopPlayer("/rt", { THREENATIVE_ENGINE_PLAYER: "bin/player" }, "/game")).toBe(
      "/game/bin/player",
    );
    const root = await temp("threenative-player-resolution-");
    const filename = `tn-native-engine-player-v8${process.platform === "win32" ? ".exe" : ""}`;
    const checkout = path.join(root, "build/tn-engine-ui", filename);
    const installed = path.join(root, `prebuilt/${process.platform}-${process.arch}/${filename}`);
    await mkdir(path.dirname(installed), { recursive: true });
    await writeFile(installed, "installed");
    expect(engineDesktopPlayer(root, {}, "/game")).toBe(installed);
    await mkdir(path.dirname(checkout), { recursive: true });
    await writeFile(checkout, "checkout");
    expect(engineDesktopPlayer(root, {}, "/game")).toBe(checkout);
    expect(engineDesktopPlayer(root, { THREENATIVE_ENGINE_PLAYER: "bin/player" }, "/game")).toBe(
      "/game/bin/player",
    );
  });
});

describe("packageEngineDesktop", () => {
  const stubs = {
    bundle: async ({ outfile }: { outfile: string }) => writeFile(outfile, "// game\n"),
    cook: async ({ outfile }: { outfile: string }) => {
      const target = path.join(path.dirname(outfile), "native/assets.tnpk");
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "pkg");
    },
  };

  it("lays the player, bundle, cooked assets, UI and launcher out where the player reads them", async () => {
    const root = await temp("threenative-engine-package-");
    const player = path.join(root, "player");
    await writeFile(player, "#!/bin/sh\n");
    const ui = path.join(root, "ui-built");
    await mkdir(ui, { recursive: true });
    await writeFile(path.join(ui, "index.html"), "<html></html>");
    const output = path.join(root, "dist-native", "midway");
    await packageEngineDesktop(
      { project: root, entry: "src/game.ts", player, ui, output, width: 1920, height: 1080 },
      stubs,
    );
    for (const file of [
      "game.js",
      "native/assets.tnpk",
      "ui/index.html",
      `tn-native-engine-player-v8${process.platform === "win32" ? ".exe" : ""}`,
      "midway",
    ])
      expect(existsSync(path.join(output, file)), file).toBe(true);
    expect(statSync(path.join(output, "midway")).mode & 0o111).not.toBe(0);
    const start = readFileSync(path.join(output, "midway"), "utf8");
    expect(start).toBe(launcher(1920, 1080));
    expect(start).toContain(':"${TN_PLAYER_WIDTH:=1920}"'.slice(1));
    expect(start).toContain(
      `exec "$DIR/tn-native-engine-player-v8${process.platform === "win32" ? ".exe" : ""}" "$DIR/game.js" "$@"`,
    );
    expect(start).toContain(':"${TN_PLAYER_PRIORITY:=game}"'.slice(1));
  });

  it("packages a runnable Windows image: the player keeps its .exe name and a .cmd launcher starts it (#614)", async () => {
    // PLAYER is read at import, so a win32 copy of the module is imported under a spoofed platform.
    const real = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
    Object.defineProperty(process, "platform", { value: "win32" });
    let windows: { packageEngineDesktop: typeof packageEngineDesktop };
    try {
      windows = await import(
        // @ts-expect-error The packager is a plain .mjs script with no declaration file.
        "../../runtime-native/scripts/package-engine-desktop.mjs?platform=win32"
      );
    } finally {
      Object.defineProperty(process, "platform", real);
    }
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      const root = await temp("threenative-engine-package-win-");
      const player = path.join(root, "player.exe");
      await writeFile(player, "MZ");
      const output = path.join(root, "dist-native", "midway");
      await windows.packageEngineDesktop(
        { project: root, entry: "src/game.ts", player, output },
        stubs,
      );
      expect(existsSync(path.join(output, "tn-native-engine-player-v8.exe"))).toBe(true);
      expect(existsSync(path.join(output, "midway"))).toBe(false);
      const start = readFileSync(path.join(output, "midway.cmd"), "utf8");
      expect(start).toContain('"%~dp0tn-native-engine-player-v8.exe" "%~dp0game.js" %*');
      expect(start).not.toContain("#!/bin/sh");
      // The player reads the settings itself, so the batch file overrides no variable of the person's.
      expect(start).not.toContain("set ");
      expect(readFileSync(path.join(output, "launch.cfg"), "utf8")).toContain(
        "TN_PLAYER_FULLSCREEN=1\n",
      );
    } finally {
      Object.defineProperty(process, "platform", real);
    }
  });

  it("hands the player the game's CPU priority (display.priority, PRD-859)", () => {
    expect(launcher(1280, 720, undefined, "normal")).toContain(
      ':"${TN_PLAYER_PRIORITY:=normal}"'.slice(1),
    );
    expect(launcher(1280, 720, undefined, "normal")).toContain(
      "export TN_PLAYER_WIDTH TN_PLAYER_HEIGHT TN_PLAYER_PRIORITY",
    );
    expect(() => launcher(1280, 720, undefined, "high")).toThrow(/TN_ENGINE_PACKAGE_ARGS/u);
  });

  it("writes the game's window settings to launch.cfg, which every launcher's player reads", async () => {
    const root = await temp("threenative-engine-package-cfg-");
    const player = path.join(root, "player");
    await writeFile(player, "#!/bin/sh\n");
    const output = path.join(root, "dist-native", "midway");
    await packageEngineDesktop(
      {
        project: root,
        entry: "e",
        player,
        output,
        width: 1600,
        height: 900,
        title: "Two\nlines",
        fullscreen: false,
        maximized: true,
        resizable: false,
      },
      stubs,
    );
    expect(readFileSync(path.join(output, "launch.cfg"), "utf8")).toBe(
      "TN_PLAYER_WIDTH=1600\nTN_PLAYER_HEIGHT=900\nTN_PLAYER_TITLE=Two lines\nTN_PLAYER_PRIORITY=game\n" +
        "TN_PLAYER_FULLSCREEN=0\nTN_PLAYER_MAXIMIZED=1\nTN_PLAYER_RESIZABLE=0\nTN_PLAYER_GPU=discrete\n",
    );
    expect(launchConfig()).toContain(
      "TN_PLAYER_FULLSCREEN=1\nTN_PLAYER_MAXIMIZED=0\nTN_PLAYER_RESIZABLE=1\n",
    );
    expect(() => launchConfig({ priority: "high" })).toThrow(/TN_ENGINE_PACKAGE_ARGS/u);
    // PRD-986: the adapter the player asks for (`display.gpu`).
    expect(launchConfig({ gpu: "integrated" })).toContain("TN_PLAYER_GPU=integrated\n");
    expect(() => launchConfig({ gpu: "nvidia" })).toThrow(/TN_ENGINE_PACKAGE_ARGS/u);
  });

  it("opens fullscreen unless the game sets display.fullscreen false", () => {
    expect(launcher(1280, 720)).toContain(':"${TN_PLAYER_FULLSCREEN:=1}"'.slice(1));
    expect(launcher(1280, 720, undefined, "game", false)).toContain(
      ':"${TN_PLAYER_FULLSCREEN:=0}"'.slice(1),
    );
    expect(launcher(1280, 720)).toContain(
      "export TN_PLAYER_WIDTH TN_PLAYER_HEIGHT TN_PLAYER_PRIORITY TN_PLAYER_FULLSCREEN",
    );
  });

  it("opens the window with the game's title and size, a quote in the title included", async () => {
    const root = await temp("threenative-engine-package-title-");
    const player = path.join(root, "player");
    // A stand-in player that reports what the launcher gave it.
    await writeFile(
      player,
      '#!/bin/sh\necho "$TN_PLAYER_TITLE|$TN_PLAYER_WIDTH|$TN_PLAYER_HEIGHT"\n',
    );
    const output = path.join(root, "dist-native", "midway");
    await packageEngineDesktop(
      {
        project: root,
        entry: "e",
        player,
        output,
        width: 1280,
        height: 720,
        title: "MIDWAY — Pilot's Open Pacific",
      },
      stubs,
    );
    const env = { ...process.env, TN_PLAYER_TITLE: "", TN_PLAYER_WIDTH: "", TN_PLAYER_HEIGHT: "" };
    for (const key of ["TN_PLAYER_TITLE", "TN_PLAYER_WIDTH", "TN_PLAYER_HEIGHT"])
      delete (env as Record<string, unknown>)[key];
    expect(execFileSync(path.join(output, "midway"), { env, encoding: "utf8" }).trim()).toBe(
      "MIDWAY — Pilot's Open Pacific|1280|720",
    );
  });

  it("hands the engine bundler the game name and engine for telemetry (PRD-905)", async () => {
    const root = await temp("threenative-engine-package-brand-");
    const player = path.join(root, "player");
    await writeFile(player, "#!/bin/sh\n");
    let passed: Record<string, unknown> | undefined;
    await packageEngineDesktop(
      {
        engine: "threenative",
        entry: "src/game.ts",
        gameName: "Midway",
        output: path.join(root, "out"),
        player,
        project: root,
      },
      {
        bundle: async (options: Record<string, unknown> & { outfile: string }) => {
          passed = options;
          await writeFile(options.outfile, "// game\n");
        },
        cook: async () => {},
      },
    );
    // Without these a native `TN_*` event names no game, which is what every native build did.
    expect(passed).toMatchObject({ engine: "threenative", gameName: "Midway" });
  });

  it("fails closed without a player, and without a UI page when one was asked for", async () => {
    const root = await temp("threenative-engine-package-fail-");
    const output = path.join(root, "out");
    await expect(
      packageEngineDesktop(
        { project: root, entry: "e", player: path.join(root, "absent"), output },
        stubs,
      ),
    ).rejects.toThrow(/TN_ENGINE_PLAYER_MISSING/u);
    const player = path.join(root, "player");
    await writeFile(player, "x");
    await mkdir(path.join(root, "ui-empty"), { recursive: true });
    await expect(
      packageEngineDesktop(
        { project: root, entry: "e", player, ui: path.join(root, "ui-empty"), output },
        stubs,
      ),
    ).rejects.toThrow(/TN_UI_BUNDLE_MISSING/u);
  });
});

describe("the WPE WebKit of a Linux desktop package", () => {
  beforeEach(() => vi.stubEnv("THREENATIVE_WPE_WEBKIT", ""));
  const pack = async (root: string, platform: string, webkit: () => Promise<string>, ui = true) => {
    await mkdir(path.join(root, "ui"), { recursive: true });
    await writeFile(path.join(root, "ui/index.html"), "<!doctype html>");
    await writeFile(path.join(root, "player"), "player");
    const output = path.join(root, "out");
    await packageEngineDesktop(
      {
        project: root,
        entry: "game.ts",
        player: path.join(root, "player"),
        ...(ui ? { ui: path.join(root, "ui") } : {}),
        output,
      },
      {
        bundle: async ({ outfile }: { outfile: string }) => writeFile(outfile, ""),
        cook: async () => {},
        platform,
        webkit,
      },
    );
    return output;
  };
  it("comes from the pinned archive once, and is refused with another checksum", async () => {
    const root = await temp("threenative-wpe-");
    await mkdir(path.join(root, "tree/wpe/lib"), { recursive: true });
    await writeFile(path.join(root, "tree/wpe/lib/libWPEWebKit-2.0.so.1"), "webkit");
    const archive = execFileSync("tar", ["-czf", "-", "-C", path.join(root, "tree"), "wpe"]);
    const sha256 = createHash("sha256").update(archive).digest("hex");
    let asked = 0;
    const request = async () => {
      asked++;
      return new Response(new Uint8Array(archive));
    };
    const cache = path.join(root, "cache");
    const webkit = { version: "1", url: "https://example.test/wpe", sha256 };
    const wrong = { ...webkit, sha256: "0".repeat(64) };
    await expect(carriedWebkit({ request, cache, webkit: wrong })).rejects.toThrow(
      /TN_WPE_CHECKSUM/u,
    );
    for (const _ of [1, 2]) {
      const output = await pack(root, "linux", () => carriedWebkit({ request, cache, webkit }));
      expect(await readFile(path.join(output, "wpe/lib/libWPEWebKit-2.0.so.1"), "utf8")).toBe(
        "webkit",
      );
    }
    expect(asked).toBe(2);
  });
  it("is not in a package without a web HUD, for another system, or that asked for none", async () => {
    const root = await temp("threenative-wpe-");
    const offline = async () => {
      throw new Error("offline");
    };
    for (const [platform, ui] of [
      ["win32", true],
      ["linux", false],
    ] as const)
      expect(existsSync(path.join(await pack(root, platform, offline, ui), "wpe"))).toBe(false);
    vi.stubEnv("THREENATIVE_WPE_WEBKIT", "none");
    expect(existsSync(path.join(await pack(root, "linux", offline), "wpe"))).toBe(false);
  });
  it("stops the build when it cannot be had, and names the way out", async () => {
    const root = await temp("threenative-wpe-");
    const offline = async () => {
      throw new Error("offline");
    };
    await expect(pack(root, "linux", offline)).rejects.toThrow(/offline.*"none"/u);
  });
  it("only warns where no archive exists", async () => {
    const root = await temp("threenative-wpe-");
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const output = await pack(root, "linux", () => carriedWebkit({ arch: "arm64" }));
    expect(existsSync(path.join(output, "wpe"))).toBe(false);
    expect(warned.mock.calls.flat().join()).toContain("TN_WPE_MISSING");
    warned.mockRestore();
  });
  it("is pinned by a checksum", () => {
    expect(WPE_WEBKIT.sha256).toMatch(/^[0-9a-f]{64}$/u);
  });
});

describe("a UI page with video or audio on a Linux desktop package", () => {
  it.each([
    ["title/film-0.m4s", true],
    ["audio/shot.ogg", true],
    ["logo.webp", false],
  ])("carries the GStreamer plugins beside game.js for %s: %s", async (file, carries) => {
    const root = await temp("threenative-gstreamer-");
    await mkdir(path.join(root, "ui", path.dirname(file)), { recursive: true });
    await writeFile(path.join(root, "ui/index.html"), "<!doctype html>");
    await writeFile(path.join(root, "ui", file), "x");
    await mkdir(path.join(root, "plugins"));
    await writeFile(path.join(root, "plugins/libgstisomp4.so"), "plugin");
    await writeFile(path.join(root, "player"), "player");
    const output = path.join(root, "out");
    await packageEngineDesktop(
      {
        project: root,
        entry: "game.ts",
        player: path.join(root, "player"),
        ui: path.join(root, "ui"),
        output,
      },
      {
        bundle: async ({ outfile }: { outfile: string }) => writeFile(outfile, ""),
        cook: async () => {},
        platform: "linux",
        plugins: async () => path.join(root, "plugins"),
      },
    );
    expect(existsSync(path.join(output, "gstreamer-1.0/libgstisomp4.so"))).toBe(carries);
  });
});

// The installed Node types are older than zstd in node:zlib (22.15).
const { zstdCompressSync } = zlib as unknown as {
  zstdCompressSync: (contents: Buffer) => Buffer;
};
const unable =
  process.platform !== "linux" || process.arch !== "x64"
    ? "needs Linux x64"
    : typeof zstdCompressSync === "function"
      ? ""
      : "needs zstdCompressSync, Node 22.15";

describe(`the GStreamer plugins of a version that no release has published${unable && ` (${unable})`}`, () => {
  it.skipIf(unable)(
    "come from Ubuntu's archive, verified, and do not replace the system's libraries",
    async () => {
      const root = await temp("threenative-gstreamer-ubuntu-");
      const lib = path.join(root, "tree/usr/lib/x86_64-linux-gnu");
      await mkdir(path.join(lib, "gstreamer-1.0"), { recursive: true });
      await mkdir(path.join(root, "text/usr/share/common-licenses"), { recursive: true });
      await writeFile(path.join(root, "text/usr/share/common-licenses/LGPL-2.1"), "the licence");
      await writeFile(path.join(root, "a.c"), "int carried(void) { return 1; }");
      await writeFile(
        path.join(root, "b.c"),
        "int carried(void); int plugin(void) { return carried(); }",
      );
      execFileSync("cc", [
        "-shared",
        "-fPIC",
        "-Wl,-soname,libmpg123.so.0",
        "-o",
        path.join(lib, "libmpg123.so.0"),
        path.join(root, "a.c"),
      ]);
      execFileSync("cc", [
        "-shared",
        "-fPIC",
        "-o",
        path.join(root, "plugin.so"),
        path.join(root, "b.c"),
        path.join(lib, "libmpg123.so.0"),
      ]);
      for (const name of GSTREAMER_PLUGINS)
        await copyFile(
          path.join(root, "plugin.so"),
          path.join(lib, `gstreamer-1.0/libgst${name}.so`),
        );

      const member = (name: string, contents: Buffer) =>
        Buffer.concat([
          Buffer.from(`${name.padEnd(48)}${String(contents.length).padEnd(10)}\`\n`),
          contents,
          Buffer.alloc(contents.length % 2),
        ]);
      const served = Object.fromEntries(
        ["tree", "text"].map((name) => {
          const tar = zstdCompressSync(
            execFileSync("tar", ["-cf", "-", "-C", path.join(root, name), "."]),
          );
          return [
            `${name}.deb`,
            Buffer.concat([
              Buffer.from("!<arch>\n"),
              member("debian-binary", Buffer.from("2.0")),
              member("data.tar.zst", tar),
            ]),
          ];
        }),
      );
      const packages = Object.fromEntries(
        Object.entries(served).map(([file, deb]) => [
          file,
          createHash("sha256").update(deb).digest("hex"),
        ]),
      );
      const request = async (url: string) =>
        new Response(new Uint8Array(served[path.basename(url)] ?? []));

      const out = await downloadGstreamer(path.join(root, "out"), { packages, request });
      expect(await readFile(path.join(out, "NOTICE.txt"), "utf8")).toContain("the licence");
      // Under its own name an older copy cannot replace the library that the system's plugins need.
      const linked = execFileSync("ldd", [path.join(out, "libgstmpg123.so")], {
        encoding: "utf8",
        env: { ...process.env, LD_LIBRARY_PATH: out },
      });
      expect(linked).toContain(`tn_mpg123.so.0 => ${path.join(out, "tn_mpg123.so.0")}`);
      expect(linked).not.toContain("libmpg123");
      expect(existsSync(path.join(out, "libmpg123.so.0"))).toBe(false);

      await expect(
        downloadGstreamer(path.join(root, "bad"), {
          packages: { ...packages, "text.deb": "0".repeat(64) },
          request,
        }),
      ).rejects.toThrow(/TN_GSTREAMER_CHECKSUM_MISMATCH: text\.deb/u);

      // A name that is only the end of a longer string keeps the system's library in use.
      const plugin = path.join(lib, "gstreamer-1.0/libgstmpg123.so");
      await writeFile(
        plugin,
        Buffer.concat([await readFile(plugin), Buffer.from("\0longer-libmpg123.so.0\0")]),
      );
      expect(() =>
        collectGstreamer(path.join(root, "tail"), path.dirname(plugin), path.join(root, "tree")),
      ).toThrow(/TN_GSTREAMER_RENAME_FAILED: libgstmpg123\.so still names libmpg123\.so\.0/u);
    },
  );
});
