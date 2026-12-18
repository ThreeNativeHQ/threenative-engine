import { headIndex } from "../indexed.js";
// Procedural anterior iris. Distances are fractions of the iris radius.
// The shader stretches the annulus from 1/4 to 1 as the pupil changes.
import { TAU, bell, lerp, pause, random, sat, smooth } from "./surface.js";
export const fibreSize = 512;
// Seed, angular bundles, collar radius, cleft depth, furrows, curl, contrast.
// Keep these in the same order as the nine saved iris choices.
const patterns = [
  [803, 73, 0.53, 0.98, 0.62, 0.54, 1.0],
  [491, 98, 0.44, 0.76, 0.39, 0.81, 1.1],
  [207, 95, 0.56, 0.85, 0.84, 0.38, 0.89],
  [749, 133, 0.51, 0.54, 0.91, 0.32, 1.14],
  [983, 48, 0.54, 0.91, 0.58, 0.98, 1.05],
  [567, 111, 0.48, 0.94, 0.31, 0.21, 1.2],
  [193, 87, 0.52, 0.88, 0.75, 0.71, 0.95],
  [351, 27, 0.43, 0.26, 0.12, 0.17, 0.87],
  [637, 158, 0.47, 0.72, 0.88, 0.62, 0.92],
] as const;
function tissue(pattern: number) {
  const spec = patterns[pattern - 1];
  if (!spec) throw Error("Invalid iris pattern.");
  const [seed, bundles, collar, depth, furrows, curl, contrast] = spec;
  const next = random(seed);
  const table = Float32Array.from({ length: 32768 }, () => 2 * next() - 1);
  // Wrap the azimuth before interpolation. The radial coordinates need
  // independent phases, otherwise long stripes meet at the same radius.
  function noise(a: number, n: number, y: number) {
    const x = (a + 2) * n;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const t = x - ix;
    const r = y - iy;
    const u = t * t * (3 - 2 * t);
    const v = r * r * (3 - 2 * r);
    const row = iy * 641;
    const left = ix % n;
    const right = left + 1 === n ? 0 : left + 1;
    return lerp(
      lerp(headIndex(table, (row + left) & 32767), headIndex(table, (row + right) & 32767), u),
      lerp(
        headIndex(table, (row + 641 + left) & 32767),
        headIndex(table, (row + 641 + right) & 32767),
        u,
      ),
      v,
    );
  }
  return (a: number, r: number, out: Float32Array, k: number) => {
    // Radial muscle fans split underneath the collarette, then converge
    // towards the sphincter. Independent phases keep the rim irregular.
    const drift = noise(a, 18, 4 * r);
    const phase =
      a + curl * (0.009 * drift + 0.003 * noise(a, 43, 7 * r) + 0.0011 * noise(a, 135, 11 * r));
    const ridge =
      collar +
      0.067 * noise(phase, 17, 9) +
      0.044 * noise(phase, 57, 8) +
      0.022 * noise(phase, 122, 9);
    const d = r - ridge - 0.016 * noise(phase, 210, 4 * r);
    const beam = noise(phase, bundles, 5 * r + 11);
    const stretch = r + 0.089 * beam;
    const thread = noise(phase, 233, 8 * r + 20) + 0.55 * noise(phase, 376, r * 11 + 33);
    const grain = noise(a, 479, r * 75 + 18);
    const opening = noise(phase, 45, r * 7 + 21) + 0.28 * beam + 0.1 * thread;
    const pit = smooth(0.06, 0.78, opening) * bell((d - 0.052) / 0.173);
    const lip = bell((d + 0.016 * beam + 0.007 * thread) / 0.022);
    const gate = bell((stretch - 0.64) / 0.42);
    const rim = smooth(0.78, 1, r);
    const fold = 58 * r + 1.7 * noise(a, 13, 29) + 0.5 * beam;
    const groove = smooth(0.54, 0.73, r) * bell((Math.cos(fold) - 1) / 0.26) * furrows;
    const pigment = noise(phase, 23, r * 2 + 18);
    const border = smooth(-0.058, 0.105, d + 0.043 * thread + 0.026 * beam);
    const weave = noise(phase + 0.008 * r, 143, 15 * r + 17);
    const twist = noise(phase - 0.022 * r, 197, 12 * r + 6);
    const lace = bell((d + 0.046 * beam + 0.018 * weave) / 0.022);
    const filament =
      beam * 0.103 +
      (thread * 0.17 + grain * 0.105 + weave * 0.113 + twist * 0.105) *
        (0.41 + 0.59 * gate) *
        depth;
    const body =
      filament +
      (0.25 * lip + 0.18 * lace - 0.28 * pit) * depth -
      0.098 * groove +
      0.075 * gate -
      0.14;
    // RGB carries structure, occlusion and radial color blend. A is
    // layer height. The latter also supplies the corneal normal field.
    out[k] = sat(0.461 + contrast * (0.74 * body + 0.054 * pigment) - 0.076 * rim + 0.055 * border);
    out[k + 1] = sat(
      0.69 + body * 1.08 - 0.32 * rim + 0.062 * border - 0.15 * bell((r - 0.25) / 0.065),
    );
    out[k + 2] = sat(smooth(0.2, 1.03, r) + 0.065 * pigment + 0.085 * body);
    out[k + 3] = sat(0.5 + body * 1.42 - 0.1 * rim);
  };
}
const quantize = (v: number) => Math.round(255 * sat(v));
function fillRow(sample: ReturnType<typeof tissue>, fields: Float32Array, y: number, size: number) {
  for (let x = 0, k = y * size * 4; x < size; x++, k += 4) {
    const u = (2 * x + 1) / size - 1;
    const v = (2 * y + 1) / size - 1;
    const r = Math.sqrt(u * u + v * v);
    if (r < 0.18 || r > 1.01) continue;
    sample(Math.atan2(v, u) / TAU, r, fields, k);
  }
}
// Build once per pattern, in short tasks so the editor can paint and
// respond to input. The full iris spans under 398 px of the 768 px
// globe texture. Generate at 512 px for subpixel sampling after rotation.
export async function irisFibres(pattern: number) {
  const size = fibreSize;
  const sample = tissue(pattern);
  const pixels = size * size;
  const fields = new Float32Array(4 * pixels);
  let start = performance.now();
  for (let y = 0; y < size; y++) {
    fillRow(sample, fields, y, size);
    if (performance.now() - start >= 8) {
      await pause();
      start = performance.now();
    }
  }
  const data = new Uint8Array(7 * pixels);
  for (let k = 0, i = 4 * pixels; k < 4 * pixels; k += 4, i += 3) {
    data[k] = quantize(headIndex(fields, k));
    data[k + 1] = quantize(headIndex(fields, k + 1));
    data[k + 2] = quantize(headIndex(fields, k + 2));
    data[k + 3] = 255;
    const h = headIndex(fields, k + 3);
    const dx =
      (k % (4 * size) === 0 ? h : headIndex(fields, k - 1)) -
      ((k + 4) % (4 * size) === 0 ? h : headIndex(fields, k + 7));
    const dy = (fields[k + 3 - size * 4] ?? h) - (fields[k + 3 + size * 4] ?? h);
    const gain = 0.64 / Math.sqrt(1 + dx * dx + dy * dy);
    data[i] = quantize(0.5 + dx * gain);
    data[i + 1] = quantize(0.5 + dy * gain);
    data[i + 2] = quantize(h);
  }
  return data;
}
