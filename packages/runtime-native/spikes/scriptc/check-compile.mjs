#!/usr/bin/env node
// PRD-985 T7: compile one starter kit and Midway with Scriptw so the next core or
// game break fails locally the day it lands. Needs the same inputs as run.mjs:
// SCRIPTW_SRC, TN_ENGINE_LIBS (and TN_RENDER_LIBS when the CMake build is not at
// packages/runtime-native/build/tn-engine-only). Points MIDWAY_GAME at the game
// entry; the default is the sandbox sibling of the primary checkout.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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
for (const target of targets)
  if (!existsSync(target.game)) throw new Error(`TN_SCRIPTW_GATE: missing ${target.name} at ${target.game}`);

const runner = join(here, "run.mjs");
let failed = false;
for (const target of targets) {
  const out = mkdtempSync(join(tmpdir(), "tn-scriptw-gate-"));
  try {
    const result = spawnSync(
      process.execPath,
      [runner, "--player", target.game, "--canvas", "--compile-only"],
      { encoding: "utf8", env: { ...process.env, SPIKE_OUT: out } },
    );
    if (result.status === 0) {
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
  if (result.status !== 0 || !/frame \d+ pixels /u.test(output) || output.includes("TN_ERROR_UNSUPPORTED")) {
    failed = true;
    console.log("FAIL api-surface smoke");
    console.log(output.slice(-2000));
  } else {
    console.log("ok   api-surface smoke");
  }
} finally {
  rmSync(smokeOut, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
