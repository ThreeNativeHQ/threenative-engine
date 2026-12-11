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
// `?pace=60`: a software display clock. Frame deadlines sit on a fixed 1/60 s grid, as a display's
// refresh does: every engine callback of the first browser frame past a deadline runs together (the rAF
// timestamp decides, so two loops in one frame are never split), and a frame that misses deadlines skips
// them instead of bunching up. `intervals` records the delivered frames, so a stall shows as a long
// interval. Not vsync: the browser itself still runs uncapped, so its rAF granularity adds jitter.
const pace = Number(new URLSearchParams(globalThis.location?.search).get("pace") ?? 0);
const period = pace > 0 ? 1000 / pace : 0;
let delivered = -1;
let deadline = 0;
const paced = (timestamp: number): boolean => {
  if (period === 0 || timestamp === delivered) return true;
  if (delivered >= 0 && timestamp < deadline) return false;
  if (delivered >= 0 && lab.count < CAPACITY) {
    lab.intervals[lab.count] = timestamp - delivered;
    lab.ticks[lab.count] = lab.tick;
    lab.count += 1;
  }
  delivered = timestamp;
  deadline = delivered < 0 || deadline === 0 ? timestamp + period : deadline + period;
  if (deadline <= timestamp) deadline += Math.ceil((timestamp - deadline) / period + 1e-9) * period;
  return true;
};
const engineFrame = (callback: FrameRequestCallback): number =>
  raf((timestamp) => {
    if (!paced(timestamp)) {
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
