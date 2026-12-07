import game from "./game.js";

/**
 * Frame recorder for the hitch lab, outside the engine so it reads the same thing on every engine:
 * `costs` is the main-thread time of each engine rAF callback (its whole frame: update, render
 * submission, every optimisation pass), `intervals` the gap between rAF callbacks. Both are tagged
 * with the lab tick. `heaps` is the JS heap after each engine frame (Chromium only; precise with
 * `--enable-precise-memory-info`), so a drop is a collection. `ready` is when `game.start()`
 * resolved. Fixed rings, no allocation per frame.
 */
const CAPACITY = 1 << 15;
const lab = {
  costs: new Float64Array(CAPACITY),
  costTicks: new Int32Array(CAPACITY),
  costCount: 0,
  heaps: new Float64Array(CAPACITY),
  ready: 0,
  intervals: new Float64Array(CAPACITY),
  ticks: new Int32Array(CAPACITY),
  count: 0,
  tick: -1,
  last: 0,
};
(globalThis as { __hitchLab?: typeof lab }).__hitchLab = lab;
const raf = window.requestAnimationFrame.bind(window);
const memory = (performance as { memory?: { usedJSHeapSize: number } }).memory;
// `?pace=60`: a software display clock. The engine's callback runs at most once per 1/60 s, on the
// first browser frame past it, and `intervals` records those delivered frames, so a stall inside a
// paced frame shows as a long interval. Not vsync: the browser itself still runs uncapped.
const pace = Number(new URLSearchParams(globalThis.location?.search).get("pace") ?? 0);
const period = pace > 0 ? 1000 / pace : 0;
let delivered = 0;
const paced = (): boolean => {
  if (period === 0) return true;
  const now = performance.now();
  if (delivered > 0 && now - delivered < period - 0.25) return false;
  if (delivered > 0 && lab.count < CAPACITY) {
    lab.intervals[lab.count] = now - delivered;
    lab.ticks[lab.count] = lab.tick;
    lab.count += 1;
  }
  delivered = now;
  return true;
};
const engineFrame = (callback: FrameRequestCallback): number =>
  raf((timestamp) => {
    if (!paced()) {
      engineFrame(callback);
      return;
    }
    const start = performance.now();
    try {
      callback(timestamp);
    } finally {
      if (lab.costCount < CAPACITY) {
        lab.costs[lab.costCount] = performance.now() - start;
        lab.costTicks[lab.costCount] = lab.tick;
        lab.heaps[lab.costCount] = memory?.usedJSHeapSize ?? 0;
        lab.costCount += 1;
      }
    }
  });
window.requestAnimationFrame = engineFrame;
const record = (now: number): void => {
  if (lab.last > 0 && lab.count < CAPACITY) {
    lab.intervals[lab.count] = now - lab.last;
    lab.ticks[lab.count] = lab.tick;
    lab.count += 1;
  }
  lab.last = now;
  if (period === 0) raf(record);
};

const app = document.querySelector<HTMLElement>("#app");
if (app === null) throw new Error("Missing #app element.");
void game.start().then(() => {
  lab.ready = performance.now();
  const canvas = game.ctx?.renderer.domElement;
  if (canvas !== undefined) app.prepend(canvas);
  raf(record);
});
