import { spanRecorder } from "./Spans.js";
import { previousFrameEvents } from "./frame-events.js";

/** One kind of engine work in the slow frame, its calls added up. */
export interface IHitchEvent {
  readonly cause: string;
  readonly ms: number;
  readonly objects: number;
  /** Calls added up in `ms`, when there was more than one. */
  readonly calls?: number;
  /** Bytes the engine sent to the graphics card. */
  readonly bytes?: number;
  /** What the longest call worked on. */
  readonly label?: string;
  /** The functions above the engine's own note, for a call long enough to keep its stack. */
  readonly at?: string;
  readonly outside?: true;
  /** What to change about this piece of work, also when it is not the gap's cause. */
  readonly hint?: string;
}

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
  readonly events?: readonly IHitchEvent[];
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
  "geometry.upload":
    "new geometry went to the graphics card in one frame; attach the built objects with addInSlices",
  "shader.build":
    "a material's shader was built when it was first drawn; run warmUpScene before the player can see it",
  "texture.upload":
    "new pictures went to the graphics card in one frame; send them during the load with uploadTextures",
  "instancedModel.build":
    "InstancedModel.build filled every batch in one frame; call `await model.buildAsync(options)` instead, which works in slices",
  "merge.byMaterial":
    "mergeByMaterial baked every mesh in one frame; use mergeByMaterialAsync, which works in slices, or bake the merged model into the asset file",
  "phase.render":
    "the render phase stalled; run with TN_FRAME_SPANS=1 to name the pass, or TN_DEBUG=1 for compile and upload counts",
  "phase.update":
    "the game's update stalled; run with TN_DEBUG=1 to rank the systems, and move one-time work to load",
  unsampled:
    "most of the gap ran outside the engine's frame callback (present or GPU wait, garbage collection, another task); take a browser performance trace",
};

/**
 * What the C++ engine sent or built during the gap. It keeps its own notes and answers this one question after a
 * freeze, so a normal frame makes no call. One line per kind: kind, ms, bytes, count, name of the longest piece.
 */
function engineWork(gapMs: number): IHitchEvent[] {
  const read: ((ms: number) => string) | undefined = Reflect.get(globalThis, "__tnFrameWork");
  const rows = new Map<string, IHitchEvent>();
  // Past the gap: the question comes a little after the frame that closed it.
  for (const line of read?.(gapMs + 5).split("\n") ?? []) {
    const [kind, ms, bytes, count, label = ""] = line.split("\t");
    if (kind === undefined || count === undefined) continue;
    const cause = kind === "shader" ? "shader.build" : `${kind}.upload`;
    const same = rows.get(cause);
    const calls = Number(count) + (same?.calls ?? 0);
    const sent = Number(bytes) + (same?.bytes ?? 0);
    const name = same?.label !== undefined && same.ms >= Number(ms) ? same.label : label;
    rows.set(cause, {
      cause,
      ms: round(Number(ms) + (same?.ms ?? 0)),
      objects: calls,
      calls,
      ...(sent === 0 ? {} : { bytes: sent }),
      ...(name === "" ? {} : { label: name.slice(0, 120) }),
    });
  }
  return [...rows.values()];
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** `new Error().stack` without its message and the note's own frame, on one line. */
function callersOf(stack: string): string {
  return stack
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("Error") && !line.includes("noteFrameEvent"))
    .slice(0, 8)
    .map((line) => line.replace(/^at /u, "").replace(/[?#][^:)\s]*/gu, ""))
    .join(" < ");
}

export function hitchCause(
  gapMs: number,
  frameMs: number | undefined,
  phases: Readonly<Record<string, number>>,
): IHitchCause {
  const events = previousFrameEvents();
  const ranked: IHitchEvent[] = engineWork(gapMs);
  let outsideMs = 0;
  for (let at = 0; at < events.count; at += 1) {
    const ms = events.ms[at] ?? 0;
    const outside = events.outside[at] === 1;
    if (outside) outsideMs += ms;
    const calls = events.calls[at] ?? 0;
    const label = events.labels[at] ?? "";
    const stack = events.stacks[at] ?? "";
    ranked.push({
      cause: events.causes[at] ?? "",
      ms: round(ms),
      objects: events.objects[at] ?? 0,
      ...(calls > 1 ? { calls } : {}),
      ...(label === "" ? {} : { label: label.slice(0, 120) }),
      ...(stack === "" ? {} : { at: callersOf(stack) }),
      ...(outside ? { outside: true as const } : {}),
    });
  }
  ranked.sort((a, b) => b.ms - a.ms);
  const top = ranked.slice(0, 3).map((event) => {
    const hint = HITCH_HINTS[event.cause];
    return hint === undefined ? event : { ...event, hint };
  });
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
