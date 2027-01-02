import { hostDocument } from "./platform.js";
import { yieldToHost } from "./warmup.js";

/**
 * Two load-time mechanisms every streaming game writes by hand, and gets wrong in the same places.
 *
 * A game that shows a loading curtain and builds its world behind it has two loops that decide how
 * long the curtain stays up, and neither is about how anything looks: the loop that **fetches** the
 * models and the loop that **attaches** the finished objects to the scene. Written naively, the
 * first is serial and the second is one-object-per-frame, and both are slow for reasons that have
 * nothing to do with the game.
 *
 * Measured in a real game (a 190 m valley, ~70 GLBs, ~400 attached objects), on the same build and
 * the same content:
 *
 * | Attach loop  | Detail tier |
 * | ------------ | ----------- |
 * | 1 per frame  | 16.5 s      |
 * | 6 per frame  | 11.26 s     |
 * | 24 per frame | 9.39 s      |
 * | 256 per frame| **6.89 s**  |
 * | all at once  | 7.18 s      |
 *
 * and the fetch loop: 52 models one at a time took **38.4 s**; six at a time took **8.8 s**.
 *
 * Neither of these decides how anything looks. `addInSlices` never creates an object and never
 * chooses where it goes — it is handed a list and the game's own `add`. `loadAll` never chooses
 * what to load — it is handed a list and the game's own `load`. Geometry, material, colour,
 * texture, curve and timing stay with the game in both, and a game can change its appearance
 * completely without editing either.
 *
 * What they are not is code a game can get right portably by itself, which is why they live here.
 * Yielding correctly is a platform seam: awaiting `requestAnimationFrame` deadlocks a host whose
 * frames are pumped by the code doing the waiting, racing it against a timer reorders the frame
 * sequence a harness observes, and a hard-coded `setTimeout(16)` is neither a frame on the native
 * runtime nor a frame on a machine that cannot hold 60. See `yieldToHost` in `warmup.ts` for the
 * two wrong versions that came before the one both of these use.
 */

/** How far a sliced attachment has got, reported once per slice. */
export interface IAddInSlicesProgress {
  /** Objects attached so far. Never greater than `total`. */
  readonly added: number;
  /** Objects the run was given. Known before the first slice. */
  readonly total: number;
}

export interface IAddInSlicesOptions {
  /**
   * Objects attached between presented frames, when the game wants that count.
   *
   * Omitted, a slice ends on elapsed time instead: the loop measures what the game's own `add`
   * costs, in the place where the cost is paid, and presents a frame once the slice has run for its
   * budget. Objects that cost nothing stop paying a frame each, and objects that cost more than any
   * fixed count allows get cut sooner than that count would. Given, the count decides and the budget
   * is not used at all.
   */
  readonly sliceSize?: number;
  /** Called once per slice, and once more for a partial final slice. */
  readonly onProgress?: (progress: IAddInSlicesProgress) => void;
  /**
   * How the run hands the loop back to the host between slices. Defaults to yielding one
   * macrotask, which is one native-runtime loop iteration and therefore one presented frame.
   */
  readonly yieldFrame?: () => Promise<void>;
  /**
   * Asked before every object; a false answer stops the run.
   *
   * This is how a scene that can be torn down mid-attach stays correct. A generation invalidated
   * by a restart, a scene change, or an HMR reload must stop attaching into a graph that is no
   * longer current, and it must do so **without throwing** — a throw here is indistinguishable
   * from a real attachment failure at the catch site, and games end up reporting a teardown as an
   * asset error. The stop is reported instead, as `stopped` on the report.
   */
  readonly while?: () => boolean;
  /** Silences the `TN_ADD_SLICES` marker. Never silences the report. Default true (on). */
  readonly marker?: boolean;
}

