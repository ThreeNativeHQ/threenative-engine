/** Areas from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import {
  baseArcaneArrowRain,
  baseAzureSweep,
  baseBlackHole,
  baseGoldenChain,
  basePlain,
  baseSpatialSweep,
  baseUtility,
  celestialArrowRain,
  colorfulBigExplosion,
  darkGravitySphere,
  darkLightning,
  darkPillarBurst,
  darkchainDetonation,
  doomsdayMeteor,
  energyBladeFlyingSlash,
  energySwordWave,
  fierceSlash,
  fireGodSword,
  fiveThunderLances,
  hellfirePillar,
  hyperdimensionalMeteorArrow,
  ice,
  icePillar,
  indicator,
  lightningFireTornado,
  meteorStrike,
  precisionSwordRain,
  rainbowBlackHole,
  rainbowFlame,
  sacredRelic,
  support,
  thousandSlashes,
  thunderstorm,
  watercolorRose,
  weaponSmear,
  xianxiaSwordRain,
} from "./modules.js";
import { DONOR_THREE } from "./three.js";

const HEALING_FIELD = {
  name: "healing-field",
  reach: 3.2,
  seed: 82683,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#86e9b2",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "healing-field",
        lifecycle: { start: 0.7, end: 1 },
        category: "area",
        color: "#86e9b2",
        maxParticles: 512,
        kind: 2,
        variant: 0,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A magic pattern sends out rings of light and floating crosses for healing.
 * @situation a magic pattern sends out rings of light and floating crosses for healing
 * @situation an area effect, healing sigil: healing field
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createHealingField({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createHealingField(
  overrides: LibraryOverrides<typeof HEALING_FIELD> = {},
): LibraryEffect<typeof HEALING_FIELD> {
  return new LibraryEffect(HEALING_FIELD, overrides);
}

const BURNING_GROUND = {
  name: "burning-ground",
  reach: 3.0,
  seed: 91870,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff914a",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "burning-ground",
        lifecycle: { start: 0.7, end: 1 },
        category: "area",
        color: "#ff914a",
        maxParticles: 1024,
        kind: 2,
        variant: 1,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Red cracks glow on the ground as flames keep rising and fading.
 * @situation red cracks glow on the ground as flames keep rising and fading
 * @situation an area effect, flame-etched ground: burning ground
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createBurningGround({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createBurningGround(
  overrides: LibraryOverrides<typeof BURNING_GROUND> = {},
): LibraryEffect<typeof BURNING_GROUND> {
  return new LibraryEffect(BURNING_GROUND, overrides);
}

const FROST_FIELD = {
  name: "frost-field",
  reach: 3.2,
  seed: 101057,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#9bdfff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "frost-field",
        lifecycle: { start: 0.7, end: 1 },
        category: "area",
        color: "#9bdfff",
        maxParticles: 512,
        kind: 2,
        variant: 2,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A snowflake-shaped magic pattern lights outward, with ice sparkling above it.
 * @situation a snowflake-shaped magic pattern lights outward, with ice sparkling above it
 * @situation an area effect, sixfold frost sigil: frost field
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createFrostField({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFrostField(
  overrides: LibraryOverrides<typeof FROST_FIELD> = {},
): LibraryEffect<typeof FROST_FIELD> {
  return new LibraryEffect(FROST_FIELD, overrides);
}

const MAGIC_BARRIER = {
  name: "magic-barrier",
  reach: 3.2,
  seed: 110244,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#bba3ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "magic-barrier",
        lifecycle: { start: 0.7, end: 1 },
        category: "area",
        color: "#bba3ff",
        maxParticles: 768,
        kind: 2,
        variant: 3,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A half-round shield rises from the ground with glowing squares on its surface.
 * @situation a half-round shield rises from the ground with glowing squares on its surface
 * @situation an area effect, runic mesh barrier: magic barrier
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createMagicBarrier({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createMagicBarrier(
  overrides: LibraryOverrides<typeof MAGIC_BARRIER> = {},
): LibraryEffect<typeof MAGIC_BARRIER> {
  return new LibraryEffect(MAGIC_BARRIER, overrides);
}

const ARCANE_MATRIX = {
  name: "arcane-matrix",
  reach: 2.5,
  seed: 322133,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#bd9aff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [9, 1, 18],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "arcane-matrix",
        quantity: { min: 1, max: 18, default: 9 },
        lifecycle: { start: 0.7, end: 1 },
        kind: 2,
        variant: 4,
        color: "#bd9aff",
        duration: 5,
        burst: false,
        category: "area",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A square magic pattern connects piece by piece while floating symbols rearrange.
 * @situation a square magic pattern connects piece by piece while floating symbols rearrange
 * @situation an area effect, floating rune matrix: arcane matrix
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createArcaneMatrix({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createArcaneMatrix(
  overrides: LibraryOverrides<typeof ARCANE_MATRIX> = {},
): LibraryEffect<typeof ARCANE_MATRIX> {
  return new LibraryEffect(ARCANE_MATRIX, overrides);
}

const BINDING_CURSE = {
  name: "binding-curse",
  reach: 2.1,
  seed: 352154,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ae7be5",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [3, 1, 6],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "binding-curse",
        quantity: { min: 1, max: 6, default: 3 },
        lifecycle: { start: 0.7, end: 1 },
        kind: 2,
        variant: 5,
        color: "#ae7be5",
        duration: 5,
        burst: false,
        category: "area",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Hook-shaped magic marks glow while curved bands tighten like a binding spell.
 * @situation hook-shaped magic marks glow while curved bands tighten like a binding spell
 * @situation an area effect, hooked binding sigil: dark binding curse
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createBindingCurse({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createBindingCurse(
  overrides: LibraryOverrides<typeof BINDING_CURSE> = {},
): LibraryEffect<typeof BINDING_CURSE> {
  return new LibraryEffect(BINDING_CURSE, overrides);
}

const THORN_CROWN = {
  name: "thorn-crown",
  reach: 2.4,
  seed: 362161,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#88d49a",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [4, 1, 8],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "thorn-crown",
        quantity: { min: 1, max: 8, default: 4 },
        lifecycle: { start: 0.7, end: 1 },
        kind: 2,
        variant: 6,
        color: "#88d49a",
        duration: 5,
        burst: false,
        category: "area",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Thorny vines grow from a magic pattern, opening leaves and glowing flowers.
 * @situation thorny vines grow from a magic pattern, opening leaves and glowing flowers
 * @situation an area effect, thornvine blossom crown: nature thorn crown
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createThornCrown({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createThornCrown(
  overrides: LibraryOverrides<typeof THORN_CROWN> = {},
): LibraryEffect<typeof THORN_CROWN> {
  return new LibraryEffect(THORN_CROWN, overrides);
}

const QUICKSAND_SEAL = {
  name: "quicksand-seal",
  reach: 2.2,
  seed: 392182,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#dfba7c",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [3, 1, 6],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "quicksand-seal",
        quantity: { min: 1, max: 6, default: 3 },
        lifecycle: { start: 0.7, end: 1 },
        kind: 2,
        variant: 7,
        color: "#dfba7c",
        duration: 5,
        burst: false,
        category: "area",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Sand piles rise and collapse inside a magic triangle as nearby sand flows inward.
 * @situation sand piles rise and collapse inside a magic triangle as nearby sand flows inward
 * @situation an area effect, sand-gathering sigil: sand quicksand seal
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createQuicksandSeal({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createQuicksandSeal(
  overrides: LibraryOverrides<typeof QUICKSAND_SEAL> = {},
): LibraryEffect<typeof QUICKSAND_SEAL> {
  return new LibraryEffect(QUICKSAND_SEAL, overrides);
}

const VENOM_POOL = {
  name: "venom-pool",
  reach: 1.7,
  seed: 422203,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#acdc6f",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [7, 1, 14],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "venom-pool",
        quantity: { min: 1, max: 14, default: 7 },
        lifecycle: { start: 0.7, end: 1 },
        kind: 2,
        variant: 8,
        color: "#acdc6f",
        duration: 5,
        burst: false,
        category: "area",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A green magic pattern bubbles with poison, making ripples and low mist as bubbles pop.
 * @situation a green magic pattern bubbles with poison, making ripples and low mist as bubbles pop
 * @situation an area effect, bubbling venom sigil: poison venom pool
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createVenomPool({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createVenomPool(
  overrides: LibraryOverrides<typeof VENOM_POOL> = {},
): LibraryEffect<typeof VENOM_POOL> {
  return new LibraryEffect(VENOM_POOL, overrides);
}

const DIMENSIONAL_REND = {
  name: "dimensional-rend",
  reach: 14.1,
  seed: 671423,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#729dff",
    size: [2, 0.25, 4],
    density: [0.3, 0.125, 1],
    panelCount: [9, 0, 32],
    quantity: [18, 1, 32],
    spread: [2, 0.5, 4],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "dimensional-rend",
        category: "area",
        kind: 6,
        variant: 1,
        color: "#729dff",
        duration: 3.4,
        burst: true,
        maxParticles: 128,
        defaultDensity: 0.3,
        lifecycle: { start: 0.2, end: 2.4 },
        sizeRange: { min: 0.25, max: 4, default: 2 },
        panelCount: { min: 0, max: 32, default: 9 },
        quantity: { min: 1, max: 32, default: 18 },
        spread: { min: 0.5, max: 4, default: 2 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A slash makes the background split like broken glass, spread apart and slowly return.
 * @situation a slash makes the background split like broken glass, spread apart and slowly return
 * @situation an area effect, rift-shattering slashes: slash cut rift dimensional rend spatial astral
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, panelCount, quantity, spread, seed, lifetime
 * @example const effect = ctx.add(createDimensionalRend({ color: "#66ccff", size: 3.0 })); effect.position.set(0, 0, -4);
 */
