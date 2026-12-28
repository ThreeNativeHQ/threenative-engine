/**
 * Reports this game's own failure markers (`TN_*` codes) to ThreeNative (PRD-905), so the code a
 * player hits reaches the team without a bug report: a `console.warn` / `console.error` carrying a
 * `TN_` code, an `error` event or an `unhandledrejection` sends one small event.
 *
 * Dev runs only (PRD-918): a production build (a page carrying `__TN_BUILD_ID__`, or a bundle
 * whose launch is not a dev one) prints `TN_TELEMETRY off (prod)` and installs nothing, so no
 * player's machine ever sends an event. On by default in dev, with a named opt-out per seam:
 * `defineGame({ telemetry: false })`, `telemetry: { crashReports: false }` in
 * `threenative.config.ts` (the Dev Dashboard's switch, written as `__THREENATIVE_TELEMETRY__`),
 * `TN_TELEMETRY=0` (environment, `?tnTelemetry=0`, `__THREENATIVE_TELEMETRY__`) and
 * `DO_NOT_TRACK=1`. A playtest runner's or an automated browser's launch is off unless it asks with
 * `tnTelemetry=1`. The one boot line names the seam that turned it off.
 *
 * What leaves is the event the PRD's schema spells: code, level, scrubbed message, game name, engine
 * version, platform, renderer engine, mode and a per-session id. On the web the message ends with the
 * browser's name and major version (` [firefox 146]`): the ingest route takes these nine fields and 200
 * characters of message and refuses anything else, so a tenth field would lose every event. Never a stack, a URL, a path or a
 * person. Telemetry never throws, never sends one event twice and never sends more than 50 a session.
 */
import { INIT_GLOBAL } from "./config-marker.js";
import { type ILaunchFlagSpec, readLaunchFlag } from "./debug.js";
import { isDevLaunch } from "./game-dev-tools.js";
import { CONSOLE_MARKER } from "./generated/console-markers.js";
import { getPlatform } from "./platform.js";
import { SCENE_WARNING_MARKER } from "./profiling/scene-warning.js";
import { CORE_VERSION } from "./version.js";

const ENDPOINT = "https://threenative.com/api/telemetry";
const ENDPOINT_ORIGIN = new URL(ENDPOINT).origin;
/** The engine's marker vocabulary: `TN_SCENE_WARNING`, `TN_ASSET_FAILED`, … */
const MARKER = /\bTN_[A-Z0-9_]+/u;
const SESSION_START = "TN_SESSION_START";
const PREVIOUS_CRASH = "TN_NATIVE_CRASH_PREVIOUS";
const BREADCRUMB =
  /^signal=[1-9]\d{0,2} version=(\d{1,6}\.\d{1,6}\.\d{1,6}) platform=(linux|macos|windows) utc=[1-9]\d{0,11}$/u;
// Dev diagnostics the engine prints on purpose: they carry a `TN_` marker without being a fault,
// so reporting them spent a session's budget on noise (PRD-951). The two the perf tooling parses come
// from the generated table: a hand-typed copy of a parsed marker drifts, and console-markers.spec.ts
// fails on it.
const NON_FAULT_MARKERS = new Set([
  "TN_STARTUP_OFFSCREEN_BYTES",
  "TN_ASSET_UNUSED",
  CONSOLE_MARKER.bridgeCensus,
  "TN_PROGRAM_LATE",
  "TN_NATIVE_MATERIAL_APPROXIMATED",
  CONSOLE_MARKER.frameBudget,
  // A freeze is for the agent on this computer (PRD-459): it goes to the dev server's own file, never to ThreeNative.
  CONSOLE_MARKER.frameHitch,
]);
const MAX_EVENTS = 50;
const MAX_MESSAGE = 200;
/**
 * The most text one warning costs: arguments are read, and the marker and scrub patterns run, over
 * this prefix only. A 4 KB warning repeated each frame cost 69 µs a call unbounded (PRD-905).
 */