/** What a sliced attachment did, so a caller can report it rather than assume it. */
export interface IAddInSlicesReport {
  /** Objects actually handed to `add`. */
  readonly added: number;
  /** Objects the run was given. */
  readonly total: number;
  /** Slices the work was cut into: one host turn between each, several of which can share a frame. */
  readonly slices: number;
  /** Wall-clock milliseconds the run took, attaching and yielding together. */
  readonly elapsedMs: number;
  /**
   * Objects per slice this run actually landed on: the count the game chose, or — when
   * the budget chose — the measured average, which is the number a caller copies into `sliceSize`.
   */
  readonly sliceSize: number;
  /** Whether that count came from the game rather than from the engine. */
  readonly sliceSizeOverridden: boolean;
  /** Milliseconds of attaching one slice may spend before it presents. Absent when the game gave a count. */
  readonly sliceBudgetMs?: number;
  /** True when `while` ended the run early. `added` is then less than `total`. */
  readonly stopped: boolean;
}

/** How far a bounded-concurrency load has got, reported once per settled item. */
export interface ILoadAllProgress {
  /** Loads that have resolved. */
  readonly settled: number;
  /** Loads the run was given. Known before the first one starts. */
  readonly total: number;
}

export interface ILoadAllOptions {
  /**
   * Loads in flight at once. Defaults to 12 for multiplexed HTTP/2 or HTTP/3;
   * set 6 for an HTTP/1.1 host. The cap limits completion bursts that can stall a frame.
   */
  readonly concurrency?: number;
  /** Called after each load settles. */
  readonly onProgress?: (progress: ILoadAllProgress) => void;
  /**
   * How the run hands the loop back to the host after each settled load. Defaults to yielding one
   * macrotask, which is what keeps a progress bar moving while the lanes are busy.
   */
  readonly yieldFrame?: () => Promise<void>;
  /** Silences the `TN_LOAD_ALL` marker. Never silences `onProgress`. Default true (on). */
  readonly marker?: boolean;
}

const DEFAULT_SLICE_BUDGET_MS = 8;
export const DEFAULT_CONCURRENCY = 12;

const now = (): number => globalThis.performance?.now() ?? Date.now();

/** Kept back from a frame's headroom for the browser's own commit and the GPU process. */
const SLICE_FRAME_MARGIN_MS = 2;
/** A slice always gets this much, so a frame with no headroom still moves the list. */
const MIN_SLICE_BUDGET_MS = 1;
/** A loop that stops presenting (a hidden tab) must not stall a run: fall back to the host. */
const LOOP_FRAME_WAIT_MS = 250;

/**
 * The game loop's frame pulse, for slices that run once the world is on screen.
 *
 * In Chrome a `scheduler.yield` continuation runs ahead of rendering, so a chain of 8 ms slices
 * presents no frame until the scheduler's ~100 ms starvation guard fires. That is harmless behind
 * a loading curtain and a 10 fps stutter in front of the player: Midway streaming its cockpit
 * after the reveal read a 102 ms host gap at p95, against 9 ms with nothing streaming. So once
 * the loop says the world is visible, a slice waits for the loop's next frame, then for one host
 * yield so it runs after that frame commits, and spends only the headroom the frame left.
 */
const loopFrames = {
  visible: false,
  covered: false,
  epoch: 0,
  workStarted: undefined as number | undefined,
  budgetMs: DEFAULT_SLICE_BUDGET_MS,
  waiters: [] as Array<() => void>,
};

/**
 * Called by the frame loop after every frame callback: its wall time, the target rate and
 * whether the world is on screen. `covered` is a menu over the world: a person still needs the page, but the
 * frame belongs to the load, so every waiting task shares it.
 *
 * @internal Shared with `game-frame-loop.ts`; not part of the public surface.
 */
export function noteSliceFrame(
  frameMs: number,
  targetFps: number,
  visible: boolean,
  covered = false,
): void {
  uploadFrame.count++;
  loopFrames.visible = visible || covered;
  loopFrames.covered = covered;
  loopFrames.epoch += 1;
  loopFrames.workStarted = undefined;
  loopFrames.budgetMs =
    targetFps > 0
      ? Math.min(
          DEFAULT_SLICE_BUDGET_MS,
          Math.max(MIN_SLICE_BUDGET_MS, 1_000 / targetFps - frameMs - SLICE_FRAME_MARGIN_MS),
        )
      : DEFAULT_SLICE_BUDGET_MS;
  // Once the world is on screen, advance at most one slice waiter per presented frame so concurrent
  // streaming tasks share a frame's headroom instead of multiplying work inside one frame.
  if (visible && !covered) {
    loopFrames.waiters.shift()?.();
    return;
  }
  for (const resolve of loopFrames.waiters.splice(0)) resolve();
}

