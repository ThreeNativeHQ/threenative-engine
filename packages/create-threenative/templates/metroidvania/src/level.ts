// The map, as tables. Every platform, wall and pickup the scene builds comes from here, so a new
// room is a new row. Metres; y is up; the camera looks north (toward -z) from the south.
//
// The loop a player walks:
//   hub (save point) -> west hall (sentry) -> north wing -> jump up the 2 m step -> upper gallery
//   -> ability at the gallery's east end -> the gate below it opens -> drop into the shortcut -> hub
//   -> glide across the chasm -> east ledge (save point, health upgrade).
// The chasm (x 6..13.5) is the ability gate: a running jump covers 6.2 m and falls short of its
// 7.5 m, a glide from the same jump covers 9.4 m.

/** A walkable floor: its zone id, centre x and z, top y, width (x), depth (z), height below the top. */
export type Floor = readonly [
  id: string,
  x: number,
  z: number,
  top: number,
  width: number,
  depth: number,
  height: number,
];

/** Walkable floors. Everything not over one of these is the pit. */
export const FLOORS: readonly Floor[] = [
  // x -6..6: the first save point.
  ["hub", 0, 0, 0, 12, 6, 1],
  // x -30..-6: the sentry's stretch.
  ["hall", -18, 0, 0, 24, 6, 1],
  // North wing, lower half: x -30..-24, z -9..-3.
  ["north", -27, -6, 0, 6, 6, 1],
  // The 2 m step and the upper gallery, one block: x -30..-2, z -15..-9, top 2.
  ["gallery", -16, -12, 2, 28, 6, 3],
  // The shortcut under the gate: x -6..-2, z -9..-3.
  ["shortcut", -4, -6, 0, 4, 6, 1],
  // East ledge across the chasm: x 13.5..30.
  ["east", 21.75, 0, 0, 16.5, 6, 1],
];

/** The floor the soles are over and at or above, by id; "pit" for anywhere else. */
export function zoneAt(x: number, feetY: number, z: number): string {
  for (const [id, cx, cz, top, width, depth] of FLOORS)
    if (Math.abs(x - cx) <= width / 2 && Math.abs(z - cz) <= depth / 2 && feetY >= top - 0.3)
      return id;
  return "pit";
}

/** Tall walls on the far sides (north and the two ends), so the south-side camera always sees in. */
const WALL = 3;
/** Low rails on the camera side: they stop a walk off the edge, and a jump still clears them. */
const RAIL = 1;
const T = 0.4;

/** Walls and rails: centre x and z, base y, width, depth, height. */
export type Wall = readonly [
  x: number,
  z: number,
  base: number,
  width: number,
  depth: number,
  height: number,
];

export const WALLS: readonly Wall[] = [
  // Hub north, east of the shortcut opening (x -2..6).
  [2, -3, 0, 8, T, WALL],
  // West hall north (x -24..-6): the drop into the dark between the hall and the gallery.
  [-15, -3, 0, 18, T, WALL],
  // West end of the hall and the north wing.
  [-30, -6, 0, T, 18, WALL + 2],
  // North wing, east side (z -9..-3).
  [-24, -6, 0, T, 6, WALL],
  // Gallery north and its east end.
  [-16, -15, 2, 28, T, WALL],
  [-2, -12, 2, T, 6, WALL],
  // Gallery south rail (x -24..-6), over the dark.
  [-15, -9, 2, 18, T, RAIL],
  // Shortcut sides.
  [-6, -6, 0, T, 6, WALL],
  [-2, -6, 0, T, 6, WALL],
  // Hub and hall south rail (x -30..6).
  [-12, 3, 0, 36, T, RAIL],
  // East ledge: north wall, south rail, east end.
  [21.75, -3, 0, 16.5, T, WALL],
  [21.75, 3, 0, 16.5, T, RAIL],
  [30, 0, 0, T, 6, WALL],
];

/** The gate: a slab across the drop from the gallery's east end to the shortcut. Closed at start. */
export const GATE = { x: -4, z: -9, width: 4, height: 5 } as const;

/** Where the player starts, standing on the hub floor. */
export const SPAWN = { x: -1, z: 0.5 } as const;

/** Save points: a pad on the floor. The first one is the start of every new run. */
export const SAVE_POINTS = [
  { id: "hub", x: 2.5, y: 0, z: -1.2 },
  { id: "east", x: 17, y: 0, z: -1.2 },
] as const;

/** The glide ability, at the gallery's east end. */
export const ABILITY = { x: -4, y: 2, z: -12.5 } as const;

/** The health upgrade, at the far end of the east ledge. */
export const UPGRADE = { x: 27, y: 0, z: 0 } as const;

/** The sentry walks this stretch of the west hall. */
export const SENTRY_PATROL = { from: -24, to: -12, z: 0 } as const;

/** Below this height the body is in the pit: it dies there. */
export const PIT_DEPTH = -3;

/** The pit floor the camera sees far below the walkways. */
export const PIT_FLOOR = -12;
