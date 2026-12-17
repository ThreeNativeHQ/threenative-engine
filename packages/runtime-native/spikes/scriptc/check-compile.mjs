#!/usr/bin/env node
// PRD-985 T7: compile one starter kit and Midway with Scriptw so the next core or
// game break fails locally the day it lands. Needs the same inputs as run.mjs:
// SCRIPTW_SRC, TN_ENGINE_LIBS (and TN_RENDER_LIBS when the CMake build is not at
// packages/runtime-native/build/tn-engine-only). Points MIDWAY_GAME at the game
// entry; the default is the sandbox sibling of the primary checkout.
//
// PRD-1003 `--census` (pnpm scriptw:census): the full census of every kit template, Midway and each
// game in SCRIPTW_CENSUS_GAMES (paths to src/game.ts, ":"-separated). Every static stage plus a run
// of the packaged player (`--census-frames N`, default 1800; needs a display: CI uses xvfb-run).
// Any hole in any game fails the gate, and each game prints its whole table.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runHoles } from "./census.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const need = (name) => {
  if (!process.env[name]) throw new Error(`TN_SCRIPTW_GATE: ${name} is not set`);
  return resolve(process.env[name]);
};
need("SCRIPTW_SRC");
need("TN_ENGINE_LIBS");

const primary = dirname(
  execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8",
  }).trim(),
);
const targets = [
  {
    name: "platformer kit",
    game: join(repo, "packages/create-threenative/templates/platformer/src/game.ts"),
  },
  {
    name: "Midway",
    game: process.env.MIDWAY_GAME
      ? resolve(process.env.MIDWAY_GAME)
      : join(primary, "../threenative-sandbox/midway-open-pacific/src/game.ts"),
  },
];
const censusRun = process.argv.includes("--census");
const framesFlagAt = process.argv.indexOf("--census-frames");
const censusFrames = framesFlagAt >= 0 ? process.argv[framesFlagAt + 1] : undefined;
if (framesFlagAt >= 0 && (!censusFrames || !/^\d+$/u.test(censusFrames))) {
  throw new Error(`TN_SCRIPTW_GATE: --census-frames expects a non-negative integer, got ${JSON.stringify(censusFrames)}`);
}
if (censusRun) {
  const kits = join(repo, "packages/create-threenative/templates");
  // A template builds only once scaffolded (tokens, icon), so each kit is censused as a user gets
  // it: `create-threenative <dir> --template <kit> --no-install`, from this checkout's dist.
  const cli = join(repo, "packages/create-threenative/dist/index.js");
  const scaffolds = mkdtempSync(join(tmpdir(), "tn-scriptw-kits-"));
  process.on("exit", () => rmSync(scaffolds, { recursive: true, force: true }));
  for (const kit of readdirSync(kits).sort()) {
    if (!existsSync(join(kits, kit, "src/game.ts"))) continue;
    const dir = join(scaffolds, kit);
    execFileSync(process.execPath, [cli, dir, "--template", kit, "--no-install"], { stdio: "ignore" });
    targets.push({ name: `${kit} kit`, game: join(dir, "src/game.ts") });
  }
  // The scaffolded platformer replaces the raw template the compile gate reads.
  targets.shift();
  for (const game of (process.env.SCRIPTW_CENSUS_GAMES ?? "").split(":").filter(Boolean))
    targets.push({ name: game, game: resolve(game) });
}
for (const target of targets)
  if (!existsSync(target.game)) throw new Error(`TN_SCRIPTW_GATE: missing ${target.name} at ${target.game}`);

const runner = join(here, "run.mjs");
let failed = false;
for (const target of targets) {
  const out = mkdtempSync(join(tmpdir(), "tn-scriptw-gate-"));
  try {
    const result = spawnSync(
      process.execPath,
      [runner, "--player", target.game, "--canvas", ...(censusRun ? ["--census", ...(framesFlagAt >= 0 ? ["--census-frames", censusFrames] : [])] : ["--compile-only"])],
      { encoding: "utf8", env: { ...process.env, SPIKE_OUT: out }, maxBuffer: 1 << 30 },
    );
    if (censusRun) {
      const table = /TN_SCRIPTW_CENSUS \d+ hole[\s\S]*/u.exec(result.stdout ?? "")?.[0];
      const clean = result.status === 0 && table?.startsWith("TN_SCRIPTW_CENSUS 0 ");
      if (!clean) failed = true;
      console.log(`${clean ? "ok  " : "FAIL"} ${target.name}`);
      // A build that dies before the table is itself a hole: print its tail so the gate names it.
      if (!clean) console.log(table ?? `${result.stdout ?? ""}${result.stderr ?? ""}`.slice(-2000));
    } else if (result.status === 0) {
      console.log(`ok   ${target.name}`);
    } else {
      failed = true;
      const diagnostics = `${result.stdout ?? ""}${result.stderr ?? ""}`
        .split("\n")
        .filter((line) => /^\s*(?:Error: )?(?:SC\d+|TN_SCRIPTW)/u.test(line));
      console.log(`FAIL ${target.name}`);
      if (diagnostics.length > 0) console.log(diagnostics.join("\n"));
      else console.log((result.stderr ?? result.stdout ?? "").slice(-2000));
    }
    } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const smokeGame = join(here, "api-surface-smoke.ts");
if (!existsSync(smokeGame)) throw new Error(`TN_SCRIPTW_GATE: missing api-surface smoke at ${smokeGame}`);
const smokeOut = mkdtempSync(join(tmpdir(), "tn-scriptw-smoke-"));
try {
  const { TN_SCRIPTW_WINDOW: _ignored, ...restEnv } = process.env;
  const smokeEnv = { ...restEnv, SPIKE_OUT: smokeOut };
  const result = spawnSync(
    process.execPath,
    [runner, "--player", smokeGame, "--canvas", "--frames", "5"],
    { encoding: "utf8", env: smokeEnv },
  );
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  const reached = Math.max(0, ...[...`${result.stdout ?? ""}`.matchAll(/^frame (\d+) /gmu)].map((m) => Number(m[1])));
  const smokeHoles = runHoles(output, {
    status: result.status,
    signal: result.signal,
    error: result.error,
    expected: 5,
    reached,
  });
  if (result.status !== 0 || !/frame \d+ pixels /u.test(output) || smokeHoles.length > 0) {
    failed = true;
    console.log("FAIL api-surface smoke");
    if (smokeHoles.length > 0) console.log(smokeHoles.map((h) => `${h.code}  ${h.detail}`).join("\n"));
    console.log(output.slice(-2000));
  } else {
    console.log("ok   api-surface smoke");
  }
} finally {
  rmSync(smokeOut, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
