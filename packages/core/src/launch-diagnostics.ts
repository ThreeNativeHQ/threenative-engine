/**
 * Why a launch stopped, said where the player can read it.
 *
 * A launch can fail when a scene load rejects, progress stops moving, or the GPU device is
 * lost. Without a report, the player sees a loading layer while the actionable error stays
 * on stdout or in a discarded scene-transition promise.
 *
 * So the failure is reported as text, once, through `onLaunchFailure` — and core stops there. Core
 * cannot draw it: on the native host `document` is a Three.js compatibility stub whose
 * `appendChild` is a no-op, so an overlay written here would be invisible on exactly the target
 * that needs it. The page owns the presentation (and the copy-to-clipboard button players are
 * asked for when they report a launch that hung); this owns the noticing and the wording.
 */

/** What failed: startup progress, a rejected scene load/start, or a lost GPU device. */
export type LaunchFailureKind =
  | "stalled"
  | "device-lost"
  | "load-failed"
  | "scene-load-failed"
  | "start-failed";

const MARKERS: Readonly<Record<LaunchFailureKind, string>> = {
  stalled: "TN_STARTUP_STALLED",
  "device-lost": "TN_DEVICE_LOST",
  "load-failed": "TN_STARTUP_FAILED",
  "scene-load-failed": "TN_SCENE_LOAD_FAILED",
  "start-failed": "TN_START_FAILED",
};

export interface ILaunchFailure {
  readonly kind: LaunchFailureKind;
  /** One human sentence, already naming the numbers — this is what the Copy button copies. */
  readonly message: string;
}

const listeners = new Set<(failure: ILaunchFailure) => void>();
/** One report per kind: a stalled launch keeps stalling, and a wall of identical panels helps no one. */
const reported = new Set<LaunchFailureKind>();

/**
 * Called for every launch failure the engine notices, with the message to show the player.
 *
 * @situation show the player why the game stopped loading instead of leaving the loading screen up
 * @situation report a stalled launch or a lost GPU device in the game's own UI
 * @example const off = onLaunchFailure((failure) => shell.loading({ failure: failure.message }));
 */
