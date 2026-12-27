/**
 * The part of the developer menu (PRD-1044) that every web game carries: the two shortcuts, the
 * latest engine report, recent warnings and the notice after a fallback to Three.js. The panel and
 * the recorder are `dev-menu-panel.ts`, a chunk of their own that loads on first use.
 */
import { readLaunchFlag } from "./debug.js";
import { unwatchSpeakers, watchSpeakers } from "./dev-menu-sound.js";
import type { IFrameBudgetWindow } from "./frame-budget.js";
import type { IGpuClassification } from "./gpu-class.js";
import { hostDocument } from "./platform.js";

export interface IDevMenuReport {
  readonly backend: string;
  readonly engine: string;
  readonly fallbackReason?: string;
  readonly gpu?: IGpuClassification;
  readonly window: IFrameBudgetWindow;
}

export interface IShortcut {
  readonly alt: boolean;
  readonly code: string;
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly shift: boolean;
}

export interface IDevMenuSettings {
  readonly menu: IShortcut;
  readonly record: IShortcut;
  readonly video: boolean;
}

export interface IDevMenuLogLine {
  readonly at: number;
  readonly level: "error" | "warn";
  readonly text: string;
}

export const DEV_MENU_STORAGE_KEY = "threenative.devMenu";
export const DEV_MENU_DEFAULTS: IDevMenuSettings = {
  menu: { alt: false, code: "Backquote", ctrl: true, meta: false, shift: true },
  record: { alt: false, code: "Digit9", ctrl: true, meta: false, shift: true },
  video: true,
};
const LOG_LINES = 100;
watchSpeakers();
/** True while the panel waits for new keys, so a press that is a shortcut now is stored, not obeyed. */
export const keyCapture = { active: false };
/** Pictures the engine drew. It skips one when the GPU falls behind, and then its canvas may read back black. */
export const enginePictures = { drawn: 0 };
/** True while the recorder runs. It takes time that the game does not take, so no window counts as a slow game then. */
export const recorderRuns = { active: false };

const listeners = new Set<(report: IDevMenuReport) => void>();
export const devMenuLog: IDevMenuLogLine[] = [];
let latest: IDevMenuReport | undefined;

/** The latest closed frame-budget window. A worker game's page receives it from `worker.ts`. */
export function noteDevMenuReport(report: IDevMenuReport): void {
  latest = report;
  for (const listener of listeners) listener(report);
}

export function latestDevMenuReport(): IDevMenuReport | undefined {
  return latest;
}

