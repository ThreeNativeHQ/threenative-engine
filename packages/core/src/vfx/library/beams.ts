/** Beams from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import {
  animeFlame,
  basePlain,
  baseUtility,
  darkAnnihilationBeam,
  starblade,
  support,
} from "./modules.js";
import { DONOR_THREE } from "./three.js";

const CONTINUOUS_BEAM = {
  name: "continuous-beam",
  reach: 3.2,
  seed: 45935,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff6555",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "continuous-beam",
        lifecycle: { start: 0.4, end: 0.6 },
        category: "beam",
        color: "#ff6555",
        maxParticles: 512,
        kind: 1,
        variant: 0,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A steady beam has light swirling around it and sparks where it hits.
 * @situation a steady beam has light swirling around it and sparks where it hits
 * @situation a beam, threadwoven beam: continuous beam
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createContinuousBeam({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createContinuousBeam(
  overrides: LibraryOverrides<typeof CONTINUOUS_BEAM> = {},
): LibraryEffect<typeof CONTINUOUS_BEAM> {
  return new LibraryEffect(CONTINUOUS_BEAM, overrides);
}

const PULSE_BEAM = {
  name: "pulse-beam",
  reach: 3.2,
  seed: 55122,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#71e7dc",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [4, 1, 8],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "pulse-beam",
        quantity: { min: 1, max: 8, default: 4 },
        lifecycle: { start: 0.4, end: 0.6 },
        category: "beam",
        color: "#71e7dc",
        maxParticles: 512,
        kind: 1,
        variant: 1,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Glowing balls light up along a beam as rings travel forward.
 * @situation glowing balls light up along a beam as rings travel forward
 * @situation a beam, ringpulse ray: pulse beam
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createPulseBeam({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPulseBeam(
  overrides: LibraryOverrides<typeof PULSE_BEAM> = {},
): LibraryEffect<typeof PULSE_BEAM> {
  return new LibraryEffect(PULSE_BEAM, overrides);
}

const CHARGED_BEAM = {
  name: "charged-beam",
  reach: 3.9,
  seed: 64309,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#f6c76c",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "charged-beam",
        lifecycle: { start: 1.6, end: 0.6 },
        category: "beam",
        color: "#f6c76c",
        maxParticles: 768,
        kind: 1,
        variant: 2,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Light gathers before a steady blast fires, with flashes and rings where it hits.
 * @situation light gathers before a steady blast fires, with flashes and rings where it hits
 * @situation a beam, charged light cannon: charged beam
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createChargedBeam({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createChargedBeam(
  overrides: LibraryOverrides<typeof CHARGED_BEAM> = {},
): LibraryEffect<typeof CHARGED_BEAM> {
  return new LibraryEffect(CHARGED_BEAM, overrides);
}

const ARC_RAY = {
  name: "arc-ray",
  reach: 3.5,
  seed: 73496,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#2878ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [6, 1, 12],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "arc-ray",
        quantity: { min: 1, max: 12, default: 6 },
        lifecycle: { start: 0.4, end: 0.6 },
        category: "beam",
        color: "#2878ff",
        maxParticles: 768,
        kind: 1,
        variant: 3,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Blue-white lightning connects two ends, with little branches and sparks at the hit.
 * @situation blue-white lightning connects two ends, with little branches and sparks at the hit
 * @situation a beam, forked lightning stream: arc ray
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createArcRay({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createArcRay(
  overrides: LibraryOverrides<typeof ARC_RAY> = {},
): LibraryEffect<typeof ARC_RAY> {
  return new LibraryEffect(ARC_RAY, overrides);
}

const RADIANT_BEAM = {
  name: "radiant-beam",
  reach: 3.6,
  seed: 342147,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ffe3a0",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "radiant-beam",
        lifecycle: { start: 0.4, end: 0.6 },
        kind: 1,
        variant: 4,
        color: "#ffe3a0",
        duration: 5,
        burst: false,
        category: "beam",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A round symbol fires a steady pillar of light with petal-like flashes where it hits.
 * @situation a round symbol fires a steady pillar of light with petal-like flashes where it hits
 * @situation a beam, solar halo beam: light radiant beam
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createRadiantBeam({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createRadiantBeam(
  overrides: LibraryOverrides<typeof RADIANT_BEAM> = {},
): LibraryEffect<typeof RADIANT_BEAM> {
  return new LibraryEffect(RADIANT_BEAM, overrides);
}

const SOUL_SIPHON = {
  name: "soul-siphon",
  reach: 3.1,
  seed: 395041,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#a883e8",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [9, 1, 18],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "soul-siphon",
        quantity: { min: 1, max: 18, default: 9 },
        lifecycle: { start: 0.35, end: 0.65 },
        category: "beam",
        color: "#a883e8",
        maxParticles: 512,
        kind: 1,
        variant: 5,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Streams of dark magic flow back from the target and finish draining when stopped.
 * @situation streams of dark magic flow back from the target and finish draining when stopped
 * @situation a beam, dark energy siphon: dark soul siphon
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createSoulSiphon({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSoulSiphon(
  overrides: LibraryOverrides<typeof SOUL_SIPHON> = {},
): LibraryEffect<typeof SOUL_SIPHON> {
  return new LibraryEffect(SOUL_SIPHON, overrides);
}

const VENOM_STREAM = {
  name: "venom-stream",
  reach: 2.7,
  seed: 422602,
  loops: true,
  moves: ["hit", "setEndpoints"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#acdc6f",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [8, 1, 16],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "venom-stream",
        quantity: { min: 1, max: 16, default: 8 },
        lifecycle: { start: 0.25, end: 0.7 },
        category: "beam",
        color: "#acdc6f",
        maxParticles: 512,
        kind: 1,
        variant: 6,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Poison sprays toward a target with splashing drops, finishing its flow when stopped.
 * @situation poison sprays toward a target with splashing drops, finishing its flow when stopped
 * @situation a beam, corrosive venom jet: poison venom stream
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createVenomStream({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createVenomStream(
  overrides: LibraryOverrides<typeof VENOM_STREAM> = {},
): LibraryEffect<typeof VENOM_STREAM> {
  return new LibraryEffect(VENOM_STREAM, overrides);
}

const SUSTAINED_ARC = {
  name: "sustained-arc",
  reach: 2.7,
  seed: 829655,
  loops: true,
  moves: ["hit", "setEndpoints", "setLayer"],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    support().createSupportVfxEffect(
      {
        id: "sustained-arc",
        category: "beam",
        supportVfxKind: "lightning",
        kind: 1,
        variant: 0,
        color: "#a4b6ff",
        duration: 5,
        burst: false,
        maxParticles: 23,
        defaultDensity: 0.5,
        lifecycle: { start: 0.18, end: 0.28 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A sustained lightning effect with branching currents linking the source to a target, suited to ongoing electric attacks.
 * @situation a sustained lightning effect with branching currents linking the source to a target, suited to ongoing electric attacks
 * @situation a beam, sustained arc: sustained arc lightning
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends. `controls` holds `setLayer`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createSustainedArc({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSustainedArc(
  overrides: LibraryOverrides<typeof SUSTAINED_ARC> = {},
): LibraryEffect<typeof SUSTAINED_ARC> {
  return new LibraryEffect(SUSTAINED_ARC, overrides);
}

const STARBLADE_CATACLYSM = {
  name: "starblade-cataclysm",
  reach: 18.5,
  seed: 829661,
  loops: false,
  moves: ["setObject", "setSweepPath"],
  controls: {
    color: "#ffd35a",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    detail: [1, 0.25, 2],
  },
  make: (options, seed) =>
    starblade().createStarbladeEffect(
      DONOR_THREE,
      {
        id: "starblade-cataclysm",
        category: "beam",
        color: "#ffd35a",
        kind: 1,
        variant: 8,
        duration: 21,
        burst: true,
        maxParticles: 51902,
        defaultDensity: 0.5,
        lifecycle: { start: 13.1, end: 3.3 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A sword becomes golden stars, gathers into a four-petal core, then fires a beam that burns a lava trench.
 * @situation an ultimate where a sword turns to golden stars and burns a lava trench
 * @situation a beam, starblade cataclysm: sword stars cross charge laser sweep lava
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `setObject`, `setSweepPath`.
 * @override amount, color, size, speed, detail, seed, lifetime
 * @example const effect = ctx.add(createStarbladeCataclysm({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createStarbladeCataclysm(
  overrides: LibraryOverrides<typeof STARBLADE_CATACLYSM> = {},
): LibraryEffect<typeof STARBLADE_CATACLYSM> {
  return new LibraryEffect(STARBLADE_CATACLYSM, overrides);
}

const ANIME_FLAME_SHIELD = {
  name: "anime-flame-shield",
  reach: 7.5,
  seed: 261109,
  loops: true,
  moves: ["hit", "setAim", "setLayerVisible"],
  controls: {
    color: "#ff761f",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    animeFlame().createAnimeFlameShieldEffect(
      {
        id: "anime-flame-shield",
        category: "beam",
        color: "#ff761f",
        kind: 7,
        variant: 0,
        duration: 6.25,
        burst: false,
        maxParticles: 0,
        defaultDensity: 1,
        lifecycle: { start: 0.25, end: 2 },
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Flames hit a sphere or cube, curl along its surface, then fade into thick smoke.
 * @situation flames hit a sphere or cube, curl along its surface, then fade into thick smoke
 * @situation a beam, anime flame flow: anime flame flow sphere cube aim fire smoke toon
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `controls` holds `setAim`, `setLayerVisible`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override color, size, speed, seed, lifetime
 * @example const effect = ctx.add(createAnimeFlameShield({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createAnimeFlameShield(
  overrides: LibraryOverrides<typeof ANIME_FLAME_SHIELD> = {},
): LibraryEffect<typeof ANIME_FLAME_SHIELD> {
  return new LibraryEffect(ANIME_FLAME_SHIELD, overrides);
}

const DARK_ANNIHILATION_BEAM = {
  name: "dark-annihilation-beam",
  reach: 21.4,
  seed: 6138,
  loops: false,
  moves: ["setEndpoints", "setEmitter", "setTarget", "setAim", "hit"],
  controls: {
    color: "#ff0868",
    /** Outer cosmic backlight and aura tint. */
    outerAuraColor: "#6d1cff",
    size: [1, 0.25, 2],
    /** Beam column cross-section thickness only; emitter orb, range and ground impact stay unchanged. */
    beamRadius: [1, 0.4, 2.2],
    /** Emitter black-hole sphere, accretion vortex, sigil rings and orbiting crystals scale only. */
    orbScale: [1, 0.4, 2],
    /** Ground impact explosion, shockwaves, volcanic plumes, smoke and scorch trench width scale only. */
    impactScale: [1, 0.4, 2],
    /** Erupting ground boulders and flying rubble size multiplier. */
    rockScale: [1, 0.3, 2.5],
    /** Void-ink sheath serration and coronal flame turbulence multiplier. */
    inkTurbulence: [1, 0.2, 2],
    /** Selective glow bloom strength; 0 disables bloom. */
    glowIntensity: [1, 0, 2.2],
    /** Instanced sparks, ink clots, shards and debris density; keeps main beam and orb intact. */
    density: [1, 0.35, 1],
    /** Sustained laser firing duration in seconds; charge (2.0s) and collapse (1.0s) keep their own timing. */
    beamDuration: [4, 1, 12],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    darkAnnihilationBeam().createDarkAnnihilationBeamEffect(
      { id: "dark-annihilation-beam", lifecycle: { start: 2, end: 1 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A black-hole orb gathers red-violet dark energy, then fires a massive black-and-crimson beam that blasts flying rocks and leaves a glowing scorch trail.
 * @situation a black-hole orb gathers red-violet dark energy, then fires a massive black-and-crimson beam that blasts flying rocks and leaves a glowing scorch trail
 * @situation a beam, dark annihilation beam: dark annihilation beam laser void singularity boulder scorch trail
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `connect(from, to)` places its two ends. `controls` holds `setEmitter`, `setTarget`, `setAim`.
 * @override amount, color, outerAuraColor, size, beamRadius, orbScale, impactScale, rockScale, inkTurbulence, glowIntensity, beamDuration, speed, seed, lifetime
 * @example const effect = ctx.add(createDarkAnnihilationBeam({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDarkAnnihilationBeam(
  overrides: LibraryOverrides<typeof DARK_ANNIHILATION_BEAM> = {},
): LibraryEffect<typeof DARK_ANNIHILATION_BEAM> {
  return new LibraryEffect(DARK_ANNIHILATION_BEAM, overrides);
}
