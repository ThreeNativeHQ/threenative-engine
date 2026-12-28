import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";

import { discoverNativeTestTargets } from "../scripts/verify-native-contracts.mjs";

const root = join(new URL("..", import.meta.url).pathname);
const cmake = readFileSync(join(root, "CMakeLists.txt"), "utf8");
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const runner = readFileSync(join(root, "scripts", "measure-native-coverage.mjs"), "utf8");

const requiredTargets = [
  "threenative-bindings-creation-test",
  "threenative-dom-dispatch-lifetime-test",
  "threenative-frame-op-stream-replay-test",
  "threenative-handle-lifetime-test",
  "threenative-shutdown-lifetime-test",
  "threenative-webgpu-bindings-reentrancy-test",
];

test("configures the sanitizer lane over every required lifetime executable", () => {
  assert.match(cmake, /option\(TN_ENABLE_SANITIZERS/u);
  assert.match(cmake, /-fsanitize=address,undefined/u);
  assert.match(cmake, /-fno-omit-frame-pointer/u);
  assert.match(cmake, /-fno-sanitize=vptr/u);
  assert.doesNotMatch(runner, /detect_leaks=0/u);
  assert.match(runner, /native-lsan-2026-08-28\.supp/u);
  assert.equal(
    packageJson.scripts["native:test:asan"],
    "node scripts/measure-native-coverage.mjs --sanitizers",
  );
  for (const target of requiredTargets) {
    assert.match(cmake, new RegExp(`tn_mark_sanitizer_contract_test\\(${target}\\)`, "u"));
  }
});

test("names every native executable outside the sanitizer lane", async () => {
  const { summarizeSanitizerLane } = await import("../scripts/measure-native-coverage.mjs");
  const allTargets = discoverNativeTestTargets(cmake);
  const report = summarizeSanitizerLane({ allTargets, selectedTargets: requiredTargets });

  assert.deepEqual(report.ran, requiredTargets);
  assert.deepEqual([...report.ran, ...report.notRun].sort(), allTargets);
  assert.equal(report.notRun.length, allTargets.length - requiredTargets.length);
  assert.throws(
    () => summarizeSanitizerLane({ allTargets, selectedTargets: requiredTargets.slice(1) }),
    /sanitizer lane omitted required targets/u,
  );
});

test("runs the engine under ASan and then TSan with a bounded job count", async () => {
  const { runEngineSanitizers } = await import("../scripts/measure-native-coverage.mjs");
  assert.equal(
    packageJson.scripts["native:test:engine-sanitizers"],
    "node scripts/measure-native-coverage.mjs --engine-sanitizers",
  );
  const commands = [];
  const lanes = runEngineSanitizers({
    execute: (_command, args) => commands.push(args),
    listTests: () => [{ name: "t", properties: [{ name: "LABELS", value: ["native-engine"] }] }],
  });
  assert.deepEqual(lanes, [
    { lane: "asan", tests: 1 },
    { lane: "tsan", tests: 1 },
  ]);
  const builds = commands.filter((args) => args[0] === "--build");
  assert.equal(builds.length, 2);
  for (const args of builds) assert.match(args[args.indexOf("--parallel") + 1], /^\d+$/u);
  assert.ok(commands[0].includes("-DTN_ENGINE_SANITIZE=ON"));
  assert.ok(commands.some((args) => args.includes("-DTN_ENGINE_TSAN=ON")));
  assert.doesNotMatch(runner, /"--parallel",\s*"--"/u);
});

test("fails closed on zero engine tests and on a bad job count", async () => {
  const { runEngineSanitizers, sanitizerJobs } = await import(
    "../scripts/measure-native-coverage.mjs"
  );
  assert.throws(
    () => runEngineSanitizers({ execute: () => "", listTests: () => [] }),
    /zero native-engine tests/u,
  );
  assert.throws(() => sanitizerJobs("0"), /positive integer/u);
});

test("reads a native behavior test that prints more than Node's 1 MB default", async () => {
  const { runNativeBehavior } = await import("../scripts/run-native-behavior.mjs");
  const script = 'console.log("x".repeat(2 * 1024 * 1024)); console.log("proof: loud");';
  assert.deepEqual(runNativeBehavior(process.execPath, ["loud"], ["-e", script]).proofs, ["loud"]);
});
