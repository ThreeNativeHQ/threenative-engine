import { pause } from "./surface.js";
// The neutral face UV tile wraps both lip rolls around a narrow slit.
// Keep the paint in this space so it stretches with an opening mouth.
const size = 2048;
const cx = size / 2;
const cy = 1200;
const bell = (t: number) => Math.exp(-t * t);
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

export async function lipMask(id: string) {
  if (id !== "Natural" && id !== "Cupid" && id !== "Hollywood")
    throw Error("Unknown lipstick style.");
  const data = new Uint8Array(size * size);
  const radius = 174;
  const softness = 4.6;
  const cupid = id === "Cupid";
  const hollywood = id === "Hollywood";
  const upper = cupid ? 83.5 : hollywood ? 84 : 85;
  const lower = hollywood ? 78 : 77;
  let slice = performance.now();
  for (let x = cx - 180; x < cx + 180; x++) {
    if (performance.now() - slice >= 8) {
      await pause();
      slice = performance.now();
    }
    const dx = x + 0.5 - cx;
    const u = Math.abs(dx) / radius;
    // Draw a pair of peaks across the philtrum. Hollywood fills in
    // the central dip, while Cupid brings the peaks to sharp points.
    const bow = cupid
      ? 10 * Math.max(0, 1 - u / 0.235) - 1.2 * bell((u - 0.235) / 0.06)
      : hollywood
        ? 8 * bell(u / 0.18)
        : 10 * bell(u / 0.155);
    const top =
      upper * Math.max(0, 1 - u * u) ** 0.66 + (cupid ? 1.5 : 2) * bell((u - 0.6) / 0.28) - bow;
    const bottom = lower * Math.max(0, 1 - u ** 2.55) ** 0.59;
    const center = cy + 0.4 * Math.cos(8 * u);
    const core = bell(u / 0.55);
    const inner = 6 + 5 * core;
    const blend = 3 + 6 * core;
    for (let y = cy - 94; y < cy + 88; y++) {
      const h = y + 0.5 - center;
      const edge = Math.min(h + top, bottom - h, radius - Math.abs(dx));
      if (edge <= -softness) continue;
      const ripple =
        0.14 * Math.sin(0.19 * Math.abs(dx) + 0.12 * h) +
        0.09 * Math.cos(0.33 * Math.abs(dx) - 0.25 * h);
      const rim = smooth(0.5 + (0.5 * (edge + ripple)) / softness);
      // Roll off at the wet line, rounding the seal at both corners.
      const gap = Math.hypot(Math.max(0, Math.abs(dx) - 157), h) - inner;
      data[y * size + x] = Math.round(255 * rim * smooth(0.5 + (0.5 * gap) / blend));
    }
  }
  return { size, channels: 1, data };
}
