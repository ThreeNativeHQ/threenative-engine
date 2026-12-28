/** Smoke from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import { basePlain } from "./modules.js";

const SMOKE_COLUMN = {
  name: "smoke-column",
  reach: 3.2,
  floor: -1.4,
  seed: 192927,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#aeb9cb",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "smoke-column",
        lifecycle: { start: 0.5, end: 1.2 },
        category: "smoke",
        color: "#aeb9cb",
        maxParticles: 128,
        kind: 5,
        variant: 0,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Puffs of smoke rise, spread out and fade as they climb.
 * @situation puffs of smoke rise, spread out and fade as they climb
 * @situation smoke or fog, billowing smoke column: smoke column
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createSmokeColumn({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSmokeColumn(
  overrides: LibraryOverrides<typeof SMOKE_COLUMN> = {},
): LibraryEffect<typeof SMOKE_COLUMN> {
  return new LibraryEffect(SMOKE_COLUMN, overrides);
}

const GROUND_FOG = {
  name: "ground-fog",
  reach: 3.1,
  floor: -1.4,
  seed: 202114,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#a6c9ca",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "ground-fog",
        lifecycle: { start: 0.5, end: 1.2 },
        category: "smoke",
        color: "#a6c9ca",
        maxParticles: 128,
        kind: 5,
        variant: 1,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Low fog spreads across the ground, adding mystery and hiding low areas.
 * @situation low fog spreads across the ground, adding mystery and hiding low areas
 * @situation smoke or fog, ground-hugging mist: ground fog
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createGroundFog({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createGroundFog(
  overrides: LibraryOverrides<typeof GROUND_FOG> = {},
): LibraryEffect<typeof GROUND_FOG> {
  return new LibraryEffect(GROUND_FOG, overrides);
}

const STEAM_JET = {
  name: "steam-jet",
  reach: 3.0,
  floor: -1.4,
  seed: 211301,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#d1dfe8",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "steam-jet",
        lifecycle: { start: 0.5, end: 1.2 },
        category: "smoke",
        color: "#d1dfe8",
        maxParticles: 96,
        kind: 5,
        variant: 2,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A narrow jet of steam shoots upward and spreads into mist at the top.
 * @situation a narrow jet of steam shoots upward and spreads into mist at the top
 * @situation smoke or fog, rising steam jet: steam jet
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createSteamJet({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSteamJet(
  overrides: LibraryOverrides<typeof STEAM_JET> = {},
): LibraryEffect<typeof STEAM_JET> {
  return new LibraryEffect(STEAM_JET, overrides);
}

const SMOKE_PUFF = {
  name: "smoke-puff",
  reach: 2.4,
  floor: -1.4,
  seed: 220488,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#b1afc8",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "smoke-puff",
        lifecycle: { start: 0.35000000000000003, end: 1.575 },
        category: "smoke",
        color: "#b1afc8",
        maxParticles: 96,
        kind: 5,
        variant: 3,
        duration: 3.5,
        burst: true,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A puff swells and fades, useful when something appears, vanishes or lands.
 * @situation a puff swells and fades, useful when something appears, vanishes or lands
 * @situation smoke or fog, dispersing smoke puff: smoke puff
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createSmokePuff({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSmokePuff(
  overrides: LibraryOverrides<typeof SMOKE_PUFF> = {},
): LibraryEffect<typeof SMOKE_PUFF> {
  return new LibraryEffect(SMOKE_PUFF, overrides);
}
