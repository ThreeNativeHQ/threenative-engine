import { HITSTUN_DIVISOR } from "./constants.js";
import type { Height } from "./types.js";

/**
 * One attack. Its box is a lane ahead of the committed heading: `reach0..reach1` metres forward,
 * `halfWidth` to each side, `y0..y1` above the attacker's feet. A sidestep leaves the lane.
 */
export interface AttackDef {
  readonly id: "high" | "mid" | "low" | "launcher";
  /** Attack height and clash stance (card `stance-triangle`: a stance tag on each move). */
  readonly height: Height;
  /** The clip this attack plays, from `assets/mannequin-combat.glb`. */
  readonly clip: string;
  readonly startup: number;
  readonly active: number;
  readonly recovery: number;
  readonly damage: number;
  /** Set knockback units: hitstun is this over 1.875 (Smash `hitstun-and-damage-levels`). */
  readonly knockback: number;
  readonly reach0: number;
  readonly reach1: number;
  readonly halfWidth: number;
  readonly y0: number;
  readonly y1: number;
}

// Frame data, damage and knockback are this kit's own, tuned to the clips: no card gives a
// fighter's move list. High is fast and light; mid is the guard test; low beats a standing guard;
// the launcher's knockback passes the heavy ceiling (32 frames), so it lifts.

export const HIGH: AttackDef = {
  active: 3,
  clip: "Punch_Jab",
  damage: 6,
  halfWidth: 0.15,
  height: "high",
  id: "high",
  knockback: 20,
  reach0: 0.2,
  reach1: 1.15,
  recovery: 12,
  startup: 6,
  y0: 1.3,
  y1: 1.75,
};

export const MID: AttackDef = {
  active: 3,
  clip: "Punch_Cross",
  damage: 9,
  halfWidth: 0.15,
  height: "mid",
  id: "mid",
  knockback: 30,
  reach0: 0.2,
  reach1: 1.2,
  recovery: 16,
  startup: 10,
  y0: 0.85,
  y1: 1.35,
};

export const LOW: AttackDef = {
  active: 3,
  clip: "PickUp_Table",
  damage: 5,
  halfWidth: 0.2,
  height: "low",
  id: "low",
  knockback: 24,
  reach0: 0.2,
  reach1: 1.2,
  recovery: 18,
  startup: 12,
  y0: 0,
  y1: 0.5,
};

export const LAUNCHER: AttackDef = {
  active: 4,
  clip: "Sword_Attack",
  damage: 12,
  halfWidth: 0.2,
  height: "mid",
  id: "launcher",
  knockback: 70,
  reach0: 0.2,
  reach1: 1.2,
  recovery: 12,
  startup: 14,
  y0: 0.6,
  y1: 1.5,
};

export const ATTACKS = [HIGH, MID, LOW, LAUNCHER] as const;

export const totalFrames = (def: AttackDef): number => def.startup + def.active + def.recovery;

/** Hitstun frames are knockback over 1.875, so a harder hit stuns longer (ftparam.c:1507). */
export const hitstunFrames = (knockback: number): number => Math.round(knockback / HITSTUN_DIVISOR);

/** Stance index for the clash triangle: 0 high, 1 middle, 2 low (include/fighter.h:22). */
export const stanceOf = (height: Height): number =>
  height === "high" ? 0 : height === "mid" ? 1 : 2;
