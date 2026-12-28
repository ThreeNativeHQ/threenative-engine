// Browser-service compatibility for core's existing seams.
// The native marker keeps assets/physics/platform selection on the native path, even without DOM.
import { audio } from "./core-audio.mjs";
import { GAME_SPANS } from "../../../../core/src/profiling/Spans.ts";
globalThis.__THREENATIVE_NATIVE__ = { ...globalThis.__THREENATIVE_NATIVE__, platform: globalThis.tn.platform, presentMode: globalThis.tn.presentMode };
let time = 0;
let nextId = 0;
const frames = new Map();
const timers = new Map();
const listeners = new Map();
const held = new Set();

// The canvas is the player's drawing buffer (`--width`/`--height`, a resized window): the player owns the
// window, so a write (three's setSize) changes nothing and a read answers the real size.
const surface = () => globalThis.tn.surfaceSize();
const ignoreWrite = () => {};
export const canvas = {
  get width() { return surface().width; },
  set width(_) { ignoreWrite(); },
  get height() { return surface().height; },
  set height(_) { ignoreWrite(); },
  get clientWidth() { return surface().width; },
  get clientHeight() { return surface().height; },
  parentElement: null,
  addEventListener(type, callback) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(callback);
  },
  removeEventListener(type, callback) { listeners.get(type)?.delete(callback); },
};
// Pointer lock on the canvas core reads input from, as the legacy host gives it (SDL relative mouse
// mode, __tnPointerCapture): core's captureMouse/releaseMouse, with the pointerlockchange they await.
const pointerLock = (on) => {
  globalThis.__tnPointerCapture(on);
  for (const callback of [...(listeners.get("pointerlockchange") ?? [])]) callback({ type: "pointerlockchange", captured: on });
};
// The legacy host installs the drawing surface as a global too; a script entry (the load test) reads it there.
globalThis.canvas = canvas;
// A page's window is an event target too, and a game may read its input there (`inputTarget: globalThis`):
// the player's input reaches the window's listeners as it reaches the canvas's.
globalThis.addEventListener = canvas.addEventListener;
globalThis.removeEventListener = canvas.removeEventListener;
// The window lost the focus: the lock ends, and core's input map hears it, as from a browser.
globalThis.__tnPointerLost = () => pointerLock(false);
canvas.requestPointerLock = () => pointerLock(true);
canvas.exitPointerLock = () => pointerLock(false);
// A real monotonic clock, as a page has: ticks keep their fixed-step time, but intra-frame phases,
// startup milestones and a player's timers must read real milliseconds.
globalThis.performance = { now: typeof globalThis.__tnWallMs === "function" ? globalThis.__tnWallMs : () => time };
globalThis.console = Object.fromEntries(["debug", "log", "info", "warn", "error"].map((name) => [name, (...args) => globalThis.tn.log(...args)]));
globalThis.requestAnimationFrame = (callback) => {
  frames.set(++nextId, callback);
  return nextId;
};
globalThis.cancelAnimationFrame = (id) => frames.delete(id);
// A slow frame runs at most 50 ms of ticks, so a timer that counted ticks ran 10 times late at 2 fps: the 3 s and
// 10 s limits that lift the loading cover took 25 s and 76 s. Under a runner the ticks are the only clock.
const timerNow = () => (runnerAttached() ? time : globalThis.performance.now());
globalThis.setTimeout = (callback, delay = 0) => {
  timers.set(++nextId, { callback, due: timerNow() + (Number(delay) || 0) });
  return nextId;
};
globalThis.clearTimeout = (id) => timers.delete(id);
globalThis.setInterval = (callback, delay) => {
  if (!Number.isFinite(delay) || delay <= 0) throw new Error("TN_CORE_TIMER: interval must be positive");
  timers.set(++nextId, { callback, due: timerNow() + delay, interval: delay });
  return nextId;
};
globalThis.clearInterval = globalThis.clearTimeout;

const runnerAttached = () => globalThis.TN_PLAYTEST_ENDPOINT !== undefined;
// Frame callbacks follow the presented frame, never the 60 Hz tick: one callback per drawn frame, as a page's
// requestAnimationFrame. Flushing them per catch-up tick ran core's whole frame (update, matrix walk, cull)
// up to five times per drawn frame, and each pass made the next frame later (PRD-610).
// A window the person resized reaches core's viewport (camera aspect) before the next frame draws.
const resizeCallbacks = new Set();
let lastSize = "";
let soundsDue = false;
globalThis.tn.onFrame((frameMs) => {
  // No tick since the last picture: a runner holds the ticks until the scene it asks for has loaded.
  if (turnTicks >= TICKS_PER_PICTURE) openTurn();
  const { width, height } = surface();
  const size = `${width}x${height}`;
  if (size !== lastSize) {
    const first = lastSize === "";
    lastSize = size;
    if (!first) for (const callback of [...resizeCallbacks]) callback();
  }
  const pending = [...frames.values()];
  frames.clear();
  // A runner can interleave renderOnly (performance.now) with regular presents.
  // Keep both on one clock so a capture cannot move the next timestamp backwards.
  const timestamp = runnerAttached() ? globalThis.performance.now() : frameMs;
  for (const callback of pending) callback(timestamp);
  // Each voice reads its world matrix, so a catch-up frame pushes the poses once, not once per tick.
  if (soundsDue) audio.updateAudio();
  soundsDue = false;
  turnTicks = TICKS_PER_PICTURE; // the next tick opens a turn, after the wait for the screen
});

