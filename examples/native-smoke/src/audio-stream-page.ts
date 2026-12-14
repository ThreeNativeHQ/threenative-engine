import { startWorkerGame } from "@threenative/core/worker";
import { newRunId, startToneProbe } from "./audio-stream-proof.js";

/**
 * The worker half of the PRD-979 proof. A worker has no Web Audio, so its bus runs on this page's
 * context (`worker-audio.ts`) and only the page can listen to the mix: every edge into the
 * destination is also wired into the probe.
 */
const config = new URLSearchParams(location.search);
const run = config.get("run") ?? newRunId();
config.set("run", run);
const origin = config.get("origin") ?? "http://127.0.0.1:5184";
const page = globalThis as Record<string, unknown>;
page.__THREENATIVE_AUDIO_STREAM__ = config.toString();
page.__THREENATIVE_AUDIO_STREAM_PAGE_PROBE__ = true;

const connect = AudioNode.prototype.connect as (...args: unknown[]) => unknown;
const taps = new WeakMap<BaseAudioContext, GainNode>();
AudioNode.prototype.connect = function (this: AudioNode, ...args: unknown[]) {
  const result = connect.apply(this, args);
  const context = this.context;
  if (args[0] === context.destination) {
    let tap = taps.get(context);
    if (tap === undefined) {
      tap = context.createGain();
      taps.set(context, tap);
      startToneProbe(context, tap, origin, run);
    }
    connect.call(this, tap);
  }
  return result;
} as typeof AudioNode.prototype.connect;

const stage = document.getElementById("stage");
if (stage === null) throw new Error("Missing #stage element.");
startWorkerGame(
  new Worker(new URL("./audio-stream-worker.ts", import.meta.url), { type: "module" }),
  stage,
);
