import { CONSOLE_MARKER } from "../generated/console-markers.js";
import { RENDER_STAGES } from "./FrameStages.js";
import type { IHitchCause } from "./hitch-cause.js";

/** A gap between presented frames from which a player sees the picture stop: three frames at 60 Hz. */
export const FREEZE_MS = 50;
/** Freezes kept in memory. A deployed game keeps these and does nothing else with them. */
const KEPT = 50;
/** One report a second at most; long enough for the browser to deliver its entry for the slow frame. */
const REPORT_MS = 1_000;
/** Edge of the square that counts as one place. */
const AREA_M = 64;
/** Slower than the target by this much, for this long, is slowness and not one bad frame. */
const SLOW_SHARE = 1.25;
const SLOW_MS = 5_000;
/** Where the dev and preview servers take freezes (`create-threenative`'s web plugin). */
export const FREEZE_ROUTE = "/__tn/performance";
/** The `Server-Timing` name of a server that has the route; create-threenative's plugin sends it. */
const FREEZE_HEADER = "tn-freezes";

/** One function the browser named in a slow frame. `line` and `column` count from 1. */
export interface IFreezeFrame {
  readonly name: string;
  readonly url: string;
  readonly line?: number;
  readonly column?: number;
  /** Offset into the script, for an entry that names no line. */
  readonly char?: number;
  readonly ms: number;
}

export interface IFreeze extends IHitchCause {
  readonly gapMs: number;
  readonly uptimeMs: number;
  /** The scene the game was in. */
  readonly scene?: string;
  /** Camera position, in whole metres. */
  readonly camera?: readonly [number, number, number];
  /** The scene and the {@link AREA_M} square the camera was in: the "same place" of a later run. */
  readonly area: string;
  /** The page was in the background during the gap, so the browser stopped the frames and not the game. */
  readonly hidden?: true;
  /** The task that ran, from the browser's `long-animation-frame` entry. */
  readonly scripts?: readonly IFreezeFrame[];
  /** Milliseconds of forced style and layout work inside those scripts. */
  readonly layoutMs?: number;
  /** Milliseconds of the gap in which the page ran no script: the wait was in another process. */
  readonly idleMs?: number;
  /** How many samples of the browser `idleMs`, `path` and `hot` rest on: few of them make a guess. */
  readonly samples?: number;
  /** The functions that were on the stack for most of the gap, outermost first. */
  readonly path?: readonly IFreezeFrame[];
  /** The game's functions with the most samples in the gap, for a gap that no single one held. */
  readonly hot?: readonly IFreezeFrame[];
}

/** A window in which the frame rate stayed under the target, and what the frames were spent on. */
export interface ISlowWindow {
  readonly frameMs: number;
  readonly targetMs: number;
  readonly durationMs: number;
  /** The three largest measured parts of a mean frame, `gpu` among them. */
  readonly costs: ReadonlyArray<{ readonly part: string; readonly ms: number }>;
  /** The three largest stages of the render phase. */
  readonly split?: ReadonlyArray<{ readonly part: string; readonly ms: number }>;
  /** What a mean frame drew and moved. */
  readonly counts?: Readonly<Record<string, number>>;
  /** The game's functions that held most of the samples, with their share of a frame. */
  readonly hot?: readonly IFreezeFrame[];
}

/** What one frame budget window says about speed. */
export interface IWindowSpeed {
  readonly frames: number;
  readonly frameMs: number;
  readonly targetMs: number;
  readonly parts: Readonly<Record<string, number>>;
  /** The stages of the render phase; other names in it are left out. */
  readonly stages?: Readonly<Record<string, number>>;
  readonly counts?: Readonly<Record<string, number>>;
}

interface ILongFrameEntry {
  readonly startTime: number;
  readonly duration: number;
  readonly scripts?: ReadonlyArray<{
    readonly duration: number;
    readonly forcedStyleAndLayoutDuration?: number;
    readonly invoker?: string;
    readonly sourceCharPosition?: number;
    readonly sourceFunctionName?: string;
    readonly sourceURL?: string;
  }>;
}

