/**
 * The bridge-read guard (PRD-748): on the web engine every read of a bridged property crosses JS to
 * Wasm, so code that looks free in plain three.js (a light's intensity read in each uniform callback,
 * a scene walk per frame) costs real time here. The back end keeps what it can (the property mirror
 * and the hierarchy cache in `browser-backend.ts`); this meter names what is left.
 *
 * One frame in each window of `WINDOW_FRAMES` safe points, after `WARMUP_FRAMES`, is a census frame:
 * every crossing counts by name, and a get of the same object's same property again in that frame is
 * a redundant read, nothing changed it in between that the game could not have kept. The census frame
 * also takes one stack for each name read redundantly, so the verdict names the caller.
 *
 * **The rule is derived, never a constant an author revisits.** It fires when the redundant reads,
 * at this host's own measured cost per crossing, take more than `REDUNDANT_SHARE` of the frame (and `REDUNDANT_FLOOR_MS`): its
 * median interval or the census frame's own length, the longer, so the guard holds on Xvfb, on a
 * loaded host and across a frame that rebuilds a scene. The line
 * is `TN_BRIDGE_WARNING`, which a playtest fails on (`packages/playtest` perf warnings).
 *
 * What *all* crossings cost is an observation, not a defect: a game that reads 995 distinct
 * properties once each has nothing to batch, so no fix exists and a warning about it is noise every
 * game pays. It rides the census a debug run or a playtest already asked for, and the debug report
 * ranks it (`bridgeCrossingMs`); the always-on line stays on repeated reads.
 */

import { debugRequested } from "./debug-telemetry.js";
import { CONSOLE_MARKER } from "./generated/console-markers.js";

export const BRIDGE_WARNING_MARKER = "TN_BRIDGE_WARNING";
/**
 * Set above zero by the playtest bridge while it samples: its scene walk reads every mesh's material
 * and bounds inside the census frame, and no player run makes those reads.
 */
/**
 * Set to `true` by a playtest that bounds engine counters (`engineCost`): every census then prints
 * `TN_BRIDGE_CENSUS` with its top crossings and their callers, so an over-bound counter names who
 * crossed. The counters themselves ride TN_FRAME_BUDGET.counters.engine.
 */
export const ENGINE_COST_KNOB = "__THREENATIVE_ENGINE_COST__";
export const BRIDGE_CENSUS_MARKER = CONSOLE_MARKER.bridgeCensus;
/**
 * How many crossing classes one census line names. Ten is what a measurement sweep reads: the top five
 * of a scene usually share one caller, and a lever that moves the sixth is invisible at five (PRD-828).
 */
export const CENSUS_TOP = 10;

export const PLAYTEST_OBSERVING_GLOBAL = "__tnPlaytestObserving";

/** Safe points before the first census: loading and the first frames build, so their reads are not steady. */
export const WARMUP_FRAMES = 120;
/** One census frame in each window, so the census costs a frame in this many. */
export const WINDOW_FRAMES = 120;
/** The share of the frame that redundant reads may take; past it the waste is worth a named fix. */
export const REDUNDANT_SHARE = 1 / 50;
/**
 * And the milliseconds they must take, whatever the frame: 3% of a 60 Hz frame. The share alone fired on
 * 0.1 ms of a 5 ms frame. Of 98 lines reported in 30 days, 72 cost under 0.34 ms and 25 cost over 0.5 ms.
 * A repeated `.array` read is exempt: each one sends the whole buffer, which the price of a crossing leaves out.
 */
export const REDUNDANT_FLOOR_MS = 0.5;

interface ICensus {
  dropped: number;
  untrackedReads: number;
  readonly byName: Map<string, number>;
  /** `<object key> <name>` -> gets in this frame. */
  readonly byRead: Map<string, number>;
  readonly redundantByName: Map<string, number>;
  readonly callers: Map<string, string>;
  /** The census prints itself (ENGINE_COST_KNOB), so it names a caller for every crossing, not only re-reads. */
  readonly printed: boolean;
}

export interface IBridgeMeterHost {
  now(): number;
  /** The cost of one crossing on this host, in microseconds; asked once, at the first census. */
  crossingMicros(): number;
  typeName(type: number): string;
  /** The current stack, as `new Error().stack` gives it. */
  stack(): string | undefined;
  report(line: string): void;
}

