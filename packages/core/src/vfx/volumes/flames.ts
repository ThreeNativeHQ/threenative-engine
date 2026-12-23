import { fireJet, gasJet, weldingArc, wickFlame, witchfire, woodFire } from "./flame-kernels.js";
// Ported from FireyJS src/presets.js, src/fire.js and src/combustion.js @93a4c30 (MIT, Copyright (c) 2026 Max Liebscher and FireyJS contributors).
import type { IPortSlot } from "./flame-volume.js";
import { FlameEffect, type IFlameOverrides, type IFlameProfile, gasRing } from "./flame.js";
import { choice, clamp, smooth } from "./flow.js";
import type { IFuelShape } from "./fuel-field.js";
import { FIRE_PALETTES } from "./palettes.js";

type Preset = Pick<IFlameProfile, "width" | "height" | "speed" | "light"> & Partial<IFlameProfile>;
const OPEN: IFuelShape = { intake: 0, spread: 1 };

const WOOD = {
  campfire: { width: 1.08, height: 1.31, speed: 1.01, light: 2.45, lightHeight: 0.405, fuel: OPEN },
  torch: {
    width: 0.35,
    height: 0.63,
    speed: 1.2,
    light: 1.55,
    fuel: { intake: 0, spread: 0.49, draught: "torch" },
  },
  sconce: {
    width: 0.31,
    height: 0.56,
    speed: 1.22,
    light: 1.6,
    fuel: { intake: 689, spread: 0.49, draught: "torch" },
  },
  barrel: {
    width: 0.76,
    height: 1.05,
    speed: 0.96,
    light: 1.7,
    lightHeight: 0.405,
    fuel: { intake: 78, spread: 0.83 },
  },
  brazier: {
    width: 0.96,
    height: 1.08,
    speed: 1.06,
    light: 1.95,
    lightHeight: 0.405,
    fuel: { intake: 431, spread: 1 },
  },
  stove: {
    width: 0.48,
    height: 0.47,
    speed: 1.1,
    light: 1.25,
    lightHeight: 0.405,
    exposure: 0.009,
    fuel: { intake: 0, spread: 0.849, draught: "forced" },
  },
  forge: {
    width: 0.57,
    height: 0.46,
    speed: 1.4,
    light: 2.5,
    fuel: { intake: 1131, spread: 0.849, draught: "forced" },
  },
  wall: {
    width: 1.78,
    height: 2.68,
    speed: 0.87,
    light: 2.1,
    fuel: { intake: 72, spread: 1 },
    lightAt: [0, 0.67, 0],
    chase: (_port: IPortSlot, i: number, count: number) =>
      (Math.abs(2 * i + 1 - count) / count) * 0.39,
    ports: Array.from({ length: 9 }, (_, i) => ({
      position: [(i - 4) * 0.79, 0, Math.sin(i * 3.1) * 0.07] as const,
      height: 2.55 + 0.33 * Math.sin(i * 2.7),
    })),
  },
} satisfies Record<string, Preset>;

export type WoodFirePreset = keyof typeof WOOD;
export interface IWoodFireOverrides extends IFlameOverrides {
  /** Size, draught and light of the fire. Default: `campfire`. */
  readonly preset?: WoodFirePreset;
}

/**
 * A volumetric wood fire: folded reaction sheets that rise from advected fuel, with real depth from
 * every camera angle and a light that follows the flame. Presets: campfire, torch, sconce, barrel,
 * brazier, stove, forge and wall (nine ports that catch from the centre).
 * @situation a realistic campfire, bonfire, torch or brazier with depth from any side
 * @situation a fireplace, stove, forge or barrel fire that ignites and dies down
 * @situation a wall of fire that burns along a line of ports
 * @alias campfire
 * @alias torch
 * @constraint `ctx.add(fire)` drives the clock. Without `ctx`, call `fire.update(seconds)` each frame.
 * @constraint It overdraws 32 slices. For a distant or tiny fire, use the sprite `createFire`.
 * @constraint It draws the flame and its light only. Add `createSmoke` and `createSparkStreaks` layers for smoke and sparks.
 * @override preset, ports, capacity, wind, palette, color, amount, size, lifetime, seed, quality, light, coldStart
 * @example const fire = ctx.add(createWoodFire({ preset: "campfire", wind: [1.2, 0] })); fire.extinguish();
 */