interface IProfilerTrace {
  readonly frames: ReadonlyArray<{
    readonly name: string;
    readonly resourceId?: number;
    readonly line?: number;
    readonly column?: number;
  }>;
  readonly resources: readonly string[];
  readonly stacks: ReadonlyArray<{ readonly frameId: number; readonly parentId?: number }>;
  readonly samples: ReadonlyArray<{ readonly timestamp: number; readonly stackId?: number }>;
}

interface IProfiler {
  stop(): Promise<IProfilerTrace>;
  addEventListener(type: "samplebufferfull", listener: () => void): void;
}

export interface IFreezeLogOptions {
  /** Read once per freeze: where the player was. */
  readonly place: () => {
    readonly scene?: string | undefined;
    readonly camera?: readonly [number, number, number] | undefined;
  };
  /** Takes the `TN_FRAME_HITCH` line. Absent in a production build, which prints nothing. */
  readonly print?: (line: string) => void;
  /** Sends one batch to the page's own server and says whether it took it. Default a `fetch` POST. */
  readonly post?: (url: string, body: string) => Promise<boolean>;
  /** Sample the call stack, where the browser allows it, so a freeze names the game's own function. */
  readonly stacks?: boolean;
}

/**
 * The freezes a player saw, each with what the engine measured about it.
 *
 * The frame budget calls {@link record} once per gap over {@link FREEZE_MS} and never otherwise, so a
 * normal frame costs its one comparison. The text, the browser's entries and the send all wait for a
 * timer in a later task. Batches go to a server on this computer only: a deployed page has none.
 */