export interface IBridgeMeter {
  /** True while a census frame counts: the back end records each crossing only then. */
  readonly counting: boolean;
  record(kind: string, self: { readonly key: string; readonly type: number }, name: string): void;
  /** The safe point, once per renderer frame. */
  frame(): void;
}

/**
 * The files a caller search looks through rather than names: the back end's own (`browser-backend.ts`
 * and the modules it was split into, PRD-803) and this meter's two.
 */
const BACK_END_FILE =
  /(?:browser-backend|browser-abi-types|browser-marshal|browser-wasm-runtime|browser-value-views|browser-attribute-sync|debug-telemetry|bridge-meter)\.[jt]s(?:[:?]|$)/u;

/**
 * The first frame of `stack` outside the back end and this meter (the files of its first two frames:
 * the stack call, then `record`), and the two after it: `fn (file:line) < fn (file:line)`. A bundle
 * that puts the game in the back end's file falls back to the fourth frame, the one above the accessor.
 * Every file the back end was split into (PRD-803) belongs here: a crossing it makes for a game's call
 * is attributed to the game, never to the back end.
 */
export function callerOf(stack: string | undefined): string {
  const frames = (stack ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("at "))
    .map((line) => line.slice(3));
  const fileOf = (frame: string) => /\(?([^()\s]+?)(?::\d+){1,2}\)?$/u.exec(frame)?.[1] ?? frame;
  const own = new Set(frames.slice(0, 2).map(fileOf));
  let at = frames.findIndex(
    (frame) => !own.has(fileOf(frame)) && !BACK_END_FILE.test(fileOf(frame)),
  );
  if (at < 0) at = Math.min(3, frames.length - 1);
  const short = (frame: string) =>
    frame.replace(
      /(?:[a-z]+:\/\/[^/]+)?\/(?:[^/()\s]*\/)*([^/()\s]+\/[^/()\s]+?)(?:\?[^:)\s]*)?(:\d+)(?::\d+)?/u,
      "$1$2",
    );
  const caller =
    frames
      .slice(at, at + 3)
      .map(short)
      .join(" < ") || "unknown";
  return new TextEncoder().encode(caller).length <= 512 ? caller : "unknown";
}

/**
 * The busiest crossing classes of one census frame, highest first. The first tie keeps the order the
 * crossings were first seen in, so two runs of the same frame print the same list.
 */
export function topCrossings(
  byName: ReadonlyMap<string, number>,
  callers: ReadonlyMap<string, string>,
  limit: number,
): { name: string; perFrame: number; caller: string }[] {
  return [...byName]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, perFrame]) => ({ name, perFrame, caller: callers.get(name) ?? "unknown" }));
}

