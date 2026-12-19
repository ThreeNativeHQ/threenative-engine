// Scriptw holes reach ThreeNative's engine telemetry (PRD-905 route, tn_engine_events) with backend "scriptw":
// a build that throws (mode "build") and a native player that prints a TN_ fault or an uncaught error (mode "run").
// Same contract as packages/core/src/telemetry.ts: code, scrubbed message, game name, engine version, no path, no
// stack, no person; deduped, at most 50 a process. Off with TN_TELEMETRY=0, DO_NOT_TRACK=1, and under vitest.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ENDPOINT = "https://threenative.com/api/telemetry";
const MARKER = /\bTN_[A-Z0-9_]+/u;
// Engine diagnostics that carry a TN_ marker without being a fault (core's NON_FAULT_MARKERS plus the player's own).
const NOT_FAULTS = /^TN_(FRAME_BUDGET|BRIDGE_CENSUS|STARTUP_OFFSCREEN_BYTES|ASSET_UNUSED|PROGRAM_LATE|NATIVE_MATERIAL_APPROXIMATED|AUDIO_CUE|GPU_PASSES|SCRIPTW_WINDOW_READY|SCRIPTW_PRESENT|PLAYER_STATE|PLAYER_CHECKPOINT|TELEMETRY)\b/u;
const UNCAUGHT = /^(?:Unhandled promise rejection: |Uncaught (?:exception: )?)(.*)$/u;
const engine = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../package.json"), "utf8")).version;
const session = randomBytes(8).toString("hex");
const sent = new Set();
const pending = new Set();
const on = process.env.TN_TELEMETRY !== "0" && !process.env.DO_NOT_TRACK && !process.env.VITEST;

/** Same scrub as core: no URL, email, path or long number leaves the machine. */
export function scrub(text) {
  return text
    .replace(/\b\w+:\/\/\S+/gu, "<url>")
    .replace(/[\w.+-]+@[\w.-]+\.\w+/gu, "<email>")
    .replace(/(?:\/[\w.@+-]+){2,}/gu, "<path>")
    .replace(/\d{5,}/gu, "<n>")
    .slice(0, 200);
}

/** The game's name: the package.json beside its src/, else its folder. */
export function gameName(entry) {
  if (!entry) return "unknown";
  const root = dirname(dirname(entry));
  try {
    return String(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name || basename(root)).slice(0, 64);
  } catch {
    return basename(root).slice(0, 64);
  }
}

/** The event one line of build or player output makes, or none. */
export function holeEvent(line, mode) {
  const uncaught = UNCAUGHT.exec(line.trim());
  if (uncaught)
    return { code: MARKER.exec(uncaught[1])?.[0] ?? (mode === "build" ? "TN_SCRIPTW_BUILD_FAILED" : "TN_SCRIPTW_UNCAUGHT"), message: scrub(uncaught[1]) };
  const code = MARKER.exec(line)?.[0];
  if (!code || NOT_FAULTS.test(code)) return undefined;
  return { code, message: scrub(line.trim()) };
}

export function reportHole(event, { game = "unknown", mode = "run" } = {}) {
  if (!on || sent.size >= 50 || !event) return;
  const key = `${event.code}\n${event.message}`;
  if (sent.has(key)) return;
  sent.add(key);
  const body = JSON.stringify({ backend: "scriptw", code: event.code, engine, game, level: "error", message: event.message, mode, platform: process.platform, session });
  const request = fetch(ENDPOINT, { method: "POST", body, signal: AbortSignal.timeout(3000) }).catch(() => {});
  pending.add(request);
  request.finally(() => pending.delete(request));
}

/** Every fault line in a player's stderr (console.warn and console.error; stdout carries the informational TN_ lines). */
export function reportOutput(text, options) {
  for (const line of text.split("\n")) reportHole(holeEvent(line, "run"), options);
}

/** A build or runner failure: its first TN_ code, else TN_SCRIPTW_BUILD_FAILED. */
export function reportFailure(error, options) {
  const text = String(error?.message ?? error);
  const first = text.split("\n").find((line) => MARKER.test(line)) ?? text.split("\n")[0];
  const code = MARKER.exec(first)?.[0] ?? "TN_SCRIPTW_BUILD_FAILED";
  reportHole({ code, message: scrub(first) }, { mode: "build", ...options });
}

/** Waits for the sends in flight (3 s at most each), so a failing process reports before it exits. */
export const flushHoles = () => Promise.all(pending);