export class FreezeLog {
  readonly #options: IFreezeLogOptions;
  readonly #kept: IFreeze[] = [];
  #pending: Array<{ freeze: IFreeze; endedAt: number }> = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #observer: PerformanceObserver | undefined;
  readonly #longFrames: ILongFrameEntry[] = [];
  #profiler: IProfiler | undefined;
  #url: string | undefined;
  #hidden = false;
  /** One page load; the report counts the runs that pass a place without a freeze. */
  readonly #run = Math.random().toString(36).slice(2, 10);
  readonly #areas = new Set<string>();
  #newAreas: string[] = [];
  #slow: Array<ISlowWindow & { area: string }> = [];
  readonly #onVisibility = (): void => {
    this.#hidden = true;
  };

  constructor(options: IFreezeLogOptions) {
    this.#options = options;
    this.#url = localRoute();
    globalThis.document?.addEventListener?.("visibilitychange", this.#onVisibility);
    if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes("long-animation-frame")) {
      this.#observer = new PerformanceObserver((list) => {
        // quality-allow: lib.dom has no type for this entry yet.
        this.#longFrames.push(...(list.getEntries() as unknown as ILongFrameEntry[]));
        if (this.#longFrames.length > KEPT)
          this.#longFrames.splice(0, this.#longFrames.length - KEPT);
      });
      this.#observer.observe({ type: "long-animation-frame" });
    }
    if (options.stacks === true) this.#sample();
  }

  /** The last freezes, oldest first. */
  recent(): readonly IFreeze[] {
    return [...this.#kept];
  }

  /** `endedAt` is the frame timestamp that closed the gap, on the page's performance clock. */
  record(gapMs: number, endedAt: number, uptimeMs: number, cause: IHitchCause): void {
    const { camera, scene } = this.#options.place();
    const freeze: IFreeze = {
      area: this.#visit(),
      gapMs: Math.round(gapMs),
      uptimeMs: Math.round(uptimeMs),
      ...cause,
      ...(scene === undefined ? {} : { scene }),
      ...(camera === undefined
        ? {}
        : {
            camera: [Math.round(camera[0]), Math.round(camera[1]), Math.round(camera[2])] as const,
          }),
      ...(this.#hidden ? { hidden: true as const } : {}),
    };
    this.#hidden = false;
    this.#kept.push(freeze);
    if (this.#kept.length > KEPT) this.#kept.shift();
    if (this.#options.print === undefined && this.#url === undefined) return;
    this.#pending.push({ endedAt, freeze });
    this.#timer ??= setTimeout(() => void this.#flush(), REPORT_MS);
  }

  /** Once per frame budget window: where the player is, and whether these frames kept the target. */
  noteWindow(speed: IWindowSpeed): void {
    if (this.#url === undefined) return;
    const area = this.#visit();
    const { counts, frameMs, frames, parts, stages, targetMs } = speed;
    if (targetMs > 0 && frameMs > targetMs * SLOW_SHARE && frameMs * frames >= SLOW_MS)
      this.#slow.push({
        area,
        costs: largest(parts),
        ...(stages === undefined
          ? {}
          : {
              split: largest(
                Object.fromEntries(RENDER_STAGES.map((stage) => [stage, stages[stage] ?? 0])),
              ),
            }),
        ...(counts === undefined
          ? {}
          : {
              counts: Object.fromEntries(
                Object.entries(counts).map(([name, count]) => [name, Math.round(count)]),
              ),
            }),
        durationMs: Math.round(frameMs * frames),
        frameMs: Math.round(frameMs * 10) / 10,
        targetMs: Math.round(targetMs * 10) / 10,
      });
    if (this.#newAreas.length === 0 && this.#slow.length === 0) return;
    this.#timer ??= setTimeout(() => void this.#flush(), REPORT_MS);
  }

  #visit(): string {
    const { camera, scene } = this.#options.place();
    const square = (metres = 0): number => Math.floor(metres / AREA_M) * AREA_M;
    const area = `${scene ?? "scene"} ${square(camera?.[0])},${square(camera?.[2])}`;
    if (!this.#areas.has(area)) {
      this.#areas.add(area);
      this.#newAreas.push(area);
    }
    return area;
  }

  dispose(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#pending = [];
    this.#observer?.disconnect();
    globalThis.document?.removeEventListener?.("visibilitychange", this.#onVisibility);
    const profiler = this.#profiler;
    this.#profiler = undefined;
    void profiler?.stop().catch(() => undefined);
  }

  async #flush(): Promise<void> {
    this.#timer = undefined;
    const batch = this.#pending;
    this.#pending = [];
    const areas = this.#newAreas;
    this.#newAreas = [];
    const slowWindows = this.#slow;
    this.#slow = [];
    const profiler = this.#profiler;
    let trace: IProfilerTrace | undefined;
    if (profiler !== undefined) {
      // The next one starts first: a profiler that starts while another runs has nothing to set up.
      this.#sample();
      trace = await profiler.stop().catch(() => undefined);
    }
    const freezes = batch.map(({ endedAt, freeze }) => {
      const full: IFreeze = {
        ...freeze,
        ...longFrameOf(this.#longFrames, endedAt - freeze.gapMs, endedAt),
        ...pathOf(trace, endedAt - freeze.gapMs, endedAt),
      };
      const at = this.#kept.indexOf(freeze);
      if (at !== -1) this.#kept[at] = full;
      return full;
    });
    let worst = freezes[0];
    for (const freeze of freezes) if (freeze.gapMs > (worst?.gapMs ?? 0)) worst = freeze;
    if (worst !== undefined)
      this.#options.print?.(
        `${CONSOLE_MARKER.frameHitch}:${JSON.stringify({ ...worst, freezes: freezes.length })}`,
      );
    if (this.#url === undefined) return;
    const slow = slowWindows.map((window) => ({ ...window, ...hotOf(trace, window.frameMs) }));
    const post = this.#options.post ?? postJson;
    const taken = await post(
      this.#url,
      JSON.stringify({
        areas,
        freezes,
        run: this.#run,
        // Set by the playtest runner, so the report can name the command that plays this place again.
        scenario: Reflect.get(globalThis, "__tnPlaytestScenario"),
        search: globalThis.location?.search ?? "",
        slow,
      }),
    ).catch(() => false);
    if (!taken) this.#url = undefined;
  }

  /** Starts the browser's sampler. A page served without its header refuses, and then there are no paths. */
  #sample(): void {
    this.#profiler = undefined;
    const Sampler:
      | (new (options: { sampleInterval: number; maxBufferSize: number }) => IProfiler)
      | undefined = Reflect.get(globalThis, "Profiler");
    if (Sampler === undefined) return;
    try {
      const profiler = new Sampler({ maxBufferSize: 1_000, sampleInterval: 10 });
      profiler.addEventListener("samplebufferfull", () => {
        if (this.#profiler !== profiler) return;
        this.#sample();
        void profiler.stop().catch(() => undefined);
      });
      this.#profiler = profiler;
    } catch {
      this.#profiler = undefined;
    }
  }
}

/** The three largest parts, costliest first. */
function largest(parts: Readonly<Record<string, number>>): Array<{ part: string; ms: number }> {
  return Object.entries(parts)
    .map(([part, ms]) => ({ ms: Math.round(ms * 10) / 10, part }))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 3);
}

/**
 * The page's own server, when it runs on this computer and its `Server-Timing` header says that it
 * takes freezes. A request to any other server fails, and the browser logs that as an error.
 */
function localRoute(): string | undefined {
  const origin = globalThis.location?.origin;
  if (typeof origin !== "string") return undefined;
  const [page] = (globalThis.performance?.getEntriesByType?.("navigation") ??
    []) as PerformanceNavigationTiming[];
  if (page?.serverTiming?.some(({ name }) => name === FREEZE_HEADER) !== true) return undefined;
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test(origin)
    ? `${origin}${FREEZE_ROUTE}`
    : undefined;
}

async function postJson(url: string, body: string): Promise<boolean> {
  const answer = await fetch(url, {
    body,
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  // Chromium reports a request as cancelled when the page leaves its empty reply unread.
  await answer.text();
  return answer.status === 204;
}

function longFrameOf(
  entries: readonly ILongFrameEntry[],
  from: number,
  to: number,
): Pick<IFreeze, "scripts" | "layoutMs"> {
  const scripts: IFreezeFrame[] = [];
  let layoutMs = 0;
  for (const entry of entries) {
    if (entry.startTime + entry.duration <= from || entry.startTime >= to) continue;
    for (const script of entry.scripts ?? []) {
      layoutMs += script.forcedStyleAndLayoutDuration ?? 0;
      scripts.push({
        ms: Math.round(script.duration),
        name: script.sourceFunctionName || script.invoker || "",
        url: script.sourceURL ?? "",
        ...((script.sourceCharPosition ?? -1) < 0 ? {} : { char: script.sourceCharPosition }),
      });
    }
  }
  if (scripts.length === 0) return {};
  scripts.sort((a, b) => b.ms - a.ms);
  return {
    scripts: scripts.slice(0, 3),
    ...(layoutMs < 1 ? {} : { layoutMs: Math.round(layoutMs) }),
  };
}

/** Packages, and Vite's prebuilt copies of them wherever a game keeps that cache. */
const NOT_THE_GAME = /\/(?:node_modules|\.vite)\//u;

/** Who the samples of a gap or a slow window belong to: the deepest function of the game itself, else the leaf. */
function hotOf(trace: IProfilerTrace | undefined, frameMs: number): Pick<ISlowWindow, "hot"> {
  if (trace === undefined || trace.samples.length === 0) return {};
  const counts = new Map<number, number>();
  for (const { stackId } of trace.samples) {
    let owner: number | undefined;
    for (let id = stackId; id !== undefined; id = trace.stacks[id]?.parentId) {
      const frameId = trace.stacks[id]?.frameId;
      if (frameId === undefined) break;
      owner ??= frameId;
      const resource = trace.frames[frameId]?.resourceId;
      const url = resource === undefined ? "" : (trace.resources[resource] ?? "");
      if (url === "" || NOT_THE_GAME.test(url)) continue;
      owner = frameId;
      break;
    }
    if (owner !== undefined) counts.set(owner, (counts.get(owner) ?? 0) + 1);
  }
  const hot = [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .flatMap(([id, count]) => namedFrame(trace, id, (frameMs * count) / trace.samples.length));
  return hot.length === 0 ? {} : { hot };
}

function namedFrame(trace: IProfilerTrace, id: number, ms: number): IFreezeFrame[] {
  const frame = trace.frames[id];
  if (frame === undefined) return [];
  return [
    {
      ms: Math.round(ms * 10) / 10,
      name: frame.name,
      url: frame.resourceId === undefined ? "" : (trace.resources[frame.resourceId] ?? ""),
      ...(frame.line === undefined ? {} : { line: frame.line }),
      ...(frame.column === undefined ? {} : { column: frame.column }),
    },
  ];
}

/** The sampler that these samples come from also shows up in them. No game can change what it costs. */
const isSampler = (trace: IProfilerTrace, stackId: number | undefined): boolean => {
  const frame =
    stackId === undefined ? undefined : trace.frames[trace.stacks[stackId]?.frameId ?? -1];
  return frame?.resourceId === undefined && (frame?.name === "Profiler" || frame?.name === "stop");
};

/** Share of the gap's samples a function must be on the stack for to belong to its path. */
const PATH_SHARE = 0.4;
/** The same for one more function, when most of the path's last one ran inside it. */
const INNER_SHARE = 0.25;
const PATH_LIMIT = 16;

/** The chain of functions that held the gap, from the outermost one to the deepest that still did. */
function pathOf(
  trace: IProfilerTrace | undefined,
  from: number,
  to: number,
): Pick<IFreeze, "path" | "idleMs" | "hot" | "samples"> {
  if (trace === undefined) return {};
  const samples = trace.samples.filter(
    ({ stackId, timestamp }) => timestamp > from && timestamp <= to && !isSampler(trace, stackId),
  );
  if (samples.length === 0) return {};
  const seen = new Map<number, { count: number; depth: number }>();
  const stacks = samples.map(({ stackId }) => {
    const frames: number[] = [];
    for (let id = stackId; id !== undefined; id = trace.stacks[id]?.parentId)
      frames.push(trace.stacks[id]?.frameId ?? -1);
    return frames.reverse();
  });
  for (const frames of stacks) {
    for (const frame of new Set(frames)) {
      const entry = seen.get(frame);
      if (entry === undefined) seen.set(frame, { count: 1, depth: frames.indexOf(frame) });
      else entry.count += 1;
    }
  }
  const held = [...seen]
    .filter(([, { count }]) => count >= samples.length * PATH_SHARE)
    .sort((a, b) => a[1].depth - b[1].depth);
  const last = held.at(-1);
  if (last !== undefined) {
    const inside = new Map<number, number>();
    for (const frames of stacks)
      if (frames.includes(last[0]))
        for (const frame of new Set(frames.slice(frames.indexOf(last[0]) + 1)))
          inside.set(frame, (inside.get(frame) ?? 0) + 1);
    const deeper = [...inside]
      .filter(([, count]) => count > last[1].count / 2 && count >= samples.length * INNER_SHARE)
      .map(([frame, count]): (typeof held)[number] => [
        frame,
        { count, depth: seen.get(frame)?.depth ?? 0 },
      ])
      .sort((a, b) => a[1].depth - b[1].depth);
    held.push(...deeper);
  }
  const path = held
    .slice(-PATH_LIMIT)
    .flatMap(([id, { count }]) =>
      namedFrame(trace, id, Math.round(((to - from) * count) / samples.length)),
    );
  const idle = samples.filter(({ stackId }) => stackId === undefined).length;
  return {
    samples: samples.length,
    ...(idle === 0 ? {} : { idleMs: Math.round(((to - from) * idle) / samples.length) }),
    ...(path.length === 0 ? {} : { path }),
    ...hotOf({ ...trace, samples }, to - from),
  };
}
