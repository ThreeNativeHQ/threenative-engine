// Playtest stations: each key puts the game in one fixed test state, so a scenario proves one
// mechanic in a few ticks instead of a scripted walk. They answer only when a playtest runner
// launched the page (the runner sets the global before any game code runs): a player pressing the
// same keys in a real build gets nothing. Delete them with the playtests that use them.
import { PLAYTEST_RUNNER_EXPECTED_GLOBAL } from "@threenative/core/playtest";
import { Vector3 } from "three";
import type { Player } from "../entities/Player.js";
import type { Prowler } from "../entities/Prowler.js";
import type { Clock } from "../systems/clock.js";
import type { Pack } from "../systems/inventory.js";
import type { ItemName } from "../world/items.js";
import { HALF, type VoxelWorld } from "../world/voxels.js";

export const UNDER_PLAYTEST =
  (globalThis as Record<string, unknown>)[PLAYTEST_RUNNER_EXPECTED_GLOBAL] === true;

export interface IStationEnv {
  readonly clock: Clock;
  readonly pack: Pack;
  readonly player: Player;
  readonly world: VoxelWorld;
  readonly say: (text: string) => void;
  /** Hold the night's spawns for this many seconds, so a scenario fights only the prowler it placed. */
  readonly pauseSpawns: (seconds: number) => void;
  readonly setSlot: (slot: number) => void;
  readonly spawnProwler: (at: Vector3) => Prowler;
}

/** World x and z of a cell centre. */
const at = (i: number, k: number): [number, number] => [i - HALF + 0.5, k - HALF + 0.5];
const DEG = Math.PI / 180;

/** Stand the player at a spot, facing a yaw (0 faces +z, toward the camera; PI faces north), aiming at a pitch. */
function stand(
  env: IStationEnv,
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch: number,
): void {
  env.player.place(new Vector3(x, y, z));
  env.player.face(yaw);
  env.player.pitch = pitch * DEG;
}

/** An empty pack with `items` in the first slots, and the first slot in hand. */
function give(env: IStationEnv, items: readonly (readonly [ItemName, number])[]): void {
  env.pack.slots.fill(undefined);
  for (const [name, count] of items) env.pack.add(name, count);
  env.setSlot(0);
}

// The outcrop's south face is at z = -5; the ore is the block at x -1..0, the rock beside it at 0..1.
// The player stands 1.5 m south of it, facing north, away from the camera.
const AT_ORE = at(11, 8);
const AT_ROCK = at(12, 8);
const AT_NEXT_ROCK = at(13, 8);
const NORTH = Math.PI;
const [DROP_X, DROP_Z] = at(4, 6);
const [STEP_X, STEP_Z] = at(4, 9);
const [POND_X, POND_Z] = at(17, 7);

export const STATIONS: Readonly<Record<string, (env: IStationEnv) => void>> = {
  // Bare hand, facing soil underfoot.
  station1: (env) => {
    give(env, []);
    stand(env, 0.5, 3, 0.5, NORTH, -45);
  },
  // Bare hand, facing rock: it cannot dig it.
  station2: (env) => {
    give(env, []);
    stand(env, AT_ROCK[0], 3, AT_ROCK[1], NORTH, -25);
  },
  // A wooden pick, facing rock.
  station3: (env) => {
    give(env, [["wood-pick", 1]]);
    stand(env, AT_ROCK[0], 3, AT_ROCK[1], NORTH, -25);
  },
  // A rock pick, facing rock.
  station4: (env) => {
    give(env, [["rock-pick", 1]]);
    stand(env, AT_NEXT_ROCK[0], 3, AT_NEXT_ROCK[1], NORTH, -25);
  },
  // A wooden pick, facing the ore: it has no time for ore.
  station5: (env) => {
    give(env, [["wood-pick", 1]]);
    stand(env, AT_ORE[0], 3, AT_ORE[1], NORTH, -25);
  },
  // A rock pick, facing the ore.
  station6: (env) => {
    give(env, [["rock-pick", 1]]);
    stand(env, AT_ORE[0], 3, AT_ORE[1], NORTH, -25);
  },
  // Just off the tower, 7.5 m above the plain.
  station7: (env) => {
    stand(env, DROP_X, 10.5, DROP_Z, 0, -25);
  },
  // The step, 2 m above the plain.
  station8: (env) => {
    stand(env, STEP_X, 5, STEP_Z, 0, -25);
  },
  // The pond's floor, with one breath left.
  station9: (env) => {
    stand(env, POND_X, 1, POND_Z, 0, -25);
    env.player.breath = 1;
  },
  // Night: the clock a little past dusk.
  station10: (env) => {
    env.clock.set(20500);
  },
  // Day: the clock at mid-morning.
  station11: (env) => {
    env.clock.set(8000);
  },
  // The pack for the crafting recipes.
  station12: (env) => {
    give(env, [
      ["trunk", 2],
      ["plank", 6],
      ["stick", 4],
      ["rock", 6],
    ]);
  },
  // One slot short of a full stack, to merge into.
  station13: (env) => {
    give(env, [["soil", 98]]);
    stand(env, 0.5, 3, 0.5, NORTH, -45);
  },
  // Every slot a full stack: nothing more fits.
  station14: (env) => {
    give(env, []);
    for (let slot = 0; slot < env.pack.slots.length; slot += 1) env.pack.add("rock", 99);
    stand(env, 0.5, 3, 0.5, NORTH, -45);
  },
  // The tower's top with two hit points left.
  station15: (env) => {
    env.player.health = 2;
    stand(env, DROP_X, 10.5, DROP_Z, 0, -25);
  },
  // Night, with a prowler two metres ahead of the player.
  station16: (env) => {
    env.clock.set(20500);
    env.pauseSpawns(600);
    stand(env, 0.5, 3, 0.5, 0, -25);
    env.spawnProwler(new Vector3(0.5, 3, 2.6));
  },
};
