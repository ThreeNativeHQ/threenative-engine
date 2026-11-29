// Playtest stations: each key puts the units at fixed cells so one scenario proves one mechanic in
// a few ticks instead of a scripted walk across the field. They answer only under a playtest
// runner (`UNDER_PLAYTEST` in `scenes/Play.ts`), never in a real build. Delete them with the
// playtests. Cells are read against the map in `src/level.ts`.
import type { Stance } from "./tactics/vision.js";

export interface IPlacement {
  readonly id: string;
  readonly col: number;
  readonly row: number;
  /** Facing 0..7: 0 faces south (+z), 4 faces north. */
  readonly dir: number;
  readonly stance?: Stance;
  readonly reaction?: boolean;
  readonly hp?: number;
}

const N = 4;
const S = 0;

/** A unit not named by a station sits the scenario out. */
export const STATIONS: Readonly<Record<string, readonly IPlacement[]>> = {
  // The target stands in the open, six cells ahead.
  station1: [
    { col: 9, dir: N, id: "squad.1", row: 11 },
    { col: 12, dir: S, id: "hostile.1", row: 5 },
  ],
  // The target stands behind a low wall: a head over the top.
  station2: [
    { col: 9, dir: N, id: "squad.1", row: 11 },
    { col: 9, dir: S, id: "hostile.1", row: 5 },
  ],
  // The same cell, crouched: nothing shows.
  station3: [
    { col: 9, dir: N, id: "squad.1", row: 11 },
    { col: 9, dir: S, id: "hostile.1", row: 5, stance: "crouch" },
  ],
  // A full wall between them.
  station4: [
    { col: 14, dir: N, id: "squad.1", row: 11 },
    { col: 14, dir: S, id: "hostile.1", row: 6 },
  ],
  // Clear sight, but the shooter faces away from the target.
  station5: [
    { col: 9, dir: S, id: "squad.1", row: 11 },
    { col: 12, dir: S, id: "hostile.1", row: 5 },
  ],
  // An ambush: the hostile holds overwatch, the squad unit walks up the column.
  station6: [
    { col: 12, dir: N, id: "squad.1", row: 12 },
    { col: 12, dir: S, id: "hostile.1", reaction: true, row: 6 },
  ],
  // The squad holds overwatch; the hostile will be walked toward it (station 8).
  station7: [
    { col: 12, dir: N, id: "squad.1", reaction: true, row: 12 },
    { col: 12, dir: S, id: "hostile.1", row: 6 },
  ],
  // The last hostile has one hit point left, three cells from a squad unit.
  station9: [
    { col: 12, dir: N, id: "squad.1", row: 10 },
    { col: 12, dir: S, hp: 1, id: "hostile.1", row: 7 },
  ],
  // The last squad unit has one hit point left and walks into a hostile's overwatch.
  station10: [
    { col: 12, dir: N, hp: 1, id: "squad.1", row: 12 },
    { col: 12, dir: S, id: "hostile.1", reaction: true, row: 6 },
  ],
  // One squad unit alone on the field: nothing to see, nothing to hit.
  station11: [{ col: 9, dir: N, id: "squad.1", row: 11 }],
  // The ambush without overwatch: the hostile holds fire.
  station12: [
    { col: 12, dir: N, id: "squad.1", row: 12 },
    { col: 12, dir: S, id: "hostile.1", row: 6 },
  ],
  // A mover dies to overwatch while a second squad unit lives: the turn must still end. The second
  // unit has hit points to spare so the enemy turn cannot end the mission.
  station13: [
    { col: 12, dir: N, hp: 1, id: "squad.1", row: 12 },
    { col: 9, dir: N, hp: 1000, id: "squad.2", row: 11 },
    { col: 12, dir: S, id: "hostile.1", reaction: true, row: 6 },
  ],
  // The open field with a durable squad unit: the enemy turn shoots without ending the mission.
  station14: [
    { col: 9, dir: N, hp: 1000, id: "squad.1", row: 11 },
    { col: 12, dir: S, id: "hostile.1", row: 5 },
  ],
};
