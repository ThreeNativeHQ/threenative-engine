#!/usr/bin/env node
// Desktop package for a game with `engine: "threenative"`: the V8 engine player, the game bundled on the
// engine's own three, its cooked assets and its built UI, in one directory with a launcher. The
// player reads `native/assets.tnpk` and `ui/index.html` beside the bundle, so the layout is the contract.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { readFileSync, readdirSync, chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { carriedWebkit } from "./carry-wpe.mjs";
import { bundleNativeEngine, cookNativeEngineAssets } from "./bundle-native-engine.mjs";

// A Windows build has to contain a runnable image: the same bytes under the `.exe` name the
// operating system will spawn, and the path the playtest launcher resolver looks for there.
const PLAYER = process.platform === "win32" ? "tn-native-engine-player-v8.exe" : "tn-native-engine-player-v8";

/**
 * The launcher: the window opens with the game's title and size, the player takes the game's CPU priority
 * (`display.priority`, PRD-859), the player opens fullscreen unless the game sets `display.fullscreen: false`,
 * and every argument reaches the player (`--windowed` and `--fullscreen` included).
 */
export function launcher(width, height, title, priority = "game", fullscreen = true) {
  if (priority !== "game" && priority !== "normal") throw new Error(`TN_ENGINE_PACKAGE_ARGS: --priority must be game or normal, got ${priority}`);
  return [
    "#!/bin/sh",
    'DIR=$(cd "$(dirname "$0")" && pwd)',
    ...(title ? [`TN_PLAYER_TITLE=\${TN_PLAYER_TITLE:-'${title.replaceAll("'", "'\\''")}'}`, "export TN_PLAYER_TITLE"] : []),
    `: "\${TN_PLAYER_WIDTH:=${width}}"`,
    `: "\${TN_PLAYER_HEIGHT:=${height}}"`,
    `: "\${TN_PLAYER_PRIORITY:=${priority}}"`,
    `: "\${TN_PLAYER_FULLSCREEN:=${fullscreen ? 1 : 0}}"`,
    "export TN_PLAYER_WIDTH TN_PLAYER_HEIGHT TN_PLAYER_PRIORITY TN_PLAYER_FULLSCREEN",
    `exec "$DIR/${PLAYER}" "$DIR/game.js" "$@"`,
    "",
  ].join("\n");
}

/**
 * `launch.cfg`, beside `game.js`: the game's window and priority as `KEY=value` lines the player reads
 * itself at start (v8_main.cpp), so every way of starting the game applies them: the launchers here,
 * the store launcher, which runs the player directly, and a double-click on the player. A value
 * already in the environment or a `--fullscreen`/`--windowed` argument wins over the file.
 */
export function launchConfig({ width = 1280, height = 720, title, priority = "game", fullscreen = true, maximized = false, resizable = true, gpu = "discrete" } = {}) {
  if (priority !== "game" && priority !== "normal") throw new Error(`TN_ENGINE_PACKAGE_ARGS: --priority must be game or normal, got ${priority}`);
  if (gpu !== "discrete" && gpu !== "integrated") throw new Error(`TN_ENGINE_PACKAGE_ARGS: --gpu must be discrete or integrated, got ${gpu}`);
  return [
    `TN_PLAYER_WIDTH=${width}`,
    `TN_PLAYER_HEIGHT=${height}`,
    // One line per key: a line break in the title would start a second key.
    ...(title ? [`TN_PLAYER_TITLE=${title.replace(/[\r\n]+/gu, " ")}`] : []),
    `TN_PLAYER_PRIORITY=${priority}`,
    `TN_PLAYER_FULLSCREEN=${fullscreen ? 1 : 0}`,
    `TN_PLAYER_MAXIMIZED=${maximized ? 1 : 0}`,
    `TN_PLAYER_RESIZABLE=${resizable ? 1 : 0}`,
    // PRD-986: the adapter the player asks for (`display.gpu`).
    `TN_PLAYER_GPU=${gpu}`,
    "",
  ].join("\n");
}

/**
 * Writes `output` as a directory: `<name>` (launcher), the player, `game.js`, `native/assets.tnpk`
 * and, for a web UI, `ui/`. `bundle` and `cook` are the engine bundler's, injectable for the unit test.
 */
