import { recordSpeakers } from "./dev-menu-sound.js";
/** The developer menu's panel and recorder (PRD-1044). Loaded by `dev-menu.ts` on first use. */
import {
  DEV_MENU_DEFAULTS,
  DEV_MENU_STORAGE_KEY,
  type IDevMenuReport,
  type IDevMenuSettings,
  type IShortcut,
  devMenuLog,
  enginePictures,
  isShortcut,
  keyCapture,
  latestDevMenuReport,
  onDevMenuReport,
  readDevMenuSettings,
  recorderRuns,
  runningEngine,
  sameShortcut,
  shortcutOf,
} from "./dev-menu.js";
import type { IFrameBudgetWindow } from "./frame-budget.js";
import { hostWindow } from "./platform.js";
import { CORE_VERSION } from "./version.js";

const HISTORY_MS = 10_000;
const MAX_RECORDING_MS = 10 * 60_000;
/** MP4 first: video sites and editors take it as it is. */
const VIDEO_TYPES = [
  "video/mp4;codecs=avc1.64002A,mp4a.40.2",
  "video/mp4;codecs=avc1.64002A,opus",
  "video/webm;codecs=h264,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
  "video/mp4",
];
const SPEED_KEY = "threenative.devMenu.bestJobMs";

/** The page this panel draws on. `dev-menu.ts` loads the panel only where there is one. */
function page(): Window & typeof globalThis {
  const host = hostWindow();
  if (host === undefined) throw new Error("TN_DEV_MENU_NO_PAGE: the developer menu needs a page.");
  return host;
}

const round = (value: number, digits = 1): number => Number(value.toFixed(digits));

export function shortcutLabel(shortcut: IShortcut): string {
  const key = shortcut.code === "Backquote" ? "`" : shortcut.code.replace(/^(?:Key|Digit)/u, "");
  return [
    shortcut.ctrl && "Ctrl",
    shortcut.alt && "Alt",
    shortcut.shift && "Shift",
    shortcut.meta && "Meta",
    key,
  ]
    .filter(Boolean)
    .join("+");
}

/** Frame rate of a run of picture intervals; `low` is the rate over its slowest 1 %. */
export function frameStats(intervals: readonly number[]): {
  readonly fps: number;
  readonly low: number;
  readonly worstMs: number;
} {
  if (intervals.length === 0) return { fps: 0, low: 0, worstMs: 0 };
  const slowest = [...intervals].sort((a, b) => b - a);
  const tail = slowest.slice(0, Math.max(1, Math.ceil(slowest.length / 100)));
  const rate = (values: readonly number[]) =>
    round((1000 * values.length) / values.reduce((sum, value) => sum + value, 0));
  return { fps: rate(intervals), low: rate(tail), worstMs: round(slowest[0] ?? 0) };
}

/** One sentence that names what holds the frame rate, from the window and the computer's own speed. */
export function limitVerdict(
  window: Pick<
    IFrameBudgetWindow,
    "drawnFps" | "frame" | "gpu" | "longTasks" | "phases" | "targetFps"
  >,
  slowdown: number,
): string {
  const target = window.targetFps && window.targetFps > 0 ? window.targetFps : 60;
  const budget = 1000 / target;
  if (window.drawnFps >= target * 0.95) return `On target (${round(target, 0)} FPS).`;
  if (slowdown >= 1.4)
    return `This computer is busy: a fixed small job takes ${round(slowdown)}x its best time. Close other heavy programs.`;
  if (window.gpu !== undefined && window.gpu.mean >= budget * 0.9)
    return `The graphics card: ${round(window.gpu.mean)} ms of ${round(budget)} ms.`;
  if (window.longTasks.available && window.longTasks.longestMs >= budget * 3)
    return `The page was blocked for ${round(window.longTasks.longestMs, 0)} ms at once: loading or a long script.`;
  if (window.frame.mean >= budget * 0.7) {
    const drawing = window.phases.render.mean >= window.phases.update.mean;
    return `The main thread: ${round(window.frame.mean)} ms of ${round(budget)} ms, most of it ${drawing ? "drawing" : "game logic"}.`;
  }
  return "Neither the page nor the card is full: the browser or another program holds the pictures back.";
}

