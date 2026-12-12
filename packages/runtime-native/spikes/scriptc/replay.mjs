// PRD-976 desktop transport only. Keep the validated scenario, including its requested
// clock, assertions, tolerances and captures, for evaluation against both players.
import {
  loadPlaytestScenario,
  playtestStepHoldTicks,
  playtestStepWaitTicks,
} from "@threenative/playtest";

export async function loadReplay(project, kit) {
  const name = kit === "minimal" ? "jump" : kit === "starter" ? "movement" : "performance";
  return planReplay(await loadPlaytestScenario(project, `playtests/${name}.playtest.json`));
}

function unsupported(scenario, reason) {
  throw new Error(`TN_REPLAY_UNSUPPORTED ${scenario.sourcePath ?? scenario.name} ${reason}`);
}

function playerWindow(scenario) {
  const { width, height } = scenario.viewport;
  const size = `${width}x${height}`;
  if (!["1920x1080", "1280x720"].includes(size)) unsupported(scenario, `viewport ${size}`);
  const controls = ["setup", "network", "bootFailure", "startTick", "awaitStartup", "reducedMotion", "drawEvery"];
  for (const field of controls) {
    if (scenario[field] !== undefined) unsupported(scenario, field);
  }
  if (scenario.target === "bevy") unsupported(scenario, scenario.target);
  if (scenario.inputDelivery !== "deterministic") unsupported(scenario, "inputDelivery");
  if (!Object.keys(scenario.assert ?? {}).length) unsupported(scenario, "missing assertions");
  if (!scenario.steps.length) unsupported(scenario, "missing steps");
  return size;
}

const supportedStep = new Set([
  "kind", "label", "screenshot", "press", "release", "holdTicks", "waitTicks", "holdFrames", "waitFrames",
]);

function pressKeys(held, scenario, index) {
  const step = scenario.steps[index];
  const extra = Object.keys(step).filter(key => !supportedStep.has(key));
  if (extra.length) unsupported(scenario, `step ${index} ${extra.join(", ")}`);
  const { press, kind } = step;
  if (kind !== "input" && kind !== "wait") unsupported(scenario, `step ${index} ${kind}`);
  if (press === undefined) return;
  // Arrays specify the complete held set. A string adds a single key.
  if (Array.isArray(press)) {
    for (const key of held) if (!press.includes(key)) held.delete(key);
  }
  const keys = typeof press === "string" ? [press] : press;
  for (const key of keys) {
    if (!key || /[,;=\0]|^(Mouse|Gamepad)/.test(key)) unsupported(scenario, `step ${index} key ${key}`);
    held.add(key);
  }
  return keys;
}

// A leading state barrier consumes wall time and neutral ticks, never a scripted key.
// Its actual duration arrives in TN_PLAYER_WAIT_READY when the game publishes the value.
function stateBarrier(scenario) {
  const { waitForResource: wait, timeoutMs } = scenario.steps[0];
  if (wait === undefined) return undefined;
  if (!scenario.warmupFrames || scenario.steps.length < 2 || wait.id !== "state" ||
      !/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(wait.path) || typeof wait.equals !== "string" ||
      !wait.equals || /[:\0]/.test(wait.equals) || !Number.isInteger(timeoutMs) ||
      timeoutMs < 1 || timeoutMs > 300000) {
    unsupported(scenario, "step 0 waitForResource");
  }
  return `${wait.path}:${wait.equals}:${timeoutMs}`;
}

// Linux x86-64 limits each environment entry (including its terminating NUL) to 32 pages.
const maxBytes = 32 * 4096;

// Match playtest/src/runner/deviceRunner.ts. Native replay consumes one input
// snapshot per simulation tick. Warmup presents frames without advancing the clock.
export function planReplay(scenario) {
  const { steps, warmupFrames } = scenario;
  const size = playerWindow(scenario);
  const barrier = stateBarrier(scenario);
  const held = new Set();
  const snapshots = [];
  const checkpoints = [];
  if (warmupFrames) checkpoints.push({ frame: warmupFrames, tick: 0, kind: "warmup" });
  let bytes = "TN_PLAYER_KEYS=".length;
  function advance(count) {
    const keys = [...held].join(",");
    bytes += (Buffer.byteLength(keys) + 1) * count;
    if (bytes > maxBytes) unsupported(scenario, "TN_PLAYER_KEYS exceeds Linux launch limit");
    for (let i = 0; i < count; i++) snapshots.push(keys);
  }
  for (const [index, step] of steps.entries()) {
    if (barrier && index === 0) continue;
    const keys = pressKeys(held, scenario, index);
    const ticks = playtestStepHoldTicks(step, 0) + playtestStepWaitTicks(step);
    const legacyFrames = (step.holdFrames ?? 0) + (step.waitFrames ?? 0);
    advance(Math.max(1, ticks, legacyFrames));
    // Sample the held pose before releasing. Between steps the runner advances
    // one additional tick to make key-up visible to edge-sensitive bindings.
    const tick = snapshots.length;
    checkpoints.push({ frame: warmupFrames + tick, tick, step: index, kind: step.kind, label: step.label });
    if (step.release && keys !== undefined) {
      for (const key of keys) held.delete(key);
      if (index + 1 < steps.length) advance(1);
    }
  }
  const frames = warmupFrames + snapshots.length;
  if (frames > 2147483647) unsupported(scenario, "frame limit");
  const env = {
    TN_SCRIPTW_WINDOW: size,
    // Both diagnostic arms drive counted ticks, even when the source asks for a wall-clock profile.
    TN_PLAYER_CLOCK: "fixed-step",
    TN_PLAYER_SAMPLE_RESOURCES: "1",
    TN_PLAYER_COUNTED_STARTUP: "1",
    ...(barrier ? { TN_PLAYER_WAIT_STATE: barrier } : {}),
    TN_PLAYER_FRAMES: String(frames),
    ...(warmupFrames ? { TN_PLAYER_WARMUP: String(warmupFrames) } : {}),
    TN_PLAYER_KEYS: snapshots.join(";"),
    TN_PLAYER_CHECKPOINTS: checkpoints.map(c => c.frame).join(","),
  };
  if (env.TN_PLAYER_CHECKPOINTS.length + "TN_PLAYER_CHECKPOINTS=".length >= maxBytes) {
    unsupported(scenario, "TN_PLAYER_CHECKPOINTS exceeds Linux launch limit");
  }
  return { scenario, frames, checkpoints, env, wait: barrier ? steps[0] : undefined };
}
