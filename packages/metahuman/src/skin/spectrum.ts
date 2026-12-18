/**
 * 31-band spectral skin integrator, 400–700 nm in 10 nm steps.
 *
 * Haemoglobin molar extinction from Scott Prahl, OMLC (Gratzer/Kollias). The CIE XYZ colour
 * matching functions are Wyman et al.'s asymmetric analytic fits, and the pigment absorption
 * laws are Donner/Jensen eumelanin and pheomelanin under an equal-energy illuminant. Every
 * distance below is in millimetres.
 */

/** Bands sampled between 400 and 700 nm, inclusive. */
export const SPECTRAL_BAND_COUNT = 31;

/** Oxyhaemoglobin molar extinction, 400–700 nm by 10 nm (OMLC Prahl). */
const OXY = [
  266232, 466840, 480360, 246072, 102580, 62816, 44480, 33209.2, 26629.2, 23684.4, 20932.8, 20035.2,
  24202.4, 39956.8, 53236, 43016, 32613.2, 44496, 50104, 14400.8, 3200, 1506, 942, 610, 442, 368,
  319.6, 294, 277.6, 276, 290,
] as const;

/** Deoxyhaemoglobin molar extinction, 400–700 nm by 10 nm (OMLC Prahl). */
const DEOXY = [
  223296, 303956, 407560, 528600, 413280, 103292, 23388.8, 16156.4, 14550, 16684, 20862, 25773.6,
  31589.6, 39036.4, 46592, 53412, 53788, 45072, 37020, 28324.4, 14677.2, 9443.6, 6509.6, 5148.8,
  4345.2, 3750.12, 3226.56, 2795.12, 2407.92, 2051.96, 1794.28,
] as const;

interface IBand {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly eu: number;
  readonly ph: number;
  readonly o: number;
  readonly h: number;
}

const BANDS: readonly IBand[] = OXY.map((o, index) => {
  const wavelength = 400 + 10 * index;
  const bell = (mean: number, left: number, right: number): number =>
    Math.exp(-0.5 * ((wavelength - mean) * (wavelength < mean ? left : right)) ** 2);
  return {
    x:
      1.056 * bell(599.8, 0.0264, 0.0323) +
      0.362 * bell(442, 0.0624, 0.0374) -
      0.065 * bell(501.1, 0.049, 0.0382),
    y: 0.821 * bell(568.8, 0.0213, 0.0247) + 0.286 * bell(530.9, 0.0613, 0.0322),
    z: 1.217 * bell(437, 0.0845, 0.0278) + 0.681 * bell(459, 0.0385, 0.0725),
    eu: 6.6e10 * wavelength ** -3.33,
    ph: 2.9e14 * wavelength ** -4.75,
    o,
    h: DEOXY[index] ?? 0,
  };
});

function integrate(
  melanin: number,
  pheo: number,
  depthMm: number,
  blood: number,
  oxygen: number,
): [number, number, number] {
  let X = 0;
  let Y = 0;
  let Z = 0;
  for (const { x, y, z, eu, ph, o, h } of BANDS) {
    const epidermis = 2 * depthMm * melanin * (eu + (ph - eu) * pheo);
    const dermis = blood * (h + (o - h) * oxygen) * ((Math.LN10 * 150) / 645000);
    // Short and long optical paths limit saturation in the blue band.
    const r =
      Math.exp(-epidermis) * (0.37 * Math.exp(-0.42 * dermis) + 0.63 * Math.exp(-2.4 * dermis));
    X += x * r;
    Y += y * r;
    Z += z * r;
  }
  return [
    3.2406 * X - 1.5372 * Y - 0.4986 * Z,
    -0.9689 * X + 1.8758 * Y + 0.0415 * Z,
    0.0557 * X - 0.204 * Y + 1.057 * Z,
  ];
}

/** The pigment and blood inputs the spectral gain reads, as the skin parameter schema stores them. */
export interface ISkinPigmentSettings {
  /** Melanin slider, -100..100. */
  readonly skinMelanin: number;
  /** Pheomelanin mix, 0..100. */
  readonly skinPheo: number;
  /** Effective epidermis thickness in micrometres. */
  readonly skinEpidermis: number;
  /** Cool-to-warm undertone, -100..100. */
  readonly skinWarmth: number;
  /** Pink-to-olive undertone, -100..100. */
  readonly skinOlive: number;
  /** Blood volume, 0..100 (35 is the default). */
  readonly skinBlood: number;
  /** Oxygenation, 0..100. */
  readonly skinOxygen: number;
}

/**
 * Integrates the 31 bands through the epidermal pigment layer, the two-path dermis and the CIE XYZ
 * colour matching functions, returning linear sRGB.
 *
 * @situation evaluate the linear sRGB absorption of a pigment and blood load across 400–700 nm
 * @constraint melanin and pheo are densities, depthMm is millimetres, blood is a dermal volume fraction and oxygen is 0..1
 * @requires npm i @threenative/metahuman
 * @example const rgb = integrateDermalSpectrum(0.05, 0.18, 0.08, 0.012, 0.76);
 */
export function integrateDermalSpectrum(
  melanin: number,
  pheo: number,
  depthMm: number,
  blood: number,
  oxygen: number,
): [number, number, number] {
  return integrate(melanin, pheo, depthMm, blood, oxygen);
}

/**
 * Spectral gain relative to the selected swatch, so a 16-swatch palette keeps its own albedo
 * while melanin, blood and undertone shift absorption. At default settings the result is exactly
 * `[1, 1, 1]` for every swatch; extra chroma is compressed in log space as optical depth grows,
 * avoiding orange clipping and the inverse blue cast at the light end.
 *
 * @situation shift a skin swatch's complexion by melanin, blood and undertone without baking a new texture
 * @constraint `red` is the swatch's linear red channel; at default settings the gain is the identity
 * @requires npm i @threenative/metahuman
 * @example const gain = spectralGain(readSkin(look), new Color(look.skin).r);
 */
export function spectralGain(
  settings: ISkinPigmentSettings,
  red: number,
): [number, number, number] {
  const m = 0.036 + 0.145 * (1 - red) ** 3;
  const ref = integrate(m, 0.18, 0.08, 0.012, 0.76);
  const mel = settings.skinMelanin / 100;
  const density = m + (mel < 0 ? m * 0.98 : 0.32) * mel;
  const rgb = integrate(
    density,
    settings.skinPheo / 100,
    settings.skinEpidermis / 1000,
    (settings.skinBlood * 0.012) / 35,
    settings.skinOxygen / 100,
  );
  const warmth = settings.skinWarmth * 0.003;
  const olive = settings.skinOlive * 0.002;
  const tint = [warmth - 0.45 * olive, olive, -warmth - 0.55 * olive];
  const ratio = rgb.map((value, index) =>
    Math.log(Math.max(0.006, value / (ref[index] ?? Number.POSITIVE_INFINITY))),
  );
  const mean = 0.27 * (ratio[0] ?? 0) + 0.63 * (ratio[1] ?? 0) + 0.1 * (ratio[2] ?? 0);
  const chroma = 0.56 / (1 + 0.64 * Math.abs(mean));
  return ratio.map((value, index) =>
    Math.exp(mean + chroma * (value - mean) + (tint[index] ?? 0)),
  ) as [number, number, number];
}
