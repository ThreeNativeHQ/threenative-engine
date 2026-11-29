// The whole layout as tables. Edit the numbers, not the builders that read them.
//
// Units: metres. The reference cards count in game units at 60 updates a second; this kit reads
// one unit as one centimetre (`UNIT`) and one update as 1/60 s (`TICK`), and every borrowed
// constant keeps its source number beside the conversion.

/** One game unit of the reference, in metres. */
export const UNIT = 0.01;
/** One update of the reference, in seconds. */
export const TICK = 1 / 60;

export type Vec3 = readonly [number, number, number];

export interface IPlanetoid {
  readonly id: string;
  readonly centre: Vec3;
  /** Walkable sphere radius, metres. */
  readonly radius: number;
  /**
   * How far the gravity field reaches past the surface, metres. Outside every field the player is
   * adrift. Reference: super-mario-galaxy `gravity-point-planet` (GravityCreator.cpp:308): the range
   * test is range plus radius, so the field is measured from the surface.
   */
  readonly range: number;
  /** Where a fall-out respawns the player when this was the last planetoid stood on: a unit up vector. */
  readonly spawnUp: Vec3;
}

export const PLANETOIDS: readonly IPlanetoid[] = [
  { id: "home", centre: [0, 0, 0], radius: 6, range: 10, spawnUp: [0, 1, 0] },
  // 4 m of open air from home's south pole: a held jump (2.7 m) crosses the balance point, a
  // short hop (1.3 m) does not.
  { id: "hop", centre: [0, 0, -14], radius: 4, range: 8, spawnUp: [0, 1, 0] },
  // Out of jumping reach, 3.5 m outside every other field: only the launch pad gets you here.
  { id: "far", centre: [34, 6, 0], radius: 5, range: 10, spawnUp: [0, 1, 0] },
];

export const SPAWN_PLANETOID = "home";

/** The launch pad: sits on a planetoid's surface and fires the player along a parabola to a target. */
export interface ILaunchPad {
  readonly id: string;
  readonly planetoid: string;
  /** Unit up vector on its planetoid: where on the surface it sits. */
  readonly up: Vec3;
  /** Where the flight lands: a planetoid and the up vector of the landing point. */
  readonly target: string;
  readonly targetUp: Vec3;
  /** Height of the parabola's apex above the straight line, metres. */
  readonly apex: number;
  /**
   * Flight time, seconds. Reference: super-mario-galaxy `launch-star-capture-shoot`
   * (SpinDriver.cpp:145): 300 updates by default, level data overrides it. 90 updates here.
   */
  readonly flight: number;
}

export const LAUNCH_PADS: readonly ILaunchPad[] = [
  {
    id: "pad.home",
    planetoid: "home",
    up: [1, 0, 0],
    target: "far",
    // Clear of the beacon on far's pole (3 m), its shards and the return pad: a landing on the
    // beacon would hide the hero behind its pillar and fire a refusal.
    targetUp: [0.5, 0.8, 0.3],
    apex: 9,
    flight: 90 * TICK,
  },
  {
    id: "pad.far",
    planetoid: "far",
    up: [-0.6, 0.8, 0],
    target: "home",
    targetUp: [0, 1, 0],
    apex: 9,
    flight: 90 * TICK,
  },
];

/** A shard hovers this far above its planetoid's surface, metres. */
export const SHARD_HOVER = 0.9;
/** Shards by planetoid and up vector (normalised on load). */
export const SHARDS: readonly { readonly planetoid: string; readonly up: Vec3 }[] = [
  { planetoid: "home", up: [0, 0.8, 0.6] },
  { planetoid: "home", up: [0, 0.4, 0.9] },
  { planetoid: "home", up: [-0.8, 0.6, 0] },
  { planetoid: "hop", up: [0, 1, 0] },
  { planetoid: "hop", up: [0, 0, -1] },
  { planetoid: "far", up: [0, 0.6, 0.8] },
  { planetoid: "far", up: [0, 0.6, -0.8] },
  { planetoid: "far", up: [0.8, 0.6, 0] },
];

/** The beacon: touch it with every shard to finish. It refuses a short count. */
export const BEACON = { planetoid: "far", up: [0, 1, 0] as Vec3, reach: 1.4 };

/** Crawlers circle their planetoid about an axis; a spin knocks one out, a touch hurts. */
export const CRAWLERS: readonly {
  readonly id: string;
  readonly planetoid: string;
  /** Start point and the axis the great circle turns around (both normalised on load). */
  readonly up: Vec3;
  readonly axis: Vec3;
  /** Metres per second along the surface. */
  readonly speed: number;
}[] = [
  // A 4.2 m circle round home's east pole, clear of the spawn run and the pad.
  { id: "crawler.home", planetoid: "home", up: [0.7, 0.714, 0], axis: [1, 0, 0], speed: 1.2 },
  { id: "crawler.far", planetoid: "far", up: [0, 0, 1], axis: [0, 1, 0], speed: 1.4 },
];

/**
 * The void: a dark sphere that swallows the player. Reference: super-mario-galaxy-2 `black-hole`
 * (BlackHole.cpp:23): the sensor radius is 500 units times the object scale, 5 m at scale one.
 */
export const VOID = { centre: [16, -10, -6] as Vec3, sensor: 500 * UNIT, core: 1.6 };

/** A planetoid by id; a table that names a missing one fails at load, by name. */
export function planetoidById(id: string): IPlanetoid {
  const found = PLANETOIDS.find((entry) => entry.id === id);
  if (found === undefined)
    throw new Error(`level.ts names a planetoid '${id}' that does not exist.`);
  return found;
}
