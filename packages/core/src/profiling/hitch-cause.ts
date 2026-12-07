import { previousFrameEvents } from "./frame-events.js";
import { spanRecorder } from "./Spans.js";

/**
 * What `TN_FRAME_HITCH` says about a gap beside its width.
 *
 * Only proven causality is named. A gap is the previous frame's callback plus whatever ran between
 * the two callbacks (present, GPU wait, garbage collection, another task). The callback and the
 * engine's own events are measured; the rest is not. So a cause is named only when one measured
 * piece covers at least {@link COVERED_SHARE} of the gap, and otherwise the line says how much was
 * measured and that the rest is unsampled — never a guess dressed as a cause.
 */
export interface IHitchCause {
  /** The named cause, or `"unsampled"` / `"mixed"` when nothing measured explains the gap. */
  readonly cause: string;
  /** Whether `cause` is a measured piece covering most of the gap. */
  readonly attributed: boolean;
  /** Objects the causing event touched, when the cause is an engine event. */
  readonly objects?: number;
  /** The previous frame's callback, the measured part of the gap. Absent on the first frame. */
  readonly frameMs?: number;
  /** The part of the gap outside every measured callback and event. */
  readonly unsampledMs: number;
  /** The previous frame's largest phase. */
  readonly phase?: { readonly name: string; readonly ms: number };
  /** That frame's engine events, costliest first, at most three. */
  readonly events?: ReadonlyArray<{ cause: string; ms: number; objects: number; outside?: true }>;
  /** Events past the per-frame bound, counted rather than kept. */
  readonly eventsDropped?: number;
  /** That frame's top three spans by exclusive time; `"off"` without `TN_FRAME_SPANS=1`. */
  readonly spans: ReadonlyArray<{ span: string; ms: number; selfMs: number }> | "off";
  /** What to change, when the cause names one. */
  readonly hint?: string;
}

/** Share of the gap one measured piece must cover to be named its cause. */
const COVERED_SHARE = 0.5;

/** One fix per engine cause, the way the projection's decline hints read. */
export const HITCH_HINTS: Readonly<Record<string, string>> = {
  "autoBatch.giveBack":
    "a merged object started moving and was drawn on its own again; set userData.batch = 'off' on objects that will move",
  "autoBatch.merge":
    "AutoBatch merged a large settled subtree in one frame; add scenery while the scene loads, or merge it yourself with mergeParts",
  "renderProjection.build":
    "the render projection rebuilt its mirror after meshes were added or removed; reuse pooled meshes (toggle visible) instead of adding and removing them",
  "phase.render":
    "the render phase stalled; run with TN_FRAME_SPANS=1 to name the pass, or TN_DEBUG=1 for compile and upload counts",
  "phase.update":
    "the game's update stalled; run with TN_DEBUG=1 to rank the systems, and move one-time work to load",
  unsampled:
    "most of the gap ran outside the engine's frame callback (present or GPU wait, garbage collection, another task); take a browser performance trace",
};

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function hitchCause(
  gapMs: number,
  frameMs: number | undefined,
  phases: Readonly<Record<string, number>>,
): IHitchCause {
  const events = previousFrameEvents();
  const ranked: Array<{ cause: string; ms: number; objects: number; outside?: true }> = [];
  let outsideMs = 0;
  for (let at = 0; at < events.count; at += 1) {
    const ms = events.ms[at] ?? 0;
    const outside = events.outside[at] === 1;
    if (outside) outsideMs += ms;
    ranked.push({
      cause: events.causes[at] ?? "",
      ms: round(ms),
      objects: events.objects[at] ?? 0,
      ...(outside ? { outside: true as const } : {}),
    });
  }
  ranked.sort((a, b) => b.ms - a.ms);
  const top = ranked.slice(0, 3);
  let phase: { name: string; ms: number } | undefined;
  for (const name of Object.keys(phases)) {
    const ms = phases[name] ?? 0;
    if (phase === undefined || ms > phase.ms) phase = { ms: round(ms), name };
  }
  const recorder = spanRecorder();
  const spans: IHitchCause["spans"] = recorder === undefined ? "off" : recorder.lastFrameTop(3);
  const measured = (frameMs ?? 0) + outsideMs;
  const unsampledMs = round(Math.max(0, gapMs - measured));
  const base = {
    ...(frameMs === undefined ? {} : { frameMs: round(frameMs) }),
    unsampledMs,
    ...(phase === undefined ? {} : { phase }),
    ...(top.length === 0 ? {} : { events: top }),
    ...(events.dropped === 0 ? {} : { eventsDropped: events.dropped }),
    spans,
  };
  const covers = (ms: number): boolean => ms >= gapMs * COVERED_SHARE;
  const named = (cause: string, objects?: number): IHitchCause => ({
    attributed: true,
    cause,
    ...(objects === undefined ? {} : { objects }),
    ...base,
    ...(HITCH_HINTS[cause] === undefined ? {} : { hint: HITCH_HINTS[cause] }),
  });
  const event = top[0];
  if (event !== undefined && covers(event.ms)) return named(event.cause, event.objects);
  const span = spans === "off" ? undefined : spans[0];
  if (span !== undefined && covers(span.selfMs)) return named(`span.${span.span}`);
  if (phase !== undefined && covers(phase.ms)) return named(`phase.${phase.name}`);
  if (!covers(measured))
    return { attributed: false, cause: "unsampled", ...base, hint: HITCH_HINTS.unsampled };
  return { attributed: false, cause: "mixed", ...base };
}
