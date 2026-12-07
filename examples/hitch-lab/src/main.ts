import game from "./game.js";

/**
 * Frame recorder for the hitch lab, outside the engine so it reads the same thing on every engine:
 * `costs` is the main-thread time of each engine rAF callback (its whole frame: update, render
 * submission, every optimisation pass), `intervals` the gap between rAF callbacks. Both are tagged
 * with the lab tick. Fixed rings, no allocation per frame.
 */
const CAPACITY = 1 << 15;
const lab = {
  costs: new Float64Array(CAPACITY),
  costTicks: new Int32Array(CAPACITY),
  costCount: 0,
  intervals: new Float64Array(CAPACITY),
  ticks: new Int32Array(CAPACITY),
  count: 0,
  tick: -1,
  last: 0,
};
(globalThis as { __hitchLab?: typeof lab }).__hitchLab = lab;
const raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback: FrameRequestCallback): number =>
  raf((timestamp) => {
    const start = performance.now();
    try {
      callback(timestamp);
    } finally {
      if (lab.costCount < CAPACITY) {
        lab.costs[lab.costCount] = performance.now() - start;
        lab.costTicks[lab.costCount] = lab.tick;
        lab.costCount += 1;
      }
    }
  });
const record = (now: number): void => {
  if (lab.last > 0 && lab.count < CAPACITY) {
    lab.intervals[lab.count] = now - lab.last;
    lab.ticks[lab.count] = lab.tick;
    lab.count += 1;
  }
  lab.last = now;
  raf(record);
};

const app = document.querySelector<HTMLElement>("#app");
if (app === null) throw new Error("Missing #app element.");
void game.start().then(() => {
  const canvas = game.ctx?.renderer.domElement;
  if (canvas !== undefined) app.prepend(canvas);
  raf(record);
});
