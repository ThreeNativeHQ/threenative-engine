// Page globals a game may read on the native player, matching core-host.mjs on the V8 player.
declare function playerClock(): number;
declare global {
  type CanvasTextAlign = "center" | "end" | "left" | "right" | "start";
  type CanvasImageSource = HTMLCanvasElement;
  type EventListener = (event: Event) => void;
  interface PointerEvent {
    readonly pointerId?: number;
    readonly clientX?: number;
    readonly clientY?: number;
  }
  var requestAnimationFrame: (callback: (time: number) => void) => number;
  var cancelAnimationFrame: (id: number) => void;
  var addEventListener: (type: string, listener: EventListener) => void;
  var removeEventListener: (type: string, listener: EventListener) => void;
  var dispatchEvent: (event: Event) => boolean;
  /** Called by the lifecycle after each presented frame, as a page runs its frame callbacks. */
  var flushAnimationFrames: (time: number) => void;
  /** Scene loads present no frame. Frame callbacks then run on the next host turn. */
  var sceneLoading: (loading: boolean) => void;
  // Web-only globals core probes behind its typeof/instanceof guards. The native
  // player initializes safe host descriptors so runtime property reads do not throw.
  var BroadcastChannel: any;
  var Blob: any;
  var createImageBitmap: any;
  var EncodedAudioChunk: any;
  var navigator: {
    readonly userAgent: string;
    readonly platform: string;
    readonly hardwareConcurrency: number;
    readonly maxTouchPoints: number;
    readonly language: string;
    readonly languages: readonly string[];
    getGamepads(): readonly unknown[];
  };
  var location: {
    readonly search: string;
    readonly href: string;
    readonly pathname: string;
    readonly origin: string;
    readonly hash: string;
    readonly host: string;
    readonly hostname: string;
    readonly protocol: string;
    reload(): void;
  };
  var innerWidth: number;
  var innerHeight: number;
  var matchMedia: (query: string) => {
    readonly matches: boolean;
    readonly media: string;
    readonly onchange: null;
    addListener(listener: unknown): void;
    removeListener(listener: unknown): void;
    addEventListener(type: string, listener: unknown): void;
    removeEventListener(type: string, listener: unknown): void;
    dispatchEvent(): boolean;
  };
  var OffscreenCanvas: typeof import("three").OffscreenCanvas;
  var PerformanceObserver: any;
  var ResizeObserver: any;
  var window: {
    readonly innerWidth: number;
    readonly innerHeight: number;
    readonly devicePixelRatio: number;
    readonly location: typeof location;
    readonly navigator: typeof navigator;
    addEventListener(type: string, listener: unknown): void;
    removeEventListener(type: string, listener: unknown): void;
    matchMedia(query: string): {
      readonly matches: boolean;
      readonly media: string;
      readonly onchange: null;
      addListener(listener: unknown): void;
      removeListener(listener: unknown): void;
      addEventListener(type: string, listener: unknown): void;
      removeEventListener(type: string, listener: unknown): void;
      dispatchEvent(): boolean;
    };
    requestAnimationFrame(callback: (time: number) => void): number;
    cancelAnimationFrame(id: number): void;
    setTimeout(callback: () => void, ms?: number): number;
    clearTimeout(id?: number): void;
  };
  var Worker: any;
  var __tnTimeOrigin: number;
  interface RequestInit {
    priority?: string;
  }
  interface Storage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
  }
  // The native surface is sized in physical pixels. The renderer applies no further scale.
  var devicePixelRatio: number;
}
const frameCallbacks = new Map<number, (time: number) => void>();
let nextFrame = 0;
let loading = false;
let armed = false;
function flush(time: number): void {
  armed = false;
  const due = [...frameCallbacks.values()];
  frameCallbacks.clear();
  for (const callback of due) callback(time);
}
function arm(): void {
  if (!loading || armed || frameCallbacks.size === 0) return;
  armed = true;
  setTimeout(() => {
    if (armed) flush(playerClock() * 1000);
  }, 0);
}
const raf = (callback: (time: number) => void): number => {
  frameCallbacks.set(++nextFrame, callback);
  arm();
  return nextFrame;
};
const caf = (id: number): void => {
  frameCallbacks.delete(id);
};
globalThis.addEventListener = (_type: string, _listener: EventListener) => {};
globalThis.removeEventListener = (_type: string, _listener: EventListener) => {};
globalThis.dispatchEvent = (_event: Event) => true;
globalThis.requestAnimationFrame = raf;
globalThis.cancelAnimationFrame = caf;
globalThis.flushAnimationFrames = flush;
globalThis.sceneLoading = (value) => {
  loading = value;
  arm();
};
globalThis.devicePixelRatio = 1;
const tnLocation = {
  search: "",
  href: "file:///",
  pathname: "/",
  origin: "file://",
  hash: "",
  host: "",
  hostname: "",
  protocol: "file:",
  reload(): void {},
};
const tnNavigator = {
  userAgent: "ThreeNative/1.0 Linux",
  platform: "Linux x86_64",
  hardwareConcurrency: 4,
  maxTouchPoints: 0,
  language: "en-US",
  languages: ["en-US"],
  getGamepads(): readonly unknown[] {
    return [];
  },
};
let nextWindowTimer = 1;
const windowTimers = new Map<number, ReturnType<typeof setTimeout>>();
const tnMatchMedia = (query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addListener(_listener: unknown): void {},
  removeListener(_listener: unknown): void {},
  addEventListener(_type: string, _listener: unknown): void {},
  removeEventListener(_type: string, _listener: unknown): void {},
  dispatchEvent(): boolean {
    return false;
  },
});
const tnWindow = {
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 1,
  location: tnLocation,
  navigator: tnNavigator,
  addEventListener(_type: string, _listener: unknown): void {},
  removeEventListener(_type: string, _listener: unknown): void {},
  dispatchEvent(_event: Event): boolean {
    return true;
  },
  matchMedia: tnMatchMedia,
  requestAnimationFrame: raf,
  cancelAnimationFrame: caf,
  setTimeout: (callback: () => void, ms?: number): number => {
    const id = nextWindowTimer++;
    const handle = setTimeout(() => {
      windowTimers.delete(id);
      callback();
    }, ms);
    windowTimers.set(id, handle);
    return id;
  },
  clearTimeout: (id?: number): void => {
    if (id === undefined) return;
    const handle = windowTimers.get(id);
    if (handle !== undefined) {
      windowTimers.delete(id);
      clearTimeout(handle);
    }
  },
};
globalThis.location = tnLocation;
globalThis.navigator = tnNavigator;
globalThis.window = tnWindow;
globalThis.innerWidth = tnWindow.innerWidth;
globalThis.innerHeight = tnWindow.innerHeight;
globalThis.matchMedia = tnMatchMedia;
// performance.now() lowers natively; performance.timeOrigin lowers via kit.mjs to __tnTimeOrigin.
globalThis.__tnTimeOrigin = Date.now();
export {};