/** A path with every symlink resolved, including the ones above a file that does not exist yet. */
function resolvedPath(target) {
  const absolute = resolve(target);
  const rest = [];
  let current = absolute;
  for (;;) {
    try {
      return join(realpathSync(current), ...rest.reverse());
    } catch {
      const parent = dirname(current);
      if (parent === current) return absolute;
      rest.push(basename(current));
      current = parent;
    }
  }
}

/** Whether two paths name the same file, through symlinks and through a file not yet written. */
function samePath(left, right) {
  return resolvedPath(left) === resolvedPath(right);
}

const MEDIA_FILE = /\.(?:aac|flac|m4a|m4s|mov|mp3|mp4|oga|ogg|ogv|opus|wav|webm)$/iu;

/**
 * The directory of GStreamer plugins a Linux package carries, so that a page's video and audio play on
 * a system without them: `THREENATIVE_GSTREAMER_PLUGINS`, an engine checkout's `build/gstreamer-1.0`
 * (`collect-gstreamer.mjs`), the release asset, checksum-verified like the player, or, for a version
 * that no release has published, the same files from Ubuntu's archive.
 */
async function releasedPlugins() {
  const local = process.env.THREENATIVE_GSTREAMER_PLUGINS
    || fileURLToPath(new URL("../build/gstreamer-1.0", import.meta.url));
  if (existsSync(local)) return local;
  const { ensureNativeBinary } = await import("./install-prebuilt.mjs");
  const staging = mkdtempSync(join(tmpdir(), "tn-gstreamer-"));
  let archive;
  try {
    archive = await ensureNativeBinary({ gstreamer: true });
  } catch (unpublished) {
    // ponytail: 4 MB for each build of an unpublished version, a cache if that matters.
    console.warn(`The release has no media plugins for this version, so Ubuntu's files are taken: ${unpublished.message}`);
    const { downloadGstreamer } = await import("./collect-gstreamer.mjs");
    return downloadGstreamer(staging).catch((error) => { throw new Error(`${unpublished.message}; ${error.message}`); });
  }
  execFileSync("tar", ["-xzf", archive, "-C", staging]);
  return join(staging, "gstreamer-1.0");
}