/** The loop stopped: release every waiting slice and go back to the host yield. @internal */
export function endSliceFrames(): void {
  noteSliceFrame(0, 0, false);
}

const nextLoopFrame = (): Promise<void> =>
  new Promise<void>((resolve) => {
    const resume = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      // A hidden tab can time out many times. Never spend resumed frames on stale work.
      const index = loopFrames.waiters.indexOf(resume);
      if (index !== -1) loopFrames.waiters.splice(index, 1);
      resolve();
    }, LOOP_FRAME_WAIT_MS);
    loopFrames.waiters.push(resume);
  }).then(yieldToHost);

/** @internal Advanced only by a frame pulse, not by a loading task yielding to the host. */
export const uploadFrame = {
  count: 0,
  get visible(): boolean {
    return loopFrames.visible && hostDocument()?.hidden !== true;
  },
  /** The world is on screen and no menu covers it, so a slow frame is a freeze that a player sees. */
  get playing(): boolean {
    return this.visible && !loopFrames.covered;
  },
  next: nextLoopFrame,
};

/** Behind a menu the page's frames pace the load. A hidden tab has none, and its timers come once a second. */
const paced = (): boolean =>
  loopFrames.visible && !(loopFrames.covered && hostDocument()?.hidden === true);
const yieldSlice = (): Promise<void> => (paced() ? nextLoopFrame() : yieldToHost());
const sliceBudget = (): number =>
  loopFrames.visible ? loopFrames.budgetMs : DEFAULT_SLICE_BUDGET_MS;

function loadingBudgetSpent(): boolean {
  const time = now();
  loopFrames.workStarted ??= time;
  return time - loopFrames.workStarted >= sliceBudget();
}

async function waitForWindow(): Promise<void> {
  const epoch = loopFrames.epoch;
  await yieldSlice();
  // With no frame pump, a host yield or timeout must still allow progress. Only
  // the first waiter from that window can open another. A late continuation
  // must respect work already admitted since the frame pulse or another wake.
  if (epoch === loopFrames.epoch) {
    loopFrames.epoch += 1;
    loopFrames.workStarted = undefined;
  }
}

async function waitForLoadingBudget(): Promise<void> {
  do {
    await waitForWindow();
  } while (loadingBudgetSpent());
}

/**
 * Call between bounded pieces of asset preparation. All builders see one elapsed window.
 * On a visible frame they queue alongside attachments, before reveal only the host must run.
 * No callback can interrupt a single oversized piece.
 */
export function yieldForLoading(): Promise<void> | undefined {
  return loadingBudgetSpent() ? waitForLoadingBudget() : undefined;
}

/**
 * Runs `steps` to its end and yields to the loading window between them, as {@link yieldForLoading} does.
 * `ran` hears the milliseconds of each stretch that held the frame. @internal
 */
export async function runInSlices<T>(
  steps: Generator<void, T>,
  ran: (ms: number) => void,
): Promise<T> {
  let started = now();
  for (;;) {
    const step = steps.next();
    const pending = step.done === true ? undefined : yieldForLoading();
    if (step.done !== true && pending === undefined) continue;
    ran(now() - started);
    if (step.done === true) return step.value;
    await pending;
    started = now();
  }
}

/** Runs `steps` to its end at once. @internal */
export function runAtOnce<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}

function initialSliceBudget(options: IAddInSlicesOptions): number | undefined {
  if (options.sliceSize !== undefined) return undefined;
  return options.yieldFrame === undefined ? sliceBudget() : DEFAULT_SLICE_BUDGET_MS;
}

function assertWholeAtLeastOne(value: number, name: string, code: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(
      `${code}: ${name} must be a whole number of at least one, received ${String(value)}.`,
    );
  }
}

