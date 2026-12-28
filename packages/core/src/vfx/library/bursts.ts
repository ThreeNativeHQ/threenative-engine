/** Bursts from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import {
  baseBillowingAirburst,
  baseInkExplosion,
  basePlain,
  baseUtility,
  comicInk,
  crimsonSlashHit,
  fireworksBloom,
  rolling,
  starfire,
  stellarExplosion,
} from "./modules.js";
import { DONOR_THREE } from "./three.js";

const FIRE_EXPLOSION = {
  name: "fire-explosion",
  reach: 5.1,
  seed: 119431,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff5c26",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    baseInkExplosion()(
      {
        id: "fire-explosion",
        lifecycle: { start: 0.27999999999999997, end: 1.26 },
        category: "burst",
        color: "#ff5c26",
        maxParticles: 256,
        kind: 3,
        variant: 0,
        duration: 2.8,
        burst: true,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A fireball bursts with a ring of smoke, then cools into smoke and little embers.
 * @situation a fireball bursts with a ring of smoke, then cools into smoke and little embers
 * @situation an impact or explosion, white-hot fireburst: fire explosion
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createFireExplosion({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFireExplosion(
  overrides: LibraryOverrides<typeof FIRE_EXPLOSION> = {},
): LibraryEffect<typeof FIRE_EXPLOSION> {
  return new LibraryEffect(FIRE_EXPLOSION, overrides);
}

const ENERGY_BURST = {
  name: "energy-burst",
  reach: 4.1,
  floor: -1.4,
  seed: 128618,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#2878ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [12, 1, 24],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "energy-burst",
        quantity: { previewTime: 0.35, min: 1, max: 24, default: 12 },
        lifecycle: { start: 0.27999999999999997, end: 1.26 },
        category: "burst",
        color: "#2878ff",
        maxParticles: 768,
        kind: 3,
        variant: 1,
        duration: 2.8,
        burst: true,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Blue-white light bursts into branching lightning, then fades to scattered flashes.
 * @situation blue-white light bursts into branching lightning, then fades to scattered flashes
 * @situation an impact or explosion, lightning arc burst: energy burst
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createEnergyBurst({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createEnergyBurst(
  overrides: LibraryOverrides<typeof ENERGY_BURST> = {},
): LibraryEffect<typeof ENERGY_BURST> {
  return new LibraryEffect(ENERGY_BURST, overrides);
}

const SHOCKWAVE = {
  name: "shockwave",
  reach: 3.4,
  floor: -1.4,
  seed: 137805,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#f0cf9d",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "shockwave",
        lifecycle: { start: 0.27999999999999997, end: 1.26 },
        category: "burst",
        color: "#f0cf9d",
        maxParticles: 512,
        kind: 3,
        variant: 2,
        duration: 2.8,
        burst: true,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A ring of dust rushes outward, lifting clouds before small stones fall back down.
 * @situation a ring of dust rushes outward, lifting clouds before small stones fall back down
 * @situation an impact or explosion, dust-raising shockwave: shockwave
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createShockwave({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createShockwave(
  overrides: LibraryOverrides<typeof SHOCKWAVE> = {},
): LibraryEffect<typeof SHOCKWAVE> {
  return new LibraryEffect(SHOCKWAVE, overrides);
}

const ICE_BURST = {
  name: "ice-shatter",
  reach: 5.2,
  floor: -1.4,
  seed: 146992,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#b8e5ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [9, 1, 18],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "ice-shatter",
        quantity: { min: 1, max: 18, default: 9 },
        lifecycle: { start: 0.27999999999999997, end: 1.26 },
        category: "burst",
        color: "#b8e5ff",
        maxParticles: 768,
        kind: 3,
        variant: 3,
        duration: 2.8,
        burst: true,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Cracks light up on ice pillars before they burst into flying ice pieces.
 * @situation cracks light up on ice pillars before they burst into flying ice pieces
 * @situation an impact or explosion, shattering frostburst: ice shatter
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createIceBurst({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createIceBurst(
  overrides: LibraryOverrides<typeof ICE_BURST> = {},
): LibraryEffect<typeof ICE_BURST> {
  return new LibraryEffect(ICE_BURST, overrides);
}

const FLAME_SURGE = {
  name: "flame-surge",
  reach: 2.3,
  floor: -1.4,
  seed: 302119,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff823e",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [5, 1, 10],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "flame-surge",
        quantity: { min: 1, max: 10, default: 5 },
        lifecycle: { start: 0.30000000000000004, end: 1.35 },
        kind: 3,
        variant: 4,
        color: "#ff823e",
        duration: 3,
        burst: true,
        category: "burst",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A wide fan of flames rolls upward, breaking into little embers at the edges.
 * @situation a wide fan of flames rolls upward, breaking into little embers at the edges
 * @situation an impact or explosion, surging flame tide: fire flame surge
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createFlameSurge({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFlameSurge(
  overrides: LibraryOverrides<typeof FLAME_SURGE> = {},
): LibraryEffect<typeof FLAME_SURGE> {
  return new LibraryEffect(FLAME_SURGE, overrides);
}

const THUNDER_STRIKE = {
  name: "thunder-strike",
  reach: 7.5,
  floor: -1.4,
  seed: 332140,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#2878ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "thunder-strike",
        lifecycle: { start: 0.26, end: 1.1700000000000002 },
        kind: 3,
        variant: 5,
        color: "#2878ff",
        duration: 2.6,
        burst: true,
        category: "burst",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Light gathers above, then blue-white lightning strikes the ground with sparks.
 * @situation light gathers above, then blue-white lightning strikes the ground with sparks
 * @situation an impact or explosion, vortex lightning strike: storm thunder strike
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createThunderStrike({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createThunderStrike(
  overrides: LibraryOverrides<typeof THUNDER_STRIKE> = {},
): LibraryEffect<typeof THUNDER_STRIKE> {
  return new LibraryEffect(THUNDER_STRIKE, overrides);
}

const TIDAL_SURGE = {
  name: "tidal-surge",
  reach: 4.3,
  floor: -1.4,
  seed: 382175,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#66cddd",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "tidal-surge",
        lifecycle: { start: 0.32000000000000006, end: 1.4400000000000002 },
        kind: 3,
        variant: 6,
        color: "#66cddd",
        duration: 3.2,
        burst: true,
        category: "burst",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A wave rolls outward, breaking into foam and droplets along its edge.
 * @situation a wave rolls outward, breaking into foam and droplets along its edge
 * @situation an impact or explosion, breaking tidal surge: water tidal surge
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createTidalSurge({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createTidalSurge(
  overrides: LibraryOverrides<typeof TIDAL_SURGE> = {},
): LibraryEffect<typeof TIDAL_SURGE> {
  return new LibraryEffect(TIDAL_SURGE, overrides);
}

const ASTRAL_CONVERGENCE = {
  name: "astral-convergence",
  reach: 2.7,
  floor: -1.4,
  seed: 402189,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#c1b8ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [10, 1, 20],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "astral-convergence",
        quantity: { min: 1, max: 20, default: 10, previewTime: 1.45 },
        lifecycle: { start: 0.34, end: 1.53 },
        kind: 3,
        variant: 7,
        color: "#c1b8ff",
        duration: 3.4,
        burst: true,
        category: "burst",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Starlight circles inward, squeezes together and bursts into bright trails.
 * @situation starlight circles inward, squeezes together and bursts into bright trails
 * @situation an impact or explosion, astral ring detonation: astral convergence
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createAstralConvergence({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createAstralConvergence(
  overrides: LibraryOverrides<typeof ASTRAL_CONVERGENCE> = {},
): LibraryEffect<typeof ASTRAL_CONVERGENCE> {
  return new LibraryEffect(ASTRAL_CONVERGENCE, overrides);
}

const MAGMA_FISSURE = {
  name: "magma-fissure",
  reach: 3.0,
  seed: 358293,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff823e",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [13, 1, 26],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "magma-fissure",
        quantity: { min: 1, max: 26, default: 13 },
        lifecycle: { start: 0.18, end: 0.81 },
        category: "burst",
        color: "#ff823e",
        maxParticles: 512,
        kind: 3,
        variant: 8,
        duration: 1.8,
        burst: true,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Glowing cracks spread along the ground, lifting stones before fading to small embers.
 * @situation glowing cracks spread along the ground, lifting stones before fading to small embers
 * @situation an impact or explosion, molten vein fissure: fire magma fissure
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createMagmaFissure({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createMagmaFissure(
  overrides: LibraryOverrides<typeof MAGMA_FISSURE> = {},
): LibraryEffect<typeof MAGMA_FISSURE> {
  return new LibraryEffect(MAGMA_FISSURE, overrides);
}

const REVIVAL_BLOOM = {
  name: "revival-bloom",
  reach: 2.2,
  seed: 404228,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff8fbd",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [14, 1, 28],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "revival-bloom",
        quantity: { min: 1, max: 28, default: 14 },
        lifecycle: { start: 0.22, end: 0.99 },
        category: "burst",
        color: "#ff8fbd",
        maxParticles: 512,
        kind: 3,
        variant: 9,
        duration: 2.2,
        burst: true,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Soft light gathers low down and blooms upward like a flower for revival or healing.
 * @situation soft light gathers low down and blooms upward like a flower for revival or healing
 * @situation an impact or explosion, vitality blossom: nature light revival bloom
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createRevivalBloom({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createRevivalBloom(
  overrides: LibraryOverrides<typeof REVIVAL_BLOOM> = {},
): LibraryEffect<typeof REVIVAL_BLOOM> {
  return new LibraryEffect(REVIVAL_BLOOM, overrides);
}

const FROST_LANCE_RAIN = {
  name: "frost-lance-rain",
  reach: 4.3,
  seed: 413415,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#a9dfff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [9, 1, 18],
    spread: [1, 0.5, 3],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "frost-lance-rain",
        spread: { min: 0.5, max: 3, default: 1 },
        quantity: { min: 1, max: 18, default: 9 },
        lifecycle: { start: 0.24, end: 1.08 },
        category: "burst",
        color: "#a9dfff",
        maxParticles: 512,
        kind: 3,
        variant: 10,
        duration: 2.4,
        burst: true,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Ice spears fall one after another, shatter on landing and leave fading frost.
 * @situation ice spears fall one after another, shatter on landing and leave fading frost
 * @situation an impact or explosion, falling frost spear array: ice frost lance rain
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, spread, seed, lifetime
 * @example const effect = ctx.add(createFrostLanceRain({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFrostLanceRain(
  overrides: LibraryOverrides<typeof FROST_LANCE_RAIN> = {},
): LibraryEffect<typeof FROST_LANCE_RAIN> {
  return new LibraryEffect(FROST_LANCE_RAIN, overrides);
}

const BILLOWING_AIRBURST = {
  name: "billowing-airburst",
  reach: 6.2,
  seed: 829648,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff7a24",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [4, 2, 6],
  },
  make: (options, seed) =>
    baseBillowingAirburst()(
      {
        id: "billowing-airburst",
        category: "burst",
        kind: 3,
        variant: 11,
        color: "#ff7a24",
        duration: 2.4,
        burst: true,
        renderStyle: "toon",
        maxParticles: 128,
        defaultDensity: 0.5,
        lifecycle: { start: 0.15, end: 1.8 },
        quantity: { min: 2, max: 6, default: 4, previewTime: 0.22 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A fireball bursts in midair with thick smoke trails, then cools into fading smoke.
 * @situation a fireball bursts in midair with thick smoke trails, then cools into fading smoke
 * @situation an impact or explosion, billowing airburst: fire explosion airburst billowing smoke jets impact
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createBillowingAirburst({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createBillowingAirburst(
  overrides: LibraryOverrides<typeof BILLOWING_AIRBURST> = {},
): LibraryEffect<typeof BILLOWING_AIRBURST> {
  return new LibraryEffect(BILLOWING_AIRBURST, overrides);
}

const STARBLADE_EXPLOSION = {
  name: "starblade-explosion",
  reach: 14.6,
  seed: 829661,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    starfire().createStarbladeExplosion(
      DONOR_THREE,
      {
        id: "starblade-explosion",
        category: "burst",
        color: "#ffd35a",
        kind: 3,
        variant: 0,
        duration: 2.15,
        burst: true,
        maxParticles: 2738,
        defaultDensity: 0.5,
        lifecycle: { start: 0, end: 1.93 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * White-hot fire bursts outward, throwing rocks and sparks before leaving cracks and rolling smoke.
 * @situation white-hot fire bursts outward, throwing rocks and sparks before leaving cracks and rolling smoke
 * @situation an impact or explosion, starfire explosion: starfire explosion blast fire debris smoke cracks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createStarbladeExplosion({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createStarbladeExplosion(
  overrides: LibraryOverrides<typeof STARBLADE_EXPLOSION> = {},
): LibraryEffect<typeof STARBLADE_EXPLOSION> {
  return new LibraryEffect(STARBLADE_EXPLOSION, overrides);
}

const ROLLING_FIREBURST = {
  name: "rolling-fireburst",
  reach: 5.9,
  seed: 20261108,
  loops: false,
  moves: ["rerollDebris"],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    rolling().createRollingFireburst(
      DONOR_THREE,
      {
        id: "rolling-fireburst",
        category: "burst",
        color: "#ff8b20",
        kind: 4,
        variant: 0,
        duration: 2.15,
        burst: true,
        maxParticles: 696,
        lifecycle: { start: 0, end: 1.93 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A large fire cloud rolls outward, cools into smoke, then breaks apart from the bottom up.
 * @situation a large fire cloud rolls outward, cools into smoke, then breaks apart from the bottom up
 * @situation an impact or explosion, rolling flame burst: fire smoke explosion rolling anime
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `rerollDebris`.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createRollingFireburst({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createRollingFireburst(
  overrides: LibraryOverrides<typeof ROLLING_FIREBURST> = {},
): LibraryEffect<typeof ROLLING_FIREBURST> {
  return new LibraryEffect(ROLLING_FIREBURST, overrides);
}

const COMIC_INK_ARCS = {
  name: "comic-ink-arcs",
  reach: 3.4,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    inkStyle: [0, 0, 7],
    inkArcCount: [9, 0, 32],
    inkArcWidth: [0.25, 0.25, 3],
    inkArcLength: [0.9, 0.25, 2],
    inkRadius: [0.7, 0.5, 2],
    inkSpeed: [1, 0.25, 2],
    inkIrregularity: [0, 0, 1],
    inkDryness: [0.46, 0, 1],
    inkOpacity: [0.9, 0.1, 1],
    inkArcDuration: [0.75, 0.2, 1.5],
    inkFadeStart: [0.45, 0.2, 0.8],
  },
  make: (options) => comicInk().createComicInkArcs(DONOR_THREE, options),
} as const satisfies ILibraryEntry;

/**
 * Pointed ink arcs spread outward, thin and fade, with eight brush styles to choose from.
 * @situation pointed ink arcs spread outward, thin and fade, with eight brush styles to choose from
 * @situation comic ink strokes around a hit
 * @situation an impact or explosion, comic ink arcs: ink arc comic impact brush
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, inkStyle, inkArcCount, inkArcWidth, inkArcLength, inkRadius, inkSpeed, inkIrregularity, inkDryness, inkOpacity, inkArcDuration, inkFadeStart, seed, lifetime
 * @example const effect = ctx.add(createComicInkArcs({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createComicInkArcs(
  overrides: LibraryOverrides<typeof COMIC_INK_ARCS> = {},
): LibraryEffect<typeof COMIC_INK_ARCS> {
  return new LibraryEffect(COMIC_INK_ARCS, overrides);
}

const FIREWORKS_BLOOM = {
  name: "fireworks-bloom",
  reach: 38.8,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    color: "#00e5ff",
    /** Secondary rose-crimson firework burst tint. */
    colorB: "#ff0055",
    /** Tertiary golden-amber willow and sunburst tint. */
    colorC: "#ffcc00",
    /** Quaternary cobalt-sapphire firework burst tint. */
    colorD: "#0066ff",
    /** Total number of firework shells launched across the 5-second show. */
    fireworkCount: [36, 4, 36],
    size: [1, 0.25, 2],
    /** Firework burst radius multiplier. */
    burstSize: [1, 0.6, 1.8],
    /** Selective outer glow intensity; 0 turns bloom off. */
    glowIntensity: [1, 0, 2.2],
    /** Decorative glitter stardust and cloud density multiplier. */
    density: [1, 0.35, 1],
    /** Gravity droop intensity for chrysanthemum trails and weeping willow cascades. */
    gravityDroop: [1, 0.4, 1.8],
    /** Horizontal spread of mortar launch tubes and aerial burst positions. */
    launchSpread: [1, 0.5, 1.8],
    /** Global hue rotation in degrees across all firework palettes. */
    hueShift: [0, -180, 180],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    fireworksBloom().createFireworksBloomEffect(
      { id: "fireworks-bloom", lifecycle: { start: 0.55, end: 0.65 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Fireworks launch from the ground and burst into colorful chrysanthemum rays, sparkling stardust, and drooping golden rain.
 * @situation fireworks launch from the ground and burst into colorful chrysanthemum rays, sparkling stardust, and drooping golden rain
 * @situation an impact or explosion, fireworks bloom: fireworks bloom festival celebration burst sky chrysanthemum willow glitter sparks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, color, colorB, colorC, colorD, fireworkCount, size, burstSize, glowIntensity, gravityDroop, launchSpread, hueShift, speed, seed, lifetime
 * @example const effect = ctx.add(createFireworksBloom({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFireworksBloom(
  overrides: LibraryOverrides<typeof FIREWORKS_BLOOM> = {},
): LibraryEffect<typeof FIREWORKS_BLOOM> {
  return new LibraryEffect(FIREWORKS_BLOOM, overrides);
}

const STELLAR_EXPLOSION = {
  name: "stellar-explosion",
  reach: 103.5,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    /** Seal and explosion color. */
    color: "#ff3719",
    /** Inward currents and cool starlight. */
    secondaryColor: "#28dfff",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Brightness of stars and embers. */
    detail: [1, 0.25, 2],
    density: [1, 0.125, 1],
    /** Horizontal blast reach. */
    spread: [1, 0.6, 1.4],
  },
  make: (options, seed) =>
    stellarExplosion().createStellarExplosionEffect({ id: "stellar-explosion", seed }, options),
} as const satisfies ILibraryEntry;

/**
 * Colorful stars gather as a beam drops through five magic circles. A huge blast kicks up a sustained wind that carries dust and embers outward.
 * @situation colorful stars gather as a beam drops through five magic circles. A huge blast kicks up a sustained wind that carries dust and embers outward
 * @situation an impact or explosion, stellar explosion magic: stellar explosion magic starburst supernova sigil charge shockwave
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, color, secondaryColor, size, speed, detail, spread, seed, lifetime
 * @example const effect = ctx.add(createStellarExplosion({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createStellarExplosion(
  overrides: LibraryOverrides<typeof STELLAR_EXPLOSION> = {},
): LibraryEffect<typeof STELLAR_EXPLOSION> {
  return new LibraryEffect(STELLAR_EXPLOSION, overrides);
}

const CRIMSON_SLASH_HIT = {
  name: "crimson-slash-hit",
  reach: 2.0,
  seed: 202642,
  loops: false,
  moves: [
    "playAt",
    "cancel",
    "getTimeline",
    "getHitSchedule",
    "getActiveHitboxes",
    "isHitWindowActive",
    "testSphereHit",
    "setLayerVisible",
    "setAllLayersVisible",
    "getLayerNames",
  ],
  controls: {
    size: [1, 0.35, 2.2],
    speed: [1, 0.25, 2],
    /** Overall emissive luminance multiplier across the starburst core, blade fissure, crackle veins, and sparks. */
    intensity: [1.12, 0.45, 1.85],
    /** Painterly calligraphic ink rim, splatter contrast, and dry-brush groove strength. */
    brushContrast: [1, 0, 1.5],
    /** Outward velocity multiplier for lance rays, directional hit sparks, and explosive cinder shards. */
    sparkEnergy: [1, 0.25, 2],
    /** GPU-analytic particle density ratio for rays, sparks, charred shards, and rising embers; hero cut and starburst stay intact. */
    density: [1, 0.25, 1],
    /** Built-in calibrated Level-2 selective linear glow strength; 0 skips offscreen glow passes. */
    glowIntensity: [1, 0, 2],
    /** Local forward axis. */
    forwardAxis: ["+z", "+x"],
    /** Local height above groundY where the slash-hit core sits; playAt() derives this automatically from hitPoint.y - groundY. */
    originHeight: [1.55, 0, 8],
    /** Single-slider global hue rotation in degrees that harmonizes all 16 layers cleanly while preserving white-hot core readability. */
    hueShiftDeg: [0, 0, 360],
    /** Global color saturation multiplier; lowering creates a cold monochrome ink-silver slash impact. */
    saturation: [1, 0, 2],
    /** Diagonal blade-cut fissure length in local scene units, synchronized 1-to-1 with the oriented 3D slash hitbox. */
    cutLength: [4.4, 1.6, 7.5],
    /** Impact starburst, shock-arc, and spark burst radius in local scene units, synchronized 1-to-1 with the core hit sphere. */
    impactRadius: [1.55, 0.6, 3.2],
    /** Roll angle in degrees orienting the diagonal cut fissure, cross needle, spark fan, and 3D hitbox together. */
    cutAngleDeg: [-26, -85, 85],
    /** Vertical pitch tilt angle in degrees for the 3D slash-hit plane. */
    cutPitchDeg: [8, -45, 45],
    /** Delay in seconds before the impact burst fires, synced 1-to-1 with onHit() and camera shake. */
    hitTime: [0, 0, 0.25],
    /** Active combat hit-window duration in seconds queried via isHitWindowActive(), getActiveHitboxes(), and testSphereHit(). */
    hitWindowDuration: [0.12, 0.04, 0.3],
    /** Total visual duration in seconds at speed 1. */
    duration: [0.9, 0.45, 1.8],
    /** Primary slash-hit color driving the diagonal cut tear, rotating broken shock-sickles, splash ribbons, and ground bounce while automatically harmonizing the charred ink rim and air-shear smoke. */
    colorCrimson: "#d8161a",
    /** Inner burst flame color driving the starburst flare, angular fracture crackle, and bright sparks while automatically harmonizing the incandescent white-gold core. */
    colorGold: "#ffb426",
    quality: ["high", "medium", "low", "auto"],
  },
  make: (options, seed) =>
    crimsonSlashHit().createCrimsonSlashHitEffect(
      { id: "crimson-slash-hit", lifecycle: { start: 0.14, end: 0.42 }, seed },
      { ...options, seed },
    ),
} as const satisfies ILibraryEntry;

/**
 * A golden-white starburst and crimson slash tear burst open on impact, spinning red arcs, lightning, and sparks before fading into smoke and embers.
 * @situation a golden-white starburst and crimson slash tear burst open on impact, spinning red arcs, lightning, and sparks before fading into smoke and embers
 * @situation an impact or explosion, crimson slash hit: crimson slash hit impact burst starburst anime katana strike spark ink embers
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `playAt`, `cancel`, `getTimeline`, `getHitSchedule`, `getActiveHitboxes`, `isHitWindowActive`, `testSphereHit`, `setLayerVisible`, `setAllLayersVisible`, `getLayerNames`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override amount, size, speed, intensity, brushContrast, sparkEnergy, glowIntensity, forwardAxis, originHeight, hueShiftDeg, saturation, cutLength, impactRadius, cutAngleDeg, cutPitchDeg, hitTime, hitWindowDuration, duration, colorCrimson, colorGold, quality, seed, lifetime
 * @example const effect = ctx.add(createCrimsonSlashHit({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createCrimsonSlashHit(
  overrides: LibraryOverrides<typeof CRIMSON_SLASH_HIT> = {},
): LibraryEffect<typeof CRIMSON_SLASH_HIT> {
  return new LibraryEffect(CRIMSON_SLASH_HIT, overrides);
}
