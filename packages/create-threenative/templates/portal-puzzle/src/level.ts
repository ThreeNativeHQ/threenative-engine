// The test chamber, as data. `render/chamber.ts` turns it into meshes and colliders, the scene
// reads the anchors (spawn, cube, button, door, exit). Change the level here: one table, and the
// look and the collision follow it.
//
// Scale: one unit is one metre. -z is north. The chamber is two floors split by a pit:
//
//   south room (spawn, cube, marked west wall, marked floor patch)
//   pit, 6 m wide: too far to jump, a fall resets the run
//   north room (button, marked east wall, exit door in the north wall)
//
// The intended solve: a portal on the marked west wall, a portal on the marked east wall across
// the pit, carry the cube through, set it on the button, walk out of the opened door.

/** A box: centre x/y/z, then size along x, y and z. */
export type Box = readonly [
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
];

export const CHAMBER = {
  halfWidth: 7,
  wallHeight: 6,
  /** The pit runs the full width between these two z lines. */
  pitNorth: -5,
  pitSouth: 1,
  pitFloor: -8,
  southEnd: 12.5,
  northEnd: -16,
} as const;

/** Below this height the player or the cube has fallen: the run resets. Game-owned. */
export const KILL_Y = -3;

/** The floors you stand on, as boxes whose tops are the walking surface. */
export const FLOORS: readonly Box[] = [
  // South room.
  [0, -0.5, 6.75, 14, 1, 11.5],
  // North room.
  [0, -0.5, -10.5, 14, 1, 11],
  // The exit alcove behind the door.
  [0, -0.5, -17.5, 4, 1, 3],
];

/** The pit's bottom: drawn and solid, but anything that reaches it has already passed `KILL_Y`. */
export const PIT_FLOOR: Box = [0, CHAMBER.pitFloor - 0.5, -2, 14, 1, 6];

const H = CHAMBER.wallHeight;
const DEPTH = H - CHAMBER.pitFloor;
/** Walls, as solid boxes. The side walls run down to the pit floor so the pit has sides. */
export const WALLS: readonly Box[] = [
  [-7.2, CHAMBER.pitFloor + DEPTH / 2, -1.75, 0.4, DEPTH, 28.9],
  [7.2, CHAMBER.pitFloor + DEPTH / 2, -1.75, 0.4, DEPTH, 28.9],
  [0, H / 2, 12.7, 14.8, H, 0.4],
  // The north wall, with a 2 m by 3 m doorway at x = 0.
  [-4.1, H / 2, -16.2, 6.2, H, 0.4],
  [4.1, H / 2, -16.2, 6.2, H, 0.4],
  [0, 4.5, -16.2, 2, 3, 0.4],
  // The exit alcove.
  [-2.2, H / 2, -17.6, 0.4, H, 2.8],
  [2.2, H / 2, -17.6, 0.4, H, 2.8],
  [0, H / 2, -19.2, 4.8, H, 0.4],
  // The pit's south and north faces, under each floor's lip.
  [0, CHAMBER.pitFloor / 2 - 0.5, 1.2, 14, -CHAMBER.pitFloor - 1, 0.4],
  [0, CHAMBER.pitFloor / 2 - 0.5, -5.2, 14, -CHAMBER.pitFloor - 1, 0.4],
];

/**
 * A surface a portal sticks to: a rectangle on a wall or a floor, with its outward normal.
 * `u` runs along the panel's width, `v` along its height (a wall) or its depth (a floor).
 * Every other surface refuses a portal shot.
 */
export interface IMarkedPanel {
  readonly id: string;
  /** Centre of the panel, on the surface. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Outward normal, axis-aligned. */
  readonly normal: readonly [number, number, number];
  /** Width along the surface's horizontal axis and height (wall) or depth (floor), metres. */
  readonly width: number;
  readonly height: number;
}

export const MARKED_PANELS: readonly IMarkedPanel[] = [
  // The south room's west wall, facing east. Inner face of the wall at x = -7.
  { id: "south-wall", x: -7, y: 1.5, z: 5.5, normal: [1, 0, 0], width: 5, height: 3 },
  // The north room's east wall, facing west, across the pit.
  { id: "north-wall", x: 7, y: 1.5, z: -10, normal: [-1, 0, 0], width: 6, height: 3 },
  // A patch of the south room's floor: drop into a portal here and leave the other one flying.
  { id: "south-floor", x: 3.5, y: 0, z: 5, normal: [0, 1, 0], width: 3, height: 3 },
];

export const SPAWN = { x: 0, y: 0.9, z: 10.5, yaw: 0 } as const;
/** Where the cube rests at the start, and where it returns after a fall. */
export const CUBE_SPAWN = { x: -3.5, z: 7 } as const;
/** The floor button: a disc the cube or the player holds down. */
export const BUTTON = { x: 3.5, z: -10, radius: 0.6 } as const;
/** The exit door fills the doorway in the north wall. */
export const DOOR = { x: 0, z: -16.2, width: 2, height: 3 } as const;
/** Past this line, behind the door, the chamber is solved. */
export const EXIT_Z = -17;