/**
 * Attach a built list of objects to the scene in slices, presenting a frame between each.
 *
 * The objects are already built and already the game's; this decides only *when* each one joins
 * the graph. Order is the list's order, and there is no option to change it — an attach loop that
 * reordered its input would change which object a positional lookup finds.
 *
 * @situation add hundreds of built objects to the scene without one multi-second frame
 * @situation stream a detail tier in behind a loading curtain without the page looking hung
 * @example
 * const report = await addInSlices(detailObjects, (object) => ctx.add(object), {
 *   onProgress: ({ added, total }) => setProgress(added / total),
 *   while: () => generation.live,
 * });
 */
export async function addInSlices<T>(
  objects: Iterable<T>,
  add: (object: T, index: number) => void,
  options: IAddInSlicesOptions = {},
): Promise<IAddInSlicesReport> {
  const sliceSize = options.sliceSize;
  if (sliceSize !== undefined) {
    assertWholeAtLeastOne(sliceSize, "sliceSize", "TN_ADD_SLICES_SLICE_INVALID");
  }
  const countSlices = sliceSize !== undefined;
  const shared = !countSlices && options.yieldFrame === undefined;
  let sliceBudgetMs = initialSliceBudget(options);
  const yieldFrame = options.yieldFrame ?? yieldSlice;
  const shouldContinue = options.while;
  const startedAt = now();

  // Materialised once: the caller may pass any iterable, and `total` has to be known before the
  // first slice so a progress bar has a denominator rather than a moving one.
  const list = [...objects];
  const total = list.length;

  let added = 0;
  let reported = 0;
  let slices = 0;
  let stopped = false;
  let sliceStartedAt = now();

  const reportSlice = (): void => {
    if (added === reported) return;
    slices += 1;
    reported = added;
    options.onProgress?.({ added, total });
  };

  // Explicit counts and caller-owned yields retain their own slice boundaries.
  const overrideSpent = (): boolean =>
    sliceSize !== undefined
      ? added % sliceSize === 0
      : now() - sliceStartedAt >= DEFAULT_SLICE_BUDGET_MS;

  while (added < total) {
    if (shouldContinue?.() === false) {
      stopped = true;
      break;
    }
    // Another builder may already have spent this frame, even before item zero.
    // Recheck cancellation and headroom after every asynchronous boundary.
    if (shared && loadingBudgetSpent()) {
      reportSlice();
      await waitForWindow();
      sliceBudgetMs = sliceBudget();
      continue;
    }
    add(list[added] as T, added);
    added += 1;
    if (!shared && added < total && overrideSpent()) {
      reportSlice();
      await yieldFrame();
      sliceStartedAt = now();
    }
  }
  reportSlice();

  const report: IAddInSlicesReport = {
    added,
    total,
    slices,
    elapsedMs: now() - startedAt,
    // Measured rather than assumed: with no count to divide by, the average is what the run did.
    sliceSize: sliceSize ?? Math.round(added / Math.max(slices, 1)),
    sliceSizeOverridden: countSlices,
    sliceBudgetMs,
    stopped,
  };
  if (options.marker !== false) {
    console.info(
      `TN_ADD_SLICES added=${String(added)} total=${String(total)} slices=${String(slices)} ` +
        `sliceSize=${String(report.sliceSize)} overridden=${String(countSlices)} ` +
        `budgetMs=${String(sliceBudgetMs ?? "none")} ` +
        `stopped=${String(stopped)} ms=${report.elapsedMs.toFixed(1)}`,
    );
  }
  return report;
}

/**
 * Load a list with bounded concurrency, and hand the results back **in the input's order**.
 *
 * The ordering is the whole point and has no override. `Promise.all` already keeps order but runs
 * everything at once; a hand-rolled worker pool bounds the lanes but pushes results as they land,
 * so the array comes back in completion order — whatever the network happened to return. A game
 * that picks from that list positionally then places a different model in the same spot on every
 * load, and its world is never the same twice. That defect shipped in a real game and is why this
 * writes each result to its item's own index and never appends.
 *
 * Fails closed like `Promise.all`: the first rejection rejects the call, and no lane starts a load
 * it had not already begun.
 *
 * @situation load many models or textures in parallel instead of one at a time
 * @situation keep a loading screen moving while a list of assets downloads
 * @example
 * const species = await loadAll(names, (name) => ctx.assets.model(`flora/${name}.glb`), {
 *   onProgress: ({ settled, total }) => setProgress(settled / total),
 * });
 */