export function createWoodFire(overrides: IWoodFireOverrides = {}): FlameEffect {
  const preset = choice(overrides.preset ?? "campfire", WOOD, "wood fire preset");
  return new FlameEffect(
    `wood fire: ${preset}`,
    {
      kernel: woodFire,
      family: "wood",
      palette: FIRE_PALETTES.flame,
      exposure: 0.085,
      decay: 0.532,
      buildup: 0.468,
      ...WOOD[preset],
    },
    overrides,
  );
}

const WICK = {
  candle: { width: 0.0133, height: 0.0352, speed: 0.88, light: 0.85, style: 0.35 },
  match: { width: 0.02, height: 0.041, speed: 1.45, light: 0.8, style: 1.36, flare: 1.17 },
  lighter: {
    width: 0.016,
    height: 0.036,
    speed: 1.22,
    light: 0.78,
    style: 0.77,
    decay: 0.109,
    preheat: 0.107,
  },
  lamp: { width: 0.029, height: 0.057, speed: 1, light: 1.15, style: 0.21, exposure: 0.031 },
} satisfies Record<string, Preset>;

export type WickFlamePreset = keyof typeof WICK;
export interface IWickFlameOverrides extends IFlameOverrides {
  /** Shelter, height and flutter of the flame. Default: `candle`. */
  readonly preset?: WickFlamePreset;
}

/**
 * A candle-size volumetric flame at real scale, with a dark fuel-rich core, a blue foot and a tip that
 * a gust can tear. Presets: candle, match, lighter and lamp (sheltered by a glass chimney).
 * @situation a candle, a match, a lighter or an oil lamp seen in close-up
 * @situation a row of candles or a chandelier in one draw, one port per wick
 * @constraint The stock height is 35 mm. Use `size` for a larger prop.
 * @constraint `ctx.add(flame)` drives the clock. Without `ctx`, call `flame.update(seconds)` each frame.
 * @override preset, ports, capacity, wind, palette, color, amount, size, lifetime, seed, quality, light, coldStart
 * @example const candle = ctx.add(createWickFlame({ preset: "candle" })); candle.position.set(0, 1.12, 0);
 */
export function createWickFlame(overrides: IWickFlameOverrides = {}): FlameEffect {
  const preset = choice(overrides.preset ?? "candle", WICK, "wick flame preset");
  return new FlameEffect(
    `wick flame: ${preset}`,
    {
      kernel: wickFlame,
      family: "wick",
      palette: FIRE_PALETTES.flame,
      exposure: 0.12,
      decay: 0.238,
      buildup: 0.215,
      near: 0.062,
      lightReach: 20,
      ...WICK[preset],
    },
    overrides,
  );
}

/**
 * A blue gas burner: 28 premixed jets that bend outward from a ring, each with a sharp primary cone,
 * and an ignition that runs around the ring from the igniter.
 * @situation a kitchen gas stove burner or a camping stove ring
 * @situation a row of blue pilot or laboratory burner flames
 * @constraint The stock ring is 84 mm wide. Pass `ports` for another layout and `size` for another scale.
 * @constraint `ctx.add(burner)` drives the clock. Without `ctx`, call `burner.update(seconds)` each frame.
 * @override ports, capacity, palette, color, amount, size, lifetime, seed, quality, light, coldStart
 * @example const burner = ctx.add(createGasBurner({ coldStart: true, amount: 0.8 }));
 */
export function createGasBurner(overrides: IFlameOverrides = {}): FlameEffect {
  return new FlameEffect(
    "gas burner",
    {
      kernel: gasJet,
      family: "gas",
      width: 0.014,
      height: 0.03,
      speed: 1.7,
      light: 0.37,
      palette: FIRE_PALETTES.gas,
      exposure: 0.035,
      decay: 0.145,
      buildup: 0.131,
      near: 0.035,
      catchTime: 0.08,
      ports: gasRing(),
      lightAt: [0, 0.028, 0],
      chase: ({ x, z }) =>
        Math.acos(clamp((-0.591 * x + 0.8066 * z) / Math.max(0.0001, Math.hypot(x, z)), -1, 1)) *
        0.082,
    },
    overrides,
  );
}