const MAX_SCAN = 512;
/** Raw warning prefixes remembered per session, so a repeat skips the scrub; bounded memory. */
const MAX_SEEN = 256;
const MAX_NAME = 64;

/**
 * The opt-out seams, in the order they are checked: the first one that says off is the one the boot
 * line names. Each spec reads one seam only, so the answer can name it. `TN_TELEMETRY` and the two
 * engine seams are opt-outs whose value says off; `DO_NOT_TRACK` is the W3C spelling, where setting
 * it at all (`DO_NOT_TRACK=1`) is the refusal, so it reads as an opt-in asked "on".
 */
const OVERRIDES: ReadonlyArray<
  readonly [override: string, spec: ILaunchFlagSpec, askedFor: "on" | "off"]
> = [
  ["TN_TELEMETRY", { environment: "TN_TELEMETRY", query: "" }, "off"],
  ["?tnTelemetry=0", { environment: "", query: "tnTelemetry" }, "off"],
  [
    "__THREENATIVE_TELEMETRY__",
    { environment: "", query: "", global: "__THREENATIVE_TELEMETRY__" },
    "off",
  ],
  ["DO_NOT_TRACK", { environment: "DO_NOT_TRACK", query: "" }, "on"],
];

/** `TN_TELEMETRY=1`, `?tnTelemetry=1` or the global set true: the one way back on under a runner. */
const ON_FLAG: ILaunchFlagSpec = {
  environment: "TN_TELEMETRY",
  global: "__THREENATIVE_TELEMETRY__",
  query: "tnTelemetry",
};

type ConsoleMethod = (...args: unknown[]) => void;
type NativeTelemetry = (url: string, method: "POST", body: string) => void;
type Level = "error" | "warn" | "info";
type Listener = (event: unknown) => void;
/** `read` runs only when an event can still be sent, so a capped session reads no argument. */
type Report = (level: Level, read: () => string | undefined) => void;

/** The console methods install replaced, as they were before. */
interface IConsoleScope {
  warn: ConsoleMethod;
  error: ConsoleMethod;
}

/** The event target a host gives as its global, when it has one. */
interface IListenable {
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
}

interface ISession {
  readonly sent: Set<string>;
  readonly seen: Set<string>;
  readonly startupFaults: Set<string>;
  readonly id: string;
  events: number;
}

interface IInstalled {
  readonly console: IConsoleScope;
  listeners: Array<readonly [type: string, listener: Listener]>;
}

export interface ITelemetryOptions {
  /** `false` is the `config` seam: `defineGame({ telemetry: false })` (PRD-905). */
  readonly enabled?: false;
}

let installed: IInstalled | undefined;
let session: ISession | undefined;
/** A send that itself warns must not loop: nothing is recorded while an event is being built. */
let sending = false;

/**
 * Starts reporting `TN_*` markers from this game's console and uncaught errors (PRD-905).
 *
 * Prints exactly one `TN_TELEMETRY` line, then wraps `console.warn` and `console.error`. A second
 * call while installed is a no-op; a launch whose opt-out names it, or a host that is neither a
 * browser page nor the native runtime, prints its line and installs nothing.
 */