// A person's input from the player's window (SDL through the legacy host's DOM translation), as the events
// core's listeners on the canvas read. A key also enters the held set, so the per-tick diff below does not
// raise it a second time.
globalThis.__tnDispatchInput = (event) => {
  if (event.type === "keydown") held.add(event.code);
  else if (event.type === "keyup") held.delete(event.code);
  const dom = { ...event, isTrusted: true, target: canvas, preventDefault() {}, stopPropagation() {} };
  for (const callback of [...(listeners.get(event.type) ?? [])]) callback(dom);
};

// `assets.resolve()` answers `tnpk:<path>` on the player, and a game reads that URL with fetch (procedural-animals
// loads its `.animal` packs so). This fetch serves the installed package's Buffer entries and nothing else: a
// network URL is refused by name. Blob and data URLs use the local shim.
// The package answers at once, so a chain of loads would hold the thread until the last one and the window
// would show nothing, not even a loading screen. A browser's fetch settles in a later task. Here a load that
// starts after its turn's budget is spent waits for a later turn, so frames are presented between the loads.
// The budget is per picture: the ticks that catch up with a slow one share it, or five loads would run in a row.
const TURN_BUDGET_MS = 12;
const TICKS_PER_PICTURE = 6;
let turnTicks = TICKS_PER_PICTURE;
let turnBegan = globalThis.performance.now();
const turnWaiters = [];
const openTurn = () => {
  turnTicks = 0;
  turnBegan = undefined; // set by the turn's first load: the game's own work must not spend the budget of every turn
  turnWaiters.splice(0).forEach((go, index) => go(index === 0)); // the oldest load always gets its turn
};
const turnSpent = () => {
  const now = globalThis.performance.now();
  turnBegan ??= now;
  return now - turnBegan > TURN_BUDGET_MS;
};
globalThis.__tnTurn = async () => {
  while (turnSpent()) if (await new Promise((go) => turnWaiters.push(go))) return;
};
const fetchEmbedded = globalThis.__tnFetchEmbedded;
delete globalThis.__tnFetchEmbedded;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : String(input?.url ?? input);
  await globalThis.__tnTurn();
  if (fetchEmbedded && /^(?:blob|data):/i.test(url)) return fetchEmbedded(input, init);
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url))
    throw new TypeError(`TN_NATIVE_FETCH_NETWORK_UNSUPPORTED: ${url} (the native player reads only its installed package)`);
  init?.signal?.throwIfAborted?.();
  // core-textures' logicalPath, inlined: that module reads engine globals at import, which this host precedes.
  const hash = url.indexOf("#");
  const written = url.startsWith("tnpk:") ? url.slice(5) : hash < 0 ? url : url.slice(hash + 1);
  // As a URL does: a cooked model names its shared images `../shared/images/...` beside itself.
  const parts = [];
  for (const part of written.split("/")) {
    if (part === "..") { if (parts.length > (parts[0] === "" ? 1 : 0)) parts.pop(); }
    else if (part !== ".") parts.push(part);
  }
  const path = parts.join("/");
  return new Response(globalThis.tn.loadAsset("buffer", path).value, { url });
};

// V8 leaves the streaming calls to its embedder, so without these only a browser has them. The package is
// already here: read the whole response, then compile it.
if (typeof WebAssembly === "object" && !WebAssembly.instantiateStreaming) {
  const bytes = async (source) => (await source).arrayBuffer();
  WebAssembly.compileStreaming = async (source) => WebAssembly.compile(await bytes(source));
  WebAssembly.instantiateStreaming = async (source, imports) => WebAssembly.instantiate(await bytes(source), imports);
}

// The host supplies a POST-only primitive on dev launches. It owns the destination and TLS.
const postTelemetry = globalThis.__tnPostTelemetry;
delete globalThis.__tnPostTelemetry;
if (typeof postTelemetry === "function" && globalThis.__TN_BUILD_ID__ === undefined &&
    globalThis.process?.env?.DEV_MODE === "true") {
  globalThis.__tnSendTelemetry = (url, method, body) => {
    if (url !== "https://threenative.com/api/telemetry" || method !== "POST") {
      throw new TypeError("TN_NATIVE_FETCH_NETWORK_UNSUPPORTED: the native player only allows a dev telemetry POST");
    }
    postTelemetry(body);
  };
}

