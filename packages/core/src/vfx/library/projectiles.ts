/** Projectiles from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import {
  baseFireball,
  basePlain,
  electricArrow,
  flameMagicBolt,
  ice,
  iceShard,
  plasmaDart,
  rainbowArrow,
} from "./modules.js";
import { DONOR_THREE } from "./three.js";

const BLAZING_FIREBALL = {
  name: "fireball",
  reach: 1.9,
  seed: 9187,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff823e",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    baseFireball()(
      {
        id: "fireball",
        lifecycle: { start: 0.35, end: 0.8, hitEnd: 2 },
        category: "projectile",
        color: "#ff823e",
        maxParticles: 768,
        kind: 0,
        variant: 0,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A trailing fireball bursts into bright arcs and sparks, leaving fading cracks on contact.
 * @situation a trailing fireball bursts into bright arcs and sparks, leaving fading cracks on contact
 * @situation a projectile, blazing fireball: fireball
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createBlazingFireball({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createBlazingFireball(
  overrides: LibraryOverrides<typeof BLAZING_FIREBALL> = {},
): LibraryEffect<typeof BLAZING_FIREBALL> {
  return new LibraryEffect(BLAZING_FIREBALL, overrides);
}

const PLASMA_BOLT = {
  name: "plasma-bolt",
  reach: 1.9,
  seed: 18374,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#73e3ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "plasma-bolt",
        lifecycle: { start: 0.35, end: 0.8 },
        category: "projectile",
        color: "#73e3ff",
        maxParticles: 512,
        kind: 0,
        variant: 1,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A bright arrow flies with blue lightning and tiny sparks behind it.
 * @situation a bright arrow flies with blue lightning and tiny sparks behind it
 * @situation a projectile, plasma dart: plasma bolt
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createPlasmaBolt({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPlasmaBolt(
  overrides: LibraryOverrides<typeof PLASMA_BOLT> = {},
): LibraryEffect<typeof PLASMA_BOLT> {
  return new LibraryEffect(PLASMA_BOLT, overrides);
}

const ICE_SHARD = {
  name: "ice-shard",
  reach: 9.0,
  seed: 27561,
  loops: false,
  moves: ["aim", "recycle"],
  controls: {
    /** Primary color for the frost sigil, faceted crystal dart, helical ribbons, impact bloom crown, and glowing ground frost crater. */
    color: "#4ee8ff",
    /** Independent accent color for the iridescent crystal dispersion rim, outer sigil aura, and secondary energy frost arcs. */
    secondaryColor: "#8b5cf6",
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Overall luminance multiplier across the frost sigil, crystal lance, impact bloom crown, and glowing ground frost cracks. */
    intensity: [1.05, 0.45, 1.85],
    /** Crystal facet bevel contrast and specular sharpness multiplier on the lance and 18-spire bloom crown. */
    crystalSharpness: [1.15, 0.4, 1.85],
    /** Helical frost ribbon, Mach bow wake, and ground rime trail intensity multiplier; 0 hides the flight wake. */
    trailIntensity: [1, 0, 1.8],
    /** Independent scale multiplier for the impact crystal bloom crown and obsidian frost crater without altering flight distance. */
    impactScale: [1, 0.5, 1.7],
    /** Decorative ice chip, ballistic shrapnel, cryo-vapor, and snowflake diamond dust density multiplier; main lance and bloom crown remain intact. */
    density: [1, 0.25, 1],
    /** Single-pass volumetric optical aura intensity around the frost sigil, flying dart, and impact core; 0 disables optical aura sprites. */
    glowIntensity: [1, 0, 2.2],
    quality: ["high", "medium", "low"],
  },
  make: (options, seed) =>
    iceShard().createFrostcrystalDartEffect(
      { id: "ice-shard", lifecycle: { start: 0.85, end: 1.45 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A frost circle forges a crystal dart that streaks across the air, erupts into an ice crown and spreading frost on impact, then melts into sparkling dust.
 * @situation a frost circle forges a crystal dart that streaks across the air, erupts into an ice crown and spreading frost on impact, then melts into sparkling dust
 * @situation a projectile, frostcrystal dart: ice shard frostcrystal dart
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `aim`, `recycle`.
 * @override amount, color, secondaryColor, size, speed, intensity, crystalSharpness, trailIntensity, impactScale, glowIntensity, quality, seed, lifetime
 * @example const effect = ctx.add(createIceShard({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createIceShard(
  overrides: LibraryOverrides<typeof ICE_SHARD> = {},
): LibraryEffect<typeof ICE_SHARD> {
  return new LibraryEffect(ICE_SHARD, overrides);
}

const ARCANE_MISSILE = {
  name: "arcane-missile",
  reach: 1.7,
  seed: 36748,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#c99aff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
    quantity: [3, 1, 6],
    spread: [1, 0.5, 3],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "arcane-missile",
        spread: { min: 0.5, max: 3, default: 1 },
        quantity: { min: 1, max: 6, default: 3 },
        lifecycle: { start: 0.35, end: 0.8 },
        category: "projectile",
        color: "#c99aff",
        maxParticles: 768,
        kind: 0,
        variant: 3,
        duration: 5,
        burst: false,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Three magic crystals circle as they fly, trailing glowing shapes.
 * @situation three magic crystals circle as they fly, trailing glowing shapes
 * @situation a projectile, runic crystal missiles: arcane missile
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @override amount, speed, detail, color, size, quantity, spread, seed, lifetime
 * @example const effect = ctx.add(createArcaneMissile({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createArcaneMissile(
  overrides: LibraryOverrides<typeof ARCANE_MISSILE> = {},
): LibraryEffect<typeof ARCANE_MISSILE> {
  return new LibraryEffect(ARCANE_MISSILE, overrides);
}

const FROST_WHEEL = {
  name: "frost-wheel",
  reach: 1.7,
  seed: 312126,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#a9dfff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "frost-wheel",
        lifecycle: { start: 0.35, end: 0.8 },
        kind: 0,
        variant: 4,
        color: "#a9dfff",
        duration: 5,
        burst: false,
        category: "projectile",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * An ice wheel with sharp teeth spins quickly and leaves frost behind.
 * @situation an ice wheel with sharp teeth spins quickly and leaves frost behind
 * @situation a projectile, crystal-toothed ice wheel: ice frost wheel
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createFrostWheel({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFrostWheel(
  overrides: LibraryOverrides<typeof FROST_WHEEL> = {},
): LibraryEffect<typeof FROST_WHEEL> {
  return new LibraryEffect(FROST_WHEEL, overrides);
}

const SHADOW_GLAIVE = {
  name: "shadow-glaive",
  reach: 1.9,
  seed: 372168,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#a28bce",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "shadow-glaive",
        lifecycle: { start: 0.35, end: 0.8 },
        kind: 0,
        variant: 5,
        color: "#a28bce",
        duration: 5,
        burst: false,
        category: "projectile",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A curved blade twists forward, leaving shadows that break apart and vanish.
 * @situation a curved blade twists forward, leaving shadows that break apart and vanish
 * @situation a projectile, afterimage glaive: shadow glaive
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createShadowGlaive({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createShadowGlaive(
  overrides: LibraryOverrides<typeof SHADOW_GLAIVE> = {},
): LibraryEffect<typeof SHADOW_GLAIVE> {
  return new LibraryEffect(SHADOW_GLAIVE, overrides);
}

const SPIRAL_GALE = {
  name: "spiral-gale",
  reach: 1.7,
  seed: 412196,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#b4e5d5",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "spiral-gale",
        lifecycle: { start: 0.35, end: 0.8 },
        kind: 0,
        variant: 6,
        color: "#b4e5d5",
        duration: 5,
        burst: false,
        category: "projectile",
        maxParticles: 512,
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Spinning wind rushes forward like a spear, leaving a trail that narrows and fades.
 * @situation spinning wind rushes forward like a spear, leaving a trail that narrows and fades
 * @situation a projectile, spiraling wind spear: wind spiral gale
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createSpiralGale({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createSpiralGale(
  overrides: LibraryOverrides<typeof SPIRAL_GALE> = {},
): LibraryEffect<typeof SPIRAL_GALE> {
  return new LibraryEffect(SPIRAL_GALE, overrides);
}

const ELECTRIC_MAGIC_ARROW_STRIKE = {
  name: "electric-magic-arrow-strike",
  reach: 2.7,
  seed: 829646,
  loops: true,
  moves: ["hit", "setDirection"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ffd36a",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    electricArrow()(
      DONOR_THREE,
      {
        id: "electric-magic-arrow-strike",
        category: "projectile",
        kind: 0,
        variant: 7,
        color: "#ffd36a",
        duration: 5,
        burst: false,
        maxParticles: 256,
        defaultDensity: 0.5,
        lifecycle: { start: 1.2, end: 1.4 },
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A golden arrow flies wrapped in lightning, bursting into flashes and two rings on impact.
 * @situation a golden arrow flies wrapped in lightning, bursting into flashes and two rings on impact
 * @situation a projectile, golden-bladed lightning arrow: electric magic arrow strike lightning charge impact projectile golden
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact. `point(direction)` turns it.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createElectricMagicArrowStrike({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createElectricMagicArrowStrike(
  overrides: LibraryOverrides<typeof ELECTRIC_MAGIC_ARROW_STRIKE> = {},
): LibraryEffect<typeof ELECTRIC_MAGIC_ARROW_STRIKE> {
  return new LibraryEffect(ELECTRIC_MAGIC_ARROW_STRIKE, overrides);
}

const ICE_LANCE = {
  name: "ice-lance-study",
  reach: 5.8,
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
  make: (options) => ice().createIceMagic("ice-lance-study", options),
} as const satisfies ILibraryEntry;

/**
 * Crystal pieces forge an icy spear, which launches and bursts into shards and rolling frost on impact.
 * @situation crystal pieces forge an icy spear, which launches and bursts into shards and rolling frost on impact
 * @situation a projectile, ice lance: ice lance crystal frost
 * @constraint It plays once, then `finished` is true. `reset()` plays it again.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override size, speed, bloom, shiny, color, seed, lifetime
 * @example const effect = ctx.add(createIceLance({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createIceLance(
  overrides: LibraryOverrides<typeof ICE_LANCE> = {},
): LibraryEffect<typeof ICE_LANCE> {
  return new LibraryEffect(ICE_LANCE, overrides);
}

const FLAME_MAGIC_BOLT = {
  name: "flame-magic-bolt",
  reach: 7.0,
  seed: 20261121,
  loops: false,
  moves: ["setLayerVisible"],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
  },
  make: (options, seed) =>
    flameMagicBolt().createFlameMagicBoltEffect(
      { id: "flame-magic-bolt", lifecycle: { start: 0.476, end: 0.68 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A violet-red fireball leaves a flaming trail and bursts into starlight, sparks, and smoke on impact.
 * @situation a violet-red fireball leaves a flaming trail and bursts into starlight, sparks, and smoke on impact
 * @situation a projectile, flame magic bolt: flame magic bolt projectile fireball explosion sparks
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `controls` holds `setLayerVisible`.
 * @override size, speed, seed, lifetime
 * @example const effect = ctx.add(createFlameMagicBolt({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFlameMagicBolt(
  overrides: LibraryOverrides<typeof FLAME_MAGIC_BOLT> = {},
): LibraryEffect<typeof FLAME_MAGIC_BOLT> {
  return new LibraryEffect(FLAME_MAGIC_BOLT, overrides);
}

const RAINBOW_ARROW = {
  name: "rainbow-arrow",
  reach: 19.0,
  seed: 4219,
  loops: false,
  moves: [
    "hit",
    "fire",
    "setDirection",
    "setEndpoints",
    "setContinuous",
    "getTipOffset",
    "getTipWorldPosition",
  ],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Calibrated Level-2 selective linear glow strength; 0 disables offscreen glow passes. */
    glowIntensity: [1, 0, 2.2],
    /** Rainbow ribbon tail undulation and flight slipstream speed multiplier. */
    waveSpeed: [1, 0.25, 2.5],
    /** Ribbon wave displacement amplitude multiplier along the arrow tail. */
    waveAmp: [1, 0.2, 2],
    /** Radial flare spread multiplier of the rainbow tail ribbons and aurora wake. */
    tailSpread: [1, 0.5, 1.8],
    /** Overall bow, arrowhead, rainbow ribbon, and impact luminance multiplier. */
    intensity: [1.05, 0.45, 1.85],
    /** Arrowhead diffraction flares, twinkling stars, and impact starburst intensity multiplier. */
    starIntensity: [1.15, 0, 2],
    /** Rainbow spectrum chroma saturation multiplier. */
    saturation: [1.15, 0.5, 1.6],
    /** Decorative charge needles, flight stardust, and impact crystal rain density multiplier. */
    density: [1, 0.125, 1],
    /** Incandescent crystal arrow core, braided light waist, and starburst highlight color. */
    colorCore: "#f6fcff",
    /** Primary vibrant magenta spectrum stop across ribbons, bow aura, and impact arcs. */
    colorMagenta: "#ff1a8c",
    /** Luminous gold spectrum stop across warm painterly tail ribbons and sunburst lances. */
    colorGold: "#ffe429",
    /** Emerald-mint spectrum stop weaving through ribbons, shock rings, and crystal shards. */
    colorEmerald: "#00f296",
    /** Electric cyan spectrum stop highlighting slipstream cones, pierce bells, and facets. */
    colorCyan: "#00d8ff",
    /** Deep violet spectrum stop giving contrast, dark ribbon folds, and space-glass edges. */
    colorViolet: "#7b2cff",
    quality: ["ultra", "high", "medium"],
  },
  make: (options, seed) =>
    rainbowArrow().createRainbowArrowEffect(
      { id: "rainbow-arrow", lifecycle: { start: 1.24, end: 2.14 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A glowing bow fires a rainbow arrow with flowing ribbons that bursts into shockwaves and falling crystals on impact.
 * @situation a glowing bow fires a rainbow arrow with flowing ribbons that bursts into shockwaves and falling crystals on impact
 * @situation a projectile, rainbow arrow: rainbow arrow prismatic bow archery projectile ribbon trail starburst pierce shockwave crystal impact
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `point(direction)` turns it. `connect(from, to)` places its two ends. `controls` holds `fire`, `setContinuous`, `getTipOffset`, `getTipWorldPosition`.
 * @constraint The donor adds a bloom or refraction pass of its own here. Core draws the effect without it: turn on the bloom of the game for the same halo.
 * @override amount, size, speed, glowIntensity, waveSpeed, waveAmp, tailSpread, intensity, starIntensity, saturation, colorCore, colorMagenta, colorGold, colorEmerald, colorCyan, colorViolet, quality, seed, lifetime
 * @example const effect = ctx.add(createRainbowArrow({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createRainbowArrow(
  overrides: LibraryOverrides<typeof RAINBOW_ARROW> = {},
): LibraryEffect<typeof RAINBOW_ARROW> {
  return new LibraryEffect(RAINBOW_ARROW, overrides);
}

const PLASMA_DART = {
  name: "plasma-dart",
  reach: 11.3,
  seed: 30307,
  loops: false,
  moves: [
    "hit",
    "launch",
    "aim",
    "setDirection",
    "setProjectileState",
    "setImpactSurface",
    "recycle",
    "getTipWorldPosition",
    "getLightIntensity",
  ],
  controls: {
    size: [1, 0.25, 2],
    speed: [1, 0.25, 2],
    /** Constant linear projectile travel velocity in units per second; zero ease-in or ease-out braking. */
    travelSpeed: [24, 4, 80],
    /** Railgun muzzle anticipation duration in seconds. */
    chargeDuration: [0.38, 0, 0.85],
    /** Post-impact sky thunderbolt and storm-cage clear-out duration in seconds. */
    impactDuration: [1.65, 0.35, 3],
    /** Overhead orbital sky thunderbolt height on impact. */
    skyBoltHeight: [8.5, 0, 14.5],
    /** Linear constant-speed flight or monotonically accelerating railgun boost without braking. */
    flightMode: ["linear", "accelerate"],
    /** Local projectile forward axis (+x library convention or +z Three.js Object3D.lookAt convention). */
    forwardAxis: ["+x", "+z"],
    /** Hold at full railgun overcharge until `controls.launch()` is called. */
    holdCharge: false,
    /** Overall luminance multiplier across the railgun forge, plasma dart, fractal lightning arcs, and sky thunderbolt detonation. */
    intensity: [1.12, 0.45, 1.85],
    /** Fractal kink turbulence and jagged electric arc displacement amplitude across charge, flight, and impact lightning. */
    arcChaos: [1.1, 0.35, 1.85],
    /** High-voltage strobe frequency and electric arc restrike flicker tempo multiplier. */
    flickerRate: [1, 0.4, 2],
    /** World-space curved helical plasma stream, forked wake lightning, and ozone trail intensity multiplier; 0 hides the flight trail. */
    trailIntensity: [1.05, 0, 1.8],
    /** Independent scale multiplier for the impact Lichtenberg ground rupture, EMP cyclone, and forked storm cage without altering flight distance. */
    impactScale: [1, 0.5, 1.7],
    /** Decorative ballistic electric sparks and drifting ion dust density multiplier; main spearhead, lightning arcs, and sky thunderbolt stay intact. */
    density: [1, 0.125, 1],
    /** Single-pass volumetric optical glow intensity around the muzzle ignition flash, dart corona, and impact starburst. */
    glowIntensity: [1, 0, 2],
    /** Incandescent white-hot inner lightning core, spearhead spine, and flash center color. */
    colorCore: "#f7fdff",
    /** Primary electric plasma cyan color across railgun calipers, dart shell, helical streams, and sky thunderbolt. */
    colorPrimary: "#2ae2ff",
    /** Mid-tone high-voltage indigo-violet corona bridging the bright cyan arcs and deep ozone body. */
    colorMid: "#5e2bff",
    /** Deep shadow indigo tone grounding the solid dart bevels, scorched impact crater, and ozone storm vapor. */
    colorDeep: "#0c042b",
    /** Secondary electric violet accent highlighting forked lightning branches, capacitor fins, and impact shock tendrils. */
    colorAccent: "#b64cff",
    /** Impact detonation alignment mode: world-up ground crater, hit-surface normal, or mid-air zero-decal burst. */
    impactSurface: ["ground", "normal", "air"],
    quality: ["high", "medium", "low"],
  },
  make: (options, seed) =>
    plasmaDart().createPlasmaDartEffect(
      { id: "plasma-dart", lifecycle: { start: 0.38, end: 1.65, hitEnd: 1.65 }, seed },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * A railgun surge fires a high-speed plasma dart trailing crackling lightning that calls down a sky thunderbolt on impact, then flickers away in sparks.
 * @situation a railgun surge fires a high-speed plasma dart trailing crackling lightning that calls down a sky thunderbolt on impact, then flickers away in sparks
 * @situation a projectile, thunder plasma dart: thunder plasma dart lightning railgun electric projectile arc storm thunderbolt
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `point(direction)` turns it. `controls` holds `launch`, `aim`, `setProjectileState`, `setImpactSurface`, `recycle`, `getTipWorldPosition`, `getLightIntensity`.
 * @override amount, size, speed, travelSpeed, chargeDuration, impactDuration, skyBoltHeight, flightMode, forwardAxis, holdCharge, intensity, arcChaos, flickerRate, trailIntensity, impactScale, glowIntensity, colorCore, colorPrimary, colorMid, colorDeep, colorAccent, impactSurface, quality, seed, lifetime
 * @example const effect = ctx.add(createPlasmaDart({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createPlasmaDart(
  overrides: LibraryOverrides<typeof PLASMA_DART> = {},
): LibraryEffect<typeof PLASMA_DART> {
  return new LibraryEffect(PLASMA_DART, overrides);
}