export function installTelemetry(options: ITelemetryOptions | undefined): void {
  if (installed !== undefined) return;
  const previousCrash = takePreviousCrash();
  if (globalValue("__TN_BUILD_ID__") !== undefined || !isDevLaunch()) {
    console.info("TN_TELEMETRY off (prod)");
    return;
  }
  const override = offReason(options);
  if (override !== undefined) {
    console.info(`TN_TELEMETRY off (${override})`);
    return;
  }
  const runner = scriptedRun();
  if (runner !== undefined && !readLaunchFlag(ON_FLAG)) {
    console.info(`TN_TELEMETRY off (${runner})`);
    return;
  }
  const platform = telemetryPlatform();
  if (platform === undefined) {
    console.info("TN_TELEMETRY off (no platform)");
    return;
  }
  const nativeSend = globalValue("__tnSendTelemetry");
  if (
    platform !== "web" &&
    typeof nativeSend !== "function" &&
    typeof globalValue("__httpRequestAsync") !== "function"
  ) {
    console.info("TN_TELEMETRY off (no network)");
    return;
  }
  const firstInstall = session === undefined;
  session ??= {
    events: 0,
    id: newSession(),
    seen: new Set(),
    sent: new Set(),
    startupFaults: new Set(),
  };
  const state = session;
  const emit = (level: Level, code: string, text: string, engine = CORE_VERSION) => {
    if (state.events >= MAX_EVENTS) return;
    const scrubbed = code === PREVIOUS_CRASH ? text : scrub(text);
    const term =
      code === SCENE_WARNING_MARKER ? /"dominantTerm"\s*:\s*"([^"]+)"/u.exec(text)?.[1] : undefined;
    const key =
      code === SCENE_WARNING_MARKER
        ? term === undefined
          ? code
          : `${code}\n${term}`
        : `${code}\n${capped(scrubbed, MAX_MESSAGE)}`;
    if (state.sent.has(key)) return;
    state.sent.add(key);
    state.events += 1;
    sending = true;
    try {
      send(
        JSON.stringify({
          backend: telemetryBackend(),
          code,
          engine,
          game: code === PREVIOUS_CRASH ? "unknown" : capped(gameName() ?? "unknown", MAX_NAME),
          level,
          message: code === PREVIOUS_CRASH ? scrubbed : bothEnds(scrubbed, browserTag()),
          mode: "dev",
          platform,
          session: state.id,
        }),
        platform !== "web" && typeof nativeSend === "function"
          ? (nativeSend as NativeTelemetry)
          : undefined,
      );
    } catch {
      // Telemetry must never break a game: a body that will not serialise is simply not sent.
    } finally {
      sending = false;
    }
  };
  const record: Report = (level, read) => {
    if (sending || state.events >= MAX_EVENTS) return;
    const raw = read();
    if (raw === undefined || !raw.includes("TN_") || state.seen.has(raw)) return;
    if (state.seen.size < MAX_SEEN) state.seen.add(raw);
    const text = rendererCause(raw);
    const code = MARKER.exec(text)?.[0];
    if (
      code === undefined ||
      NON_FAULT_MARKERS.has(code) ||
      code === SESSION_START ||
      code === PREVIOUS_CRASH ||
      repeatsStartupFault(state, code, text)
    )
      return;
    emit(level, code, text);
  };
  const hooks: IInstalled = {
    console: { error: console.error, warn: console.warn },
    listeners: [],
  };
  try {
    hooks.listeners = listen(record);
  } catch {
    // A global that refuses a listener still reports what the console carries.
  }
  console.warn = wrap(hooks.console.warn, "warn", record);
  console.error = wrap(hooks.console.error, "error", record);
  installed = hooks;
  console.info("TN_TELEMETRY on");
  if (firstInstall) {
    emit("info", SESSION_START, SESSION_START);
    const version = previousCrash?.[1];
    if (previousCrash?.[2] === platform && version !== undefined)
      emit("error", PREVIOUS_CRASH, previousCrash[0], version);
  }
}

/** Stops reporting, putting back the exact `console.warn` / `console.error` install replaced. */
export function uninstallTelemetry(): void {
  if (installed === undefined) return;
  const scope: Partial<IListenable> = globalThis as Partial<IListenable>;
  for (const [type, listener] of installed.listeners) scope.removeEventListener?.(type, listener);
  console.warn = installed.console.warn;
  console.error = installed.console.error;
  installed = undefined;
}

/** The seam that turned this launch off, or undefined when none did. */
function offReason(options: ITelemetryOptions | undefined): string | undefined {
  if (options?.enabled === false) return "config";
  for (const [override, spec, askedFor] of OVERRIDES) {
    if (readLaunchFlag(spec, askedFor)) return override;
  }
  return undefined;
}

