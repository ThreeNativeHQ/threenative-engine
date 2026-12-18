import { headIndex } from "../indexed.js";
// Two strips in neutral lip coordinates. The first runs from the upper rim
// to the mouth opening, the second from the opening to the lower rim.
const width = 512;
const height = 256;
import { TAU, bell, random, smooth } from "./surface.js";
const half = height / 2;
/**
 * Bake neutral lip furrows as a signed field biased by 128.
 * @requires npm i @threenative/metahuman
 * @situation add fine wrinkles to the rest-space lip chart
 * @example const pixels = makeLipRelief();
 */
export function makeLipRelief() {
  const rand = random(73459);
  const field = new Float32Array(width * height);
  // Trace a furrow from the seam outwards. The tissue displaced from its
  // centre forms two low shoulders that catch the light on either side.
  function crease(
    upper: boolean,
    x: number,
    begin: number,
    end: number,
    bend: number,
    span: number,
    depth: number,
  ) {
    const phase = rand() * TAU;
    const rate = 4 + rand() * 6;
    const offset = (upper ? half - 1 : half) * width;
    const step = upper ? -width : width;
    for (let y = Math.ceil(begin); y < end; y++) {
      const t = (y - begin) / (end - begin);
      const envelope = smooth(0, 0.24, t) * smooth(1, 0.58, t);
      const drift = Math.sin(phase + t * rate);
      const center = x + bend * t + 0.85 * drift + 0.22 * Math.sin(phase + 15 * t);
      const radius = span * (0.71 + 0.29 * envelope + 0.11 * drift);
      const strength = envelope * depth * (1 + 0.17 * Math.cos(phase + 19 * t));
      const row = offset + step * y;
      for (
        let i = Math.max(0, Math.ceil(center - 5 * radius));
        i < width && i <= center + 5 * radius;
        i++
      ) {
        const d = (i - center) / radius;
        field[row + i] = headIndex(field, row + i) + strength * (0.5 * bell(0.5 * d) - bell(d));
      }
    }
  }
  for (const upper of [true, false]) {
    // Diverging folds below the peaks of the bow, straighter folds on the
    // broad lower lip. Shorter forks break up the reflected highlights.
    for (let x = 12; x < width - 12; x += 6 + rand() * 8) {
      const side = (x - width / 2) / (width / 2);
      const start = rand() * 18;
      const end = half * (0.68 + rand() * 0.32);
      const bend = side * (upper ? 39 : -12) + (rand() - 0.5) * 7;
      const depth = (40 + rand() * 111) * (upper ? 1.12 : 1);
      crease(upper, x, start, end, bend, 2.1 + rand() * 2.6, depth);
      if (rand() < 0.63) {
        const split = 0.18 + rand() * 0.36;
        const fork = bend * (1 - split) + (rand() < 0.5 ? -1 : 1) * (4 + rand() * 10);
        crease(
          upper,
          x + split * bend,
          start + (end - start) * split,
          end,
          fork,
          1.4 + rand(),
          depth * 0.34,
        );
      }
    }
    for (let n = 0; n < 105; n++) {
      const start = rand() * 0.72 * half;
      crease(
        upper,
        rand() * width,
        start,
        Math.min(half, start + 15 + rand() * 49),
        (rand() - 0.5) * 15,
        1.2 + rand() * 0.9,
        9 + rand() * 16,
      );
    }
  }
  // Keep the rim, seam and outer corners neutral through mip filtering.
  const bytes = new Uint8ClampedArray(field.length);
  for (let y = 0, k = 0; y < height; y++) {
    const fade = smooth(0, 12, Math.min(y % half, half - 1 - (y % half)));
    for (let x = 0; x < width; x++, k++)
      bytes[k] = 128 + headIndex(field, k) * fade * smooth(0, 52, Math.min(x, width - 1 - x));
  }
  return new Uint8Array(bytes.buffer);
}
