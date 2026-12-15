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
  // player defines none of them; these declarations only let the guarded branches
  // typecheck. RequestInit merges its download-priority hint into the ambient type.
  var BroadcastChannel: any;
  var Blob: any;
  var createImageBitmap: any;
  var EncodedAudioChunk: any;
  var navigator: any;
  var location: { search?: string; href?: string; reload(): void };
  var OffscreenCanvas: typeof import("three").OffscreenCanvas;
  var PerformanceObserver: any;
  var ResizeObserver: any;
  var window: any;
  var Worker: any;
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
globalThis.requestAnimationFrame = (callback) => {
  frameCallbacks.set(++nextFrame, callback);
  arm();
  return nextFrame;
};
globalThis.cancelAnimationFrame = (id) => {
  frameCallbacks.delete(id);
};
globalThis.addEventListener = (_type: string, _listener: EventListener) => {};
globalThis.removeEventListener = (_type: string, _listener: EventListener) => {};
globalThis.dispatchEvent = (_event: Event) => true;
globalThis.flushAnimationFrames = flush;
globalThis.sceneLoading = (value) => {
  loading = value;
  arm();
};
globalThis.devicePixelRatio = 1;
globalThis.location = { search: "", href: "", reload(): void {} };
export {};
