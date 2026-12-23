#!/usr/bin/env node
// PRD-985 T7: compile one starter kit and Midway with Scriptw so the next core or
// game break fails locally the day it lands. Needs the same inputs as run.mjs:
// SCRIPTW_SRC, TN_ENGINE_LIBS (and TN_RENDER_LIBS when the CMake build is not at
// packages/runtime-native/build/tn-engine-only). Points MIDWAY_GAME at the game
// entry; the default is the sandbox sibling of the primary checkout.
//
// PRD-1003 `--census` (pnpm scriptw:census): parallel static census (`--census-frames 0`,
// emitted LLVM IR + HUD + static hole checks) across every kit template, Midway, and
// SCRIPTW_CENSUS_GAMES, followed by a quick live packaged-player smoke run on representative
// targets (`--smoke starter,midway`, `--smoke-frames 5`, default) under scripts/xvfb.sh.
// Use `--static-only` (or `--census-frames 0`) to skip live native builds/Xvfb completely.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { availableParallelism, freemem, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runHoles } from "./census.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../..");
const argv = process.argv.slice(2);
const flagValue = (name) => {
  const eqPrefix = `${name}=`;
  const eqArg = argv.find((arg) => arg.startsWith(eqPrefix));
  if (eqArg !== undefined) return eqArg.slice(eqPrefix.length);
  const at = argv.indexOf(name);
  if (at < 0) return undefined;
  const val = argv[at + 1];
  if (val === undefined || val.startsWith("--"))
    throw new Error(`TN_SCRIPTW_GATE: ${name} requires a value`);
  return val;
};
const parseIntFlag = (name, raw, { min = 0 } = {}) => {
  if (raw === undefined) return undefined;
  if (!/^\d+$/u.test(raw))
    throw new Error(`TN_SCRIPTW_GATE: ${name} expects an integer >= ${min}, got ${JSON.stringify(raw)}`);
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min)
    throw new Error(`TN_SCRIPTW_GATE: ${name} expects an integer >= ${min}, got ${raw}`);
  return n;
};

const censusRun = argv.includes("--census");
const staticOnlyFlag = argv.includes("--static-only");
const censusFramesRaw = flagValue("--census-frames");
const censusFrames = parseIntFlag("--census-frames", censusFramesRaw, { min: 0 });
const smokeFramesRaw = flagValue("--smoke-frames");
const smokeFramesFlag = parseIntFlag("--smoke-frames", smokeFramesRaw, { min: 0 });
const smokeRaw = flagValue("--smoke");
const jobsFlag = parseIntFlag("--jobs", flagValue("--jobs"), { min: 1 });

const staticOnly = censusRun && (staticOnlyFlag || censusFrames === 0);
const liveFrames = smokeFramesFlag ?? (censusFrames !== undefined && censusFrames > 0 ? censusFrames : 5);
const defaultSmoke = censusFrames !== undefined && censusFrames > 0 && smokeRaw === undefined ? "all" : "starter,midway";
const smokeSpec = smokeRaw ?? defaultSmoke;
const memJobs = Math.floor(freemem() / (2 * 1024 ** 3)) || 1;
const jobs = jobsFlag ?? Math.max(1, Math.min(availableParallelism(), memJobs, 6));

const need = (name) => {
  if (!process.env[name]) throw new Error(`TN_SCRIPTW_GATE: ${name} is not set`);
  return resolve(process.env[name]);
};
need("SCRIPTW_SRC");
if (!staticOnly) need("TN_ENGINE_LIBS");

const primary = dirname(
  execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    encoding: "utf8",
  }).trim(),
);
const targets = [
  {
    name: "platformer kit",
    slug: "platformer",
    game: join(repo, "packages/create-threenative/templates/platformer/src/game.ts"),
  },
  {
    name: "Midway",
    slug: "midway",
    game: process.env.MIDWAY_GAME
      ? resolve(process.env.MIDWAY_GAME)
      : join(primary, "../threenative-sandbox/midway-open-pacific/src/game.ts"),
  },
];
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
    targets.push({ name: `${kit} kit`, slug: kit, game: join(dir, "src/game.ts") });
  }
  // The scaffolded platformer replaces the raw template the compile gate reads.
  targets.shift();
  for (const game of (process.env.SCRIPTW_CENSUS_GAMES ?? "").split(":").filter(Boolean)) {
    const abs = resolve(game);
    targets.push({ name: game, slug: basename(dirname(dirname(abs))).toLowerCase(), game: abs });
  }
}
for (const target of targets)
  if (!existsSync(target.game)) throw new Error(`TN_SCRIPTW_GATE: missing ${target.name} at ${target.game}`);

const runner = join(here, "run.mjs");
let failed = false;

