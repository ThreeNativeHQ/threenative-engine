import { execFileSync, spawnSync } from "node:child_process";
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { PLAYTEST_PROTOCOL_LIMITS } from "@threenative/playtest";

import { captureFrames,captureV8Steps,checkRegions } from "./replay-captures.mjs";

const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));

// Keep the exact generated game sources and assets. Only the private control
// copy resolves the engine and the CLI from the same checkout as Scriptw.
function install(project, cwd, packages, env) {
  const skip = new Set([
    "node_modules",
    "artifacts",
    ".git",
    ".npmrc",
    "dist",
    "dist-native",
    ".threenative",
  ]);
  cpSync(project, cwd, { recursive: true, filter: (file) => !skip.has(basename(file)) });
  const path = join(cwd, "package.json");
  const manifest = read(path);
  // Stress Lab f2a76a0 pins a retired development dependency to a local
  // tarball. Refuse a game that actually imports it instead of masking a missing module.
  const retired = "@threenative/procedural-animals";
  if (manifest.dependencies?.[retired]?.startsWith("file:")) {
    const src = join(cwd, "src");
    for (const file of readdirSync(src, { recursive: true })) {
      if (/\.[cm]?[jt]sx?$/.test(file) && readFileSync(join(src, file), "utf8").includes(retired))
        throw new Error(`TN_REPLAY_V8_PACKAGE ${retired}`);
    }
    manifest.dependencies = Object.fromEntries(
      Object.entries(manifest.dependencies).filter(([name]) => name !== retired),
    );
  }
  const overrides = manifest.pnpm?.overrides;
  if (overrides)
    manifest.pnpm.overrides = Object.fromEntries(
      Object.entries(overrides).filter(
        ([name, value]) =>
          !value.startsWith("file:") ||
          !(
            name.startsWith("@threenative/") ||
            name === "create-threenative" ||
            name === "threenative-animation-mcp" ||
            name === "threenative-engine-mcp"
          ),
      ),
    );
  for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const deps = manifest[group] ?? {};
    for (const name of Object.keys(deps)) {
      const mcp = name === "threenative-animation-mcp" || name === "threenative-engine-mcp";
      if (!mcp && name !== "create-threenative" && !name.startsWith("@threenative/")) continue;
      const local = join(packages, mcp ? name.slice("threenative-".length) : basename(name));
      if (read(join(local, "package.json")).name !== name)
        throw new Error(`TN_REPLAY_V8_PACKAGE ${name}`);
      deps[name] = `link:${local}`;
    }
  }
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  const options = { cwd, env, stdio: "inherit" };
  execFileSync(
    "pnpm",
    [
      "install",
      "--ignore-workspace",
      "--ignore-scripts",
      "--prefer-offline",
      "--no-frozen-lockfile",
    ],
    options,
  );
  execFileSync("pnpm", ["exec", "threenative", "build", "--target", "desktop"], options);
  const name = manifest.name.replace(/^@[^/]+\//u, "").replace(/[^a-zA-Z0-9._-]/gu, "-");
  return join(cwd, "dist-native", name, name);
}

export function replayLaunchEnv({ env, player, viewport: { width, height } }) {
  return {
    ...process.env,
    ...env,
    THREENATIVE_ENGINE_PLAYER: resolve(player),
    TN_PLAYER_WIDTH: String(width),
    TN_PLAYER_HEIGHT: String(height),
    TN_PLAYER_FULLSCREEN: "0",
    // The Scriptw arm draws on the session's display, so V8 does too: a private Xvfb gave V8 its
    // own cursor and settings (a pointer at the screen centre hovered a tower-defense pad).
    TN_PLAYTEST_HOST_DISPLAY: "1",
    // Both UI hosts answer `prefers-reduced-motion` with no preference. The native CSS host has no
    // desktop source for it; WebKitGTK would otherwise follow the desktop's animation setting.
    TN_UI_REDUCED_MOTION: "0",
  };
}

