import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { BUTTON, CUBE_SPAWN, DOOR } from "./level.js";

/**
 * Playtest stations: each key sets up one mechanic in one tick, so a scenario proves it in a few
 * seconds instead of a scripted walk across the chamber. Yaw is the lens heading (0 faces north,
 * -z). `portals` places the pair directly: `[slot-1 panel, slot-2 panel]`, aimed at each panel's
 * centre. `cube` puts the cube on the floor at a spot, or in the hands. Delete them with the playtests.
 */
export interface IStation {
  readonly x: number;
  readonly y?: number;
  readonly z: number;
  readonly yaw: number;
  readonly pitch?: number;
  readonly portals?: readonly [string, string];
  readonly cube?: { readonly x: number; readonly z: number } | "held";
  /** Stand two metres in front of this placed portal, facing it, instead of at `x`/`z`. */
  readonly facePortal?: 1 | 2;
}

export const STATIONS: Readonly<Record<string, IStation>> = {
  // Facing the marked south wall, four metres out, no portals: the first shot.
  // The lens sits over the right shoulder, so the player stands 0.55 m right of the panel centre.
  station1: { x: -3, z: 6.05, yaw: Math.PI / 2, pitch: -0.15 },
  // Facing the marked north wall across the pit: the second shot.
  station2: { x: 2, z: -10.55, yaw: -Math.PI / 2, pitch: -0.15 },
  // Facing an unmarked wall (the south room's east wall): a refused shot.
  station3: { x: 3, z: 8.5, yaw: -Math.PI / 2, pitch: -0.1 },
  // Three metres over the floor patch, the pair placed floor-to-north-wall: momentum.
  station4: { x: 3.5, y: 3.9, z: 5, yaw: 0, portals: ["south-floor", "north-wall"] },
  // Beside the cube, facing it: carry.
  station5: { x: CUBE_SPAWN.x, z: CUBE_SPAWN.z + 1.3, yaw: 0 },
  // At the button with the cube in the hands: press the button.
  station6: { x: BUTTON.x, z: BUTTON.z + 1.4, yaw: 0, cube: "held" },
  // In front of the shut exit door, the cube at its start spot.
  station7: { x: DOOR.x, z: DOOR.z + 3, yaw: 0 },
  // The same spot with the cube already on the button.
  station0: { x: DOOR.x, z: DOOR.z + 3, yaw: 0, cube: { x: BUTTON.x, z: BUTTON.z } },
  // At the pit's edge, facing north over it, the cube in the hands: a fall.
  station8: { x: 0, z: 2.2, yaw: 0, cube: "held" },
  // Square in front of portal 1, wherever the shots put it: walk in.
  station9: { x: 0, z: 0, yaw: 0, facePortal: 1 },
};
export const STATION_NAMES = Object.keys(STATIONS);

/**
 * Playtest-only keys answer only when a playtest runner launched the page (the runner sets this
 * global before any game code runs). A player pressing them in a real build gets nothing.
 */
export const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;