function spawnAsync(command, commandArgs, options = {}) {
  const started = Date.now();
  return new Promise((done) => {
    const child = spawn(command, commandArgs, { ...options, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8");
    child.stderr?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      stderr += chunk;
    });
    let error;
    child.on("error", (err) => {
      error = err;
    });
    child.on("close", (status, signal) => {
      done({ status, signal, error, stdout, stderr, durationMs: Date.now() - started });
    });
  });
}

function reportCensusResult(label, target, result) {
  const table = /TN_SCRIPTW_CENSUS \d+ hole[\s\S]*/u.exec(result.stdout ?? "")?.[0];
  const clean = result.status === 0 && table?.startsWith("TN_SCRIPTW_CENSUS 0 ");
  if (!clean) failed = true;
  const secs = (result.durationMs / 1000).toFixed(1);
  console.log(`${label} ${clean ? "ok  " : "FAIL"} ${target.name} (${secs}s)`);
  // The run's notes stay visible on a clean result.
  for (const [note] of `${result.stdout ?? ""}`.matchAll(/^TN_SCRIPTW_CENSUS_CONDITIONAL \S+ player .*$/gmu)) console.log(note);
  // A build that dies before the table is itself a hole: print its tail so the gate names it.
  if (!clean) console.log(table ?? `${result.stdout ?? ""}${result.stderr ?? ""}`.slice(-2000));
}

function selectSmokeTargets(allTargets, spec, frames) {
  const normalized = spec.trim().toLowerCase();
  if (!normalized || normalized === "none" || frames === 0) return [];
  if (normalized === "all") return allTargets;
  const tokens = normalized
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const selected = [];
  const seen = new Set();
  for (const tok of tokens) {
    let matched = false;
    for (const target of allTargets) {
      const lowerName = target.name.toLowerCase();
      if (lowerName === tok || lowerName === `${tok} kit` || target.slug.toLowerCase() === tok) {
        matched = true;
        if (!seen.has(target.game)) {
          seen.add(target.game);
          selected.push(target);
        }
      }
    }
    if (!matched) console.warn(`TN_SCRIPTW_GATE: --smoke token ${JSON.stringify(tok)} matched no census target`);
  }
  return selected;
}

if (censusRun) {
  const staticStarted = Date.now();
  let nextIndex = 0;
  const worker = async () => {
    while (nextIndex < targets.length) {
      const target = targets[nextIndex++];
      const out = mkdtempSync(join(tmpdir(), "tn-scriptw-gate-"));
      try {
        const result = await spawnAsync(
          process.execPath,
          [runner, "--player", target.game, "--canvas", "--census", "--census-frames", "0"],
          { env: { ...process.env, SPIKE_OUT: out } },
        );
        reportCensusResult("static", target, result);
      } finally {
        rmSync(out, { recursive: true, force: true });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, targets.length) }, () => worker()));
  console.log(`TN_SCRIPTW_CENSUS_STATIC ${targets.length} target(s) in ${((Date.now() - staticStarted) / 1000).toFixed(1)}s (jobs=${jobs})`);

  if (!staticOnly) {
    const smokeTargets = selectSmokeTargets(targets, smokeSpec, liveFrames);
    if (smokeTargets.length > 0) {
      const smokeStarted = Date.now();
      for (const target of smokeTargets) {
        const out = mkdtempSync(join(tmpdir(), "tn-scriptw-gate-"));
        const started = Date.now();
        try {
          const result = spawnSync(
            process.execPath,
            [runner, "--player", target.game, "--canvas", "--census", "--census-frames", String(liveFrames)],
            { encoding: "utf8", env: { ...process.env, SPIKE_OUT: out }, maxBuffer: 1 << 30 },
          );
          reportCensusResult("smoke ", target, { ...result, durationMs: Date.now() - started });
        } finally {
          rmSync(out, { recursive: true, force: true });
        }
      }
      console.log(`TN_SCRIPTW_CENSUS_SMOKE ${smokeTargets.length} target(s) x ${liveFrames} frame(s) in ${((Date.now() - smokeStarted) / 1000).toFixed(1)}s`);
    }
  }
} else {
  for (const target of targets) {
    const out = mkdtempSync(join(tmpdir(), "tn-scriptw-gate-"));
    try {
      const result = spawnSync(
        process.execPath,
        [runner, "--player", target.game, "--canvas", "--compile-only"],
        { encoding: "utf8", env: { ...process.env, SPIKE_OUT: out }, maxBuffer: 1 << 30 },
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
}

if (!staticOnly) {
  const smokeGame = join(here, "api-surface-smoke.ts");
  if (!existsSync(smokeGame)) throw new Error(`TN_SCRIPTW_GATE: missing api-surface smoke at ${smokeGame}`);
  const smokeOut = mkdtempSync(join(tmpdir(), "tn-scriptw-smoke-"));
  try {
    const { TN_SCRIPTW_WINDOW: _ignored, ...restEnv } = process.env;
    const smokeEnv = { ...restEnv, SPIKE_OUT: smokeOut, TN_SCRIPTW_DEV_OPT: "1" };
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
}
process.exit(failed ? 1 : 0);