export function onDevMenuReport(listener: (report: IDevMenuReport) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What a worker game told its page: the worker has the fallback mark, the page has none. */
let workerFallback: string | undefined;
/** The engine this realm runs, and why it is not the Wasm engine when that one failed. */
export function runningEngine(): { readonly engine: string; readonly fallbackReason?: string } {
  const host = globalThis as Record<string, unknown>;
  const reason = host.__tnWebEngineFallback ?? workerFallback;
  if (typeof reason === "string") return { engine: "threejs", fallbackReason: reason };
  return { engine: host.__TN_ENGINE__ === "threejs" ? "threejs" : "wasm" };
}

/** A usable shortcut needs a modifier or a function key: a plain key belongs to the game. */
export function isShortcut(value: unknown): value is IShortcut {
  if (typeof value !== "object" || value === null) return false;
  const { alt, code, ctrl, meta, shift } = value as Record<string, unknown>;
  if (typeof code !== "string" || !/^[A-Za-z0-9]{1,32}$/u.test(code)) return false;
  if (/^(?:Control|Shift|Alt|Meta)(?:Left|Right)$/u.test(code)) return false;
  if (![alt, ctrl, meta, shift].every((held) => typeof held === "boolean")) return false;
  return alt === true || ctrl === true || meta === true || /^F\d{1,2}$/u.test(code);
}

export function sameShortcut(a: IShortcut, b: IShortcut): boolean {
  return (
    a.code === b.code &&
    a.alt === b.alt &&
    a.ctrl === b.ctrl &&
    a.meta === b.meta &&
    a.shift === b.shift
  );
}

export function shortcutOf(event: KeyboardEvent): IShortcut {
  return {
    alt: event.altKey,
    code: event.code,
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    shift: event.shiftKey,
  };
}

/** Stored settings, field by field: a damaged or older entry falls back to its default. */
export function readDevMenuSettings(): IDevMenuSettings {
  try {
    const stored: unknown = JSON.parse(
      globalThis.localStorage?.getItem(DEV_MENU_STORAGE_KEY) ?? "{}",
    );
    const { menu, record, video } = (stored ?? {}) as Record<string, unknown>;
    return {
      menu: isShortcut(menu) ? menu : DEV_MENU_DEFAULTS.menu,
      record: isShortcut(record) ? record : DEV_MENU_DEFAULTS.record,
      video: typeof video === "boolean" ? video : DEV_MENU_DEFAULTS.video,
    };
  } catch {
    return DEV_MENU_DEFAULTS;
  }
}

/** What a player reads after a fallback, or `undefined` when there is nothing to tell. */
export function fallbackNotice(
  reason: string | undefined,
): { readonly restart: boolean; readonly text: string } | undefined {
  if (reason === undefined || /tnWebglFallback=1|forced WebGL2/u.test(reason)) return undefined;
  const slower = "The game runs on its slower backup engine (Three.js)";
  if (/WebGPU (?:is )?not (?:supported|available)/u.test(reason))
    return { restart: false, text: `${slower}: this browser gave it no WebGPU.` };
  if (/memory|lost|dropped/iu.test(reason))
    return {
      restart: true,
      text: `${slower}: the graphics card stopped or ran out of memory. Close other games and tabs, then restart.`,
    };
  return { restart: true, text: `${slower}: the fast engine did not start.` };
}

function showFallbackNotice(document: Document, reason: string | undefined): void {
  if ((globalThis.navigator as { webdriver?: boolean } | undefined)?.webdriver === true) return;
  const notice = fallbackNotice(reason);
  if (notice === undefined) return;
  const bar = document.createElement("div");
  bar.id = "tn-engine-fallback";
  bar.setAttribute("role", "alert");
  // `all:initial` keeps the game's own style sheet off the notice.
  bar.style.cssText =
    "all:initial;position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483646;max-width:min(92vw,640px);display:flex;gap:12px;align-items:center;padding:8px 12px;border-radius:6px;background:#3a2a00;color:#ffe9b0;font:14px/1.4 system-ui,sans-serif";
  bar.append(notice.text);
  const button = (label: string, act: () => void): void => {
    const element = document.createElement("button");
    element.textContent = label;
    element.style.cssText =
      "all:initial;flex:none;padding:4px 10px;border:1px solid currentColor;border-radius:4px;background:none;color:inherit;font:inherit;cursor:pointer";
    element.addEventListener("click", act);
    bar.append(element);
  };
  if (notice.restart) button("Restart", () => globalThis.location.reload());
  button("Close", () => bar.remove());
  document.body.append(bar);
}

/**
 * Text for the log. A game may print anything, and `String` throws for an object without a
 * prototype, so a value that refuses becomes its type.
 */
function logText(args: readonly unknown[]): string {
  return args
    .map((arg) => {
      try {
        return String(arg);
      } catch {
        return `[${typeof arg}]`;
      }
    })
    .join(" ")
    .slice(0, 600);
}

let uninstall: (() => void) | undefined;

/** A worker game's route to its page, which owns the keyboard and the DOM the menu needs. */
let pageRoute: ((fallbackReason: string | undefined) => void) | undefined;

export function routeDevMenuToPage(route: typeof pageRoute): void {
  pageRoute = route;
}

/**
 * Installs the shortcuts on a browser page. A worker game asks its page to do it, so its own
 * `devMenu: false` also counts there. A native host and a second call do nothing.
 */
export function installDevMenu(
  enabled: boolean | undefined,
  fallbackReason = runningEngine().fallbackReason,
): void {
  if (enabled === false) {
    unwatchSpeakers();
    return;
  }
  if (pageRoute !== undefined) {
    pageRoute(fallbackReason);
    return;
  }
  const protocol = globalThis.location?.protocol;
  const page = hostDocument();
  if (
    uninstall !== undefined ||
    page?.body == null ||
    // An older native host has a `file:` location and a stub document that cannot draw the panel.
    (globalThis as Record<string, unknown>).__THREENATIVE_NATIVE__ !== undefined ||
    !/^(?:https?|file):$/u.test(protocol ?? "")
  )
    return;
  workerFallback = fallbackReason;

  const run = (action: "openPanel" | "togglePanel" | "toggleRecording"): void => {
    import("./dev-menu-panel.js")
      .then((panel) => panel[action]())
      .catch((error: unknown) => console.warn("TN_DEV_MENU_FAILED:", error));
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.repeat || keyCapture.active) return;
    const settings = readDevMenuSettings();
    const pressed = shortcutOf(event);
    const action = sameShortcut(pressed, settings.menu)
      ? "togglePanel"
      : sameShortcut(pressed, settings.record)
        ? "toggleRecording"
        : undefined;
    if (action === undefined) return;
    // The game must not read the same press as crouch, run or a weapon slot.
    event.preventDefault();
    event.stopImmediatePropagation();
    run(action);
  };

  const original = { error: console.error, warn: console.warn };
  const wrapped = { ...original };
  for (const level of ["error", "warn"] as const) {
    wrapped[level] = (...args: unknown[]) => {
      original[level].apply(console, args);
      devMenuLog.push({ at: Math.round(performance.now()), level, text: logText(args) });
      if (devMenuLog.length > LOG_LINES) devMenuLog.shift();
    };
    console[level] = wrapped[level];
  }
  globalThis.addEventListener("keydown", onKey, { capture: true });
  showFallbackNotice(page, fallbackReason);
  if (readLaunchFlag({ environment: "TN_MENU", query: "tnMenu" })) run("openPanel");

  uninstall = () => {
    globalThis.removeEventListener("keydown", onKey, { capture: true });
    // Someone who wrapped the console after us keeps their wrapper.
    for (const level of ["error", "warn"] as const)
      if (console[level] === wrapped[level]) console[level] = original[level];
    page.getElementById("tn-engine-fallback")?.remove();
  };
}

export function uninstallDevMenu(): void {
  uninstall?.();
  uninstall = undefined;
  workerFallback = undefined;
}