// Game fetch makes no network request. The runner's desktop network check needs the
// `runtime.network` capability and a `network` observation from the bridge core installs: report the honest
// zero, as playtest/src/three/device.ts does for the legacy host's retained fetch failures.
{
  let installed;
  Object.defineProperty(globalThis, "__THREENATIVE_PLAYTEST_BRIDGE__", {
    configurable: true,
    get: () => installed,
    set(bridge) {
      if (typeof bridge?.describe === "function" && typeof bridge.sample === "function") {
        const describe = bridge.describe.bind(bridge);
        bridge.describe = async () => {
          const description = await describe();
          return { ...description, capabilities: [...description.capabilities, "runtime.network"] };
        };
        // Environment warm-up yields through zero-delay tasks. A frozen
        // render has no onUpdate, so drain only tasks already due at this
        // fixed time. A callback's own yield belongs to the next frame.
        if (typeof bridge.renderOnly === "function") {
          const render = bridge.renderOnly.bind(bridge);
          bridge.renderOnly = () => {
            pumpTimers(nextId);
            return render();
          };
        }
        const sample = bridge.sample.bind(bridge);
        bridge.sample = async (request) => ({ ...await sample(request), network: { entries: [], requests: 0 } });
      }
      installed = bridge;
    },
  });
}

// A timer that a callback sets waits for the next pump, as on a page: a callback that sets itself again
// with no delay would otherwise hold this loop forever.
function pumpTimers(limit = nextId) {
  const now = timerNow();
  const due = [];
  for (const [id, timer] of timers) if (id <= limit && timer.due <= now) due.push([id, timer]);
  due.sort((a, b) => a[1].due - b[1].due); // as a page: a slow frame passes many, and the earliest runs first
  for (const [id, timer] of due) {
    if (timers.get(id) !== timer) continue; // an earlier callback cleared it
    if (timer.interval === undefined) timers.delete(id);
    else timer.due = (timer.due + timer.interval > now ? timer.due : now) + timer.interval; // a stall owes one call, not all it missed
    timer.callback();
  }
}

globalThis.tn.onUpdate((dt) => {
  time += dt * 1000;
  // A startup check draws no picture, so ticks alone open a turn too.
  if (++turnTicks >= TICKS_PER_PICTURE) openTurn();
  // Every held key by code (KeyW, ArrowUp), as keydown/keyup events with the DOM key beside the code.
  const now = new Set(globalThis.__tnHeldCodes());
  const send = (type, code) => {
    const key = /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : code;
    for (const callback of listeners.get(type) ?? []) callback({ code, key });
  };
  for (const code of now) if (!held.has(code)) { held.add(code); send("keydown", code); }
  for (const code of [...held]) if (!now.has(code)) { held.delete(code); send("keyup", code); }
  pumpTimers();
  // Under a playtest runner core freezes its loop, so ticks are the only clock: the legacy host's
  // mailbox advance calls the bridge's fixed step, and here each native tick is that advance. The
  // frame callbacks then run once per presented frame on its frame clock (tn.onFrame below), so a
  // render sample is a real frame time: tick time never satisfies minFps or p95 (owner, 2026-10-08).
  if (runnerAttached()) {
    const bridge = globalThis.__THREENATIVE_PLAYTEST_BRIDGE__;
    if (typeof bridge?.advance === "function") {
      globalThis.__tnGameSpan?.(GAME_SPANS.playtest, 0);
      try { void bridge.advance(1, { render: false }); } finally { globalThis.__tnGameSpan?.(GAME_SPANS.playtest, 1); }
    }
  }
  soundsDue = true;
});

const readSize = () => {
  const { width, height } = surface();
  return { width, height, aspect: width / height };
};
const observeResize = (_canvas, resize) => {
  resizeCallbacks.add(resize);
  return () => resizeCallbacks.delete(resize);
};
export const platform = {
  // The player's navigator.getGamepads (v8_main.cpp: scePad on PS4, SDL3 on desktop) in the W3C standard mapping.
  input: () => globalThis.navigator?.getGamepads?.() ?? [],
  inputTarget: canvas,
  renderer: { createCanvas: () => canvas, hasWebGPU: () => true, readSize: () => [canvas.width, canvas.height], observeResize },
  viewport: { readSize, observeResize },
  mountCanvas() {},
  unmountCanvas() {},
};

if (globalThis.__tnGameSpan !== undefined) {
  const calls = 100_000;
  for (let warm = 0; warm < 10_000; warm++) globalThis.__tnGameSpan(-3, 0);
  for (let batch = 0; batch < 3; batch++) {
    let checksum = 0;
    const emptyStart = globalThis.__tnGameSpan(-2, 0);
    for (let i = 0; i < calls; i++) checksum += i & 1;
    const emptyMs = globalThis.__tnGameSpan(-2, 0) - emptyStart;
    const start = globalThis.__tnGameSpan(-2, 0);
    for (let i = 0; i < calls; i++) { globalThis.__tnGameSpan(-3, 0); checksum += i & 1; }
    const ms = globalThis.__tnGameSpan(-2, 0) - start;
    console.log(`TN_GAME_FFI:${JSON.stringify({ calls, ms, emptyMs, netNs: (ms - emptyMs) * 1e6 / calls, checksum })}`);
  }
}
