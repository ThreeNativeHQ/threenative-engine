import { createSeededRandom } from "./random.js";

/** Side of the square variation atlas, in texels. */
export const BODY_VARIATION_MAP_SIZE = 384;
/** Tiles per side; 8×8 tiles hold the 46³ slices with a one-texel wrapped gutter. */
export const BODY_VARIATION_TILES = 8;
/** Voxels per axis in the solid, repeating cubic B-spline noise volume. */
export const BODY_VARIATION_SLICE = 46;

const PITCH = BODY_VARIATION_MAP_SIZE / BODY_VARIATION_TILES;
const N = BODY_VARIATION_SLICE;
const SEED = 152023;

let cached: Uint8Array | undefined;

/**
 * Synthesizes the 8×8×46³ solid, repeating body-variation volume as a 384² RGBA atlas: three
 * independent random fields filtered by a separable cubic B-spline in all three axes, with a
 * one-texel wrapped gutter around every 46×46 slice so bilinear sampling never bleeds between
 * tiles. It is deterministic and cached after the first call.
 *
 * @situation give a character broad pigment and flush patches below the neck independent of pores
 * @constraint the atlas is 384×384 RGBA8 with zero alpha, so its row and layer strides stay 256-byte aligned
 * @requires npm i @threenative/metahuman
 * @example const atlas = bodyVariationMap(); // upload as layer 2 of the dermis DataArrayTexture
 */
export function bodyVariationMap(): Uint8Array {
  if (cached !== undefined) return cached;
  const rng = createSeededRandom(SEED);
  const bytes = new Uint8Array(BODY_VARIATION_MAP_SIZE * BODY_VARIATION_MAP_SIZE * 4);
  const voxels = N * N * N;
  let a = new Float32Array(voxels);
  let b = new Float32Array(voxels);
  for (let channel = 0; channel < 3; channel += 1) {
    for (let i = 0; i < voxels; i += 1) a[i] = rng() - 0.5;
    for (const stride of [1, N, N * N]) {
      for (let i = 0; i < voxels; i += 1) {
        const k = Math.floor(i / stride) % N;
        const lo = k > 0 ? i - stride : i + (N - 1) * stride;
        const hi = k < N - 1 ? i + stride : i - (N - 1) * stride;
        b[i] = ((a[lo] as number) + 4 * (a[i] as number) + (a[hi] as number)) / 6;
      }
      const swap = b;
      b = a;
      a = swap;
    }
    for (let z = 0; z < N; z += 1) {
      for (let j = 0; j < PITCH; j += 1) {
        for (let i = 0; i < PITCH; i += 1) {
          const k =
            (z % BODY_VARIATION_TILES) * PITCH +
            i +
            (Math.floor(z / BODY_VARIATION_TILES) * PITCH + j) * BODY_VARIATION_MAP_SIZE;
          const x = (i + N - 1) % N;
          const y = (j + N - 1) % N;
          const value = a[(z * N + y) * N + x] as number;
          bytes[4 * k + channel] = Math.round(128 + 125 * Math.tanh(value * 3.6));
        }
      }
    }
  }
  cached = bytes;
  return bytes;
}
