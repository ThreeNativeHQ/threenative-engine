// Page globals a game may read on the native player, matching core-host.mjs on the V8 player.
declare function playerClock(): number;
declare global {
  type CanvasTextAlign = "center" | "end" | "left" | "right" | "start";
  type CanvasImageSource = HTMLCanvasElement;
  var requestAnimationFrame: (callback: (time: number) => void) => number;
  var cancelAnimationFrame: (id: number) => void;
  /** Called by the lifecycle after each presented frame, as a page runs its frame callbacks. */
  var flushAnimationFrames: (time: number) => void;
  /** Scene loads present no frame. Frame callbacks then run on the next host turn. */
  var sceneLoading: (loading: boolean) => void;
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
globalThis.flushAnimationFrames = flush;
globalThis.sceneLoading = (value) => {
  loading = value;
  arm();
};
globalThis.devicePixelRatio = 1;
export {};
