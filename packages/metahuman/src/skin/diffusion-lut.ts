import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat } from "three";

/** Width of the cosine axis: 129 texels, -1..1. */
export const DIFFUSION_LUT_WIDTH = 129;
/** Height of the curvature axis: 65 texels, 0..1.5 mm⁻¹ with a quadratic spacing. */
export const DIFFUSION_LUT_HEIGHT = 65;

/** One of d'Eon et al.'s six radial Gaussians, with its RGB albedo weight. */
export interface IDiffusionLobe {
  /** Diffusion width σ, in millimetres. */
  readonly sigma: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/**
 * d'Eon et al., GPU Gems 3 ch. 14: six radial Gaussians whose projection onto a cylinder gives a
 * 1-D Gaussian per lobe. Each row of the LUT stores the signed change from Lambert, so flat
 * patches stay exactly zero and every band keeps an independent spatial width.
 */
export const DIFFUSION_PROFILE: readonly IDiffusionLobe[] = [
  { sigma: 0.08, r: 0.233, g: 0.455, b: 0.649 },
  { sigma: 0.22, r: 0.1, g: 0.336, b: 0.344 },
  { sigma: 0.432, r: 0.118, g: 0.198, b: 0 },
  { sigma: 0.753, r: 0.113, g: 0.007, b: 0.007 },
  { sigma: 1.411, r: 0.358, g: 0.004, b: 0 },
  { sigma: 2.722, r: 0.078, g: 0, b: 0 },
];

interface IDiffusionSample {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

/** Double precision so half-float packing rounds exactly like the reference table. */
function integrateDiffusionProfile64(): Float64Array {
  const data = new Float64Array(DIFFUSION_LUT_WIDTH * DIFFUSION_LUT_HEIGHT * 4);
  for (let row = 0; row < DIFFUSION_LUT_HEIGHT; row += 1) {
    const curvature = 1.5 * (row / (DIFFUSION_LUT_HEIGHT - 1)) ** 2;
    const samples: IDiffusionSample[] = [];
    for (const lobe of DIFFUSION_PROFILE) {
      for (let k = -32; k <= 32; k += 1) {
        const t = k / 8;
        const angle = curvature * lobe.sigma * t;
        if (Math.abs(angle) > Math.PI) continue;
        samples.push({
          x: Math.cos(angle),
          y: Math.sin(angle),
          w: Math.exp(-0.5 * t * t),
          r: lobe.r,
          g: lobe.g,
          b: lobe.b,
        });
      }
    }
    for (let column = 0; column < DIFFUSION_LUT_WIDTH; column += 1) {
      const cosine = (column * 2) / (DIFFUSION_LUT_WIDTH - 1) - 1;
      const sine = Math.sqrt(1 - cosine * cosine);
      let r = 0;
      let g = 0;
      let b = 0;
      let rw = 0;
      let gw = 0;
      let bw = 0;
      for (const sample of samples) {
        const irradiance =
          sample.w * (Math.max(0, sample.x * cosine + sample.y * sine) - Math.max(0, cosine));
        r += irradiance * sample.r;
        g += irradiance * sample.g;
        b += irradiance * sample.b;
        rw += sample.w * sample.r;
        gw += sample.w * sample.g;
        bw += sample.w * sample.b;
      }
      const offset = (row * DIFFUSION_LUT_WIDTH + column) * 4;
      data[offset] = r / rw;
      data[offset + 1] = g / gw;
      data[offset + 2] = b / bw;
      // Alpha stays zero: the shader reads R, G and B, and the packed half table is byte-frozen.
      data[offset + 3] = 0;
    }
  }
  return data;
}

/**
 * Integrates the six-lobe d'Eon profile over curvature 0..1.5 mm⁻¹ and cosine -1..1, returning
 * RGBA float texels whose RGB is the signed change from Lambert.
 *
 * @situation inspect or verify the pre-integrated d'Eon diffusion table without packing it to half floats
 * @constraint every texel is the double-precision integral of the published six radial Gaussians; alpha is zero
 * @requires npm i @threenative/metahuman
 * @example const lut = integrateDiffusionProfile();
 */
export function integrateDiffusionProfile(): Float32Array {
  const data64 = integrateDiffusionProfile64();
  const data = new Float32Array(data64.length);
  for (let i = 0; i < data64.length; i += 1) data[i] = data64[i] ?? 0;
  return data;
}

/**
 * Packs the 129×65 RGBA16F diffusion LUT the shader samples: cosine on x, sqrt-scaled curvature on
 * y, one RGB band per channel.
 *
 * @situation upload the pre-integrated d'Eon diffusion lookup as a half-float texture
 * @constraint the byte layout is the frozen 129×65 RGBA16F table; alpha stays zero
 * @requires npm i @threenative/metahuman
 * @example const data = packDiffusionLut(); // Uint16Array of 129 * 65 * 4 half floats
 */
export function packDiffusionLut(): Uint16Array {
  const data64 = integrateDiffusionProfile64();
  const data = new Uint16Array(data64.length);
  for (let i = 0; i < data64.length; i += 1) data[i] = DataUtils.toHalfFloat(data64[i] ?? 0);
  return data;
}

/**
 * Builds the linear-filtered RGBA16F `DataTexture` the dermal shader reads for diffusion.
 *
 * @situation give a skin material the shared d'Eon diffusion LUT texture
 * @constraint the texture is 129×65, RGBAFormat, HalfFloatType and linearly filtered; the caller owns disposal
 * @requires npm i @threenative/metahuman
 * @example const lut = createDiffusionLutTexture();
 */
export function createDiffusionLutTexture(): DataTexture {
  const texture = new DataTexture(
    packDiffusionLut(),
    DIFFUSION_LUT_WIDTH,
    DIFFUSION_LUT_HEIGHT,
    RGBAFormat,
    HalfFloatType,
  );
  texture.name = "Skin diffusion • cosine × curvature";
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}
