import { headIndex } from "../indexed.js";
import { random, smooth } from "./surface.js";
// Each style has a stable seed and two profiles (upper, lower).
// Density per 40 pixels of card width, diameter at the root, effective
// length, spread in lengths, lateral bend and opacity. Upper and lower
// lids grow different bundles even when the selected style is the same.
const styles = {
  ShortSparse: [831, [1.65, 3.2, 0.87, 0.16, 0.18, 0.86], [1.66, 2.9, 0.81, 0.13, 0.15, 0.84]],
  ShortFine: [1386, [2.35, 2.5, 0.88, 0.17, 0.17, 0.74], [2.18, 2.3, 0.91, 0.14, 0.16, 0.82]],
  ShortThin: [1941, [3.2, 2.1, 0.65, 0.2, 0.18, 0.78], [3.19, 1.8, 0.79, 0.2, 0.18, 0.72]],
  LongSlightCurl: [2496, [3.08, 2.8, 0.89, 0.16, 0.17, 0.78], [2.5, 2.15, 0.91, 0.13, 0.17, 0.81]],
  LongCurl: [3051, [2.7, 2.5, 0.94, 0.08, 0.21, 0.77], [3.35, 2.05, 0.82, 0.15, 0.24, 0.8]],
  LongThickCurl: [3606, [1.83, 3.55, 0.98, 0.08, 0.23, 0.88], [2.15, 2.6, 0.95, 0.12, 0.22, 0.85]],
} as const;
export const lashSize = 2048;
function bundle(
  pixels: Uint8ClampedArray,
  rand: () => number,
  profile: readonly [number, number, number, number, number, number],
  left: number,
  right: number,
  base: number,
  tip: number,
) {
  const [density, diameter, length, variation, bend, opacity] = profile;
  const span = right - left;
  const count = Math.max(1, Math.floor((span * density) / 40 + rand()));
  const sweep = (rand() - 0.5) * bend;
  for (let i = 0; i < count; i++) {
    const root = (i + 0.2 + 0.6 * rand()) / count;
    const drift = (rand() - 0.5) * 0.42;
    const arch = (rand() - 0.5) * bend * 2;
    const height = (tip - base) * Math.min(1, length + variation * (2 * rand() - 1));
    const width = diameter * (0.78 + 0.44 * rand());
    const alpha = Math.min(1, opacity * (0.84 + 0.3 * rand()));
    const last = Math.round(base + height);
    for (let y = Math.round(base); y < last; y++) {
      const t = (y + 0.5 - base) / height;
      const u = root + t * (sweep + drift) + arch * 4 * t * (1 - t);
      // Ease the outer hairs back into their own card without clipping tips.
      const x = left + span * (0.5 + 0.46 * Math.sin((u - 0.5) * 2.62));
      const radius = width * 0.5 * (1 - 0.83 * t * t);
      const strength = alpha * (0.38 + 0.62 * smooth(0, 0.09, t)) * smooth(1, 0.82, t);
      for (
        let j = Math.max(Math.round(left), Math.floor(x - radius));
        j < Math.min(right - 0.5, x + radius);
        j++
      ) {
        // Integrate the fibre width over the pixel for subpixel taper.
        const amount = strength * (Math.min(j + 1, x + radius) - Math.max(j, x - radius));
        const k = 4 * (y * lashSize + j);
        pixels[k] = pixels[k + 1] = pixels[k + 2] = 255;
        pixels[k + 3] = Math.min(
          254,
          headIndex(pixels, k + 3) + amount * (255 - headIndex(pixels, k + 3)),
        );
      }
    }
  }
}
// Each two-column strip follows the articulated lid from root to tip.
// Paint directly in that strip's UV rectangle to preserve the head's
// native seams, triangle indices, skinning and exported texture layout.
/**
 * Paint one of six lash styles into the UV rectangles of articulated cards.
 * @requires npm i @threenative/metahuman
 * @situation bake distant lash coverage while retaining rigged card topology
 * @example const rgba = lashCoverage("ShortSparse", layout);
 */
export function lashCoverage(
  id: keyof typeof styles,
  {
    lashAtlas,
    stripTop,
    stripCounts,
    strips,
  }: {
    lashAtlas: {
      uv: Float32Array;
      vertex: ArrayLike<number>;
    };
    stripTop: ArrayLike<number>;
    stripCounts: ArrayLike<number>;
    strips: ArrayLike<number>;
  },
) {
  if (!Object.hasOwn(styles, id)) throw Error("Unknown eyelash coverage.");
  const { uv, vertex } = lashAtlas;
  const atlas = new Map<number, number>();
  if (
    uv.length !== vertex.length * 2 ||
    !uv.every((v) => v >= 0 && v <= 1) ||
    stripTop.length !== stripCounts.length
  )
    throw new RangeError("Invalid lash atlas layout");
  for (let i = 0; i < vertex.length; i++) atlas.set(headIndex(vertex, i), 2 * i);
  const pixels = new Uint8ClampedArray(lashSize * lashSize * 4);
  const [seed, upper, lower] = styles[id];
  const rand = random(seed);
  let offset = 0;
  for (let i = 0; i < stripCounts.length; i++) {
    const count = headIndex(stripCounts, i);
    if (!Number.isInteger(count) || count < 2) throw new RangeError("Invalid lash strip");
    const left = atlas.get(headIndex(strips, offset));
    const right = atlas.get(headIndex(strips, offset + 1));
    offset += 2 * count;
    const end = atlas.get(headIndex(strips, offset - 2));
    if (
      left === undefined ||
      right === undefined ||
      end === undefined ||
      headIndex(uv, left) >= headIndex(uv, right) ||
      headIndex(uv, left + 1) <= headIndex(uv, end + 1)
    )
      throw new RangeError("Invalid lash UV rectangle");
    bundle(
      pixels,
      rand,
      stripTop[i] ? upper : lower,
      headIndex(uv, left) * lashSize,
      headIndex(uv, right) * lashSize,
      (1 - headIndex(uv, left + 1)) * lashSize,
      (1 - headIndex(uv, end + 1)) * lashSize,
    );
  }
  if (offset !== strips.length) throw new RangeError("Invalid lash strip indices");
  return pixels;
}
