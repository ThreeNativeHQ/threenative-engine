import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { softwareAdapterName } from "@threenative/playtest/runner";

export function coldMarker(arm, { width, height }) {
  if (arm === "scriptw") return `TN_SCRIPTW_PRESENT ${width}x${height}`;
  if (arm === "v8") return "TN_PLAYER_FIRST_PRESENT: runtime v8";
  throw new Error("TN_COLD_ARM");
}

// A resizable V8 window is fitted to the desktop work area (1920x1046 under a panel), so the
// timed V8 runs open a fixed-size window, as the Scriptw player always does.
export const fixedWindow = { TN_PLAYER_RESIZABLE: "0" };

function coldEnvironment(arm, plan, env, size) {
  const setup = {
    ...process.env,
    ...env,
    ...fixedWindow,
    TN_PLAYER_WIDTH: String(plan.scenario.viewport.width),
    TN_PLAYER_HEIGHT: String(plan.scenario.viewport.height),
    TN_PLAYER_FULLSCREEN: "0",
    TN_SCRIPTW_WINDOW: size,
    TN_PLAYER_VSYNC: "0",
    TN_RENDER_THREAD: "0",
    TN_GPU_THREAD: "0",
    TN_PLAYTEST_MAILBOX_ROOT: undefined,
    TN_PLAYTEST_CLOCK: undefined,
    TN_PLAYTEST_ENDPOINT: undefined,
    TN_PLAYER_METRICS: undefined,
    TN_PLAYER_GPU_TIMING: undefined,
    TN_PLAYER_CLOCK: undefined,
    TN_PLAYER_WARMUP: undefined,
    TN_PLAYER_WAIT_STATE: undefined,
    TN_PLAYER_KEYS: undefined,
    TN_PLAYER_CHECKPOINTS: undefined,
    TN_PLAYER_FRAMES: arm === "scriptw" ? "1" : undefined,
  };
  for (const [name, value] of Object.entries(plan.env))
    if (name.startsWith("TN_DEBUG_")) setup[name] = value;
  return setup;
}

// A process-cold launch measures time to the first successful surface present.
// No playtest mailbox, input, artificial settle or replay clock participates.
export async function coldLaunch({ arm, launcher, plan, env = {}, log, timeoutMs = 120000 }) {
  const { width, height } = plan.scenario.viewport;
  const marker = coldMarker(arm, { width, height });
  const size = `${width}x${height}`;
  const setup = coldEnvironment(arm, plan, env, size);
  const binary = resolve(launcher);
  const options = { cwd: dirname(binary), env: setup, stdio: ["ignore", "pipe", "pipe"] };
  const lines = [];
  let ms;
  let forced;
  const start = performance.now();
  const child = spawn(binary, [], options);
  const stop = () => {
    child.kill("SIGTERM");
    forced = setTimeout(() => child.kill("SIGKILL"), 5000);
  };
  const timer = setTimeout(stop, timeoutMs);
  const record = (line) => lines.push(line);
  createInterface({ input: child.stderr }).on("line", record);
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (ms === undefined && line === marker) {
      ms = performance.now() - start;
      clearTimeout(timer);
      if (arm === "v8") stop();
      else forced = setTimeout(stop, 5000);
    }
    record(line);
  });
  let code;
  let signal;
  try {
    [code, signal] = await once(child, "close");
  } finally {
    clearTimeout(timer);
    clearTimeout(forced);
    if (log) writeFileSync(log, `${lines.join("\n")}\n`, { flag: "wx" });
  }
  if (ms === undefined || ms > timeoutMs)
    throw new Error(
      `TN_COLD_MISSING_PRESENT ${arm} ${signal ?? code} ${lines.slice(-2).join(" ").slice(-400)}`,
    );
  if (code !== 0 && !(arm === "v8" && signal === "SIGTERM"))
    throw new Error(`TN_COLD_EXIT ${arm} ${signal ?? code}`);
  const adapter = lines
    .find((line) => line.startsWith("[WebGPU] Adapter: "))
    ?.slice("[WebGPU] Adapter: ".length);
  if (!adapter || softwareAdapterName({ adapter })) throw new Error("TN_COLD_ADAPTER");
  if (arm === "v8" && !lines.some((line) => line.includes(`runtime v8, ${size}, mailbox off`)))
    throw new Error("TN_COLD_VIEWPORT");
  return { ms, pid: child.pid, marker, adapter };
}