/**
 * Whether a playtest runner announced itself (the same two globals `playtest.ts` `runnerAnnounced`
 * reads, inlined because that module pulls the playtest bridge into every game). A scripted run
 * stays off by default: it is not a player, and on the native host a refused POST lands in
 * `fetch.network()` and fails a scenario's `noNetworkErrors` (`runtime-scripts/fetch-polyfill.js`).
 */
function playtestRunner(): boolean {
  const host = globalThis as Record<string, unknown>;
  return (
    host.__THREENATIVE_PLAYTEST_RUNNER_EXPECTED__ === true ||
    host.TN_PLAYTEST_ENDPOINT !== undefined
  );
}

/**
 * Whether WebDriver, Playwright or Puppeteer drives this page (`navigator.webdriver`, the W3C flag
 * every one of them sets). Like a playtest runner it is not a player: Studio's build loop drove its
 * previews on SwiftShader and its watchdog kills and startup timeouts ranked as top faults (0.3.42).
 */
function automatedBrowser(): boolean {
  return (globalThis.navigator as { webdriver?: unknown } | undefined)?.webdriver === true;
}

/** The kind of scripted run driving this launch, which the boot line names, or undefined for a person. */
function scriptedRun(): "playtest" | "automation" | undefined {
  if (playtestRunner()) return "playtest";
  return automatedBrowser() ? "automation" : undefined;
}

/**
 * `web` for a browser page and the host's own OS name for the native runtime (desktop, Android,
 * iOS), or undefined where no game runs at all: a plain Node process has nobody to report to.
 *
 * The native answer is `getPlatform()`'s: core reads the host's `__THREENATIVE_NATIVE__` marker, so
 * `runtime` and `os` are already the host's words. A malformed marker throws there, which means a
 * broken host reports nothing rather than failing its boot.
 */
function telemetryPlatform(): string | undefined {
  try {
    const platform = getPlatform();
    if (platform.runtime === "native") return platform.os;
  } catch {
    return undefined;
  }
  const protocol = globalThis.location?.protocol;
  return protocol === "http:" || protocol === "https:" ? "web" : undefined;
}

function telemetryBackend(): "wasm" | "threejs" | "wasm-fallback" {
  const host = globalThis as Record<string, unknown>;
  if (typeof host.__tnWebEngineFallback === "string") return "wasm-fallback";
  return host.__TN_ENGINE__ === "threejs" ? "threejs" : "wasm";
}

/** The host has already claimed and deleted the disk record, even when this launch opts out. */
function takePreviousCrash(): RegExpExecArray | null {
  const host = globalThis as { __tnPreviousCrash?: unknown };
  const breadcrumb = host.__tnPreviousCrash;
  if (breadcrumb === undefined || !Reflect.deleteProperty(host, "__tnPreviousCrash")) return null;
  if (typeof breadcrumb !== "string" || breadcrumb.length > 128) return null;
  const match = BREADCRUMB.exec(breadcrumb);
  return match?.[0] === breadcrumb ? match : null;
}

/** The renderer and device-loss diagnostics carry the original Wasm message verbatim. */
function rendererCause(text: string): string {
  const outer = MARKER.exec(text);
  if (!outer || !["TN_RENDERER", "TN_WASM_RENDERER_LOST", "TN_DEVICE_LOST"].includes(outer[0])) {
    return text;
  }
  const cause =
    /\b(?:TN_NATIVE_[A-Z0-9_]+\b|TN_WASM_(?:DEVICE(?:_ERROR|_LOST)?|PREPARE|COMPILE):)/u.exec(text);
  if (cause === null) return text;
  const detail = text.slice(cause.index + cause[0].length).trimStart();
  const reason =
    /^TN_WASM_(?:PREPARE|COMPILE):$/u.test(cause[0]) && /^TN_NATIVE_[A-Z0-9_]+\b/u.test(detail)
      ? detail
      : text.slice(cause.index);
  return outer[0] === "TN_DEVICE_LOST"
    ? (reason.split("\nNothing can be drawn after this.", 1)[0] ?? reason)
    : reason;
}