export async function loadAll<TIn, TOut>(
  items: readonly TIn[],
  load: (item: TIn, index: number) => Promise<TOut>,
  options: ILoadAllOptions = {},
): Promise<TOut[]> {
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  assertWholeAtLeastOne(concurrency, "concurrency", "TN_LOAD_ALL_CONCURRENCY_INVALID");
  const concurrencyOverridden = options.concurrency !== undefined;
  const yieldFrame = options.yieldFrame ?? yieldToHost;
  const startedAt = now();
  const total = items.length;

  const results = new Array<TOut>(total);
  // Lanes pull from one shared cursor rather than taking a contiguous chunk each: a chunked split
  // runs at the speed of the slowest item in each chunk, and asset lists routinely range from a
  // 40 kB clover to a 4 MB pine.
  let next = 0;
  let settled = 0;
  let failed = false;

  const lane = async (): Promise<void> => {
    for (;;) {
      // A lane that keeps pulling after a sibling has failed spends bandwidth on a load whose
      // result is already going to be thrown away.
      if (failed) return;
      const index = next;
      next += 1;
      if (index >= total) return;
      try {
        // The slot, never a push. See this function's doc comment.
        results[index] = await load(items[index] as TIn, index);
      } catch (error) {
        failed = true;
        throw error;
      }
      settled += 1;
      options.onProgress?.({ settled, total });
      await yieldFrame();
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => lane()));

  if (options.marker !== false) {
    console.info(
      `TN_LOAD_ALL items=${String(total)} concurrency=${String(concurrency)} ` +
        `overridden=${String(concurrencyOverridden)} ms=${(now() - startedAt).toFixed(1)}`,
    );
  }
  return results;
}

type ProgressManager = Pick<import("three").LoadingManager, "onProgress">;
type ProgressObserver = {
  previous: ProgressManager["onProgress"];
  notify: NonNullable<ProgressManager["onProgress"]>;
  scopes: Set<() => void>;
};

const observers = new WeakMap<ProgressManager, ProgressObserver>();

function observeFiles(manager: ProgressManager, count: () => void): () => void {
  let observer = observers.get(manager);
  if (!observer || observer.notify !== manager.onProgress) {
    const previous = manager.onProgress;
    const scopes = new Set<() => void>();
    const notify = (url: string, loaded: number, total: number): void => {
      for (const increment of scopes) increment();
      previous?.call(manager, url, loaded, total);
    };
    observer = { previous, notify, scopes };
    observers.set(manager, observer);
    manager.onProgress = notify;
  }
  const current = observer;
  current.scopes.add(count);
  return () => {
    current.scopes.delete(count);
    if (current.scopes.size || observers.get(manager) !== current) return;
    if (manager.onProgress === current.notify) manager.onProgress = current.previous;
    observers.delete(manager);
  };
}

/** Report external file completions and custom work to an existing startup hold. */
export function trackStartupLoads(
  startup: Pick<import("./scene.js").IStartupStatus, "hold">,
  manager: ProgressManager,
  label: string,
  budgetMs?: number,
): { readonly files: number; advance(): void; finish(): void } {
  let files = 0;
  let chunks = 0;
  let finished = false;
  let resolve!: () => void;
  const done = new Promise<void>((complete) => {
    resolve = complete;
  });
  const detach = observeFiles(manager, () => {
    files += 1;
  });
  const finish = (): void => {
    if (finished) return;
    finished = true;
    detach();
    resolve();
  };
  try {
    startup.hold(label, done, budgetMs, () => files + chunks, finish);
  } catch (error) {
    finish();
    throw error;
  }
  return {
    get files() {
      return files;
    },
    advance() {
      if (!finished) chunks += 1;
    },
    finish,
  };
}