export async function replayV8({
  project,
  out,
  plan,
  player,
  env = {},
  capture,
  packages = resolve(import.meta.dirname, "../../.."),
}) {
  const root = resolve(out);
  const cwd = join(root, "control");
  if(capture && ![1,2].includes(capture.run)) throw new Error("TN_REPLAY_CAPTURE_RUN");
  const suffix=capture?`-capture-${capture.run}`:"";
  const artifacts = join(root, `artifacts${suffix}`);
  if ((!capture && existsSync(cwd)) || existsSync(artifacts))
    throw new Error(`TN_REPLAY_V8_EXPECT_EMPTY ${root}`);
  mkdirSync(root, { recursive: true });
  const { width, height } = plan.scenario.viewport;
  const launch = replayLaunchEnv({ env, player, viewport: plan.scenario.viewport });
  launch.TN_PLAYTEST_CLOCK = undefined;
  const sha256 = digest(launch.THREENATIVE_ENGINE_PLAYER);
  const launcher = capture ? capture.launcher : install(resolve(project), cwd, packages, launch);
  if (digest(join(dirname(launcher), "tn-native-engine-player-v8")) !== sha256)
    throw new Error("TN_REPLAY_V8_BINARY");
  const scenario = read(plan.scenario.sourcePath);
  // Settle the loading cover at the frozen pose in every run. The default
  // device startup pump spends one simulation tick per readiness poll.
  scenario.clock = undefined;
  scenario.awaitStartup = true;
  launch.TN_PLAYER_COUNTED_STARTUP = "1";
  launch.TN_REPLAY_DRAIN_STORAGE = "1";
  scenario.target = "desktop";
  labelReplaySteps(scenario);
  const visual=scenario.assert?.visual;
  if (visual?.length) {
    delete scenario.assert.visual;
    scenario.artifacts={...scenario.artifacts,screenshots:"after"};
  }
  const requested=capture?captureV8Steps(plan,scenario):undefined;
  const path = join(cwd, "playtests", `native-counted${suffix}.playtest.json`);
  writeFileSync(path, JSON.stringify(scenario), { flag: "wx" });
  const result = spawnSync(
    process.execPath,
    [
      join(packages, "playtest/dist/runner/cli.js"),
      path,
      "--target",
      "desktop",
      "--executable",
      launcher,
      "--artifacts",
      artifacts,
      "--timeout",
      "180000",
    ],
    { cwd, env: launch, encoding: "utf8", timeout: 240000, maxBuffer: 16777216 },
  );
  if (result.error) throw result.error;
  const full = join(artifacts, "report.full.json");
  if (!existsSync(full))
    throw new Error(`TN_REPLAY_V8_REPORT ${(result.stderr + result.stdout).slice(-1000)}`);
  const report = read(full);
  if(visual?.length)await checkRegions(visual,readFileSync(join(artifacts,"after.png")));
  if (typeof report.pass !== "boolean" || (result.status !== 0 && report.pass))
    throw new Error(`TN_REPLAY_V8_EXIT ${result.status}`);
  const consoleLines = read(join(artifacts, "console.json"));
  if (
    !consoleLines.some((line) => line.text?.includes(`runtime v8, ${width}x${height}, mailbox on`))
  )
    throw new Error("TN_REPLAY_V8_VIEWPORT");
  const { observations } = read(join(artifacts, "device-response-observations.json"));
  const checkpoints = v8Checkpoints(plan, observations);
  if(requested){
    const targets=captureFrames(plan,capture.dir,"v8");
    for(const [i,png] of requested.entries())
      copyFileSync(join(artifacts,png),targets[i].path,constants.COPYFILE_EXCL);
  }
  return { launcher, artifacts, report, checkpoints, sha256, passes:consoleLines.map(row=>row.text).filter(s=>s?.startsWith("TN_GPU_PASSES:")) };
}

export function labelReplaySteps(scenario) {
  // The device runner only drains events after labelled steps. Label the
  // private transport copy without changing any authored signal window.
  const labels = new Set(scenario.steps.map((step) => step.label));
  for (const [i, step] of scenario.steps.entries()) {
    if (step.label !== undefined || step.waitForResource) continue;
    if (scenario.assert?.signals?.length)
      throw new Error("TN_REPLAY_V8_EVENTS mixed signal windows");
    let label = `tn-replay-${i}`;
    while (labels.has(label)) label += "-";
    step.label = label;
  }
}

