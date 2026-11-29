import type { AttackDef } from "./attacks.js";

export type FighterId = "p1" | "cpu";

/**
 * What a fighter is doing. `free` stands or walks on the axis; `guard` holds back; `crouch`
 * holds down; `air` is launched or juggled; `down` lies on the floor after a juggle; `ko` lost
 * the round.
 */
export type Mode =
  | "free"
  | "guard"
  | "crouch"
  | "sidestep"
  | "attack"
  | "hitstun"
  | "blockstun"
  | "recoil"
  | "air"
  | "down"
  | "ko";

export type Phase = "startup" | "active" | "recovery";
/** Attack height. It is also the stance of the clash triangle: 0 high, 1 mid, 2 low. */
export type Height = "high" | "mid" | "low";
/** Reaction level by hitstun (card `hitstun-and-damage-levels`). */
export type Reaction = "" | "light" | "medium" | "heavy" | "airborne";

/** One frame of intent from a keyboard or the CPU, read relative to the opponent. */
export interface Pad {
  /** 1 walks toward the opponent, -1 holds back (guard). */
  toward: number;
  crouch: boolean;
  /** -1 or 1 starts a sidestep to that side; 0 does nothing. */
  sidestep: number;
  high: boolean;
  mid: boolean;
  low: boolean;
  launcher: boolean;
}

export const neutralPad = (): Pad => ({
  crouch: false,
  high: false,
  launcher: false,
  low: false,
  mid: false,
  sidestep: 0,
  toward: 0,
});

export interface IAttackRun {
  readonly def: AttackDef;
  frame: number;
  phase: Phase;
  live: boolean;
  /** Heading the swing committed to when it started (card `auto-face-opponent`, on-entry mode). */
  readonly heading: number;
  /** The first hit, block or clash clears the swing: one swing touches once. */
  spent: boolean;
}

export interface IFighter {
  readonly id: FighterId;
  /** Feet position on the floor plane (x, z) and height (y), metres. */
  x: number;
  z: number;
  y: number;
  /** Velocity, metres per second: walk and pushback on the plane, launch upward. */
  vx: number;
  vz: number;
  vy: number;
  /** Heading the body faces, radians around y; 0 faces +x. */
  heading: number;
  mode: Mode;
  /** Frames spent in the current mode. */
  timer: number;
  /** Frames left in a stun mode (hitstun, blockstun, recoil, down) or a sidestep. */
  stun: number;
  hitlag: number;
  life: number;
  wins: number;
  attack: IAttackRun | undefined;
  /** Sidestep side: -1 or 1. */
  side: number;
  reaction: Reaction;
  /** Last launch speed, for the juggle share. */
  launch: number;
  /** Hits taken since this fighter was last free: the combo counter the HUD shows. */
  combo: number;
  /** An attack pressed in the last frames of a stun, fired the frame the stun ends. */
  buffered: AttackDef | undefined;
  prev: Pad;
}

export type SimEvent = {
  readonly [key: string]: string | number;
  readonly entity: string;
  readonly name: string;
};
