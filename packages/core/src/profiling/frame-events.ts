/**
 * The engine's own optimisation work, per frame, for `TN_FRAME_HITCH` to name.
 *
 * A hitch line that said only `{ gapMs: 2233 }` sent the reader to guess. The passes that change
 * how the scene is drawn — AutoBatch merging or giving sources back, the render projection
 * rebuilding its mirror, a LOD swap — are rare and each one knows its own cost, so each notes it
 * here when it happens: a stable cause name, its milliseconds and how many objects it touched.
 * The frame budget keeps the previous frame's notes, because a present gap opens on the frame
 * after the callback that stalled.
 *
 * Bounded and content-free: two fixed buffers of {@link FRAME_EVENT_CAPACITY} entries, engine
 * cause names only (never an object name), and no work at all on a frame where nothing noted.
 * The slot lives on `globalThis` for the same reason the span recorder's does: core is built once
 * per entry, and a pass in one copy must reach the budget in another.
 */

/** Events kept per frame; more are counted in `dropped`, never silently lost. */
export const FRAME_EVENT_CAPACITY = 8;

/** One frame's notes. Reused: read it before the next frame rotates it. */
export interface IFrameEvents {
  count: number;
  dropped: number;
  readonly causes: string[];
  readonly ms: Float64Array;
  readonly objects: Int32Array;
  /** 1 when the event ran outside any frame callback (a promise, a timer, a scene load). */
  readonly outside: Uint8Array;
}

interface IFrameEventSlot {
  current: IFrameEvents;
  previous: IFrameEvents;
  open: boolean;
}

function emptyEvents(): IFrameEvents {
  return {
    causes: new Array<string>(FRAME_EVENT_CAPACITY).fill(""),
    count: 0,
    dropped: 0,
    ms: new Float64Array(FRAME_EVENT_CAPACITY),
    objects: new Int32Array(FRAME_EVENT_CAPACITY),
    outside: new Uint8Array(FRAME_EVENT_CAPACITY),
  };
}

const SLOT = Symbol.for("threenative.frameEvents");

function slot(): IFrameEventSlot {
  // quality-allow: a private symbol slot on globalThis, which no lib type names.
  const host = globalThis as unknown as { [SLOT]?: IFrameEventSlot };
  host[SLOT] ??= { current: emptyEvents(), open: false, previous: emptyEvents() };
  return host[SLOT];
}

/**
 * Notes one optimisation event in the frame now running. `cause` is an engine constant such as
 * `"autoBatch.giveBack"`; `ms` is what the event itself measured; `objects` what it touched.
 */
export function noteFrameEvent(cause: string, ms: number, objects: number): void {
  const events = slot();
  const into = events.current;
  if (into.count >= FRAME_EVENT_CAPACITY) {
    into.dropped += 1;
    return;
  }
  const at = into.count;
  into.causes[at] = cause;
  into.ms[at] = ms;
  into.objects[at] = objects;
  into.outside[at] = events.open ? 0 : 1;
  into.count += 1;
}

/**
 * Frame boundary, called by the frame budget. `begin` keeps what the frame that just closed noted
 * (and anything noted between the two callbacks) as `previous`, and starts an empty `current`.
 */
export function rotateFrameEvents(begin: boolean): void {
  const events = slot();
  events.open = begin;
  if (!begin) return;
  const finished = events.current;
  events.current = events.previous;
  events.previous = finished;
  events.current.count = 0;
  events.current.dropped = 0;
}

/** What the running frame has noted so far, for a playtest sample taken at its end. */
export function currentFrameEvents(): IFrameEvents {
  return slot().current;
}

/** What the frame before the running one noted, for the hitch line. */
export function previousFrameEvents(): IFrameEvents {
  return slot().previous;
}
