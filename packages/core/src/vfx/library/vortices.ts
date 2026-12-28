/** Vortices from 00GameDevs VFX Library (MIT, `packages/core/vendor/spell-effects/LICENSE`). Each entry lists its donor controls: `[default, min, max]`, a colour or a choice. */
import { type ILibraryEntry, LibraryEffect, type LibraryOverrides } from "./effect.js";
import { basePlain, energyTornado } from "./modules.js";

const WIND_VORTEX = {
  name: "wind-vortex",
  reach: 4.5,
  floor: -1.4,
  seed: 156179,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#a4dfd1",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "wind-vortex",
        lifecycle: { start: 1.7, end: 1.4 },
        category: "vortex",
        color: "#a4dfd1",
        maxParticles: 768,
        kind: 4,
        variant: 0,
        duration: 5,
        burst: false,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Wind spirals upward, carrying leaves through its center and drawing in dust.
 * @situation wind spirals upward, carrying leaves through its center and drawing in dust
 * @situation a whirlwind around a wind spell or a storm mage
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createWindVortex({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createWindVortex(
  overrides: LibraryOverrides<typeof WIND_VORTEX> = {},
): LibraryEffect<typeof WIND_VORTEX> {
  return new LibraryEffect(WIND_VORTEX, overrides);
}

const DUST_DEVIL = {
  name: "dust-devil",
  reach: 4.8,
  floor: -1.4,
  seed: 165366,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#dcbb87",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "dust-devil",
        lifecycle: { start: 1.7, end: 1.4 },
        category: "vortex",
        color: "#dcbb87",
        maxParticles: 1024,
        kind: 4,
        variant: 1,
        duration: 5,
        burst: false,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Bands of sand spiral upward around an open center, with grit flying nearby.
 * @situation bands of sand spiral upward around an open center, with grit flying nearby
 * @situation a whirlwind, sand-swept vortex: dust devil
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createDustDevil({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createDustDevil(
  overrides: LibraryOverrides<typeof DUST_DEVIL> = {},
): LibraryEffect<typeof DUST_DEVIL> {
  return new LibraryEffect(DUST_DEVIL, overrides);
}

const FIRE_VORTEX = {
  name: "fire-vortex",
  reach: 5.2,
  floor: -1.4,
  seed: 174553,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#ff884b",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "fire-vortex",
        lifecycle: { start: 1.7, end: 1.4 },
        category: "vortex",
        color: "#ff884b",
        maxParticles: 1024,
        kind: 4,
        variant: 2,
        duration: 5,
        burst: false,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Orange flames spiral upward, lighting the dust and smoke below.
 * @situation orange flames spiral upward, lighting the dust and smoke below
 * @situation a whirlwind, flame-swept vortex: fire vortex
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createFireVortex({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createFireVortex(
  overrides: LibraryOverrides<typeof FIRE_VORTEX> = {},
): LibraryEffect<typeof FIRE_VORTEX> {
  return new LibraryEffect(FIRE_VORTEX, overrides);
}

const ENERGY_VORTEX = {
  name: "energy-vortex",
  reach: 5.0,
  floor: -1.4,
  seed: 183740,
  loops: true,
  moves: ["hit"],
  controls: {
    speed: [1, 0.25, 2],
    detail: [1, 0.25, 2],
    color: "#bba5ff",
    size: [1, 0.25, 2],
    density: [0.5, 0.125, 1],
  },
  make: (options, seed) =>
    basePlain()(
      {
        id: "energy-vortex",
        lifecycle: { start: 1.7, end: 1.4 },
        category: "vortex",
        color: "#bba5ff",
        maxParticles: 768,
        kind: 4,
        variant: 3,
        duration: 5,
        burst: false,
        renderStyle: "toon",
        seed,
      },
      options,
    ),
} as const satisfies ILibraryEntry;

/**
 * Glowing bands spiral upward as magic symbols move around the open center.
 * @situation glowing bands spiral upward as magic symbols move around the open center
 * @situation a whirlwind, runic ring vortex: energy vortex
 * @constraint It loops until `extinguish()`. `hit(point, normal)` plays its contact.
 * @override amount, speed, detail, color, size, seed, lifetime
 * @example const effect = ctx.add(createEnergyVortex({ color: "#66ccff", size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createEnergyVortex(
  overrides: LibraryOverrides<typeof ENERGY_VORTEX> = {},
): LibraryEffect<typeof ENERGY_VORTEX> {
  return new LibraryEffect(ENERGY_VORTEX, overrides);
}

const ENERGY_TORNADO = {
  name: "energy-tornado",
  reach: 11.7,
  seed: 48271,
  loops: false,
  moves: [
    "hit",
    "release",
    "setPosition",
    "setTargetPosition",
    "setVelocity",
    "setSustainDuration",
    "isDamageActive",
    "getHitbox",
    "containsPoint",
    "getPullForce",
    "getLightIntensity",
    "getLayerNames",
    "setLayerVisible",
  ],
  controls: {
    size: [1, 0.3, 2.5],
    speed: [1, 0.25, 2],
    /** Act 1 helical texture-eruption startup duration in seconds. */
    startupDuration: [0.5, 0.15, 1.5],
    /** Controllable active tornado sustain duration in seconds before the 1.0s rapid dissipation phase. */
    sustainDuration: [5, 0.5, 15],
    /** Act 3 rapid dissipation duration in seconds. */
    dissolveDuration: [1, 0.3, 3],
    /** Keep the tornado spinning indefinitely in sustain until fx.release() or fx.stop() is called. */
    holdSustain: false,
    /** Tornado funnel diameter and spiral ribbon radial width multiplier. */
    funnelWidth: [1.4, 0.55, 3.5],
    /** Angular vortex swirl speed multiplier for funnel textures, wind scythes, and ground maelstrom. */
    spinSpeed: [1, 0.25, 2.5],
    /** S-curve helical spine sway amplitude across the tornado column. */
    swayAmount: [1.5, 0, 4.5],
    /** Overall emissive luminance multiplier across the tornado core, wind ribbons, lightning arcs, and ground swirl. */
    intensity: [1.18, 0.45, 1.85],
    /** Dark obsidian-ink storm fin and shadow trough contrast strength anchoring the stylized silhouette. */
    inkContrast: [1.28, 0, 1.85],
    /** Calibrated outer cobalt-violet aura halo intensity around the funnel; 0 disables aura sprites. */
    glowIntensity: [1, 0, 2],
    /** GPU-instanced particle density ratio for comet sparks, obsidian debris chips, star motes, and ground wake dust. */
    density: [1, 0.2, 1],
    /** Base combat damage radius in local scene units, synchronized with the ground maelstrom and containsPoint()/getHitbox(). */
    hitRadius: [2.85, 0.8, 6],
    /** Outer vortex suction pull radius in local scene units queried by fx.getPullForce(). */
    pullRadius: [4.75, 1.2, 9.5],
    /** Vertical funnel column height in local scene units. */
    hitHeight: [6.75, 2.5, 14],
    /** Seconds after cast start when combat damage window opens. */
    damageStartDelay: [0.22, 0, 1.2],
    /** Seconds past sustain end before the combat damage window closes. */
    damageEndOffset: [0.18, 0, 1.5],
    /** Repeating combat damage tick interval in seconds driving onHitTick() and pulse ripples. */
    hitInterval: [0.5, 0.1, 2.5],
    /** Optional horizontal Boss chase speed toward setTargetPosition() in units/sec. */
    moveSpeed: [0, 0, 12],
    /** Dynamic aerodynamic column lean strength while moving across the arena. */
    leanResponse: [1, 0, 2],
    /** Incandescent white-cyan highlight core color along inner vortex slashes, lightning spines, and peak shear crests. */
    colorCore: "#f4feff",
    /** Primary electric-cyan vortex hue driving the main funnel plasma ribbons, wind scythes, and ground crescent sweeps. */
    colorPrimary: "#24ddff",
    /** Deep cobalt mid-tone vortex body color forming the layered cyclone turbulence between bright crests and dark troughs. */
    colorMid: "#1258ff",
    /** Abyssal navy-black ink tone for the depth-split storm fins, funnel void bands, fracture cracks, and tumbling obsidian debris. */
    colorInk: "#060c20",
    /** Secondary violet-indigo accent color tinting the outer atmospheric aura halos, star motes, and upper storm crown edges. */
    colorAccent: "#7c68ff",
    quality: ["high", "medium", "low", "auto"],
    /** Automatic camera frustum culling for off-screen tornadoes in Web games. */
    frustumCulled: true,
  },
  make: (options, seed) =>
    energyTornado().createEnergyTornadoEffect(
      { id: "energy-tornado", lifecycle: { start: 0.5, end: 1 }, seed },
      { ...options, seed },
    ),
} as const satisfies ILibraryEntry;

/**
 * A cyan-white energy tornado erupts and twists into motion, whipping up dark wind blades, lightning, and debris before rapidly fading.
 * @situation a cyan-white energy tornado erupts and twists into motion, whipping up dark wind blades, lightning, and debris before rapidly fading
 * @situation a whirlwind, energy tornado: energy tornado vortex cyclone storm wind blade lightning boss maelstrom
 * @constraint It plays once, then `finished` is true. `reset()` plays it again. `hit(point, normal)` plays its contact. `controls` holds `release`, `setPosition`, `setTargetPosition`, `setVelocity`, `setSustainDuration`, `isDamageActive`, `getHitbox`, `containsPoint`, `getPullForce`, `getLightIntensity`, `getLayerNames`, `setLayerVisible`.
 * @override amount, size, speed, startupDuration, sustainDuration, dissolveDuration, holdSustain, funnelWidth, spinSpeed, swayAmount, intensity, inkContrast, glowIntensity, hitRadius, pullRadius, hitHeight, damageStartDelay, damageEndOffset, hitInterval, moveSpeed, leanResponse, colorCore, colorPrimary, colorMid, colorInk, colorAccent, quality, frustumCulled, seed, lifetime
 * @example const effect = ctx.add(createEnergyTornado({ size: 1.5 })); effect.position.set(0, 0, -4);
 */
export function createEnergyTornado(
  overrides: LibraryOverrides<typeof ENERGY_TORNADO> = {},
): LibraryEffect<typeof ENERGY_TORNADO> {
  return new LibraryEffect(ENERGY_TORNADO, overrides);
}
