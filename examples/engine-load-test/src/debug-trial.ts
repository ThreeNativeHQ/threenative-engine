import { FrameBudget } from "../../../packages/core/src/frame-budget.js";
import {
  FrameCounters,
  counterDeviceOf,
  createEngineCounterReader,
} from "../../../packages/core/src/profiling/FrameCounters.js";
import {
  countDebug,
  debugRequested,
  startDebugSession,
} from "../../../packages/core/src/profiling/debug-telemetry.js";
import type { ILoadTestHarness } from "./game.js";

// Both owned arms bypass Game. Match its counter lifetime and time through report emission.
export function debugTrial(
  renderer: ILoadTestHarness["renderer"],
  debug: boolean,
  warmup: number,
  mode: string,
) {
  if (debugRequested() !== debug) throw new Error("TN_BENCH_DEBUG: launch flag mismatch");
  const session = debug ? startDebugSession() : undefined;
  const reader = createEngineCounterReader();
  if (debug) reader();
  const budget = new FrameBudget();
  // The native facade doesn't expose its device. Exercise the same transient encoder hooks on both arms.
  const device = {
    queue: {},
    createCommandEncoder() {
      return { finish() {} };
    },
  };
  const counters = debug ? FrameCounters.install(device) : undefined;
  const actual = debug ? FrameCounters.install(counterDeviceOf(renderer)) : undefined;
  const raw = renderer as unknown as {
    info: { engine?: { frameGateSkips?: number }; render: { timestamp?: number } };
    backend?: { getTimestampFrames?: (kind: string) => number[] };
  };
  let skipsAtOpen = 0;
  const cpu: number[] = [];
  const gpu: number[] = [];
  let previous: number | undefined;
  let start = 0;
  let queryAt = performance.now() + 1000;
  let queries = 0;
  return {
    begin() {
      if (cpu.length === 0) skipsAtOpen = raw.info.engine?.frameGateSkips ?? 0;
      start = performance.now();
      budget.beginFrame(start, start);
    },
    end(frame: number) {
      const id = raw.backend?.getTimestampFrames?.("render")?.at(-1);
      const ms = raw.info.render.timestamp;
      if (id !== undefined && id !== previous && ms !== undefined && ms > 0) {
        budget.addGpuMs(ms, id);
        previous = id;
        if (frame >= warmup) gpu.push(ms);
      }
      if (mode === "L2") {
        device.createCommandEncoder().finish();
        if (debug) countDebug(`textureDecode.${frame}DispatchMs`, 0.05, "loading", "asset", "ms");
      }
      if (debug) countDebug("sceneCallbacksCalls", 1, "update", "Scene.update");
      const engine = reader();
      budget.addCounters({
        ...counters?.read(),
        ...actual?.read(),
        ...(engine ? { engine } : {}),
        ...(reader.incomplete() ? { engineIncomplete: true } : {}),
      });
      budget.endFrame(performance.now());
      if (debug && frame >= 299 && start >= queryAt) {
        budget.queryTelemetry({ name: "sceneCallbacksCalls" });
        queries++;
        queryAt = start + 1000;
      }
      if (frame >= warmup) cpu.push(performance.now() - start);
    },
    finish() {
      actual?.uninstall();
      counters?.uninstall();
      reader.dispose();
      session?.dispose();
      console.log(
        `TN_BENCH_DEBUG:${JSON.stringify({ debug, mode, queries, cpu, gpu, gateSkips: (raw.info.engine?.frameGateSkips ?? 0) - skipsAtOpen })}`,
      );
    },
  };
}
