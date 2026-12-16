import * as T from "three/webgpu";
const r = new T.WebGPURenderer({ antialias: true });
await r.init();
r.readback = (a) => r.getArrayBufferAsync(a);
r.setSize(1280, 720);
document.body.append(r.domElement);
const s = new T.Scene();
const c = new T.PerspectiveCamera(48, 16 / 9, 0.1, 3000);
let tick;
let pre;
const ctx = {
  renderer: { kind: "webgpu", raw: r },
  scene: s,
  camera: c,
  beforeRender: (f) => {
    pre = f;
    return () => {};
  },
  add: (o) => {
    s.add(o);
    return o;
  },
  every: (f) => {
    tick = f;
    return { cancel() {} };
  },
};
const setup = new URLSearchParams(location.search).has("sierra")
  ? await import("./lake.js")
  : await import("./beach.js");
const { water, beforeFrame } = await setup.preview(ctx);
let last = performance.now();
tick(1.7);
r.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000);
  beforeFrame?.(dt);
  tick(dt);
  last = now;
  water.ocean.process(r);
  water.maps.process(r);
  pre?.();
  r.render(s, c);
});