// How long a fixed job takes now against the best time this browser ever saw. A loaded computer
// shows here even when the game itself did not change.
// ponytail: one core and one kind of work; a card that another program loads does not show.
const jobTimes: number[] = [];
let bestJobMs = Number.POSITIVE_INFINITY;
function sampleComputerSpeed(): void {
  const start = performance.now();
  let hash = 1;
  for (let step = 0; step < 400_000; step += 1) hash = (Math.imul(hash, 48_271) ^ step) >>> 0;
  const spent = performance.now() - start;
  if (hash === -1) return; // Keeps the loop's result in use, so no compiler drops the loop.
  jobTimes.push(spent);
  if (jobTimes.length > 10) jobTimes.shift();
  if (jobTimes.length < 10) return;
  const mean = jobTimes.reduce((sum, value) => sum + value, 0) / jobTimes.length;
  if (mean >= bestJobMs || mean <= 0) return;
  bestJobMs = mean;
  try {
    page().localStorage.setItem(SPEED_KEY, String(mean));
  } catch {}
}
function computerSlowdown(): number {
  if (jobTimes.length < 10 || !Number.isFinite(bestJobMs)) return 1;
  return jobTimes.reduce((sum, value) => sum + value, 0) / jobTimes.length / bestJobMs;
}

interface ITimed {
  readonly at: number;
}
interface ILongTask extends ITimed {
  readonly ms: number;
}
interface IFile extends ITimed {
  readonly bytes: number;
  readonly ms: number;
  readonly name: string;
}

// One meter serves the panel and the recorder, and runs only while one of them needs it.
const users = new Set<string>();
const recent = {
  files: [] as IFile[],
  frames: [] as { at: number; ms: number }[],
  tasks: [] as ILongTask[],
};
let stopMeter: (() => void) | undefined;

interface IRecording {
  readonly chunks: Blob[];
  readonly files: IFile[];
  readonly frames: number[];
  readonly jobMs: number[];
  readonly logFrom: number;
  readonly longTasks: ILongTask[];
  readonly offReports: () => void;
  readonly recorder?: MediaRecorder;
  readonly reports: IDevMenuReport[];
  readonly startedAt: number;
  readonly startedDate: string;
}
let recording: IRecording | undefined;
let saving = false;

