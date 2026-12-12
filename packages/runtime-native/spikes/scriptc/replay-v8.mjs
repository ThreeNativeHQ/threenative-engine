import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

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

export async function replayV8({
  project,
  out,
  plan,
  player,
  env = {},
  packages = resolve(import.meta.dirname, "../../.."),
}) {
  const root = resolve(out);
  const cwd = join(root, "control");
  const artifacts = join(root, "artifacts");
  if (existsSync(cwd) || existsSync(artifacts))
    throw new Error(`TN_REPLAY_V8_EXPECT_EMPTY ${root}`);
  mkdirSync(root, { recursive: true });
  const { width, height } = plan.scenario.viewport;
  const launch = {
    ...process.env,
    ...env,
    THREENATIVE_ENGINE_PLAYER: resolve(player),
    TN_PLAYER_WIDTH: String(width),
    TN_PLAYER_HEIGHT: String(height),
    TN_PLAYER_FULLSCREEN: "0",
    TN_XVFB_SCREEN: `${width}x${height}x24`,
  };
  launch.TN_PLAYTEST_CLOCK = undefined;
  const sha256 = digest(launch.THREENATIVE_ENGINE_PLAYER);
  const launcher = install(resolve(project), cwd, packages, launch);
  if (digest(join(dirname(launcher), "tn-native-engine-player-v8")) !== sha256)
    throw new Error("TN_REPLAY_V8_BINARY");
  const scenario = read(plan.scenario.sourcePath);
  // The desktop mailbox advances on startup polls. Counted comparison starts
  // at the frozen clock's settle instead of spending a variable number of ticks.
  scenario.clock = undefined;
  scenario.awaitStartup = false;
  scenario.target = "desktop";
  const path = join(cwd, "playtests", "native-counted.playtest.json");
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
  if (typeof report.pass !== "boolean" || (result.status !== 0 && report.pass))
    throw new Error(`TN_REPLAY_V8_EXIT ${result.status}`);
  const consoleLines = read(join(artifacts, "console.json"));
  if (
    !consoleLines.some((line) => line.text?.includes(`runtime v8, ${width}x${height}, mailbox on`))
  )
    throw new Error("TN_REPLAY_V8_VIEWPORT");
  const { observations } = read(join(artifacts, "device-response-observations.json"));
  const checkpoints = v8Checkpoints(plan, observations);
  return { launcher, artifacts, report, checkpoints, sha256, passes:consoleLines.map(row=>row.text).filter(s=>s?.startsWith("TN_GPU_PASSES:")) };
}

// DeviceRunner samples once per warmup draw, then samples the complete scene
// before input and after every step. Key-up can add unsampled ticks.
export function v8Checkpoints(plan, observations) {
  const samples = observations
    .filter((row) => row.method === "sample")
    .map((row) => JSON.parse(row.body).result);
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
  return plan.checkpoints.map(({ frame, tick: elapsed }) => {
    const tick = elapsed === 0 ? start : origin + elapsed;
    const sample = elapsed === 0 ? before : measured.find((row) => row.clock.tick === tick);
    const state = sample?.resources?.state;
    if (!state || !sample.scene || !Array.isArray(sample.entities))
      throw new Error(`TN_REPLAY_V8_MISSING ${tick}`);
    return { frame, tick, state, scene: sample.scene, entities: sample.entities };
  });
}