export function createDimensionalRend(
  overrides: LibraryOverrides<typeof DIMENSIONAL_REND> = {},
): LibraryEffect<typeof DIMENSIONAL_REND> {
  return new LibraryEffect(DIMENSIONAL_REND, overrides);
}

const BLACK_HOLE = {
  name: "black-hole",
  reach: 25.4,
  seed: 719903,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [2, 0.25, 4],
    color: "#ffab42",
    size: [6, 0.25, 12],
    density: [1, 0.125, 1],
  },
  make: (options, seed) =>
    baseBlackHole()(
      {
        id: "black-hole",
        category: "area",
        kind: 2,
        variant: 9,
        color: "#ffab42",
        duration: 6,
        burst: false,
        maxParticles: 256,
        defaultDensity: 1,
        lifecycle: { start: 1.1, end: 1.4 },
        sizeRange: { min: 0.25, max: 12, default: 6 },
        detailRange: { min: 0.25, max: 4, default: 2 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Light spirals into a black hole while the scenery behind it appears to bend.
 * @situation light spirals into a black hole while the scenery behind it appears to bend
 * @situation an area effect, luminous vortex black hole: black hole gravity gravitational lens accretion distortion astral
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createBlackHole({ color: "#66ccff", size: 9.0 })); effect.position.set(0, 0, -4);
 */
export function createBlackHole(
  overrides: LibraryOverrides<typeof BLACK_HOLE> = {},
): LibraryEffect<typeof BLACK_HOLE> {
  return new LibraryEffect(BLACK_HOLE, overrides);
}

const AZURE_SWEEP = {
  name: "azure-sweep",
  reach: 5.0,
  seed: 829641,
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
    baseAzureSweep()(
      {
        id: "azure-sweep",
        category: "area",
        kind: 2,
        variant: 10,
        color: "#2878ff",
        duration: 0.85,
        burst: true,
        maxParticles: 12,
        defaultDensity: 0.5,
        lifecycle: { start: 0.08, end: 0.43 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A blue-white slash sweeps almost a full circle, pauses, then closes from tail to tip.
 * @situation a blue-white slash sweeps almost a full circle, pauses, then closes from tail to tip
 * @situation an area effect, azure blade sweep: slash sweep sword blade arc azure spin arcane
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createAzureSweep({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createAzureSweep(
  overrides: LibraryOverrides<typeof AZURE_SWEEP> = {},
): LibraryEffect<typeof AZURE_SWEEP> {
  return new LibraryEffect(AZURE_SWEEP, overrides);
}

const WEAPON_SMEAR = {
  name: "weapon-smear",
  reach: 3.4,
  seed: 829642,
  loops: true,
  moves: ["hit", "attachWeapon", "detachWeapon"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#2878ff",
    size: [1, 0.25, 1],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    weaponSmear()(
      DONOR_THREE,
      {
        id: "weapon-smear",
        category: "area",
        kind: 2,
        variant: 11,
        color: "#2878ff",
        duration: 4,
        burst: false,
        maxParticles: 0,
        defaultDensity: 0.5,
        lifecycle: { start: 0.001, end: 0.18 },
        sizeRange: { min: 0.25, max: 1, default: 1 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Swinging a sword leaves a see-through blue trail that quickly fades when you stop.
 * @situation swinging a sword leaves a see-through blue trail that quickly fades when you stop
 * @situation a glowing trail behind a sword blade while the character swings
 * @situation an area effect, gleaming blade trail: smear slash weapon trail sword blade arcane
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. It draws nothing until `attachTo(weapon)` gives it a moving object.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createWeaponSmear({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createWeaponSmear(
  overrides: LibraryOverrides<typeof WEAPON_SMEAR> = {},
): LibraryEffect<typeof WEAPON_SMEAR> {
  return new LibraryEffect(WEAPON_SMEAR, overrides);
}

const SPATIAL_SWEEP = {
  name: "spatial-sweep",
  reach: 5.5,
  seed: 829643,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#e9f5ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    baseSpatialSweep()(
      {
        id: "spatial-sweep",
        category: "area",
        kind: 2,
        variant: 12,
        color: "#e9f5ff",
        duration: 0.85,
        burst: true,
        maxParticles: 8,
        defaultDensity: 0.5,
        lifecycle: { start: 0.08, end: 0.43 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A clear curved slash stretches and shifts the scenery behind it, then fades away.
 * @situation a clear curved slash stretches and shifts the scenery behind it, then fades away
 * @situation an area effect, riftblade sweep: spatial sweep slash refraction distortion shock anime astral
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createSpatialSweep({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSpatialSweep(
  overrides: LibraryOverrides<typeof SPATIAL_SWEEP> = {},
): LibraryEffect<typeof SPATIAL_SWEEP> {
  return new LibraryEffect(SPATIAL_SWEEP, overrides);
}

const SPATIAL_SMEAR = {
  name: "spatial-smear",
  reach: 3.4,
  seed: 829644,
  loops: true,
  moves: ["hit", "attachWeapon", "detachWeapon"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#e9f5ff",
    size: [1, 0.25, 1],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    weaponSmear()(
      DONOR_THREE,
      {
        id: "spatial-smear",
        category: "area",
        kind: 2,
        variant: 13,
        color: "#e9f5ff",
        duration: 4,
        burst: false,
        maxParticles: 0,
        defaultDensity: 0.5,
        lifecycle: { start: 0.001, end: 0.18 },
        sizeRange: { min: 0.25, max: 1, default: 1 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A sword swing leaves a clear trail that bends the view behind it and quickly fades.
 * @situation a sword swing leaves a clear trail that bends the view behind it and quickly fades
 * @situation a sword swing bends the picture behind the blade
 * @situation an area effect, riftblade trail: spatial slash smear refraction distortion weapon sword trail astral
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. It draws nothing until `attachTo(weapon)` gives it a moving object.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createSpatialSmear({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSpatialSmear(
  overrides: LibraryOverrides<typeof SPATIAL_SMEAR> = {},
): LibraryEffect<typeof SPATIAL_SMEAR> {
  return new LibraryEffect(SPATIAL_SMEAR, overrides);
}

const DARKCHAIN_DETONATION = {
  name: "darkchain-detonation",
  reach: 10.4,
  seed: 6138,
  loops: false,
  moves: ["hit"],
  controls: {
    color: "#8300ff",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    detail: [1, 0.25, 2],
  },
  make: (options, seed) =>
    darkchainDetonation().createDarkchainDetonationEffect(
      { id: "darkchain-detonation", lifecycle: { start: 0.45, end: 1.35 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Magic circles draw chains and smoke toward a dark ball, which shrinks and bursts with red-purple lightning.
 * @situation magic circles draw chains and smoke toward a dark ball, which shrinks and bursts with red-purple lightning
 * @situation an area effect, darkchain sigil rupture: darkchain detonation dark purple lightning discharge magic circle sigil chains charge pulse orb explosion
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, color, size, speed, detail, seed, lifetime
 * @example const effect = ctx.add(createDarkchainDetonation({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDarkchainDetonation(
  overrides: LibraryOverrides<typeof DARKCHAIN_DETONATION> = {},
): LibraryEffect<typeof DARKCHAIN_DETONATION> {
  return new LibraryEffect(DARKCHAIN_DETONATION, overrides);
}

const GOLDEN_CHAIN_RAIN = {
  name: "golden-chain-rain",
  reach: 9.2,
  seed: 829647,
  loops: false,
  moves: ["hit"],
  controls: {
    /** Axis-aligned sprite chain links with animated liquid patterns and endpoint clipping; reduces geometry, approximates close-up depth. */
    spriteChains: true,
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ffd166",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    /** Width multiplier of crack-local soft glow.25-3. Independent of strength; 0.20 local units at 1, scaled by size. Rising crack chips travel twice the previous height over the same lifetime. */
    crackBloomSpread: [1, 0.25, 3],
    /** Crack-local soft bloom strength multiplier; 0 disables the outer glow, 0.15 is the default, 1 is the original full strength, 5 is maximum. Does not change crack core, particles, source ripples or timeline. */
    crackBloom: [0.15, 0, 5],
    textureDensity: [0.7, 0.25, 3],
    quantity: [8, 1, 12],
    spread: [1, 0.5, 2],
  },
  make: (options, seed) =>
    baseGoldenChain()(
      {
        textureDensity: { min: 0.25, max: 3, default: 0.7 },
        crackBloom: { min: 0, max: 5, default: 0.15 },
        crackBloomSpread: { min: 0.25, max: 3, default: 1 },
        id: "golden-chain-rain",
        category: "area",
        kind: 2,
        variant: 15,
        color: "#ffd166",
        duration: 7.5,
        burst: true,
        maxParticles: 2454,
        defaultDensity: 0.5,
        lifecycle: { start: 0.35, end: 1.1 },
        quantity: { min: 1, max: 12, default: 8 },
        spread: { min: 0.5, max: 2, default: 1 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Golden chains fall in three waves, bursting into gold shards on contact; glowing cracks release slowly rising fragments.
 * @situation golden chains fall in three waves, bursting into gold shards on contact; glowing cracks release slowly rising fragments
 * @situation an area effect, golden chain rain: golden chain rain holy light gold cracks embedded arrows ripples fragments
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, spriteChains, speed, detail, color, size, crackBloomSpread, crackBloom, textureDensity, quantity, spread, seed, lifetime
 * @example const effect = ctx.add(createGoldenChainRain({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createGoldenChainRain(
  overrides: LibraryOverrides<typeof GOLDEN_CHAIN_RAIN> = {},
): LibraryEffect<typeof GOLDEN_CHAIN_RAIN> {
  return new LibraryEffect(GOLDEN_CHAIN_RAIN, overrides);
}

const SPELL_INDICATOR_CIRCLE = {
  name: "spell-indicator-circle",
  reach: 4.6,
  seed: 829650,
  loops: false,
  moves: ["setProgress"],
  controls: {
    color: "#ff303e",
    /** Radius. */
    size: [3, 0.25, 20],
    /** Decorative-flow-strength. */
    detail: [1, 0.25, 2],
    angleDeg: [360, 5, 360],
    /** In seconds. */
    warningDuration: [2, 0.1, 30],
    speed: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    indicator().createSpellIndicatorEffect(
      DONOR_THREE,
      {
        id: "spell-indicator-circle",
        category: "area",
        kind: 2,
        variant: 16,
        indicatorShape: "circle",
        color: "#ff303e",
        duration: 2.15,
        burst: true,
        maxParticles: 0,
        defaultDensity: 0.5,
        lifecycle: { start: 0, end: 0.15 },
        sizeRange: { min: 0.25, max: 20, default: 3 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A red circle marks danger and fills as an attack approaches, disappearing when the countdown ends.
 * @situation a red circle marks danger and fills as an attack approaches, disappearing when the countdown ends
 * @situation a red circle on the ground warns where an area attack will land, and fills up as the countdown
 * @situation an area effect, red circle spell indicator: red circle spell indicator telegraph warning aoe countdown danger arcane
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `progress(0..1)` drives the countdown by hand.
 * @override amount, color, size, detail, angleDeg, warningDuration, speed, seed, lifetime
 * @example const effect = ctx.add(createSpellIndicatorCircle({ color: "#66ccff", size: 4.5 })); effect.position.set(0, 0, -4);
 */
export function createSpellIndicatorCircle(
  overrides: LibraryOverrides<typeof SPELL_INDICATOR_CIRCLE> = {},
): LibraryEffect<typeof SPELL_INDICATOR_CIRCLE> {
  return new LibraryEffect(SPELL_INDICATOR_CIRCLE, overrides);
}

const SPELL_INDICATOR_SECTOR = {
  name: "spell-indicator-sector",
  reach: 2.6,
  seed: 829651,
  loops: false,
  moves: ["setProgress"],
  controls: {
    color: "#ff303e",
    /** Radius. */
    size: [3, 0.25, 20],
    /** Decorative-flow-strength. */
    detail: [1, 0.25, 2],
    /** In degrees. */
    angleDeg: [90, 5, 360],
    /** In seconds. */
    warningDuration: [2, 0.1, 30],
    speed: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    indicator().createSpellIndicatorEffect(
      DONOR_THREE,
      {
        id: "spell-indicator-sector",
        category: "area",
        kind: 2,
        variant: 17,
        indicatorShape: "sector",
        color: "#ff303e",
        duration: 2.15,
        burst: true,
        maxParticles: 0,
        defaultDensity: 0.5,
        lifecycle: { start: 0, end: 0.15 },
        sizeRange: { min: 0.25, max: 20, default: 3 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A red fan marks an attack direction and fills as it approaches. Its size and angle can change.
 * @situation a red fan telegraph that fills up, with a size and an angle
 * @situation a red cone on the ground warns of a frontal attack and fills up
 * @situation a cone telegraph on the ground before a boss skill
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `progress(0..1)` drives the countdown by hand.
 * @override amount, color, size, detail, angleDeg, warningDuration, speed, seed, lifetime
 * @example const effect = ctx.add(createSpellIndicatorSector({ color: "#66ccff", size: 4.5 })); effect.position.set(0, 0, -4);
 */
export function createSpellIndicatorSector(
  overrides: LibraryOverrides<typeof SPELL_INDICATOR_SECTOR> = {},
): LibraryEffect<typeof SPELL_INDICATOR_SECTOR> {
  return new LibraryEffect(SPELL_INDICATOR_SECTOR, overrides);
}

const SPELL_INDICATOR_RECTANGLE = {
  name: "spell-indicator-rectangle",
  reach: 4.4,
  seed: 829660,
  loops: false,
  moves: ["setProgress"],
  controls: {
    color: "#ff303e",
    /** In local-scene-units. */
    length: [6, 0.25, 20],
    /** In local-scene-units. */
    width: [3, 0.25, 20],
    fillMode: ["forward", "center-out"],
    /** Decorative-flow-strength. */
    detail: [1, 0.25, 2],
    /** In seconds. */
    warningDuration: [2, 0.1, 30],
  },
  make: (options, seed) =>
    indicator().createSpellIndicatorEffect(
      DONOR_THREE,
      {
        id: "spell-indicator-rectangle",
        category: "area",
        kind: 2,
        variant: 19,
        indicatorShape: "rectangle",
        color: "#ff303e",
        duration: 2.15,
        burst: true,
        maxParticles: 0,
        defaultDensity: 0.5,
        lifecycle: { start: 0, end: 0.15 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A red rectangle marks danger, filling from one end or from the center toward both sides before an attack.
 * @situation a red rectangle telegraph that fills from one end or from the center
 * @situation a red rectangle on the ground warns of a line or charge attack and fills up
 * @situation a line telegraph on the ground before a boss charge
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `progress(0..1)` drives the countdown by hand.
 * @override color, length, width, fillMode, detail, warningDuration, seed, lifetime
 * @example const effect = ctx.add(createSpellIndicatorRectangle()); effect.position.set(0, 0, -4);
 */
export function createSpellIndicatorRectangle(
  overrides: LibraryOverrides<typeof SPELL_INDICATOR_RECTANGLE> = {},
): LibraryEffect<typeof SPELL_INDICATOR_RECTANGLE> {
  return new LibraryEffect(SPELL_INDICATOR_RECTANGLE, overrides);
}

const SACRED_RELIC_DESCENT = {
  name: "sacred-relic-descent",
  reach: 12.1,
  seed: 829652,
  loops: false,
  moves: ["hit", "setObject"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#f5cc75",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    spread: [1, 0.5, 1.5],
  },
  make: (options, seed) =>
    sacredRelic()(
      DONOR_THREE,
      {
        id: "sacred-relic-descent",
        category: "area",
        kind: 2,
        variant: 18,
        color: "#f5cc75",
        duration: 13,
        burst: true,
        maxParticles: 416,
        defaultDensity: 0.5,
        lifecycle: { start: 1.35, end: 1.65 },
        spread: { min: 0.5, max: 1.5, default: 1 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A layered white-gold magic circle turns as a triangular pyramid lands with flying rocks, followed by flowing waves and raised smoke every two seconds.
 * @situation a layered white-gold magic circle turns as a triangular pyramid lands with flying rocks, followed by flowing waves and raised smoke every two seconds
 * @situation an area effect, sacred relic descent: sacred relic healing holy triangular pyramid tetrahedron summon descent pulse debris dust cracks mid-height magic smoke ring two-layer
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `controls` holds `setObject`.
 * @override amount, speed, detail, color, size, spread, seed, lifetime
 * @example const effect = ctx.add(createSacredRelicDescent({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSacredRelicDescent(
  overrides: LibraryOverrides<typeof SACRED_RELIC_DESCENT> = {},
): LibraryEffect<typeof SACRED_RELIC_DESCENT> {
  return new LibraryEffect(SACRED_RELIC_DESCENT, overrides);
}

const VERDANT_RESTORATION = {
  name: "verdant-restoration",
  reach: 3.0,
  seed: 829653,
  loops: true,
  moves: ["hit", "setLayer"],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    support().createSupportVfxEffect(
      {
        id: "verdant-restoration",
        category: "area",
        supportVfxKind: "heal",
        kind: 2,
        variant: 0,
        color: "#83ffbe",
        duration: 5,
        burst: false,
        maxParticles: 43,
        defaultDensity: 0.5,
        lifecycle: { start: 0.7, end: 0.85 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A nature-themed healing effect with soft green light and drifting leaves around a target, showing ongoing recovery.
 * @situation a nature-themed healing effect with soft green light and drifting leaves around a target, showing ongoing recovery
 * @situation an area effect, verdant restoration: verdant restoration heal
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `controls` holds `setLayer`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createVerdantRestoration({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createVerdantRestoration(
  overrides: LibraryOverrides<typeof VERDANT_RESTORATION> = {},
): LibraryEffect<typeof VERDANT_RESTORATION> {
  return new LibraryEffect(VERDANT_RESTORATION, overrides);
}

const GROUND_FREEZE = {
  name: "ground-freeze-study",
  reach: 7.2,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    bloom: [1.1, 0, 3],
    shiny: [1, 0, 3],
    color: "#d4e8ed",
  },
  make: (options) => ice().createIceMagic("ground-freeze-study", options),
} as const satisfies ILibraryEntry;

/**
 * Ice crystals erupt from the ground amid rolling cold mist, then explode into shards.
 * @situation ice crystals erupt from the ground amid rolling cold mist, then explode into shards
 * @situation an area effect, ground ice eruption: ground ice eruption crystal frost
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, bloom, shiny, color, seed, lifetime
 * @example const effect = ctx.add(createGroundFreeze({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createGroundFreeze(
  overrides: LibraryOverrides<typeof GROUND_FREEZE> = {},
): LibraryEffect<typeof GROUND_FREEZE> {
  return new LibraryEffect(GROUND_FREEZE, overrides);
}

const ICE_PILLAR_SKILL = {
  name: "ice-pillar-skill",
  reach: 14.1,
  seed: 713,
  loops: false,
  moves: ["hit", "shatterNow"],
  controls: {
    color: "#22b8f0",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Cold mist opacity; does not change pillar or shard count. */
    density: [0.65, 0.125, 1],
    /** Ice rim light intensity multiplier. */
    detail: [1, 0.25, 2],
  },
  make: (options, seed) =>
    icePillar().createIcePillarEffect(
      {
        id: "ice-pillar-skill",
        category: "area",
        color: "#22b8f0",
        kind: 2,
        variant: 0,
        duration: 3.416666666666667,
        burst: true,
        maxParticles: 395,
        defaultDensity: 0.65,
        lifecycle: { start: 0, end: 3.416666666666667 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Ice pillars erupt forward through cold mist, then burst into scattering shards.
 * @situation ice pillars erupt forward through cold mist, then burst into scattering shards
 * @situation an area effect, ice pillar skill: ice pillar skill frost crystal shatter
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `controls` holds `shatterNow`.
 * @override amount, color, size, speed, detail, seed, lifetime
 * @example const effect = ctx.add(createIcePillarSkill({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createIcePillarSkill(
  overrides: LibraryOverrides<typeof ICE_PILLAR_SKILL> = {},
): LibraryEffect<typeof ICE_PILLAR_SKILL> {
  return new LibraryEffect(ICE_PILLAR_SKILL, overrides);
}

const ARCANE_ARROW_RAIN = {
  name: "arcane-arrow-rain",
  reach: 6.8,
  seed: 829662,
  loops: false,
  moves: [],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#9700ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    /** Total arcane arrows in the single cast; the center lands first and the outer ring follows. Decorative density never removes arrows. */
    quantity: [64, 8, 128],
    /** Horizontal spread of landing points. Does not change arrow size, fall height or timing. */
    spread: [1, 0.5, 2],
  },
  make: (options, seed) =>
    baseArcaneArrowRain()(
      {
        id: "arcane-arrow-rain",
        category: "area",
        kind: 2,
        variant: 20,
        color: "#9700ff",
        duration: 6.5,
        burst: true,
        maxParticles: 1024,
        defaultDensity: 0.5,
        lifecycle: { start: 0.3, end: 1 },
        quantity: { min: 8, max: 128, default: 64 },
        spread: { min: 0.5, max: 2, default: 1 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Every fallen arrow flashes as a white-gold four-point star. Golden feathers fly skyward and a violet wave sweeps past the outer row.
 * @situation every fallen arrow flashes as a white-gold four-point star. Golden feathers fly skyward and a violet wave sweeps past the outer row
 * @situation an area effect, arcane arrow rain: arcane arrow rain purple magic energy arrows ground cracks trails
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, speed, detail, color, size, quantity, spread, seed, lifetime
 * @example const effect = ctx.add(createArcaneArrowRain({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createArcaneArrowRain(
  overrides: LibraryOverrides<typeof ARCANE_ARROW_RAIN> = {},
): LibraryEffect<typeof ARCANE_ARROW_RAIN> {
  return new LibraryEffect(ARCANE_ARROW_RAIN, overrides);
}

const CELESTIAL_ARROW_RAIN = {
  name: "celestial-arrow-rain",
  reach: 21.3,
  seed: 202611,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Number of regular arrows. The final giant arrow is always included separately. */
    quantity: [110, 10, 180],
    /** Scale of the 5.2-unit landing radius, sigils and ground waves. */
    spread: [1, 0.5, 1.5],
  },
  make: (options, seed) =>
    celestialArrowRain().createCelestialArrowRainEffect(
      {
        id: "celestial-arrow-rain",
        category: "area",
        kind: 2,
        variant: 21,
        color: "#0ea5e9",
        duration: 4.5,
        burst: true,
        maxParticles: 810,
        lifecycle: { start: 0.46, end: 1.15 },
        quantity: { min: 10, max: 180, default: 110 },
        spread: { min: 0.5, max: 1.5, default: 1 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Blue and gold seals summon a rain of arrows. A giant arrow strikes last, raising a pillar of light and cracking the ground.
 * @situation blue and gold seals summon a rain of arrows. A giant arrow strikes last, raising a pillar of light and cracking the ground
 * @situation an area effect, celestial arrow rain: celestial arrow rain gold blue magic impact
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, quantity, spread, seed, lifetime
 * @example const effect = ctx.add(createCelestialArrowRain({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createCelestialArrowRain(
  overrides: LibraryOverrides<typeof CELESTIAL_ARROW_RAIN> = {},
): LibraryEffect<typeof CELESTIAL_ARROW_RAIN> {
  return new LibraryEffect(CELESTIAL_ARROW_RAIN, overrides);
}

const HELLFIRE_PILLAR = {
  name: "hellfire-pillar",
  reach: 27.3,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    theme: ["hellfire", "abyssal", "violet", "venom"],
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    hellfirePillar().createHellfirePillarEffect(
      { id: "hellfire-pillar", lifecycle: { start: 1.15, end: 1.1 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Lava erupts from the magic circle, then a pillar of fire sweeps forward and leaves glowing cracks.
 * @situation lava erupts from the magic circle, then a pillar of fire sweeps forward and leaves glowing cracks
 * @situation an area effect, hellfire pillar: hellfire pillar fire lava flame sigil smoke lightning
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override theme, size, speed, seed, lifetime
 * @example const effect = ctx.add(createHellfirePillar({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createHellfirePillar(
  overrides: LibraryOverrides<typeof HELLFIRE_PILLAR> = {},
): LibraryEffect<typeof HELLFIRE_PILLAR> {
  return new LibraryEffect(HELLFIRE_PILLAR, overrides);
}

const ENERGY_SWORD_WAVE = {
  name: "energy-sword-wave",
  reach: 21.1,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    quantity: [5, 1, 5],
    /** Multiplier of a 60-degree fan; one wave travels straight ahead. */
    spread: [1, 0.25, 2],
    theme: ["azure", "crimson", "void", "solar"],
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Brightness multiplier. */
    detail: [1, 0.25, 2],
  },
  make: (options, seed) =>
    energySwordWave().createEnergySwordWaveEffect(
      { id: "energy-sword-wave", lifecycle: { start: 0.078, end: 0.31 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Crescent sword waves fan out, carving the ground and throwing sparks and stones. Use them for sweeping area attacks.
 * @situation crescent sword waves fan out, carving the ground and throwing sparks and stones. Use them for sweeping area attacks
 * @situation an area effect, energy sword wave: energy sword wave fan slash crescent sparks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override quantity, spread, theme, size, speed, detail, seed, lifetime
 * @example const effect = ctx.add(createEnergySwordWave({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createEnergySwordWave(
  overrides: LibraryOverrides<typeof ENERGY_SWORD_WAVE> = {},
): LibraryEffect<typeof ENERGY_SWORD_WAVE> {
  return new LibraryEffect(ENERGY_SWORD_WAVE, overrides);
}

const METEOR_STRIKE = {
  name: "meteor-strike",
  reach: 48.0,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    meteorStrike().createMeteorStrikeEffect(
      { id: "meteor-strike", lifecycle: { start: 0.2, end: 2 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A blazing meteor crashes down, scattering rocks and sparks and leaving thick smoke and glowing cracks.
 * @situation a blazing meteor crashes down, scattering rocks and sparks and leaving thick smoke and glowing cracks
 * @situation an area effect, meteor strike: meteor strike asteroid fire explosion smoke crater
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createMeteorStrike({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createMeteorStrike(
  overrides: LibraryOverrides<typeof METEOR_STRIKE> = {},
): LibraryEffect<typeof METEOR_STRIKE> {
  return new LibraryEffect(METEOR_STRIKE, overrides);
}

const DARK_PILLAR_BURST = {
  name: "dark-pillar-burst",
  reach: 22.8,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    /** Legacy overall scale. */
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Ground magic circle diameter only. */
    circleDiameter: [2, 0.25, 2],
    /** Column height. */
    pillarHeight: [1, 0.25, 2],
    /** Column diameter. */
    pillarWidth: [2, 0.25, 4],
  },
  make: (options, seed) =>
    darkPillarBurst().createDarkPillarBurstEffect(
      { id: "dark-pillar-burst", lifecycle: { start: 1.15, end: 1.5399999999999991 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * White threads gather into a dark pillar. Violet lightning tears across the sky as three shockwaves send rocks flying. Use it for area spells.
 * @situation white threads gather into a dark pillar. Violet lightning tears across the sky as three shockwaves send rocks flying. Use it for area spells
 * @situation an area effect, dark pillar burst: dark pillar burst void lightning sigil shadow smoke magic
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, circleDiameter, pillarHeight, pillarWidth, seed, lifetime
 * @example const effect = ctx.add(createDarkPillarBurst({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDarkPillarBurst(
  overrides: LibraryOverrides<typeof DARK_PILLAR_BURST> = {},
): LibraryEffect<typeof DARK_PILLAR_BURST> {
  return new LibraryEffect(DARK_PILLAR_BURST, overrides);
}

const LIGHTNING_FIRE_TORNADO = {
  name: "lightning-fire-tornado",
  reach: 7.4,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    color: "#d91644",
    size: [1, 0.25, 2],
    /** Changes decorative embers, debris and intermittent perimeter electricity; the funnel stays intact. */
    density: [1, 0.125, 1],
    /** Brightness multiplier. */
    detail: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    lightningFireTornado().createLightningFireTornadoEffect(
      { id: "lightning-fire-tornado", seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A fiery tornado crackles with blue lightning around the edges, ideal for wide-area magic.
 * @situation a fiery tornado crackles with blue lightning around the edges, ideal for wide-area magic
 * @situation an area effect, lightning fire tornado: lightning fire tornado cyclone sparks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, color, size, detail, speed, seed, lifetime
 * @example const effect = ctx.add(createLightningFireTornado({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createLightningFireTornado(
  overrides: LibraryOverrides<typeof LIGHTNING_FIRE_TORNADO> = {},
): LibraryEffect<typeof LIGHTNING_FIRE_TORNADO> {
  return new LibraryEffect(LIGHTNING_FIRE_TORNADO, overrides);
}

const THOUSAND_SLASHES = {
  name: "thousand-slashes",
  reach: 19.6,
  seed: 202611,
  loops: false,
  moves: [],
  controls: {
    color: "#ff5514",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Blade thickness multiplier. */
    detail: [2, 0.25, 4],
    /** Count of secondary slashes, ink strokes and ground marks. */
    density: [1, 0.125, 1],
    /** Total one-shot duration at speed 1; slash cadence and the closing fade keep their own timing. */
    duration: [2.5, 1, 8],
  },
  make: (options, seed) =>
    thousandSlashes().createThousandSlashesEffect(
      { id: "thousand-slashes", lifecycle: { start: 0.05, end: 0.36 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Red-orange cuts cross into a storm of blades, leaving glowing cracks in the ground.
 * @situation red-orange cuts cross into a storm of blades, leaving glowing cracks in the ground
 * @situation an area effect, thousand slashes: thousand slashes blade sword arc ink ground cracks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, color, size, speed, detail, duration, seed, lifetime
 * @example const effect = ctx.add(createThousandSlashes({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createThousandSlashes(
  overrides: LibraryOverrides<typeof THOUSAND_SLASHES> = {},
): LibraryEffect<typeof THOUSAND_SLASHES> {
  return new LibraryEffect(THOUSAND_SLASHES, overrides);
}

const DARK_LIGHTNING = {
  name: "dark-lightning",
  reach: 15.5,
  seed: 0,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) => darkLightning().createDarkLightningEffect({ seed }, options),
} as const satisfies ILibraryEntry;

/**
 * Dark clouds gather red lightning that strikes the ground, throwing out a ring of light and flying rocks.
 * @situation dark clouds gather red lightning that strikes the ground, throwing out a ring of light and flying rocks
 * @situation an area effect, dark lightning: dark lightning thunder storm red cloud strike rocks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createDarkLightning({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDarkLightning(
  overrides: LibraryOverrides<typeof DARK_LIGHTNING> = {},
): LibraryEffect<typeof DARK_LIGHTNING> {
  return new LibraryEffect(DARK_LIGHTNING, overrides);
}

const ENERGY_BLADE_FLYING_SLASH = {
  name: "energy-blade-flying-slash",
  reach: 22.4,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    color: "#0095ff",
    quantity: [8, 1, 16],
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Glow intensity multiplier. */
    detail: [1, 0.25, 2],
    /** Changes secondary debris and sparks; the primary crescents and their hit count stay intact. */
    density: [1, 0.125, 1],
  },
  make: (options, seed) =>
    energyBladeFlyingSlash().createEnergyBladeFlyingSlashEffect(
      { id: "energy-blade-flying-slash", lifecycle: { start: 0.168, end: 0.43 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Blue crescent blades fly in quick succession. Each hit bursts into smaller slashes, sparks, and flying stone.
 * @situation blue crescent blades fly in quick succession. Each hit bursts into smaller slashes, sparks, and flying stone
 * @situation an area effect, azure blade barrage: azure blade barrage sequential energy flying slash crescent impact
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, color, quantity, size, speed, detail, seed, lifetime
 * @example const effect = ctx.add(createEnergyBladeFlyingSlash({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createEnergyBladeFlyingSlash(
  overrides: LibraryOverrides<typeof ENERGY_BLADE_FLYING_SLASH> = {},
): LibraryEffect<typeof ENERGY_BLADE_FLYING_SLASH> {
  return new LibraryEffect(ENERGY_BLADE_FLYING_SLASH, overrides);
}

const HYPERDIMENSIONAL_METEOR_ARROW = {
  name: "hyperdimensional-meteor-arrow",
  reach: 16.5,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Number of arrows and corresponding impacts, spread across the original cast. */
    quantity: [60, 12, 60],
    /** Scale of the arrow and its trail; does not move the landing point. */
    arrowSize: [1, 0.5, 1.75],
    /** Size and spread of the effects around each landing point. */
    blastSize: [1, 0.5, 1.5],
    /** Brightness of the outer impact glow and shock rings; the central flash remains. */
    blastGlow: [1, 0, 2],
  },
  make: (options, seed) =>
    hyperdimensionalMeteorArrow().createHyperdimensionalMeteorArrowEffect(
      { id: "hyperdimensional-meteor-arrow", lifecycle: { start: 1.5, end: 1.65 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Blue and purple portals fire volleys of meteor arrows that burst on impact, scattering rocks and leaving glowing cracks.
 * @situation blue and purple portals fire volleys of meteor arrows that burst on impact, scattering rocks and leaving glowing cracks
 * @situation an area effect, hyperdimensional meteor arrow: hyperdimensional portal meteor arrow rain arcane impact ground cracks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, quantity, arrowSize, blastSize, blastGlow, seed, lifetime
 * @example const effect = ctx.add(createHyperdimensionalMeteorArrow({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createHyperdimensionalMeteorArrow(
  overrides: LibraryOverrides<typeof HYPERDIMENSIONAL_METEOR_ARROW> = {},
): LibraryEffect<typeof HYPERDIMENSIONAL_METEOR_ARROW> {
  return new LibraryEffect(HYPERDIMENSIONAL_METEOR_ARROW, overrides);
}

const DOOMSDAY_METEOR = {
  name: "doomsday-meteor",
  reach: 103.5,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    doomsdayMeteor().createDoomsdayMeteorEffect(
      { id: "doomsday-meteor", lifecycle: { start: 1.5, end: 5 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A giant meteor tears through the clouds and cracks the ground before erupting into a pillar of fire, sending rocks and smoke rolling outward.
 * @situation a giant meteor tears through the clouds and cracks the ground before erupting into a pillar of fire, sending rocks and smoke rolling outward
 * @situation an area effect, colossal doomsday meteor impact: doomsday meteor volcanic impact detonation firestorm blast
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createDoomsdayMeteor({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDoomsdayMeteor(
  overrides: LibraryOverrides<typeof DOOMSDAY_METEOR> = {},
): LibraryEffect<typeof DOOMSDAY_METEOR> {
  return new LibraryEffect(DOOMSDAY_METEOR, overrides);
}

const FIRE_GOD_SWORD = {
  name: "fire-god-sword",
  reach: 77.8,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    coreColor: "#fff5c4",
    flameColor: "#ff7a14",
    deepColor: "#9c1224",
    cloudColor: "#1c141d",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    glowIntensity: [1, 0, 3],
    turbulence: [1, 0, 3],
    blastScale: [1, 0.5, 2],
  },
  make: (options, seed) =>
    fireGodSword().createFireGodSwordEffect(
      { id: "fire-god-sword", lifecycle: { start: 2, end: 1 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A burning sword falls from storm clouds, splits the ground, and erupts into a fire column amid glowing cracks and flying rocks.
 * @situation a burning sword falls from storm clouds, splits the ground, and erupts into a fire column amid glowing cracks and flying rocks
 * @situation an area effect, fire god sword descent: fire god flaming sword descent impact lava fissure blast
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override coreColor, flameColor, deepColor, cloudColor, size, speed, glowIntensity, turbulence, blastScale, seed, lifetime
 * @example const effect = ctx.add(createFireGodSword({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFireGodSword(
  overrides: LibraryOverrides<typeof FIRE_GOD_SWORD> = {},
): LibraryEffect<typeof FIRE_GOD_SWORD> {
  return new LibraryEffect(FIRE_GOD_SWORD, overrides);
}

const DARK_GRAVITY_SPHERE = {
  name: "dark-gravity-sphere",
  reach: 24.7,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    darkGravitySphere().createDarkGravitySphereEffect(
      { id: "dark-gravity-sphere", lifecycle: { start: 1.21, end: 0.55 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A giant violet-black orb pulls in rocks and lightning, then slams down and bursts into rings of light and glowing cracks.
 * @situation a giant violet-black orb pulls in rocks and lightning, then slams down and bursts into rings of light and glowing cracks
 * @situation an area effect, dark gravity sphere: dark gravity orb void vortex arcane lightning rock explosion
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createDarkGravitySphere({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDarkGravitySphere(
  overrides: LibraryOverrides<typeof DARK_GRAVITY_SPHERE> = {},
): LibraryEffect<typeof DARK_GRAVITY_SPHERE> {
  return new LibraryEffect(DARK_GRAVITY_SPHERE, overrides);
}

const COLORFUL_BIG_EXPLOSION = {
  name: "colorful-big-explosion",
  reach: 8.6,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    colorfulBigExplosion().createColorfulBigExplosionEffect(
      { id: "colorful-big-explosion", lifecycle: { start: 0.3127, end: 0.954 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A rainbow meteor dives into the ground, bursting into prismatic fire clouds, lightning, shock rings, and glowing cracks with flying shards.
 * @situation a rainbow meteor dives into the ground, bursting into prismatic fire clouds, lightning, shock rings, and glowing cracks with flying shards
 * @situation an area effect, rainbow meteor: rainbow meteor all-element elemental colorful big explosion prismatic blast shockwave lightning crater
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createColorfulBigExplosion({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createColorfulBigExplosion(
  overrides: LibraryOverrides<typeof COLORFUL_BIG_EXPLOSION> = {},
): LibraryEffect<typeof COLORFUL_BIG_EXPLOSION> {
  return new LibraryEffect(COLORFUL_BIG_EXPLOSION, overrides);
}

const THUNDERSTORM = {
  name: "thunderstorm",
  reach: 35.9,
  seed: 7741,
  loops: false,
  moves: [],
  controls: {
    color: "#28b8ff",
    /** Secondary electric gradient, branch tint and storm canopy glow color. */
    secondaryColor: "#a855f7",
    /** Base cumulonimbus storm cloud tint. */
    cloudColor: "#324260",
    /** Impact spark and glowing ember tint. */
    sparkColor: "#ff8528",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Optical bloom intensity; 0 disables bloom. */
    bloomIntensity: [0, 0, 2],
    /** Lightning strike density multiplier. */
    strikeDensity: [1, 0.25, 1.22],
    /** Lightning bolt thickness multiplier. */
    boltThickness: [1, 0.25, 2],
    /** Storm cloud swirl speed multiplier. */
    swirlSpeed: [1, 0.25, 2],
    /** Rain intensity multiplier; 0 disables rain. */
    rainIntensity: [1, 0, 2],
    /** Cloud and plasma edge erosion sharpness. */
    erosionSharpness: [1, 0.25, 2],
    /** Storm cloud height multiplier. */
    cloudHeight: [2, 1, 3],
    quality: ["high", "mobile"],
  },
  make: (options, seed) =>
    thunderstorm().createThunderstormEffect(
      { id: "thunderstorm", lifecycle: { start: 1.5, end: 2.5 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Storm clouds gather and lightning tears through heavy rain, sending blue and purple flashes, shockwaves, and rocks outward.
 * @situation storm clouds gather and lightning tears through heavy rain, sending blue and purple flashes, shockwaves, and rocks outward
 * @situation an area effect, thunderstorm: thunderstorm lightning storm rain shockwave
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override color, secondaryColor, cloudColor, sparkColor, size, speed, bloomIntensity, strikeDensity, boltThickness, swirlSpeed, rainIntensity, erosionSharpness, cloudHeight, quality, seed, lifetime
 * @example const effect = ctx.add(createThunderstorm({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createThunderstorm(
  overrides: LibraryOverrides<typeof THUNDERSTORM> = {},
): LibraryEffect<typeof THUNDERSTORM> {
  return new LibraryEffect(THUNDERSTORM, overrides);
}

const FIVE_THUNDER_LANCES = {
  name: "five-thunder-lances",
  reach: 36.0,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    quality: ["high", "medium", "low"],
    /** Incandescent spear core, pillar core and blast highlight tint. */
    coreColor: "#fff8e2",
    /** Primary thunder lance, magic circle, pillar body, spark and light tint. */
    midColor: "#ffb829",
    /** Outer plasma halo, pillar edge and glowing basalt fracture tint. */
    outerColor: "#c44205",
    /** Overall burst energy intensity multiplier. */
    energyIntensity: [1, 0.4, 1.8],
    /** Arc jaggedness and pillar plasma turbulence multiplier. */
    jitterScale: [2, 0, 4],
    /** Independent five-pillar height multiplier. */
    pillarHeight: [1, 0.4, 2],
    /** Independent five-pillar thickness multiplier. */
    pillarRadius: [1, 0.4, 2],
    /** Ground circle diameter and flanking lance landing spread multiplier. */
    formationSpread: [1, 0.5, 1.8],
    /** Independent thunder lance size multiplier. */
    spearScale: [1, 0.5, 2],
    /** Particle, cloud, debris and wisp density multiplier. */
    density: [1, 0.25, 1],
    /** Sustained five-pillar eruption duration in seconds. */
    burstDuration: [2.45, 1, 6],
  },
  make: (options, seed) =>
    fiveThunderLances().createFiveThunderLancesEffect(
      { id: "five-thunder-lances", lifecycle: { start: 1.5, end: 1.5500000000000007 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Five golden lances strike the ground in sequence, lighting a ring before five pillars of lightning erupt.
 * @situation five golden lances strike the ground in sequence, lighting a ring before five pillars of lightning erupt
 * @situation an area effect, ultimate thunder lance array: ultimate thunder lance array five lances lightning spears pillars golden shockwave
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, size, speed, quality, coreColor, midColor, outerColor, energyIntensity, jitterScale, pillarHeight, pillarRadius, formationSpread, spearScale, burstDuration, seed, lifetime
 * @example const effect = ctx.add(createFiveThunderLances({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFiveThunderLances(
  overrides: LibraryOverrides<typeof FIVE_THUNDER_LANCES> = {},
): LibraryEffect<typeof FIVE_THUNDER_LANCES> {
  return new LibraryEffect(FIVE_THUNDER_LANCES, overrides);
}

const RAINBOW_BLACK_HOLE = {
  name: "rainbow-black-hole",
  reach: 11.4,
  seed: 91211,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Accretion disk and polar jet tilt angle in degrees. */
    tiltDeg: [32, -90, 90],
    /** Event horizon core and inner photon halo scale multiplier. */
    coreScale: [1, 0.5, 1.8],
    /** Relativistic north/south polar jet, helix, and Mach ring intensity multiplier; 0 hides polar jets. */
    jetIntensity: [1, 0, 2],
    /** 3D sculpted accretion disk and inward tidal ribbon density/luminance multiplier. */
    ribbonIntensity: [1.1, 0, 2],
    /** Photon ring halo, diamond star flare, prism fan, and white-hot burst intensity multiplier. */
    flareIntensity: [1.2, 0, 2],
    /** Act 4 reverse-supernova shockwave, flash, blast lance, and stardust intensity multiplier; 0 gives a quiet collapse. */
    finaleIntensity: [1, 0, 2],
    /** Localized gravitational lensing radial bend strength; 0 disables the lensing post-pass. */
    warpStrength: [0.95, 0, 2],
    /** Outer gravitational lensing radius as a multiple of the horizon radius. */
    warpRadius: [2.25, 1.35, 3.5],
    /** Localized prismatic RGB chromatic dispersion strength inside the gravity well and shockwaves. */
    chromaticStrength: [0.45, 0, 1.5],
    /** Spectrum palette color slot (gold) used for inner photon ring and molten highlights. */
    gold: "#ffca28",
    /** Spectrum palette color slot (magenta) used for mid accretion swirl, jets, and shockwaves. */
    magenta: "#ff0099",
    /** Spectrum palette color slot (cyan) used for outer accretion wings, ribbons, and relativistic jets. */
    cyan: "#00e5ff",
    /** Spectrum palette color slot (lime) used for outer prismatic dispersion tips and sparks. */
    lime: "#a2ff00",
    /** Spectrum palette color slot (violet) used for outer gravity shadow and deep plasma accents. */
    violet: "#5c12ff",
    /** Spectrum palette color slot (orange) used for hot inner accretion bands. */
    orange: "#ff5500",
    quality: ["high", "medium", "low"],
  },
  make: (options, seed) =>
    rainbowBlackHole().createRainbowBlackHoleEffect(
      { id: "rainbow-black-hole", lifecycle: { start: 0.56, end: 1.26 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A black hole tears open space with twin rainbow jets, pulls in ribbons and crystal shards, and bursts into stardust.
 * @situation a black hole tears open space with twin rainbow jets, pulls in ribbons and crystal shards, and bursts into stardust
 * @situation an area effect, rainbow black hole: rainbow black hole polar jets gravitational lensing singularity accretion prism starburst astral
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, tiltDeg, coreScale, jetIntensity, ribbonIntensity, flareIntensity, finaleIntensity, warpStrength, warpRadius, chromaticStrength, gold, magenta, cyan, lime, violet, orange, quality, seed, lifetime
 * @example const effect = ctx.add(createRainbowBlackHole({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createRainbowBlackHole(
  overrides: LibraryOverrides<typeof RAINBOW_BLACK_HOLE> = {},
): LibraryEffect<typeof RAINBOW_BLACK_HOLE> {
  return new LibraryEffect(RAINBOW_BLACK_HOLE, overrides);
}

const WATERCOLOR_ROSE = {
  name: "watercolor-rose",
  reach: 4.1,
  seed: 6138,
  loops: false,
  moves: [],
  controls: {
    /** Rose petals and drifting pigment. */
    color: "#ed173c",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Pigment contrast and edge highlights. */
    detail: [1, 0.25, 2],
    /** Density of slowly drifting pollen, star glints and glowing dust. Petal count stays fixed. */
    density: [0.8, 0.125, 1],
  },
  make: (options, seed) =>
    watercolorRose().createWatercolorRoseEffect(
      { id: "watercolor-rose", lifecycle: { start: 2.2, end: 1.7 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Red roses bloom out of watercolor flames. Pink and gold lights drift slowly among the petals, a gentle touch for healing spells.
 * @situation red roses bloom out of watercolor flames. Pink and gold lights drift slowly among the petals, a gentle touch for healing spells
 * @situation an area effect, watercolor rose: watercolor rose flame fire bloom petals healing nature glow romantic sparkles
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @override amount, color, size, speed, detail, seed, lifetime
 * @example const effect = ctx.add(createWatercolorRose({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createWatercolorRose(
  overrides: LibraryOverrides<typeof WATERCOLOR_ROSE> = {},
): LibraryEffect<typeof WATERCOLOR_ROSE> {
  return new LibraryEffect(WATERCOLOR_ROSE, overrides);
}

const RAINBOW_FLAME = {
  name: "rainbow-flame",
  reach: 10.5,
  seed: 20261219,
  loops: false,
  moves: [],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Total duration in seconds; opening ignition and closing 7-color outline dissolve keep their crisp timing. */
    duration: [8, 3, 20],
    /** Calibrated Level-2 selective linear glow strength; 0 disables offscreen glow passes. */
    glowIntensity: [1, 0, 2.2],
    /** Overall flame, magic circle, and core luminance multiplier. */
    intensity: [1.05, 0.45, 1.85],
    /** Flame domain-warped curl turbulence and billowing displacement multiplier. */
    turbulence: [1.08, 0.2, 2],
    /** Lateral spread multiplier of the outer billowing phoenix flame wings. */
    wingSpread: [1, 0.6, 1.45],
    /** Central anamorphic 4-point star and erupting 4-point cross star intensity multiplier. */
    starIntensity: [1.15, 0, 2],
    /** Rainbow pigment chroma saturation multiplier. */
    saturation: [1.16, 0.5, 1.5],
    /** Decorative stardust, ember, and erupting particle density multiplier. */
    density: [1, 0.25, 1],
    /** Incandescent inner heart and 4-point star core highlight color. */
    colorCore: "#fff2b2",
    /** Primary warm molten flame ridge color. */
    colorWarm: "#ff5c00",
    /** Mid-tier vibrant magenta flame wing and arcane crest color. */
    colorMagenta: "#ff087f",
    /** Emerald-cyan marbled flame ribbon and rune ring color. */
    colorEmerald: "#0ae69e",
    /** Upper sapphire flame crown and astral aura color. */
    colorCobalt: "#1645ff",
    /** Deep amethyst ink-fold and arcane hearth chalice shadow color. */
    colorVoid: "#2b0659",
    quality: ["high", "medium", "low"],
  },
  make: (options, seed) =>
    rainbowFlame().createRainbowFlameEffect(
      { id: "rainbow-flame", lifecycle: { start: 0.85, end: 1.82 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A magic circle opens underfoot as rainbow flames and four-point stars surge upward, flaring brighter mid-show before fading along glowing edges.
 * @situation a magic circle opens underfoot as rainbow flames and four-point stars surge upward, flaring brighter mid-show before fading along glowing edges
 * @situation an area effect, rainbow flame: rainbow flame prismatic fire magic circle four-point star starburst inferno phoenix arcane
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override amount, size, speed, duration, glowIntensity, intensity, turbulence, wingSpread, starIntensity, saturation, colorCore, colorWarm, colorMagenta, colorEmerald, colorCobalt, colorVoid, quality, seed, lifetime
 * @example const effect = ctx.add(createRainbowFlame({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createRainbowFlame(
  overrides: LibraryOverrides<typeof RAINBOW_FLAME> = {},
): LibraryEffect<typeof RAINBOW_FLAME> {
  return new LibraryEffect(RAINBOW_FLAME, overrides);
}

const PRECISION_SWORD_RAIN = {
  name: "precision-sword-rain",
  reach: 23.8,
  seed: 20261220,
  loops: false,
  moves: [],
  controls: {
    /** Primary color for blades, plunge beams, inner magic circles, shockwaves, and Act 3 closing dissolve shards & fire. */
    color: "#5ce1ff",
    /** Independent accent color for the 40 outer magic circle rings, sword crossguards/hilts, and orbital dome arcs. */
    secondaryColor: "#ffca3a",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Individual sculpted light-sword scale multiplier without resizing the sky dome. */
    swordScale: [1.15, 0.45, 1.65],
    /** Sky-dome radius multiplier for the 40 suspended magic circles. */
    domeRadius: [1, 0.5, 1.5],
    /** Overall luminance multiplier across swords, magic circles, plunge beams, and ground impacts. */
    intensity: [1.05, 0.4, 2],
    /** Plunge plasma beam and sonic-boom trail persistence multiplier. */
    trailLength: [1.2, 0.25, 2],
    /** Upward drift distance multiplier for closing golden dissolve shards and dust. */
    dissolveDrift: [1.15, 0.25, 2.2],
    /** Decorative spark needle, golden shard, dust, and star density multiplier; all 40 swords stay intact. */
    density: [1, 0.25, 1],
    /** Built-in calibrated Level-2 selective linear glow strength; 0 disables offscreen glow passes. */
    glowIntensity: [1, 0, 2.2],
    quality: ["high", "medium", "low"],
  },
  make: (options, seed) =>
    precisionSwordRain().createPrecisionSwordRainEffect(
      { id: "precision-sword-rain", lifecycle: { start: 2, end: 3 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Forty sky magic circles extend light swords aimed at the center, plunge them into the ground with shockwaves, then dissolve blade-first into golden shards.
 * @situation forty sky magic circles extend light swords aimed at the center, plunge them into the ground with shockwaves, then dissolve blade-first into golden shards
 * @situation an area effect, precision sword rain: precision sword rain blade barrage magic circle arcane light spears shockwave golden dissolve
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override amount, color, secondaryColor, size, speed, swordScale, domeRadius, intensity, trailLength, dissolveDrift, glowIntensity, quality, seed, lifetime
 * @example const effect = ctx.add(createPrecisionSwordRain({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPrecisionSwordRain(
  overrides: LibraryOverrides<typeof PRECISION_SWORD_RAIN> = {},
): LibraryEffect<typeof PRECISION_SWORD_RAIN> {
  return new LibraryEffect(PRECISION_SWORD_RAIN, overrides);
}

const XIANXIA_SWORD_RAIN = {
  name: "xianxia-sword-rain",
  reach: 69.7,
  seed: 20261226,
  loops: false,
  moves: [
    "cancel",
    "getImpactSchedule",
    "getActiveParticleCount",
    "setStrikes",
    "setGroundHeightFn",
    "onImpact",
    "onPhaseChange",
  ],
  controls: {
    size: [1, 0.25, 3],
    speed: [1, 0.25, 2],
    /** Sky magic array and storm vortex canopy elevation in local scene units. */
    skyHeight: [40, 16, 100],
    /** Individual sculpted Xianxia sword scale multiplier without resizing the battlefield. */
    swordScale: [0.72, 0.35, 2.2],
    /** Overall emissive luminance multiplier across the sky array, swords, shockwaves, and bedrock cracks. */
    intensity: [1.04, 0.45, 1.85],
    /** Sword-qi comet trail and ground-impact vertical plasma streak length multiplier. */
    trailLength: [1.25, 0.35, 2.5],
    /** Upward and radial drift multiplier for Act 3 sword-tail dissolution spirit slivers and stardust motes. */
    dissolveDrift: [1.2, 0.35, 2.5],
    /** Decorative basalt debris, ballistic sparks, cloud mist, and spirit mote density multiplier; all swords and shockwaves stay intact. */
    density: [1, 0.25, 1],
    /** Built-in calibrated Level-2 selective linear glow strength; 0 disables offscreen glow passes. */
    glowIntensity: [1, 0, 2],
    summonDuration: [2, 0.5, 6],
    rainDuration: [5, 1, 15],
    outroDuration: [1.5, 0.5, 5],
    fallDuration: [0.48, 0.16, 0.9],
    /** Temporal rhythm of sword drops during Act 2. */
    timingMode: ["waves", "uniform", "crescendo"],
    /** Spatial order in which flying swords summon and impact across the battlefield ("inside-out" expands outward from center; "random" scatters impacts uniformly at random). */
    fallOrder: ["inside-out", "random"],
    /** Total number of 3D flying swords summoned and rained down during the ultimate skill. */
    swordCount: [220, 40, 360],
    /** Battlefield sword-rain impact radius in local scene units. */
    areaRadius: [30, 6, 80],
    /** Optional inner exclusion radius in local scene units. */
    innerRadius: [0, 0, 80],
    /** Spatial distribution pattern of sword landing coordinates across the battlefield. */
    landingPattern: ["circle", "ring", "cluster", "line"],
    /** Base ground impact plane Y elevation in local scene units. */
    groundY: [0, -50, 50],
    /** White-hot inner core highlight across sky runes, sword fuller spines, lightning cores, and impact flashes. */
    colorCore: "#f6feff",
    /** Primary celestial qi color driving the sky formation, sword energy, shockwaves, and tectonic fissure glow. */
    colorPrimary: "#24b4ff",
    /** Secondary bright accent color for inner mandala calligraphy, shock crowns, slash arcs, and fissure rims. */
    colorAccent: "#82f0ff",
    /** Forged metallic steel tone on the sculpted 3D sword bevels, crossguard scrollwork, and pommel. */
    colorSteel: "#9fbde0",
    /** Deep shadow indigo grounding sword metal contrast, shockwave dust troughs, and deep parallax bedrock chasms. */
    colorDeep: "#0d2868",
    /** Ink-wash storm canopy and mountain cloud-sea body color framing the colossal sky formation. */
    colorCloud: "#0c1528",
    /** Luminous color of ballistic impact sparks, sword-tail dissolution burn edges, and rising Act 3 spirit motes. */
    colorSpark: "#b8f8ff",
    quality: ["high", "medium", "low", "auto"],
  },
  make: (options, seed) =>
    xianxiaSwordRain().createXianxiaSwordRainEffect(
      { id: "xianxia-sword-rain", lifecycle: { start: 2, end: 1.5 }, seed },
      { ...options, seed },
    ),
} as const satisfies ILibraryEntry;

/**
 * A giant magic array opens high in storm clouds as hundreds of swords rain down with shockwaves and cracks, then dissolve from the hilt into rising light.
 * @situation a giant magic array opens high in storm clouds as hundreds of swords rain down with shockwaves and cracks, then dissolve from the hilt into rising light
 * @situation an area effect, xianxia sword rain: xianxia sword rain cultivation blades bagua magic array ultimate barrage shockwave cracks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `cancel`, `getImpactSchedule`, `getActiveParticleCount`, `setStrikes`, `setGroundHeightFn`, `onImpact`, `onPhaseChange`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override amount, size, speed, skyHeight, swordScale, intensity, trailLength, dissolveDrift, glowIntensity, summonDuration, rainDuration, outroDuration, fallDuration, timingMode, fallOrder, swordCount, areaRadius, innerRadius, landingPattern, groundY, colorCore, colorPrimary, colorAccent, colorSteel, colorDeep, colorCloud, colorSpark, quality, seed, lifetime
 * @example const effect = ctx.add(createXianxiaSwordRain({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createXianxiaSwordRain(
  overrides: LibraryOverrides<typeof XIANXIA_SWORD_RAIN> = {},
): LibraryEffect<typeof XIANXIA_SWORD_RAIN> {
  return new LibraryEffect(XIANXIA_SWORD_RAIN, overrides);
}

const FIERCE_SLASH = {
  name: "fierce-slash",
  reach: 6.8,
  seed: 202604,
  loops: false,
  moves: [
    "trigger",
    "cancel",
    "getHitSchedule",
    "getHitVolume",
    "isPointInRange",
    "setLayerVisible",
    "getLayerNames",
  ],
  controls: {
    /** Consecutive slash choreography ("triple" = forehand diagonal -> backhand diagonal X-cross -> wide horizontal finisher; "double" = forehand -> backhand; "single" = one heavy cleave). */
    comboMode: ["triple", "double", "single"],
    /** Impact apex timing per strike in visual seconds; stays 1-to-1 synced with onHit() and every cleave sweep. */
    hitTiming: [0.13, 0.05, 0.55],
    /** Base slash reach and damage sector radius in local scene units. */
    hitRange: [3.2, 1.5, 7],
    /** Visual cleave arc sweep and matching combat hitbox sector angle in degrees. */
    hitArcAngle: [240, 110, 360],
    /** Vertical hitbox height ceiling in local scene units. */
    hitHeight: [2.6, 0.8, 8],
    /** Sub-hit count when comboMode is "single". */
    hitCount: [1, 1, 3],
    /** Local forward attack axis. */
    forwardAxis: ["+z", "+x"],
    size: [1, 0.25, 3],
    speed: [1, 0.25, 2],
    /** Overall emissive luminance multiplier across the blade airfoil, outer plasma rim, shards, and ground fissures. */
    intensity: [1.08, 0.5, 1.8],
    /** Radial span multiplier for the cleave reach and synchronized hitbox radius. */
    arcSpan: [1, 0.5, 1.8],
    /** 3D blade bevel thickness and shock-shell vertical arch multiplier. */
    bladeVolume: [1, 0.45, 1.8],
    /** Density and coverage of the braided crimson cel-lacquer wave and ink-outlined splatter beads. */
    splatterDensity: [1, 0.15, 1.5],
    /** Sumi-e calligraphic ink backbone and outline contrast strength. */
    inkContrast: [1.05, 0.2, 1.5],
    /** Visibility and opacity of the 3D volumetric supersonic shock dome and ground wind-dust curtain. */
    windStrength: [1, 0, 1.6],
    /** Outer supersonic electric-cyan plasma ionization rim balance. */
    cyanBalance: [1, 0, 1.6],
    /** Built-in calibrated Level-2 selective linear glow strength; 0 skips offscreen glow passes. */
    glowIntensity: [1, 0, 2],
    quality: ["high", "medium", "low", "auto"],
    /** Primary slash color driving the blade body, orbital speed arcs, heated ground cracks, and automatically harmonized white-hot core, ink-flame wake, and splatter beads. */
    colorPrimary: "#ffb42e",
    /** Outer supersonic edge energy color driving the ionization rim wave, Mach shock rings, sparks, and automatically harmonized shock-dome wind mist. */
    colorCyan: "#24e8ff",
  },
  make: (options, seed) =>
    fierceSlash().createFierceSlashEffect(
      { id: "fierce-slash", lifecycle: { start: 0.12, end: 0.65 }, seed },
      { ...options, seed },
    ),
} as const satisfies ILibraryEntry;

/**
 * Unleashes 1 to 3 instant golden-cyan 3D combo slashes with crimson ink splatter and flat glowing ground cracks before fading into embers.
 * @situation unleashes 1 to 3 instant golden-cyan 3D combo slashes with crimson ink splatter and flat glowing ground cracks before fading into embers
 * @situation an area effect, fierce slash: fierce slash combo katana cleave anime sword arc ink splatter crimson cyan ground crack
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `trigger`, `cancel`, `getHitSchedule`, `getHitVolume`, `isPointInRange`, `setLayerVisible`, `getLayerNames`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override comboMode, hitTiming, hitRange, hitArcAngle, hitHeight, hitCount, forwardAxis, size, speed, intensity, arcSpan, bladeVolume, splatterDensity, inkContrast, windStrength, cyanBalance, glowIntensity, quality, colorPrimary, colorCyan, seed, lifetime
 * @example const effect = ctx.add(createFierceSlash({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFierceSlash(
  overrides: LibraryOverrides<typeof FIERCE_SLASH> = {},
): LibraryEffect<typeof FIERCE_SLASH> {
  return new LibraryEffect(FIERCE_SLASH, overrides);
}
