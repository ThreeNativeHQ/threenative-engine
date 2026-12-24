#!/usr/bin/env node
// The game-logic benchmark: V8 with its JIT, V8 without it (the iOS and console mode) and Scriptw run `logic.ts`, one
// after the other in each round. A round whose arms disagree on the checksum fails the run.
//
//   SCRIPTW_SRC=<checkout> SPIKE_OUT=<dir> node logic-bench.mjs [--runs 5] [--count 1500] [--arms v8,jitless,scriptw] [--json <file>]
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { targetCpu } from "./target-cpu.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ARMS = ["v8", "jitless", "scriptw"];

export function parseLogicRun(stdout, stderr) {
  const checksum = /^checksum (-?\d[\d.e+-]*) agents (\d+)$/mu.exec(stdout);
  const line = /^TN_LOGIC (\{.*\})$/mu.exec(stderr);
  if (!checksum || !line) throw new Error(`TN_LOGIC_OUTPUT ${stdout}\n${stderr}`);
  const report = JSON.parse(line[1]);
  if (!(report.tickP50 > 0) || Object.values(report.systems).some((ms) => !Number.isFinite(ms)))
    throw new Error(`TN_LOGIC_METRICS ${line[1]}`);
  return { checksum: checksum[1], agents: Number(checksum[2]), ...report };
}

/** Fastest round per arm: another process only ever adds time. Throws when two runs disagree on the simulation's state. */
export function summarizeLogic(runs) {
  const states = new Set(runs.map((run) => `${run.checksum}/${run.agents}`));
  if (runs.length === 0 || states.size !== 1)
    throw new Error(`TN_LOGIC_CHECKSUM ${[...states].join(" ")}`);
  const arms = {};
  for (const arm of new Set(runs.map((run) => run.arm))) {
    const own = runs.filter((run) => run.arm === arm);
    arms[arm] = {
      runs: own.length,
      tickP50: Math.min(...own.map((run) => run.tickP50)),
      tickP95: Math.min(...own.map((run) => run.tickP95)),
      systems: Object.fromEntries(
        Object.keys(own[0].systems).map((name) => [
          name,
          Math.min(...own.map((run) => run.systems[name])),
        ]),
      ),
    };
  }
  return { checksum: runs[0].checksum, agents: runs[0].agents, arms };
}

export function logicTable({ arms }) {
  const names = Object.keys(arms);
  const rows = [
    ["tick p50", (arm) => arm.tickP50],
    ["tick p95", (arm) => arm.tickP95],
    ...Object.keys(arms[names[0]].systems).map((system) => [system, (arm) => arm.systems[system]]),
  ];
  const ratio = arms.v8 && arms.scriptw;
  return [
    `| ms | ${names.join(" | ")} |${ratio ? " v8 / scriptw |" : ""}`,
    `| --- |${" ---: |".repeat(names.length + (ratio ? 1 : 0))}`,
    ...rows.map(
      ([label, read]) =>
        `| ${label} | ${names.map((name) => read(arms[name]).toFixed(3)).join(" | ")} |${ratio ? ` ${(read(arms.v8) / read(arms.scriptw)).toFixed(2)}x |` : ""}`,
    ),
  ].join("\n");
}

async function build(out, arms) {
  const staged = join(out, "logic");
  mkdirSync(staged, { recursive: true });
  for (const file of ["logic.ts", "logic-sim.ts"])
    copyFileSync(join(here, file), join(staged, file));
  writeFileSync(
    join(staged, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "esnext",
        moduleResolution: "bundler",
        strict: true,
        target: "es2022",
      },
      include: ["*.ts"],
    }),
  );
  const bundle = join(staged, "logic.mjs");
  const { build: esbuild } = await import("esbuild");
  await esbuild({
    entryPoints: [join(staged, "logic.ts")],
    bundle: true,
    format: "esm",
    outfile: bundle,
    logLevel: "error",
  });
  if (!arms.includes("scriptw")) return { bundle };
  const { compile } = await import(
    pathToFileURL(join(resolve(process.env.SCRIPTW_SRC), "packages/compiler/dist/index.js")).href
  );
  const result = await compile(join(staged, "logic.ts"), {
    outDir: join(staged, "bin"),
    outPath: join(staged, "bin/logic"),
    outputKind: "exe",
    backend: "llvm",
    conditions: ["wasmgc"],
    ...targetCpu(),
    ...JSON.parse(process.env.TN_SCRIPTW_COMPILE ?? "{}"),
  });
  if (!result.ok)
    throw new Error(
      result.diagnostics
        .map((d) => `${d.code}: ${d.message} ${d.loc?.file}@${d.loc?.start}`)
        .join("\n"),
    );
  return { bundle, binary: result.binaryPath };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const rounds = Number(flag("--runs", "5"));
  const count = Number(flag("--count", "1500"));
  const arms = flag("--arms", ARMS.join(",")).split(",");
  if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isSafeInteger(count) || count < 1)
    throw new Error("Invalid --runs or --count");
  if (arms.some((arm) => !ARMS.includes(arm))) throw new Error(`--arms takes ${ARMS.join(",")}`);
  for (const name of ["SPIKE_OUT", ...(arms.includes("scriptw") ? ["SCRIPTW_SRC"] : [])])
    if (!process.env[name]) throw new Error(`${name} is not set`);
  const { bundle, binary } = await build(resolve(process.env.SPIKE_OUT), arms);
  const command = {
    v8: [process.execPath, [bundle]],
    jitless: [process.execPath, ["--jitless", bundle]],
    scriptw: [binary, []],
  };
  const runs = [];
  for (let round = 0; round < rounds; round++)
    for (const arm of round % 2 ? [...arms].reverse() : arms) {
      const [file, argv] = command[arm];
      const r = spawnSync(file, [...argv, String(count)], { encoding: "utf8" });
      if (r.status !== 0) throw new Error(`${arm} exited ${r.status ?? r.signal}\n${r.stderr}`);
      runs.push({ arm, ...parseLogicRun(r.stdout, r.stderr) });
      console.error(`round ${round + 1} ${arm} tick p50 ${runs.at(-1).tickP50} ms`);
    }
  const summary = {
    ...summarizeLogic(runs),
    node: process.version,
    load: readFileSync("/proc/loadavg", "utf8").split(" ")[0],
    cpu: execFileSync("sh", ["-c", "grep -m1 'model name' /proc/cpuinfo | cut -d: -f2"], {
      encoding: "utf8",
    }).trim(),
  };
  console.log(
    `${logicTable(summary)}\n\nCHECKSUM MATCH ${summary.checksum}, ${summary.agents} agents, load ${summary.load}`,
  );
  const file = flag("--json", null);
  if (file) writeFileSync(file, `${JSON.stringify(summary, null, 2)}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