export function createBridgeMeter(host: IBridgeMeterHost): IBridgeMeter {
  let frames = 0;
  let last: number | undefined;
  const intervals: number[] = [];
  let census: ICensus | undefined;
  let micros: number | undefined;
  let window = 0;
  const finish = (done: ICensus): void => {
    window += 1;
    const round = (value: number) => Math.round(value * 1000) / 1000;
    // What one crossing costs on this host, asked once. A debug-off frame that repeated no read
    // never pays for the calibration.
    const costMicros = (): number => {
      micros ??= host.crossingMicros();
      if (!Number.isFinite(micros) || micros < 0)
        throw new Error("TN_BRIDGE_WARNING: invalid crossing calibration.");
      return micros;
    };
    const medianFrameMs = (): number => {
      const sorted = [...intervals].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)] as number;
    };
    let redundant = 0;
    for (const count of done.redundantByName.values()) redundant += count;
    if (done.printed) {
      let crossed = done.dropped;
      for (const count of done.byName.values()) crossed += count;
      const top = topCrossings(done.byName, done.callers, CENSUS_TOP);
      // The debug path's own observation: what every crossing of the frame cost, at this host's
      // calibration. It is not a warning — a game with no repeated read has nothing to fix — so it
      // rides the census a debug run or a playtest bound already asks for.
      const frameMs = intervals.length === 0 ? undefined : medianFrameMs();
      const crossingMs = crossed === 0 ? undefined : (crossed * costMicros()) / 1000;
      host.report(
        `${BRIDGE_CENSUS_MARKER}:${JSON.stringify({
          window,
          crossings: crossed,
          ...(done.dropped || done.untrackedReads
            ? { dropped: done.dropped, untrackedReads: done.untrackedReads, incomplete: true }
            : {}),
          ...(frameMs === undefined || crossingMs === undefined
            ? {}
            : {
                crossingUs: round(costMicros()),
                crossingMs: round(crossingMs),
                share: round(crossingMs / frameMs),
              }),
          redundantReads: redundant,
          top,
        })}`,
      );
    }
    if (redundant === 0 || intervals.length === 0) return;
    // The census frame's own length is the last interval. A scene rebuild reads a lot once in a frame
    // of seconds; a steady waster's frame is as long as its median, so the next census names it.
    const frameMs = Math.max(medianFrameMs(), intervals[intervals.length - 1] as number);
    const crossingUs = costMicros();
    const redundantMs = (redundant * crossingUs) / 1000;
    const sendsArrays = [...done.redundantByName.keys()].some((name) => name.endsWith(".array"));
    const floorMs = sendsArrays ? 0 : REDUNDANT_FLOOR_MS;
    if (!(redundantMs > Math.max(frameMs * REDUNDANT_SHARE, floorMs))) return;
    const top = [...done.redundantByName]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        perFrame: done.byName.get(name) ?? count,
        redundant: count,
        caller: done.callers.get(name) ?? "unknown",
      }));
    host.report(
      `${BRIDGE_WARNING_MARKER}:${JSON.stringify({
        window,
        frameMs: round(frameMs),
        crossingUs: round(crossingUs),
        redundantReads: redundant,
        redundantMs: round(redundantMs),
        share: round(redundantMs / frameMs),
        top,
        fix: `${top[0]?.name ?? "a property"} is read again in one frame from ${top[0]?.caller ?? "unknown"}: read it once per frame into a local and pass that, or move the check out of the per-frame callback.`,
      })}`,
    );
  };
  return {
    get counting() {
      return census !== undefined;
    },
    record(kind, self, name) {
      if (census === undefined) return;
      if (((globalThis as Record<string, unknown>)[PLAYTEST_OBSERVING_GLOBAL] as number) > 0)
        return;
      const label = `${kind} ${host.typeName(self.type)}.${name}`;
      if (
        !census.byName.has(label) &&
        (census.byName.size >= 128 ||
          label.length > 256 ||
          new TextEncoder().encode(label).length > 256)
      ) {
        census.dropped++;
        return;
      }
      census.byName.set(label, (census.byName.get(label) ?? 0) + 1);
      if (census.printed && !census.callers.has(label))
        census.callers.set(label, callerOf(host.stack()));
      if (kind !== "get") return;
      const read = `${self.key} ${name}`;
      if (self.key.length > 64 || (census.byRead.size >= 1024 && !census.byRead.has(read))) {
        census.untrackedReads++;
        return;
      }
      const seen = (census.byRead.get(read) ?? 0) + 1;
      census.byRead.set(read, seen);
      if (seen < 2) return;
      census.redundantByName.set(label, (census.redundantByName.get(label) ?? 0) + 1);
      if (!census.callers.has(label)) census.callers.set(label, callerOf(host.stack()));
    },
    frame() {
      const now = host.now();
      if (last !== undefined) {
        intervals.push(now - last);
        if (intervals.length > WINDOW_FRAMES) intervals.shift();
      }
      last = now;
      frames += 1;
      if (census !== undefined) {
        const done = census;
        census = undefined;
        finish(done);
      } else if (frames > WARMUP_FRAMES && frames % WINDOW_FRAMES === 0) {
        census = {
          dropped: 0,
          untrackedReads: 0,
          byName: new Map(),
          byRead: new Map(),
          redundantByName: new Map(),
          callers: new Map(),
          printed:
            debugRequested() || (globalThis as Record<string, unknown>)[ENGINE_COST_KNOB] === true,
        };
      }
    },
  };
}