export async function packageEngineDesktop(
  { project, entry, player, ui, output, buildReceipt, width = 1280, height = 720, title, priority = "game", fullscreen = true, maximized = false, resizable = true, gpu = "discrete", gameName, engine },
  { bundle = bundleNativeEngine, cook = cookNativeEngineAssets, plugins = releasedPlugins, webkit = carriedWebkit, platform = process.platform } = {},
) {
  // An older CLI passes the canonical cache path without ever downloading it: this packager can
  // fill that cache itself, through the same locked entry point a build uses, instead of sending
  // the reader to a recipe for a binary the release publishes.
  // Only the package's own cache path: an explicit `--player` elsewhere is the caller's file, and
  // downloading a player into a different directory would still leave packaging to fail.
  const canonicalPlayer = join(
    fileURLToPath(new URL('../prebuilt/', import.meta.url)),
    `${process.platform}-${process.arch}`,
    PLAYER,
  );
  // A snapshot this packager took, and where it lives: removed in `finally` however packaging ends,
  // because a cross-filesystem hard link fell back to a full 118 MiB copy.
  let snapshot;
  try {
  // A canonical cache path is always passed through the verifier: a file that exists is not a file
  // that verifies, and an install killed before writing its receipt leaves exactly that. Compared
  // through symlinks, because pnpm hands the CLI a linked `node_modules/@threenative/...` path.
  if (player && !process.env.THREENATIVE_ENGINE_PLAYER &&
      samePath(player, canonicalPlayer)) {
    // `new URL` needs no import of its own and resolves beside this file however it is symlinked.
    const installer = new URL('./install-prebuilt.mjs', import.meta.url);
    if (existsSync(installer)) {
      const { ensureNativeBinary } = await import(installer.href);
      if (typeof ensureNativeBinary === 'function') {
        // Verified and snapshotted under the lock, into a directory the packager can write even
        // when the install itself is read-only.
        player = await ensureNativeBinary({
          enginePlayer: true,
          stageDir: tmpdir(),
          stagePrivate: true,
        });
        // The snapshot is this packager's own copy: it is removed however packaging ends.
        snapshot = player;
      }
    }
  }
  if (!player || !existsSync(player)) {
    throw new Error(
      `TN_ENGINE_PLAYER_MISSING: engine "threenative" on desktop needs the engine player (${PLAYER}) at ${player ?? "(not set)"}. The first \`threenative build --target desktop\` downloads it (about 118 MiB, checksum-verified) unless THREENATIVE_ENGINE_PLAYER names a local file; build one from an engine checkout: run \`node scripts/download-deps.mjs\` and \`node scripts/build-native-physics.mjs --desktop\` first (every desktop preset enables native physics), and for a Linux or Windows web HUD \`node scripts/build-native-ui-overlay.mjs\` (CMake needs that library before it accepts the flag), then \`cmake --preset <platform> -B build/tn-engine-ui -DTN_ENGINE_ONLY=ON -DTN_ENGINE_PLAYER=ON -DTN_ENGINE_PLAYER_UI_OVERLAY=ON\`; on macOS or with a \"native\" HUD use the same command without the overlay flag (a web HUD on macOS needs engine: \"threejs\"), then \`cmake --build build/tn-engine-ui --target tn-native-engine-player-v8\` (the legacy host's \`native:build\` does not produce it), or set engine: "threejs" in threenative.config.ts to package with the legacy host.`,
    );
  }
  // Before the build, so that a failed download costs nothing.
  let carried;
  if (ui && platform === "linux" && process.env.THREENATIVE_WPE_WEBKIT !== "none") {
    try {
      carried = await webkit();
    } catch (error) {
      throw new Error(`TN_WPE_MISSING: the package needs WPE WebKit for its web HUD: ${error.message}. Build again online, set THREENATIVE_WPE_WEBKIT to a directory that holds it, or to "none" for a package without it: its HUD then costs each frame more, and does not show on a system without WebKitGTK 4.1.`, { cause: error });
    }
    if (!carried) console.warn(`TN_WPE_MISSING: no WPE WebKit is built for Linux ${process.arch}, so the web HUD of this package needs the player's system to have WebKitGTK 4.1.`);
  }
  rmSync(output, { force: true, recursive: true });
  mkdirSync(output, { recursive: true });
  const outfile = join(output, "game.js");
  const bundled = await bundle({ entry, outfile, project, gameName, engine, production: true });
  // The player that ships decides: one built before the ACL decoder refuses a packed clip, and its characters
  // would not load. The binary holds the extension's name, and a build without the library also holds its refusal.
  const binary = readFileSync(player);
  const acl = binary.includes("TN_animation_acl") && !binary.includes("no ACL decoder in this build");
  await cook({ project, outfile, acl });
  copyFileSync(player, join(output, PLAYER));
  chmodSync(join(output, PLAYER), 0o755);
  if (ui) {
    if (!existsSync(join(ui, "index.html")))
      throw new Error(`TN_UI_BUNDLE_MISSING: ${ui} has no index.html, which is the page the overlay loads.`);
    cpSync(ui, join(output, "ui"), { recursive: true });
    if (carried) cpSync(carried, join(output, "wpe"), { recursive: true, dereference: true });
    // WebKit plays a page's media with GStreamer, and not every Linux system has the plugins.
    if (platform === "linux" && readdirSync(ui, { recursive: true }).some((file) => MEDIA_FILE.test(String(file)))) {
      try {
        cpSync(await plugins(), join(output, "gstreamer-1.0"), { recursive: true, dereference: true });
      } catch (error) {
        console.warn(
          `TN_GSTREAMER_PLUGINS_MISSING: the package carries no GStreamer plugins, so its video and audio play only where the player's system has them. Set THREENATIVE_GSTREAMER_PLUGINS to a directory from collect-gstreamer.mjs. (${error instanceof Error ? error.message : error})`,
        );
      }
    }
  }
  // Windows cannot run the POSIX launcher, and the raw player exits without its bundle: a `.cmd`
  // beside the player is what a person double-clicking the folder can actually start.
  const windows = process.platform === "win32";
  const start = windows ? join(output, `${basename(output)}.cmd`) : join(output, basename(output));
  // The player reads the settings from `launch.cfg` itself, so the batch file only starts it: cmd
  // would mangle a title with `%` or `^`, and a `set` here would override the person's own variable.
  const settings = launchConfig({ width, height, title, priority, fullscreen, maximized, resizable, gpu });
  const startContents = windows
    ? ["@echo off", `"%~dp0${PLAYER}" "%~dp0game.js" %*`, ""].join("\r\n")
    : launcher(width, height, title, priority, fullscreen);
  // Write the launcher exclusively: on a case-insensitive filesystem a name that differs only in
  // case is the packaged player, and opening it for writing would destroy the binary. Existence is
  // the question the filesystem answers, not a string comparison.
  try {
    writeFileSync(start, startContents, { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new Error(
        `TN_ENGINE_LAUNCHER_COLLIDES: the launcher path ${start} is already taken by the packaged player (${PLAYER}). Rename the game or its desktop output directory.`,
      );
    throw error;
  }
  writeFileSync(join(output, "launch.cfg"), settings, { encoding: "utf8", flag: "wx" });
  chmodSync(start, 0o755);
  if (buildReceipt) {
    const receipt = JSON.parse(readFileSync(buildReceipt, "utf8"));
    if (receipt.buildProtocol !== "midway-clean-build-v1" || !/^[a-f0-9]{40}$/.test(bundled?.engineCommit)
      || receipt.engineCommit !== bundled.engineCommit
      || receipt.playerSha256 !== createHash("sha256").update(readFileSync(join(output, PLAYER))).digest("hex"))
      throw new Error("TN_ENGINE_PROVENANCE_INVALID: rebuild packages/player from a clean matching engine checkout");
    const artifacts = {};
    const visit = (dir, prefix = "") => {
      for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
        const relative = prefix + item.name;
        if (item.isDirectory()) visit(join(dir, item.name), `${relative}/`);
        else if (item.isFile()) artifacts[relative] = createHash("sha256").update(readFileSync(join(dir, item.name))).digest("hex");
        else throw new Error(`TN_ENGINE_PROVENANCE_SYMLINK: ${relative}`);
      }
    };
    visit(output);
    const directorySha256 = createHash("sha256").update(Object.entries(artifacts).map(([file, digest]) => `${file} ${digest}`).join("\n")).digest("hex");
    writeFileSync(join(output, "midway-provenance.json"), JSON.stringify({ buildProtocol: receipt.buildProtocol, engineCommit: bundled.engineCommit, artifacts, directorySha256 }));
  }
  console.log(`ThreeNative desktop artifact: ${output}`);
  return output;
  } finally {
    if (snapshot !== undefined) rmSync(snapshot, { force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const flags = new Map();
  for (let i = 0; i < args.length; i += 2) {
    if (!["--project", "--entry", "--player", "--ui", "--output", "--build-receipt", "--width", "--height", "--title", "--priority", "--gpu", "--fullscreen", "--maximized", "--resizable", "--game-name", "--engine-name"].includes(args[i]) || !args[i + 1] || flags.has(args[i]))
      throw new Error(`TN_ENGINE_PACKAGE_ARGS: invalid or repeated option ${args[i]}`);
    flags.set(args[i], args[i + 1]);
  }
  try {
    await packageEngineDesktop({
      project: flags.get("--project"),
      entry: flags.get("--entry"),
      player: flags.get("--player"),
      ui: flags.get("--ui"),
      output: flags.get("--output"),
      buildReceipt: flags.get("--build-receipt"),
      width: flags.has("--width") ? Number(flags.get("--width")) : undefined,
      height: flags.has("--height") ? Number(flags.get("--height")) : undefined,
      title: flags.get("--title"),
      gameName: flags.get("--game-name"),
      engine: flags.get("--engine-name"),
      priority: flags.get("--priority"),
      gpu: flags.get("--gpu"),
      fullscreen: flags.has("--fullscreen") ? flags.get("--fullscreen") !== "false" : undefined,
      maximized: flags.has("--maximized") ? flags.get("--maximized") === "true" : undefined,
      resizable: flags.has("--resizable") ? flags.get("--resizable") !== "false" : undefined,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
