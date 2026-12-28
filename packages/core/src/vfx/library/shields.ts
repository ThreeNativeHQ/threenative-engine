/** Shields from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import { baseUtility, energyShield, ice, support } from "./modules.js";

const PRISM_GUARD = {
  name: "prism-guard",
  reach: 2.6,
  seed: 367480,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#73e3ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [7, 1, 7],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "prism-guard",
        quantity: { min: 1, max: 7, default: 7 },
        lifecycle: { start: 0.3, end: 0.65 },
        category: "shield",
        color: "#73e3ff",
        maxParticles: 512,
        kind: 7,
        variant: 0,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Crystal shield pieces form a curved wall, then fold away one by one when stopped.
 * @situation crystal shield pieces form a curved wall, then fold away one by one when stopped
 * @situation a shield, prismatic crystal bulwark: light prism guard
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createPrismGuard({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPrismGuard(
  overrides: LibraryOverrides<typeof PRISM_GUARD> = {},
): LibraryEffect<typeof PRISM_GUARD> {
  return new LibraryEffect(PRISM_GUARD, overrides);
}

const PRISM_PARRY = {
  name: "prism-parry",
  reach: 2.6,
  seed: 376667,
  loops: false,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ffe3a0",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [4, 1, 4],
  },
  make: (options, seed) =>
    baseUtility()(
      {
        id: "prism-parry",
        quantity: { min: 1, max: 4, default: 4 },
        lifecycle: { start: 0.055, end: 0.2475 },
        category: "shield",
        color: "#ffe3a0",
        maxParticles: 512,
        kind: 7,
        variant: 1,
        duration: 0.55,
        burst: true,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A bright line flashes as a small crystal shield blocks a hit and scatters light.
 * @situation a flash of crystal shards when a parry succeeds
 * @situation a light prism parry
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, quantity, seed, lifetime
 * @example const effect = ctx.add(createPrismParry({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPrismParry(
  overrides: LibraryOverrides<typeof PRISM_PARRY> = {},
): LibraryEffect<typeof PRISM_PARRY> {
  return new LibraryEffect(PRISM_PARRY, overrides);
}

const AEGIS_WEAVE = {
  name: "aegis-weave",
  reach: 3.2,
  seed: 829654,
  loops: true,
  moves: ["hit", "setLayer"],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    support().createSupportVfxEffect(
      {
        id: "aegis-weave",
        category: "shield",
        supportVfxKind: "shield",
        kind: 7,
        variant: 0,
        color: "#68badc",
        duration: 5,
        burst: false,
        maxParticles: 30,
        defaultDensity: 0.5,
        lifecycle: { start: 0.45, end: 0.6 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A magic shield effect with a clear blue barrier around a target, showing a protected state.
 * @situation a magic shield effect with a clear blue barrier around a target, showing a protected state
 * @situation a shield, aegis weave: aegis weave shield
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `controls` holds `setLayer`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createAegisWeave({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createAegisWeave(
  overrides: LibraryOverrides<typeof AEGIS_WEAVE> = {},
): LibraryEffect<typeof AEGIS_WEAVE> {
  return new LibraryEffect(AEGIS_WEAVE, overrides);
}

const ICE_SHIELD = {
  name: "ice-shield-study",
  reach: 6.5,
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
  make: (options) => ice().createIceMagic("ice-shield-study", options),
} as const satisfies ILibraryEntry;

/**
 * Ice plates form a curved shield, hold steady, then break apart and fall.
 * @situation ice plates form a curved shield, hold steady, then break apart and fall
 * @situation a shield, crystal ice shield: crystal ice shield frost
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, bloom, shiny, color, seed, lifetime
 * @example const effect = ctx.add(createIceShield({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createIceShield(
  overrides: LibraryOverrides<typeof ICE_SHIELD> = {},
): LibraryEffect<typeof ICE_SHIELD> {
  return new LibraryEffect(ICE_SHIELD, overrides);
}

const ENERGY_SHIELD = {
  name: "energy-shield",
  reach: 6.7,
  seed: 40821,
  loops: false,
  moves: [
    "hit",
    "triggerHit",
    "shatter",
    "release",
    "setHealthRatio",
    "recycle",
    "getHitboxInfo",
    "containsPoint",
    "isInShatterRange",
    "getLightIntensity",
  ],
  controls: {
    size: [1, 0.25, 2],
    /** Base gameplay shield sphere radius at size=1 in local scene units. */
    radius: [2.2, 0.5, 10],
    /** Local Y elevation above ground plane at size=1. */
    centerY: [2.45, 0, 10],
    /** Shatter AoE blast radius multiplier relative to shield radius. */
    shatterRangeMult: [1.75, 1, 3.5],
    /** Act 1 bottom-to-top hex dome deployment duration in seconds. */
    startDuration: [0.5, 0.05, 3],
    /** Active shield sustain duration in seconds before ending lightning overload and shatter. */
    sustainDuration: [5, 0.5, 15],
    /** Act 3 rapid lightning-breakdown and shatter burst duration in seconds. */
    shatterDuration: [1, 0.15, 4],
    /** Fraction of startDuration when gameplay barrier protection activates. */
    deployActiveRatio: [0.72, 0, 1],
    /** Seconds after shatter onset when AoE shatter damage/knockback window triggers. */
    shatterDamageDelay: [0.06, 0, 4],
    /** Keep the shield active indefinitely until fx.shatter() or fx.release()/fx.stop() is called. */
    infiniteSustain: false,
    speed: [1, 0.25, 2],
    /** Overall luminance multiplier across the geodesic hex armor, Fresnel shell, ending lightning, and shatter splinters. */
    intensity: [1.12, 0.45, 1.85],
    /** Calibrated outer corona halo and Fresnel rim glow strength; 0 disables the outer halo. */
    glowIntensity: [1, 0, 2],
    /** Ending-only relentless high-frequency forked lightning arc intensity during pre-shatter and shatter. */
    lightningIntensity: [1.15, 0, 2],
    /** Stepped ending lightning re-routing and strobe flicker tempo multiplier. */
    lightningFlickerRate: [1, 0.4, 2.2],
    /** Dynamic magnetic-levitation micro-drift amplitude for hex armor tiles and floating rim plates during sustain. */
    tileDriftAmp: [1, 0, 2],
    /** Sustain hex-tile magnetic-levitation oscillation tempo multiplier. */
    tileDriftSpeed: [1, 0, 3],
    /** Dual-tone sapphire-to-rose-violet Fresnel rim blend factor; 0 gives a monochrome primary shield. */
    rimBlend: [1, 0, 1],
    /** Outward shatter velocity and scatter reach multiplier for hex tiles, jewel splinters, and sparks. */
    shatterForce: [1, 0.4, 2],
    /** Gameplay shield HP integrity ratio; lower values reveal glowing stress faults and overload tremor. */
    integrity: [1, 0, 1],
    /** Decorative shatter crystal splinters and energy sparks density multiplier; main hex dome stays intact. */
    density: [1, 0.125, 1],
    /** Render the dappled hexagonal ground caustic projection beneath the floating shield. */
    showGroundCaustic: true,
    groundYOffset: [undefined, -100, 100],
    /** Automatic camera frustum culling for off-screen shields in Web games. */
    frustumCulled: true,
    /** Incandescent highlight core color for flash spikes, lightning spines, and hot bevel edges. */
    colorCore: "#fff2e8",
    /** Primary translucent sapphire glass body color across the hexagonal armor shell. */
    colorPrimary: "#2478ff",
    /** Crisp inner hexagonal grid wireframe, node glint, and electric arc cyan color. */
    colorGrid: "#68eeff",
    /** Mid-angle vibrant orchid-violet Fresnel transition bridging the sapphire core and warm silhouette rim. */
    colorMid: "#9a5eff",
    /** Grazing silhouette rose-peach Fresnel rim, outer floating plates, and shatter crack tint. */
    colorRim: "#ff8db4",
    quality: ["high", "medium", "low"],
  },
  make: (options, seed) =>
    energyShield().createEnergyShieldEffect(
      { id: "energy-shield", lifecycle: { start: 0.5, end: 1 }, seed },
      { ...options, seed },
    ),
} as const satisfies ILibraryEntry;

