/** Portals from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import { baseGrass, baseUtility } from "./modules.js";

const ASTRAL_GATE = {
  name: "astral-gate",
  reach: 2.9,
  seed: 385854,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#c1b8ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "astral-gate",
        lifecycle: { start: 0.8, end: 0.8 },
        category: "portal",
        color: "#c1b8ff",
        maxParticles: 512,
        kind: 8,
        variant: 0,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A glowing doorway opens piece by piece, with flowing stars inside, then closes when stopped.
 * @situation a glowing doorway opens piece by piece, with flowing stars inside, then closes when stopped
 * @situation a portal, gate of astral tracery: astral gate
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createAstralGate({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createAstralGate(
  overrides: LibraryOverrides<typeof ASTRAL_GATE> = {},
): LibraryEffect<typeof ASTRAL_GATE> {
  return new LibraryEffect(ASTRAL_GATE, overrides);
}

const PAINTERLY_GRASS = {
  name: "painterly-grass",
  reach: 3.2,
  seed: 607319,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#829544",
    size: [1, 0.25, 2],
    density: [0.75, 0.125, 1],
  },
  make: (options, seed) =>
    baseGrass()(
      {
        id: "painterly-grass",
        category: "environment",
        kind: 10,
        variant: 0,
        color: "#829544",
        maxParticles: 512,
        defaultDensity: 0.75,
        duration: 5,
        burst: false,
        lifecycle: { start: 0.6, end: 0.8 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Painted-looking grass dotted with white flowers sways gently in the wind.
 * @situation painted-looking grass dotted with white flowers sways gently in the wind
 * @situation a stylized painted grass patch with flowers in the wind
 * @situation ground plants, windswept meadow: grass painterly meadow foliage flowers wind nature
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createPainterlyGrass({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPainterlyGrass(
  overrides: LibraryOverrides<typeof PAINTERLY_GRASS> = {},
): LibraryEffect<typeof PAINTERLY_GRASS> {
  return new LibraryEffect(PAINTERLY_GRASS, overrides);
}