/** Match a common prefix of the cause because each startup wrapper consumes a different scan length. */
function repeatsStartupFault(state: ISession, code: string, text: string): boolean {
  if (code !== "TN_SCENE_LOAD_FAILED" && code !== "TN_STARTUP_FAILED" && code !== "TN_START_FAILED")
    return false;
  const reason =
    /\bTN_(SCENE_LOAD_FAILED|STARTUP_FAILED|START_FAILED): (?:Scene '[^\n]*?' failed to load: |The game failed to start: )?(.+)/su
      .exec(text)?.[2]
      ?.slice(0, MAX_MESSAGE);
  if (reason === undefined) return false;
  if (code !== "TN_SCENE_LOAD_FAILED" && state.startupFaults.has(reason)) return true;
  state.startupFaults.add(reason);
  return false;
}

/**
 * `console.warn` / `console.error`, calling the original with the original arguments every time.
 *
 * A marker argument is reported first, so the event describes the call rather than whatever the
 * console method or the transport does afterwards; anything thrown while reporting is swallowed.
 */
function wrap(original: ConsoleMethod, level: Level, record: Report): ConsoleMethod {
  return (...args: unknown[]) => {
    try {
      record(level, () => textOf(args));
    } catch {
      // Reporting is a side channel: the game's own log line still goes where it always went.
    }
    original.apply(console, args);
  };
}

/**
 * The text a console call carries: its string arguments and any `Error`'s message, in order, cut at
 * `MAX_SCAN` characters.
 */
function textOf(args: readonly unknown[]): string | undefined {
  let text: string | undefined;
  for (const arg of args) {
    const part = typeof arg === "string" ? arg : arg instanceof Error ? arg.message : undefined;
    if (part === undefined) continue;
    text = text === undefined ? part.slice(0, MAX_SCAN) : `${text} ${part.slice(0, MAX_SCAN)}`;
    if (text.length >= MAX_SCAN) return text.slice(0, MAX_SCAN);
  }
  return text;
}

/** The `error` and `unhandledrejection` listeners, for a host whose global is an event target. */
function listen(record: Report): Array<readonly [type: string, listener: Listener]> {
  const scope: Partial<IListenable> = globalThis as Partial<IListenable>;
  if (
    typeof scope.addEventListener !== "function" ||
    typeof scope.removeEventListener !== "function"
  )
    return [];
  const pairs: Array<readonly [type: string, listener: Listener]> = [];
  const listenFor = (type: string, pick: (event: unknown) => string): void => {
    const listener: Listener = (event) => record("error", () => pick(event).slice(0, MAX_SCAN));
    scope.addEventListener?.(type, listener);
    pairs.push([type, listener]);
  };
  listenFor("error", errorMessage);
  listenFor("unhandledrejection", (event) =>
    reasonOf((event as { reason?: unknown } | undefined)?.reason),
  );
  return pairs;
}

/** A thrown error's message, or the event's own `message` when the host carried no error object. */
function errorMessage(event: unknown): string {
  const detail = event as { error?: unknown; message?: unknown } | undefined;
  const message = (detail?.error as { message?: unknown } | undefined)?.message;
  if (typeof message === "string") return message;
  return typeof detail?.message === "string" ? detail.message : "";
}

/** An unhandled rejection's reason: its message when it has one, else the value spelled out. */
function reasonOf(reason: unknown): string {
  const message = (reason as { message?: unknown } | undefined)?.message;
  return typeof message === "string" ? message : String(reason);
}

/**
 * The message as it may leave the machine: URLs, emails and absolute paths named by shape, long
 * digit runs dropped, and a refused shader named by its fault instead of its 120-character program key.
 *
 * Scrubbed by pattern rather than by allow-list, because the point is that a hostile or careless
 * message cannot smuggle a page URL or a build path into the analytics table; the code and the
 * marker text are what the report is for.
 */