function startMeter(): () => void {
  try {
    const stored = Number(page().localStorage.getItem(SPEED_KEY));
    if (stored > 0) bestJobMs = stored;
  } catch {}
  let handle = 0;
  let last = 0;
  let nextJob = 0;
  const tick = (now: number): void => {
    handle = requestAnimationFrame(tick);
    if (last > 0 && now > last) {
      recent.frames.push({ at: now, ms: now - last });
      recording?.frames.push(round(now - last, 2));
      while ((recent.frames[0]?.at ?? now) < now - HISTORY_MS) recent.frames.shift();
    }
    last = now;
    if (now >= nextJob) {
      nextJob = now + 500;
      sampleComputerSpeed();
      const spent = jobTimes.at(-1);
      if (spent !== undefined) recording?.jobMs.push(round(spent, 3));
    }
    if (recording !== undefined && performance.now() - recording.startedAt > MAX_RECORDING_MS)
      toggleRecording();
  };
  handle = requestAnimationFrame(tick);
  const observers: PerformanceObserver[] = [];
  const observe = (type: string, read: (entry: PerformanceEntry) => void): void => {
    if (!PerformanceObserver.supportedEntryTypes?.includes(type)) return;
    const observer = new PerformanceObserver((list) => list.getEntries().forEach(read));
    observer.observe({ type });
    observers.push(observer);
  };
  observe("longtask", (entry) => {
    const task = { at: round(entry.startTime), ms: round(entry.duration, 0) };
    recent.tasks.push(task);
    if (recent.tasks.length > 500) recent.tasks.shift();
    recording?.longTasks.push(task);
  });
  observe("resource", (entry) => {
    const resource = entry as PerformanceResourceTiming;
    const file = {
      at: round(resource.responseEnd),
      bytes: resource.encodedBodySize,
      ms: round(resource.duration, 0),
      name: (resource.name.split(/[?#]/u)[0] ?? "").split("/").slice(-2).join("/"),
    };
    recent.files.push(file);
    if (recent.files.length > 2000) recent.files.shift();
    recording?.files.push(file);
  });
  return () => {
    cancelAnimationFrame(handle);
    for (const observer of observers) observer.disconnect();
    recent.frames.length = 0;
  };
}
function use(name: string): void {
  users.add(name);
  stopMeter ??= startMeter();
}
function release(name: string): void {
  users.delete(name);
  if (users.size > 0) return;
  stopMeter?.();
  stopMeter = undefined;
}

let root: ShadowRoot | undefined;
function shadow(): ShadowRoot {
  if (root !== undefined) return root;
  const host = page().document.createElement("div");
  host.id = "tn-dev-menu";
  root = host.attachShadow({ mode: "open" });
  // A constructed sheet also works under a `style-src` policy that refuses inline styles.
  const sheet = new (page().CSSStyleSheet)();
  sheet.replaceSync(`
    :host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none}
    *{box-sizing:border-box}
    #panel,#rec,#toast{font:12px/1.45 ui-monospace,Menlo,Consolas,monospace;color:#e8ecf1;background:rgba(12,15,20,.9);border-radius:6px}
    #panel{position:absolute;top:8px;left:8px;width:min(440px,calc(100vw - 16px));max-height:calc(100vh - 16px);overflow:auto;padding:10px 12px;pointer-events:auto}
    #rec{position:absolute;top:8px;right:8px;padding:4px 10px;color:#ff8a80;pointer-events:auto}
    #toast{position:absolute;bottom:16px;left:50%;transform:translateX(-50%);padding:6px 12px}
    header{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;font-weight:700}
    dl{display:grid;grid-template-columns:92px 1fr;gap:2px 8px;margin:0}
    dt{color:#93a1b3}dd{margin:0;overflow-wrap:anywhere}
    .bad{color:#ffb86b}
    button{font:inherit;color:inherit;background:#2a323d;border:1px solid #4a5665;border-radius:4px;padding:3px 8px;cursor:pointer}
    button:focus-visible,input:focus-visible{outline:2px solid #7fb4ff}
    .row{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px}
    pre{margin:6px 0 0;max-height:130px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;color:#c3ccd8}
  `);
  root.adoptedStyleSheets = [sheet];
  const place = (): void => {
    (page().document.fullscreenElement ?? page().document.body).append(host);
  };
  page().document.addEventListener("fullscreenchange", place);
  place();
  return root;
}

function toast(text: string): void {
  shadow().getElementById("toast")?.remove();
  const element = page().document.createElement("div");
  element.id = "toast";
  element.setAttribute("role", "status");
  element.textContent = text;
  shadow().append(element);
  setTimeout(() => element.remove(), 6000);
}

function facts(): (readonly [name: string, value: string])[] {
  const report = latestDevMenuReport();
  const { engine, fallbackReason } = report ?? runningEngine();
  const window = report?.window;
  const now = performance.now();
  const stats = frameStats(recent.frames.map((frame) => frame.ms));
  const tasks = recent.tasks.filter((task) => task.at > now - HISTORY_MS);
  const files = recent.files.filter((file) => file.at > now - HISTORY_MS);
  const megabytes = files.reduce((sum, file) => sum + file.bytes, 0) / 1e6;
  const heap = (performance as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize;
  const scope = globalThis as Record<string, unknown>;
  const gpu = report?.gpu;
  const surface = window?.surface;
  const main = window?.passes?.main;
  const waiting = "waiting for the first report";
  return [
    [
      "Engine",
      fallbackReason !== undefined
        ? `Three.js BACKUP, slower: ${fallbackReason}`
        : engine === "threejs"
          ? "Three.js"
          : `C++ / Wasm, worker threads ${window?.threads ?? "not reported yet"}`,
    ],
    ["Limit", window === undefined ? waiting : limitVerdict(window, computerSlowdown())],
    [
      "FPS",
      `${stats.fps}, slowest 1 % ${stats.low}, worst picture ${stats.worstMs} ms (last 10 s)`,
    ],
    [
      "Time split",
      window === undefined
        ? waiting
        : `page ${round(window.frame.mean)} ms = logic ${round(window.phases.update.mean)} + drawing ${round(window.phases.render.mean)} + UI ${round(window.phases.ui.mean + window.phases.overlay.mean)} + rest ${round(window.phases.residual.mean)}; card ${window.gpu === undefined ? "not measured" : `${round(window.gpu.mean)} ms`}`,
    ],
    [
      "Computer",
      jobTimes.length < 10
        ? "measuring"
        : `fixed job at ${round(computerSlowdown(), 2)}x its best time`,
    ],
    [
      "Card",
      gpu === undefined
        ? waiting
        : `${gpu.fields.description || gpu.fields.device || "unnamed"} (${gpu.class}, ${report?.backend})`,
    ],
    [
      "Picture",
      surface === undefined
        ? waiting
        : `${surface.drawingBufferWidth}x${surface.drawingBufferHeight}, scale ${round(surface.resolutionScale, 2)} (${surface.scaleSource}), ${surface.sampleCount} samples`,
    ],
    [
      "Scene",
      main === undefined
        ? waiting
        : `${round(main.draws.mean, 0)} draws, ${round(main.triangles.mean / 1e6, 2)} M triangles`,
    ],
    [
      "Long tasks",
      `${tasks.length}, longest ${tasks.reduce((most, task) => Math.max(most, task.ms), 0)} ms (last 10 s)`,
    ],
    ["Files", `${files.length} arrived, ${round(megabytes)} MB (last 10 s)`],
    ...(heap === undefined ? [] : [["JS memory", `${round(heap / 1e6, 0)} MB`] as const]),
    [
      "Build",
      [scope.__TN_GAME__, `engine ${CORE_VERSION}`, scope.__TN_BUILD_ID__]
        .filter(Boolean)
        .join(", "),
    ],
  ];
}

function save(settings: IDevMenuSettings): void {
  try {
    page().localStorage.setItem(DEV_MENU_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    toast("The browser refused to store the setting.");
  }
}

let closePanel: (() => void) | undefined;

export function togglePanel(): void {
  if (closePanel === undefined) openPanel();
  else closePanel();
}

export function openPanel(): void {
  if (closePanel !== undefined) return;
  use("panel");
  const panel = page().document.createElement("section");
  panel.id = "panel";
  panel.setAttribute("aria-label", "Developer menu");
  const header = page().document.createElement("header");
  const list = page().document.createElement("dl");
  const log = page().document.createElement("pre");
  const hint = page().document.createElement("div");
  hint.className = "bad";
  const actions = page().document.createElement("div");
  const keys = page().document.createElement("div");
  actions.className = keys.className = "row";
  header.append("ThreeNative developer menu");
  panel.append(header, list, hint, actions, keys, log);

  const button = (parent: Element, label: string, act: () => void): HTMLButtonElement => {
    const element = page().document.createElement("button");
    element.type = "button";
    element.textContent = label;
    element.addEventListener("click", () => {
      act();
      element.blur(); // Space and Enter go back to the game.
    });
    parent.append(element);
    return element;
  };
  button(header, "Close", () => closePanel?.());
  const record = button(actions, "", toggleRecording);
  button(actions, "Copy report", () => {
    const text = JSON.stringify(
      {
        ...Object.fromEntries(facts()),
        log: devMenuLog,
        page: page().location.origin + page().location.pathname,
        userAgent: navigator.userAgent,
      },
      null,
      2,
    );
    (navigator.clipboard?.writeText(text) ?? Promise.reject()).then(
      () => toast("Report copied."),
      () => toast("The browser refused the clipboard."),
    );
  });
  const video = page().document.createElement("input");
  video.type = "checkbox";
  video.addEventListener("change", () => save({ ...readDevMenuSettings(), video: video.checked }));
  const videoLabel = page().document.createElement("label");
  videoLabel.append(video, " record video too");
  actions.append(videoLabel);

  let binding: "menu" | "record" | undefined;
  const bind = (name: "menu" | "record") => () => {
    binding = name;
    draw();
  };
  const menuKey = button(keys, "", bind("menu"));
  const recordKey = button(keys, "", bind("record"));
  button(keys, "Reset keys", () => {
    save({ ...DEV_MENU_DEFAULTS, video: readDevMenuSettings().video });
    draw();
  });
  const onKey = (event: KeyboardEvent): void => {
    if (binding === undefined) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (/^(?:Control|Shift|Alt|Meta)/u.test(event.code)) return;
    const settings = readDevMenuSettings();
    const pressed = shortcutOf(event);
    if (event.code === "Escape") binding = undefined;
    else if (!isShortcut(pressed)) toast("Use Ctrl, Alt or Meta with a key, or a function key.");
    else if (sameShortcut(pressed, settings[binding === "menu" ? "record" : "menu"]))
      toast("The other action already uses this shortcut.");
    else {
      save({ ...settings, [binding]: pressed });
      binding = undefined;
    }
    draw();
  };
  globalThis.addEventListener("keydown", onKey, { capture: true });

  const draw = (): void => {
    keyCapture.active = binding !== undefined;
    const settings = readDevMenuSettings();
    list.replaceChildren(
      ...facts().flatMap(([name, value]) => {
        const term = page().document.createElement("dt");
        const detail = page().document.createElement("dd");
        term.textContent = name;
        detail.textContent = value;
        if (
          /^Three\.js BACKUP/u.test(value) ||
          (name === "Limit" && !/^(?:On target|waiting)/u.test(value))
        )
          detail.className = "bad";
        return [term, detail];
      }),
    );
    hint.textContent =
      page().document.pointerLockElement === null
        ? ""
        : "The game holds the mouse. Press Esc to use the buttons.";
    record.textContent = recording === undefined ? "Record" : "Stop and save";
    video.checked = settings.video;
    video.disabled = recording !== undefined;
    menuKey.textContent = `Menu: ${binding === "menu" ? "press keys" : shortcutLabel(settings.menu)}`;
    recordKey.textContent = `Record: ${binding === "record" ? "press keys" : shortcutLabel(settings.record)}`;
    const lines =
      devMenuLog
        .slice(-8)
        .map((line) => `${round(line.at / 1000)} s ${line.level}: ${line.text.slice(0, 160)}`)
        .join("\n") || "No warnings or errors.";
    // An unchanged log keeps its scroll position.
    if (log.textContent !== lines) log.textContent = lines;
  };
  const timer = setInterval(draw, 500);
  shadow().append(panel);
  draw();
  closePanel = () => {
    closePanel = undefined;
    keyCapture.active = false;
    clearInterval(timer);
    globalThis.removeEventListener("keydown", onKey, { capture: true });
    panel.remove();
    release("panel");
  };
}

type HudCanvas = HTMLCanvasElement & { requestPaint?: () => void };
interface IFilm {
  readonly canvas: HTMLCanvasElement;
  readonly stop: () => void;
}
type HudContext = CanvasRenderingContext2D & {
  drawElementImage?: (
    element: Element,
    x: number,
    y: number,
    width: number,
    height: number,
  ) => void;
};

/**
 * A hidden canvas with the game's picture and the DOM layers over it. The layers move into a see-through
 * canvas while it records, and the browser draws them there (HTML-in-Canvas). The player sees that canvas
 * over the engine's own, so a picture the recorder misses never shows on the screen.
 * getDisplayMedia is no way out: Brave on NVIDIA then drew strips of the HUD in wrong places after about 40 s.
 * Without HTML-in-Canvas the video shows the engine's canvas alone.
 */
/** Exported for its test. */
export function filmHud(engine: HTMLCanvasElement, onFirstPicture: () => void): IFilm {
  const { document } = page();
  const film = document.createElement("canvas");
  const picture = film.getContext("2d", { alpha: false });
  const sheet = document.createElement("canvas");
  const context = sheet.getContext("2d") as HudContext | null;
  const parent = engine.parentElement;
  if (parent === null || picture === null || typeof context?.drawElementImage !== "function")
    return { canvas: engine, stop: () => undefined };
  const layers = [...parent.children].filter(
    (layer) =>
      layer !== engine &&
      layer.id !== "tn-dev-menu" &&
      !/^(?:LINK|SCRIPT|STYLE)$/u.test(layer.tagName),
  );
  // The encoder keeps the size it starts with.
  film.width = engine.width;
  film.height = engine.height;
  const hud = document.createElement("div");
  hud.setAttribute("drawable", "");
  hud.style.cssText = "width:100%;height:100%;pointer-events:none";
  sheet.setAttribute("content", "drawable");
  sheet.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none";
  const fit = (): void => {
    const scale = page().devicePixelRatio;
    const width = Math.round(page().innerWidth * scale);
    const height = Math.round(page().innerHeight * scale);
    if (sheet.width !== width) sheet.width = width;
    if (sheet.height !== height) sheet.height = height;
  };
  fit();
  sheet.append(hud);
  engine.after(sheet);
  const move = (to: Element, layer: Element, before: Element | null): void => {
    // moveBefore keeps the state of the layer, such as its focus and its running animations.
    if (typeof to.moveBefore === "function") to.moveBefore(layer, before);
    else to.insertBefore(layer, before);
  };
  // The paint event runs in the frame that shows the change, so the layers miss no frame on the screen.
  const drawHud = (): void => {
    fit();
    context.clearRect(0, 0, sheet.width, sheet.height);
    const scale = page().devicePixelRatio;
    // The browser leaves canvases inside a layer out.
    for (const inner of hud.querySelectorAll("canvas")) {
      if (inner.width === 0 || inner.height === 0 || !inner.checkVisibility()) continue;
      const box = inner.getBoundingClientRect();
      context.globalAlpha = Number(page().getComputedStyle(inner).opacity);
      context.drawImage(inner, box.x * scale, box.y * scale, box.width * scale, box.height * scale);
    }
    context.globalAlpha = 1;
    context.drawElementImage?.(hud, 0, 0, sheet.width, sheet.height);
  };
  sheet.addEventListener("paint", drawHud);
  const places = layers.map((layer) => [layer, layer.nextElementSibling] as const);
  let frame = 0;
  let drawn = -1;
  let waited = 0;
  let started = false;
  // Started from a key, so this runs after the engine's own callback: later in the frame its picture is gone.
  const draw = (): void => {
    frame = page().requestAnimationFrame(draw);
    // A new canvas shows its first drawing a frame late, and that frame has no HUD. So the empty canvas paints
    // first, and the layers follow. That also gives it a layout, without which their animations start again.
    waited += 1;
    if (waited <= 3) (sheet as HudCanvas).requestPaint?.();
    if (waited === 4) for (const layer of layers) move(hud, layer, null);
    if (waited <= 4) return;
    // A worker's engine does not count here: then every frame is copied.
    if (enginePictures.drawn > 0 && enginePictures.drawn === drawn) return;
    drawn = enginePictures.drawn;
    picture.drawImage(engine, 0, 0, film.width, film.height);
    picture.drawImage(sheet, 0, 0, film.width, film.height);
    if (!started) onFirstPicture();
    started = true;
  };
  frame = page().requestAnimationFrame(draw);
  return {
    canvas: film,
    stop: () => {
      page().cancelAnimationFrame(frame);
      // Last first, so the neighbor a layer goes in front of is already back.
      for (const [layer, next] of places.reverse())
        if (layer.parentElement === hud)
          move(parent, layer, next?.parentElement === parent ? next : null);
      sheet.remove();
    },
  };
}
function startVideo(chunks: Blob[]): MediaRecorder | undefined {
  const canvas = page().document.querySelector<HTMLCanvasElement>("canvas[data-engine]");
  if (canvas === null || page().MediaRecorder === undefined) {
    console.warn("TN_DEV_MENU_VIDEO_FAILED: no engine canvas or no MediaRecorder on this page");
    return undefined;
  }
  let sound: ReturnType<typeof recordSpeakers>;
  let film: IFilm | undefined;
  try {
    sound = recordSpeakers();
  } catch (error) {
    // A video without sound is better than no video.
    console.warn("TN_DEV_MENU_SOUND_FAILED:", error);
  }
  try {
    const mimeType = VIDEO_TYPES.find((type) => page().MediaRecorder.isTypeSupported(type));
    film = filmHud(canvas, () => {
      if (recorder.state === "paused") recorder.resume();
    });
    // No rate here: with captureStream(60) a busy page kept 301 of 456 pictures, without it 432 of 439.
    const stream = film.canvas.captureStream();
    if (sound !== undefined) stream.addTrack(sound.track);
    const recorder = new (page().MediaRecorder)(stream, {
      ...(mimeType === undefined ? {} : { mimeType }),
      audioBitsPerSecond: 192_000,
      videoBitsPerSecond: 20_000_000,
    });
    recorder.addEventListener("stop", () => {
      sound?.stop();
      film?.stop();
    });
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.start(1000);
    // The film is black until its first picture.
    if (film.canvas !== canvas) recorder.pause();
    return recorder;
  } catch (error) {
    sound?.stop();
    film?.stop();
    console.warn("TN_DEV_MENU_VIDEO_FAILED:", error);
    return undefined;
  }
}

function download(blob: Blob, name: string): void {
  const link = page().document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

export function toggleRecording(): void {
  // The layers are still in the old recording's canvas until its file is complete.
  if (saving) return;
  if (recording === undefined) {
    startRecording();
    return;
  }
  saving = true;
  void stopRecording(recording).finally(() => {
    saving = false;
  });
}

function startRecording(): void {
  const chunks: Blob[] = [];
  const reports: IDevMenuReport[] = [];
  const recorder = readDevMenuSettings().video ? startVideo(chunks) : undefined;
  const startedAt = performance.now();
  recording = {
    chunks,
    files: [],
    frames: [],
    jobMs: [],
    logFrom: startedAt,
    longTasks: [],
    offReports: onDevMenuReport((report) => reports.push(report)),
    ...(recorder === undefined ? {} : { recorder }),
    reports,
    startedAt,
    startedDate: new Date().toISOString(),
  };
  use("recording");
  recorderRuns.active = true;
  closePanel?.();
  const badge = page().document.createElement("button");
  badge.id = "rec";
  // A phone has no key to stop with.
  badge.addEventListener("click", toggleRecording);
  const stop = shortcutLabel(readDevMenuSettings().record);
  const count = (): void => {
    if (!badge.isConnected) {
      clearInterval(timer);
      return;
    }
    const seconds = Math.floor((performance.now() - startedAt) / 1000);
    badge.textContent = `● REC ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}  ${stop} stops`;
  };
  shadow().append(badge);
  const timer = setInterval(count, 500);
  count();
}

async function stopRecording(done: IRecording): Promise<void> {
  recording = undefined;
  done.offReports();
  release("recording");
  recorderRuns.active = false;
  shadow().getElementById("rec")?.remove();
  const durationMs = Math.round(performance.now() - done.startedAt);
  if (done.recorder !== undefined && done.recorder.state !== "inactive") {
    const { recorder } = done;
    await new Promise<void>((resolve) => {
      recorder.addEventListener("stop", () => resolve(), { once: true });
      recorder.stop();
    });
    for (const track of recorder.stream.getTracks()) track.stop();
  }
  const report = latestDevMenuReport();
  const { engine, fallbackReason } = report ?? runningEngine();
  const name = `threenative-${done.startedDate.replace(/[:.]/gu, "-")}`;
  const data = {
    version: 1,
    startedAt: done.startedDate,
    startedAtMs: round(done.startedAt),
    durationMs,
    page: page().location.origin + page().location.pathname,
    core: CORE_VERSION,
    ...(report === undefined ? {} : { backend: report.backend, gpu: report.gpu }),
    engine,
    fallbackReason,
    userAgent: navigator.userAgent,
    video: done.chunks.length > 0,
    summary: frameStats(done.frames),
    bestJobMs: Number.isFinite(bestJobMs) ? round(bestJobMs, 3) : undefined,
    frames: done.frames,
    jobMs: done.jobMs,
    longTasks: done.longTasks,
    files: done.files,
    log: devMenuLog.filter((line) => line.at >= done.logFrom),
    windows: done.reports.map((entry) => entry.window),
  };
  download(new Blob([JSON.stringify(data)], { type: "application/json" }), `${name}.json`);
  if (done.chunks.length > 0) {
    const type = done.recorder?.mimeType ?? "video/webm";
    download(new Blob(done.chunks, { type }), `${name}.${type.includes("mp4") ? "mp4" : "webm"}`);
  }
  toast(`Recording saved to your downloads: ${name}`);
}
