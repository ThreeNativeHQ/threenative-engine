// The field, as data. `render/field.ts` turns it into meshes and colliders, the scene turns the
// groups, cargo and nest into followers, loads and a predator. Change the level here.
//
// Scale: one metre is one metre. Every distance and speed borrowed from the reference cards is a
// card value in reference units times `UNIT`, written as `n * UNIT` beside its citation, so the
// card number stays readable. 0.025 m a unit puts the reference gravity (550 units/s²) at
// 13.75 m/s² and the leader's 210 units/s run at 5.25 m/s: a quick jog for a 1.8 m figure.

/** Metres per reference unit. One knob: change it and every borrowed distance and speed follows. */
export const UNIT = 0.025;

/** The perimeter is lower than the leader's centre so the overhead camera sees across it. */
export const FIELD = { half: 20, wallHeight: 0.6 } as const;

/** A circle on the floor: centre x/z and radius, metres. */
export type Circle = readonly [x: number, z: number, radius: number];

/**
 * The base: where cargo is delivered and where idle followers are safe at sunset.
 * Reference: pikmin `sunset-survival-range` (include/PikiMgr.h:112), 200 units.
 */
export const BASE = { x: 0, z: 11, radius: 1.4, safeRange: 200 * UNIT } as const;

/** Where the leader starts, a few metres in front of the base. */
export const SPAWN = { x: 0, z: 7.5 } as const;

/** Boulders: solid circles the leader collides with and followers walk round. */
export const ROCKS: readonly Circle[] = [
  [-4.5, 3, 1.3],
  [6.5, 6.5, 1.1],
  [-9, -6, 1.6],
  [11, -9, 1.4],
  [2, -3.5, 0.9],
];

/** The followers already in the squad at dawn, standing behind the leader. */
export const SQUAD_AT_START = 6;

/**
 * Followers standing idle at dawn, waiting for the whistle: x/z each. The east three stand close
 * together and the fourth 3.5 m off, so the whistle's 2.5 m radius decides which of them it reaches.
 * The pair by the base stand inside its safe ring.
 */
export const IDLE_SPOTS: readonly (readonly [x: number, z: number])[] = [
  [12, 2],
  [12.8, 2.6],
  [11.7, 1.4],
  [12.5, -1.5],
  [-12, 4],
  [-12.6, 4.6],
  [-11.4, 4.8],
  [-12.3, 3.2],
  [3, 12.5],
  [-3, 12.8],
];

/** Every follower that can exist at once; deliveries sprout new ones from this pool. */
export const FOLLOWER_POOL = 24;

/** One load on the field. `min` carriers lift it, `max` carry it at full speed; `value` sprouts. */
export interface ICargoSpec {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
  readonly min: number;
  readonly max: number;
  readonly value: number;
  /** An objective: the day is won when every objective load is home. */
  readonly objective: boolean;
}

export const CARGO: readonly ICargoSpec[] = [
  { id: "pellet", x: -7, z: 6.5, radius: 0.35, min: 1, max: 2, value: 2, objective: true },
  { id: "drum", x: 8.5, z: -1, radius: 0.6, min: 3, max: 6, value: 4, objective: true },
  { id: "engine", x: -3, z: -13, radius: 0.9, min: 5, max: 10, value: 6, objective: true },
];

/**
 * The predator's nest: it idles here, chases inside its territory and walks home past it.
 * Reference: pikmin `ground-enemy-territory` (src/plugPikiNakata/taichappy.cpp:130-131),
 * danger 500 units and safety 80 units from the nest.
 */
export const NEST = { x: 7, z: -11, danger: 500 * UNIT, safety: 80 * UNIT } as const;