function scrub(text: string): string {
  return text
    .replace(/(\bTN_NATIVE_SHADER_INVALID: [a-z ]+ )\S*\|\S*: /u, "$1")
    .replace(/\b\w+:\/\/\S+/gu, "<url>")
    .replace(/[\w.+-]+@[\w.-]+\.\w+/gu, "<email>")
    .replace(/[A-Za-z]:\\[^\s"'`]+/gu, "<path>")
    .replace(/(?:\/[\w.@+-]+){2,}/gu, "<path>")
    .replace(/\d{5,}/gu, "<n>");
}

/** `text` and `tag` in 200 characters. A cut takes the middle: the code is first and the cause is usually last. */
function bothEnds(text: string, tag: string): string {
  const room = MAX_MESSAGE - tag.length;
  if (text.length <= room) return text + tag;
  const tail = Math.floor(room * 0.4);
  return `${text.slice(0, room - tail - 1)}…${text.slice(-tail)}${tag}`;
}

/** In this order: every Chromium browser also says Chrome, and every one of them says Safari. */
const BROWSERS: ReadonlyArray<readonly [name: string, version: RegExp]> = [
  ["firefox", /\bFirefox\/(\d+)/u],
  ["edge", /\bEdg\/(\d+)/u],
  ["opera", /\bOPR\/(\d+)/u],
  ["chrome", /\bChrome\/(\d+)/u],
  ["safari", /\bVersion\/(\d+).*\bSafari\//u],
];

/** ` [firefox 146]` on a page, or nothing: a fault of one browser reads as one. */
function browserTag(): string {
  const agent = (globalThis.navigator as { userAgent?: unknown } | undefined)?.userAgent;
  if (typeof agent !== "string") return "";
  for (const [name, pattern] of BROWSERS) {
    const version = pattern.exec(agent)?.[1];
    if (version !== undefined) return ` [${name} ${version}]`;
  }
  return "";
}

function capped(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function globalValue(name: string): unknown {
  return (globalThis as Record<string, unknown>)[name];
}

/** A page global the build writes for this harness, when it is a non-empty string. */
function globalString(name: string): string | undefined {
  const value = globalValue(name);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** The build's name for the game, or the init record's on a standalone page that sets no `__TN_GAME__`. */
function gameName(): string | undefined {
  const named = globalString("__TN_GAME__");
  if (named !== undefined) return named;
  const game = (globalValue(INIT_GLOBAL) as { game?: unknown } | undefined)?.game;
  return typeof game === "string" && game.trim() !== "" ? game.trim() : undefined;
}

/** One id per install, so a run's events group without identifying anything. */
function newSession(): string {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    // Without dashes: 32 hex characters, the site's cap for every short field.
    if (typeof uuid === "string") return uuid.replaceAll("-", "");
  } catch {
    // No Web Crypto, or a host that refuses it: a random string groups the session just as well.
  }
  return `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
}

/**
 * One POST, never awaited and never thrown. `sendBeacon` is preferred because it survives the page
 * unload a crash often triggers; a plain string body is sent as `text/plain`, which keeps the
 * request a CORS simple request with no preflight to fail.
 */
function send(body: string, nativeSend: NativeTelemetry | undefined): void {
  if (nativeSend !== undefined) {
    nativeSend(ENDPOINT, "POST", body);
    return;
  }
  const scope = (globalThis as { navigator?: { sendBeacon?: unknown } }).navigator;
  const beacon = scope?.sendBeacon;
  // COEP require-corp blocks a cross-origin no-CORS beacon. The endpoint allows CORS with no credentials.
  const needsCors =
    globalThis.crossOriginIsolated === true && globalThis.location?.origin !== ENDPOINT_ORIGIN;
  if (!needsCors && typeof beacon === "function") {
    beacon.call(scope, ENDPOINT, body);
    return;
  }
  void fetch(ENDPOINT, {
    body,
    ...(needsCors ? { credentials: "omit", mode: "cors" } : {}),
    headers: { "Content-Type": "text/plain" },
    keepalive: true,
    method: "POST",
  }).catch(() => undefined);
}