export function onLaunchFailure(listener: (failure: ILaunchFailure) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Forget what has been reported. Tests and a restarting host need a clean slate. */
export function resetLaunchFailures(): void {
  reported.clear();
  revealed = false;
  memoryRemedy = undefined;
  refusal = NEVER;
  finalRefused = undefined;
  reloadCommitted = false;
}

/** True once startup revealed the world: a failure after it is gameplay, never a reason to change engines. */
let revealed = false;
/** This realm's GPU-memory reload: switched off by the game, under way, or refused by the worker's page. */
let memoryRemedy: "off" | "reloading" | "refused" | undefined;

/**
 * A reload another realm performs (the worker game's page). It settles only with why the page could
 * not reload; while the page reloads it never settles. A route that returns nothing is never answered.
 */
export type ReloadRoute = (reason: string, line?: string) => Promise<string> | undefined;
const NEVER = new Promise<string>(() => undefined);
/** The answer to the reload this realm asked for last: why it was refused, or never. */
let refusal: Promise<string> = NEVER;
/** Why the page could not open the Three.js engine: the final attempt was asked for and refused. */
let finalRefused: string | undefined;

/**
 * Waits on the reload this realm just asked for: never returns while the page reloads, and returns
 * why when a worker's page refused it or did not answer, so the caller takes its next remedy.
 */
export function whileReloading(): Promise<string> {
  return refusal;
}

/** Startup revealed the world. From here on no failure fails over to the Three.js engine. */
export function markLaunchRevealed(): void {
  revealed = true;
}

export function reportLaunchFailure(failure: ILaunchFailure): void {
  if (reported.has(failure.kind)) return;
  // The Wasm engine could not start: the Three.js engine is the final attempt, and the page reloads into it.
  // A worker's page can still refuse that reload: then this failure is reported after all, with why.
  if (failOverToThreeEngine(failure.message)) {
    void whileReloading().then(() => reportLaunchFailure(failure));
    return;
  }
  // A launch that failed to start or load stops making progress too; that stall is not news.
  if (
    failure.kind === "stalled" &&
    (reported.has("load-failed") ||
      reported.has("scene-load-failed") ||
      reported.has("start-failed"))
  )
    return;
  reported.add(failure.kind);
  // On the Three.js page a failover opened, the player's report names both engines' reasons.
  const earlier = engineFallbackReason();
  let shown =
    earlier === undefined || failure.message.includes(earlier)
      ? failure
      : { ...failure, message: `${failure.message}\nThe Wasm engine failed first: ${earlier}` };
  if (finalRefused !== undefined && !shown.message.includes(finalRefused))
    shown = {
      ...shown,
      message: `${shown.message}\nThe page could not reload into the Three.js engine, the final attempt: ${finalRefused}`,
    };
  console.error(`${MARKERS[failure.kind]}: ${shown.message}`);
  for (const listener of listeners) listener(shown);
}

export interface IStallWatchOptions {
  /** 0..1, monotonic — `ctx.startup.progress`. */
  readonly progress: () => number;
  /** Monotonic completed work units, independent of the displayed percentage. Never elapsed time. */
  readonly workProgress?: () => number;
  /** What is still loading, so the report names it rather than saying "something". */
  readonly pending: () => readonly string[];
  /** How long progress may stand still before this is a failure. */
  readonly stallMs: number;
  readonly now?: () => number;
  readonly setInterval?: (callback: () => void, ms: number) => unknown;
  readonly clearInterval?: (handle: unknown) => void;
}

/**
 * Reports when startup progress stops moving. Returns the stop function; call it at readiness.
 *
 * Polled rather than driven by frames on purpose: the failure this catches is precisely a launch
 * whose frames have become rare, and a frame-driven check would go quiet with them. It still needs
 * the loop to yield — a JavaScript callback that never returns cannot be observed from JavaScript,
 * and that one is the host's `TN_SLOW_PHASE` to report.
 */
export function watchStartupStall(options: IStallWatchOptions): () => void {
  const now = options.now ?? (() => Date.now());
  const start = options.setInterval ?? ((callback, ms) => setInterval(callback, ms));
  const stop = options.clearInterval ?? ((handle) => clearInterval(handle as never));
  if (!(options.stallMs > 0)) {
    throw new Error(`TN_STARTUP_STALL_MS_INVALID: stallMs must be > 0, got ${options.stallMs}`);
  }
  let lastProgress = options.progress();
  let lastWork = options.workProgress?.() ?? 0;
  let lastMovedAt = now();
  const began = lastMovedAt;
  const handle = start(
    () => {
      const progress = options.progress();
      const work = options.workProgress?.() ?? 0;
      // A background tab pauses frames, and the startup compile runs on frames: 18 launches of one
      // game reported TN_STARTUP_STALLED at 80% with nothing outstanding (0.3.36). Hidden time is
      // not a stall, so the clock restarts when the tab is shown again.
      if (
        (globalThis as { document?: { visibilityState?: string } }).document?.visibilityState ===
        "hidden"
      ) {
        lastMovedAt = now();
        return;
      }
      if (progress > lastProgress || (Number.isFinite(work) && work > lastWork)) {
        lastProgress = Math.max(lastProgress, progress);
        if (Number.isFinite(work)) lastWork = Math.max(lastWork, work);
        lastMovedAt = now();
        return;
      }
      const stillMs = now() - lastMovedAt;
      if (stillMs < options.stallMs) return;
      const waiting = options.pending();
      const named =
        waiting.length === 0
          ? "nothing — no asset or startup hold is outstanding"
          : waiting.slice(0, 8).join(", ");
      const more = waiting.length > 8 ? ` (+${waiting.length - 8} more)` : "";
      reportLaunchFailure({
        kind: "stalled",
        message:
          `The game stopped loading. No startup work has advanced at ${(progress * 100).toFixed(1)}% for ` +
          `${Math.round(stillMs / 1000)}s, ${Math.round((now() - began) / 1000)}s into the launch.\n` +
          `Still loading: ${named}${more}`,
      });
      stop(handle);
    },
    Math.max(250, Math.min(options.stallMs / 4, 5000)),
  );
  return () => stop(handle);
}

/**
 * Reports a lost GPU device. Every backend that can lose one exposes the same `device.lost`
 * promise; a renderer that has no device yet (or never will) is not an error here.
 *
 * `destroyedByGame` says whether the game itself shut the renderer down. Only then is a
 * `destroyed` loss quiet: headless Chromium on SwiftShader destroys the device at the first canvas
 * present while the game runs, and that read as a shutdown and was reported nowhere.
 */
export function watchDeviceLoss(
  device: { lost?: Promise<{ reason?: string; message?: string }> } | undefined,
  destroyedByGame: () => boolean = () => false,
  reloadOnGpuMemoryLoss = true,
): void {
  const lost = device?.lost;
  if (lost === undefined) return;
  void lost.then((info) => {
    // `reason: "destroyed"` after the game stopped is the shutdown path: it asked for it.
    if (info?.reason === "destroyed" && destroyedByGame()) return;
    // A real loss always says something — WebGPU requires a reason, and Dawn fills in a message.
    // A resolution carrying neither is a host stub settling its own placeholder promise, which the
    // desktop host does at loop start; reporting that would cry wolf on every launch.
    if (info?.reason === undefined && (info?.message === undefined || info.message === "")) return;
    const cause =
      "Nothing can be drawn after this. The usual causes are another process holding the GPU's " +
      "memory, a driver reset, or a single submission that ran long enough to be killed.";
    const named = info?.reason === undefined ? "" : ` (${info.reason})`;
    reportLaunchFailure({
      kind: "device-lost",
      message: `The GPU device was lost${named}: ${info?.message ?? "no reason given"}\n${cause}`,
    });
    reloadAfterGpuMemoryLoss(info?.message ?? "", reloadOnGpuMemoryLoss);
  });
}

/**
 * A message that names GPU memory running out. It is the one device fault a fresh page recovers
 * from: other pages (a dev server's reload storm, a closed tab) held the memory, and they let go.
 */
export const GPU_MEMORY_EXHAUSTED =
  /vkAllocateMemory|OUT_OF_DEVICE_MEMORY|out of (?:device )?memory/iu;

/** Long enough for a closing page's GPU process to free its memory, short enough to read as one load. */
export const GPU_MEMORY_SETTLE_MS = 400;

const GPU_MEMORY_RELOAD_KEY = "threenative.gpuMemoryReload";

/** A worker's route to its page: a worker has neither `location.reload` nor `sessionStorage`. */
let routeReload: ReloadRoute | undefined;

/** Sends this realm's GPU-memory reload elsewhere (the worker game's page); `undefined` clears it. */
export function routeGpuMemoryReload(route: ReloadRoute | undefined): void {
  routeReload = route;
}

/**
 * Reloads the page once after the GPU ran out of memory, so the game comes back without the player
 * pressing F5. `sessionStorage` remembers the reload for the tab, so a GPU that stays full cannot
 * loop the page; a realm with no page, or storage that refuses the write, never reloads. Every
 * outcome is reported as `TN_GPU_MEMORY_RELOAD`. `renderer.reloadOnGpuMemoryLoss: false` is the
 * named override. Returns whether a reload was asked for.
 */
export function reloadAfterGpuMemoryLoss(reason: string, enabled = true): boolean {
  if (!GPU_MEMORY_EXHAUSTED.test(reason)) return false;
  if (!enabled) {
    memoryRemedy = "off";
    console.warn(
      `TN_GPU_MEMORY_RELOAD: off (renderer.reloadOnGpuMemoryLoss: false); reload the page to recover. ${reason}`,
    );
    return false;
  }
  refusal = NEVER;
  if (routeReload !== undefined) {
    memoryRemedy = "reloading";
    refusal = (routeReload(reason) ?? NEVER).then((why) => {
      memoryRemedy = "refused";
      return `the page refused the GPU-memory reload: ${why}`;
    });
    return true;
  }
  if (!reloadPageOnce(reason)) return false;
  memoryRemedy = "reloading";
  return true;
}

/** The page half of {@link reloadAfterGpuMemoryLoss}: the guard, the report and the reload. */
export function reloadPageOnce(reason: string): boolean {
  const page = globalThis as {
    location?: { reload?: () => void };
    sessionStorage?: Pick<Storage, "getItem" | "setItem">;
  };
  const reload = page.location?.reload;
  if (typeof reload !== "function" || page.sessionStorage === undefined) return false;
  try {
    if (page.sessionStorage.getItem(GPU_MEMORY_RELOAD_KEY) !== null) {
      console.warn(
        `TN_GPU_MEMORY_RELOAD: this tab already reloaded once for GPU memory, so it does not again; close other GPU-heavy tabs and reload. ${reason}`,
      );
      return false;
    }
    page.sessionStorage.setItem(GPU_MEMORY_RELOAD_KEY, String(Date.now()));
  } catch {
    return false; // No guard, no reload: an unguarded reload is a loop waiting to happen.
  }
  console.warn(
    `TN_GPU_MEMORY_RELOAD: the GPU ran out of memory; reloading this page once in ${GPU_MEMORY_SETTLE_MS} ms. ${reason}`,
  );
  setTimeout(() => reload.call(page.location), GPU_MEMORY_SETTLE_MS);
  return true;
}

/**
 * Session storage flag set before reloading a failed WebGPU tab into WebGL2 fallback. The web-engine module
 * (create-threenative) reads it and binds the upstream Three.js engine for the whole page.
 */
export const WEBGL_FALLBACK_RELOAD_KEY = "tnWebglFallback";

/** Session storage: why the Wasm engine failed, so the Three.js page's report names it too. */
export const ENGINE_FALLBACK_REASON_KEY = "tnEngineFallbackReason";

/** A failure the Wasm engine or its facade named: the code a Three.js engine page never produces. */
const WASM_ENGINE_CODE = /\bTN_(?:WASM|NATIVE|ABI)_[A-Z0-9_]+/u;

/** The Wasm engine's failure this tab failed over from, on the Three.js page that followed it. */
function engineFallbackReason(): string | undefined {
  const page = globalThis as {
    __tnWebEngineFallback?: unknown;
    sessionStorage?: Pick<Storage, "getItem">;
  };
  if (typeof page.__tnWebEngineFallback !== "string") return undefined;
  try {
    return page.sessionStorage?.getItem(ENGINE_FALLBACK_REASON_KEY) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The final startup attempt (owner, 2026-12-13): "if all fallback or remediation fail, the threejs engine
 * should be the final try". The Wasm engine first runs every recovery it owns (the renderer's WebGL2 and
 * memory retries, the GPU-memory reload, its texture-format alternatives). When the launch still fails
 * with a Wasm engine code before the world is revealed, the page reloads once into the Three.js engine:
 * a reload, so no listener, loop, worker or late completion of the failed engine outlives it. Returns
 * whether the page is reloading.
 *
 * Never fails over: after the reveal (gameplay errors stay gameplay errors), a page already on the
 * Three.js engine (an explicit `engine: "threejs"` build, or the page this opened), a realm with no page,
 * or a tab that already did. A GPU owed its one memory reload gets it first (unless the game switched it
 * off), whichever path reported the failure.
 */
export function failOverToThreeEngine(
  reason: string,
  report: (line: string) => void = console.warn,
): boolean {
  if (revealed || finalRefused !== undefined || !WASM_ENGINE_CODE.test(reason)) return false;
  const page = globalThis as {
    __tnWebEngineFallback?: unknown;
    sessionStorage?: Pick<Storage, "getItem">;
  };
  if (typeof page.__tnWebEngineFallback === "string") return false;
  // The memory reload is the Wasm engine's own remedy: under way, it owns the page; owed, it runs first.
  if (memoryRemedy === "reloading") return true;
  if (memoryRemedy === undefined && reloadAfterGpuMemoryLoss(reason)) return true;
  return reloadIntoWebglFallback(
    reason,
    true,
    report,
    `TN_ENGINE_FALLBACK: the Wasm engine could not start, so this page reloads once into the Three.js engine, the final attempt: ${reason}`,
  );
}

/** This page asked the browser to reload it into the fallback: what still runs here draws on an engine that failed. */
let reloadCommitted = false;

/** True once this page committed to its fallback reload; its frame loop stops drawing on the failed engine. */
export function pageReloadCommitted(): boolean {
  return reloadCommitted;
}

/** A worker's route to its page for WebGL2 fallback reloads: a worker has neither `location.reload` nor `sessionStorage`. */
let routeWebglFallback: ReloadRoute | undefined;

/** Sends this realm's WebGL2 fallback reload elsewhere (the worker game's page); `undefined` clears it. */
export function routeWebglFallbackReload(route: ReloadRoute | undefined): void {
  routeWebglFallback = route;
}

/**
 * Reloads the page once into WebGL2 fallback after WebGPU failed mid-boot, guarded by
 * `sessionStorage` so a tab never reloads in a loop.
 */
export function reloadPageIntoWebglFallback(
  reason: string,
  report: (line: string) => void = console.warn,
  line = `TN_RENDERER_FALLBACK_RELOAD: reloading into the Three.js engine after: ${reason}`,
): boolean {
  const page = globalThis as {
    __tnWebEngineFallback?: unknown;
    location?: { reload?: () => void };
    sessionStorage?: Pick<Storage, "getItem" | "setItem">;
  };
  const reload = page.location?.reload;
  if (typeof reload !== "function" || page.sessionStorage === undefined) return false;
  // The page already runs the fallback and spent the one-shot flag on load (PRD-984): never again.
  if (typeof page.__tnWebEngineFallback === "string") return false;
  try {
    if (page.sessionStorage.getItem(WEBGL_FALLBACK_RELOAD_KEY) === "1") return false;
    page.sessionStorage.setItem(WEBGL_FALLBACK_RELOAD_KEY, "1");
    page.sessionStorage.setItem(ENGINE_FALLBACK_REASON_KEY, reason);
  } catch {
    return false;
  }
  report(line);
  reloadCommitted = true;
  reload.call(page.location);
  return true;
}

/**
 * Reloads into WebGL2 fallback on WebGPU boot refusal (or asks the worker host page to reload).
 * Respects `renderer.reloadOnGpuMemoryLoss: false` and the once-per-tab guard.
 */
export function reloadIntoWebglFallback(
  reason: string,
  enabled = true,
  report?: (line: string) => void,
  line?: string,
): boolean {
  if (!enabled) return false;
  refusal = NEVER;
  if (routeWebglFallback !== undefined) {
    refusal = (routeWebglFallback(reason, line) ?? NEVER).then((why) => {
      finalRefused = why;
      return `the page could not reload into the Three.js engine: ${why}`;
    });
    return true;
  }
  return reloadPageIntoWebglFallback(reason, report, line);
}

/** Preserve the actual loader error for the shell and playtest console diagnostics. */
export function reportSceneLoadFailure(error: unknown): void {
  reportLaunchFailure({
    kind: "load-failed",
    message: error instanceof Error ? error.message : String(error),
  });
}
