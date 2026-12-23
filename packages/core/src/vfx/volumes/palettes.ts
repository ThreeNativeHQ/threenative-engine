// Ported from FireyJS src/presets.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import type { IFirePalette, Rgb } from "./effect.js";

const hue = (edge: Rgb, body: Rgb, core: Rgb, light: number): IFirePalette => ({
  edge,
  body,
  core,
  light,
});

/**
 * Stock palettes for the volumetric flames: a hydrocarbon flame, a gas flame, eight metal salts, the
 * jet exhausts, the welding arc and the witchfire. Pass one as `palette`, or write your own triple.
 * @situation a green copper flame, a red strontium flame or a blue gas flame
 * @situation recolour a volumetric fire without a flat tint
 * @example createWoodFire({ palette: FIRE_PALETTES.copper });
 */
export const FIRE_PALETTES = {
  flame: /* @__PURE__ */ hue([1.86, 0.043, 0.001], [5.2, 0.887, 0.031], [9.5, 4.8, 1.06], 0xff8935),
  gas: /* @__PURE__ */ hue([0.014, 0.055, 1.3], [0.048, 0.45, 3.8], [0.68, 2.4, 6], 0x4c86ff),
  copper: /* @__PURE__ */ hue([0.009, 0.8, 0.42], [0.019, 2.4, 1.1], [1.32, 5, 3.2], 0x27efab),
  sodium: /* @__PURE__ */ hue([1.4, 0.35, 0.002], [3.7, 1.83, 0.012], [6.8, 5.1, 0.48], 0xffc124),
  lithium: /* @__PURE__ */ hue(
    [1.36, 0.006, 0.013],
    [3.6, 0.049, 0.19],
    [6.4, 1.1, 1.32],
    0xff3754,
  ),
  potassium: /* @__PURE__ */ hue(
    [0.43, 0.017, 0.83],
    [1.88, 0.26, 2.66],
    [4.96, 2.29, 5.2],
    0xd887ff,
  ),
  strontium: /* @__PURE__ */ hue(
    [1.68, 0.016, 0.005],
    [4.2, 0.19, 0.012],
    [7, 1.8, 0.59],
    0xff5124,
  ),
  boron: /* @__PURE__ */ hue([0.16, 1.2, 0.007], [0.66, 3.3, 0.018], [2.26, 5.8, 1.3], 0x9bef38),
  afterburner: /* @__PURE__ */ hue(
    [0.191, 0.185, 1.76],
    [0.82, 0.864, 3.87],
    [6.82, 4.19, 3.68],
    0xfd935b,
  ),
  methane: /* @__PURE__ */ hue(
    [0.088, 0.298, 1.35],
    [0.046, 1.01, 3.92],
    [2.83, 6.84, 10.2],
    0x6bbaff,
  ),
  vacuum: /* @__PURE__ */ hue([0.13, 0.061, 0.41], [0.26, 0.47, 1.91], [4.1, 2.65, 4.97], 0x8e9def),
  xenon: /* @__PURE__ */ hue(
    [0.015, 0.203, 0.954],
    [0.012, 0.924, 1.98],
    [1.69, 3.66, 6.9],
    0x437cfa,
  ),
  arc: /* @__PURE__ */ hue([0.16, 0.19, 1.4], [1.36, 2.6, 6.1], [16, 20, 24], 0xb9dbff),
  witchfire: /* @__PURE__ */ hue([0.21, 0.02, 1.4], [0.04, 1.25, 4.65], [0.7, 6.4, 5.7], 0x38d6ff),
} as const satisfies Record<string, IFirePalette>;