const JET = {
  balloon: {
    width: 0.91,
    height: 2.9,
    speed: 1.44,
    light: 1.38,
    style: 0,
    valveStep: 0.179,
    valve: (time: number) => {
      const u = time - 5.63 * Math.floor(time / 5.63);
      return 0.086 + 0.914 * smooth(0.11, 0.426, u) * (1 - smooth(2.91, 3.407, u));
    },
  },
  dragon: {
    width: 2.8,
    height: 6.7,
    speed: 1.32,
    light: 1.1,
    style: 1,
    valveStep: 0.281,
    valve: (time: number) => {
      const u = time - 6.68 * Math.floor(time / 6.68);
      const breath = smooth(0.064, 0.474, u) * (1 - smooth(4.09, 4.55, u));
      const surge = Math.exp(-((u - 0.529) ** 2) / 0.049);
      const pause = Math.exp(-((u - 2.22) ** 2) / 0.064);
      return (
        breath * clamp(0.931 + 0.067 * Math.sin(time * 5.2) + 0.18 * surge - 0.379 * pause, 0, 1)
      );
    },
  },
} satisfies Record<string, Preset>;

export type FireJetPreset = keyof typeof JET;
export interface IFireJetOverrides extends IFlameOverrides {
  /** `dragon` is a wide turbulent breath; `balloon` is a narrow burner blast. Default: `dragon`. */
  readonly preset?: FireJetPreset;
  /** Open and close the valve in the stock rhythm. Default: false, a steady jet. */
  readonly pulse?: boolean;
}

/**
 * A pressurised volumetric fire jet: torn sheets that entrain air along the core, and a valve whose
 * pulses travel up the column. The jet runs along local +Y. Rotate the object to point it.
 * @situation a dragon breathing fire, a flamethrower or a fire trap
 * @situation a hot air balloon burner blast
 * @constraint The stock dragon jet is 6.7 m long. Use `size` to fit the mouth.
 * @constraint `ctx.add(jet)` drives the clock. Without `ctx`, call `jet.update(seconds)` each frame.
 * @override preset, pulse, ports, capacity, wind, palette, color, amount, size, lifetime, seed, quality, light, coldStart
 * @example const breath = ctx.add(createFireJet({ preset: "dragon", coldStart: true })); breath.rotation.x = -Math.PI / 2;
 */
export function createFireJet(overrides: IFireJetOverrides = {}): FlameEffect {
  const preset = choice(overrides.preset ?? "dragon", JET, "fire jet preset");
  const { valve, ...shape } = JET[preset];
  return new FlameEffect(
    `fire jet: ${preset}`,
    {
      kernel: fireJet,
      family: "jet",
      palette: FIRE_PALETTES.flame,
      exposure: 0.085,
      decay: 0.35,
      buildup: 0.27,
      ...shape,
      ...(overrides.pulse ? { valve } : {}),
    },
    overrides,
  );
}

/**
 * Witchfire: two luminous filaments that braid upward around a dark axis, with crests that travel
 * from the root to the tip.
 * @situation a magic flame, a spirit fire or an enchanted brazier with a volumetric look
 * @situation blue, green or purple arcane fire on an altar or a staff
 * @constraint `ctx.add(fire)` drives the clock. Without `ctx`, call `fire.update(seconds)` each frame.
 * @override ports, capacity, palette, color, amount, size, lifetime, seed, quality, light, coldStart
 * @example const flame = ctx.add(createWitchfire({ palette: FIRE_PALETTES.potassium, size: 1.4 }));
 */
export function createWitchfire(overrides: IFlameOverrides = {}): FlameEffect {
  return new FlameEffect(
    "witchfire",
    {
      kernel: witchfire,
      family: "magic",
      width: 0.68,
      height: 1.12,
      speed: 0.74,
      light: 1.86,
      palette: FIRE_PALETTES.witchfire,
      exposure: 0.085,
      decay: 0.35,
      buildup: 0.27,
    },
    overrides,
  );
}

/**
 * A welding arc: a white contact pool inside a violet-blue discharge, with a hard flickering light.
 * @situation a welder, a plasma cutter or an electric short circuit
 * @constraint It draws the arc and its light only. Add `createImpactSparks` layers at the contact for the shower.
 * @constraint `ctx.add(arc)` drives the clock. Without `ctx`, call `arc.update(seconds)` each frame.
 * @override ports, capacity, palette, color, amount, size, lifetime, seed, quality, light
 * @example const arc = ctx.add(createWeldingArc()); arc.position.copy(contact); arc.extinguish();
 */
export function createWeldingArc(overrides: IFlameOverrides = {}): FlameEffect {
  return new FlameEffect(
    "welding arc",
    {
      kernel: weldingArc,
      family: "arc",
      width: 0.057,
      height: 0.046,
      speed: 2,
      light: 8.7,
      palette: FIRE_PALETTES.arc,
      exposure: 0.085,
      decay: 0.106,
      buildup: 0.048,
      near: 0.021,
    },
    overrides,
  );
}