/**
 * Blue-to-rose hexagonal energy tiles assemble into a glowing sphere shield that gently drifts while active, then crackles with lightning and shatters.
 * @situation blue-to-rose hexagonal energy tiles assemble into a glowing sphere shield that gently drifts while active, then crackles with lightning and shatters
 * @situation a shield, energy shield: energy shield barrier dome hex hexagon forcefield armor lightning shatter
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `controls` holds `triggerHit`, `shatter`, `release`, `setHealthRatio`, `recycle`, `getHitboxInfo`, `containsPoint`, `isInShatterRange`, `getLightIntensity`.
 * @override amount, size, radius, centerY, shatterRangeMult, startDuration, sustainDuration, shatterDuration, deployActiveRatio, shatterDamageDelay, infiniteSustain, speed, intensity, glowIntensity, lightningIntensity, lightningFlickerRate, tileDriftAmp, tileDriftSpeed, rimBlend, shatterForce, integrity, showGroundCaustic, groundYOffset, frustumCulled, colorCore, colorPrimary, colorGrid, colorMid, colorRim, quality, seed, lifetime
 * @example const effect = ctx.add(createEnergyShield({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createEnergyShield(
  overrides: LibraryOverrides<typeof ENERGY_SHIELD> = {},
): LibraryEffect<typeof ENERGY_SHIELD> {
  return new LibraryEffect(ENERGY_SHIELD, overrides);
}