function readSamples(observations) {
  const samples = [];
  const drains = new Map();
  const describe = observations.find((row) => row.method === "describe");
  const capabilities = describe ? JSON.parse(describe.body).result.capabilities : [];
  for (const { method, body } of observations) {
    if (method === "sample") samples.push(JSON.parse(body).result);
    if (method !== "drainEvents") continue;
    const tick = samples.at(-1)?.clock?.tick;
    const events = JSON.parse(body).result;
    // At the protocol limit a truncated drain is indistinguishable from a full one.
    if (!Number.isSafeInteger(tick) || !Array.isArray(events) || drains.has(tick) ||
        events.length >= PLAYTEST_PROTOCOL_LIMITS.maxEventsPerDrain)
      throw new Error(`TN_REPLAY_V8_EVENTS ${tick}`);
    drains.set(tick, events);
  }
  const hasEvents = capabilities.includes("runtime.events") || drains.size > 0;
  return { samples, drains, hasEvents, hasPhysics: capabilities.includes("runtime.physics") };
}

// DeviceRunner samples once per warmup draw, then samples the complete scene
// before input and after every step. Key-up can add unsampled ticks.
export function v8Checkpoints(plan, observations) {
  const { samples, drains, hasEvents, hasPhysics } = readSamples(observations);
  const { warmupFrames } = plan.scenario;
  const before = samples[warmupFrames];
  const start = before?.clock?.tick;
  if (
    !Number.isSafeInteger(start) ||
    start < 0 ||
    samples.some(
      (row, i) =>
        row?.clock?.mode !== "fixed-step" ||
        !Number.isSafeInteger(row.clock.tick) ||
        (i < warmupFrames && row.clock.tick !== start),
    )
  )
    throw new Error("TN_REPLAY_V8_CLOCK");
  const measured = samples.slice(warmupFrames);
  let origin = start;
  const wait = plan.wait?.waitForResource;
  if (wait) {
    const ready = measured.find((row) => row.resources?.[wait.id]?.[wait.path] === wait.equals);
    if (!ready) throw new Error(`TN_REPLAY_V8_WAIT ${wait.path}`);
    origin = ready.clock.tick;
  }
  // The wait is not a scripted checkpoint. Include its events in the first
  // scripted interval, as Scriptw does while polling for the same state.
  const waiting = wait && plan.wait.label !== undefined && hasEvents ? drains.get(origin) : [];
  if (!waiting) throw new Error(`TN_REPLAY_V8_EVENTS wait ${origin}`);
  if (wait && plan.wait.label !== undefined) drains.delete(origin);
  const checkpoints = plan.checkpoints.map(({ frame, tick: elapsed }) => {
    const tick = elapsed === 0 ? start : origin + elapsed;
    const sample = elapsed === 0 ? before : measured.find((row) => row.clock.tick === tick);
    const state = sample?.resources?.state;
    if (!state || !sample.scene || !Array.isArray(sample.entities))
      throw new Error(`TN_REPLAY_V8_MISSING ${tick}`);
    const { physicsSteps } = sample;
    if (hasPhysics &&
        (!Number.isSafeInteger(physicsSteps) || physicsSteps < 0))
      throw new Error(`TN_REPLAY_V8_PHYSICS ${tick}`);
    let events;
    if (hasEvents && elapsed > 0) {
      if (!drains.has(tick)) throw new Error(`TN_REPLAY_V8_EVENTS ${tick}`);
      events = waiting.splice(0).concat(drains.get(tick));
      drains.delete(tick);
    }
    return { frame, tick, state, scene: sample.scene, entities: sample.entities, components:sample.components, physicsSteps, events };
  });
  if (drains.size) throw new Error("TN_REPLAY_V8_EVENTS unexpected drain");
  return checkpoints;
}
