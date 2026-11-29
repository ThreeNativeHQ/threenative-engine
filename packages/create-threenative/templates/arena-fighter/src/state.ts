export type MatchPhase = "playing" | "won" | "lost";

/** One fighter as the HUD and the playtests read it. Numbers are rounded to the centimetre. */
export type FighterState = {
  life: number;
  wins: number;
  /** "free", "guard", "crouch", "sidestep", "attack", "hitstun", "blockstun", "recoil", "air", "down" or "ko". */
  mode: string;
  /** "startup", "active" or "recovery" during an attack; "" otherwise. */
  phase: string;
  /** The attack being swung, or "". */
  attack: string;
  /** "light", "medium", "heavy" or "airborne" while reacting to a hit; "" otherwise. */
  reaction: string;
  combo: number;
  hitlag: number;
  x: number;
  z: number;
  y: number;
  grounded: number;
  /** Radians between the heading and the line to the opponent: near 0 is facing it. */
  facingError: number;
  hits: number;
  blocks: number;
  whiffs: number;
  sidesteps: number;
  clashesWon: number;
  clashesLost: number;
  launches: number;
  juggles: number;
  buffered: number;
};

export type LastHit = {
  victim: string;
  attack: string;
  damage: number;
  /** Frames both fighters froze, and the hitstun frames the knockback asked for. */
  hitlag: number;
  hitstun: number;
  reaction: string;
};

export type GameState = {
  paused: boolean;
  uiReady: boolean;
  phase: MatchPhase;
  /** "intro", "fight", "ko", "timeup" or "over". */
  roundPhase: string;
  round: number;
  /** Seconds left on the round clock. */
  clock: number;
  /** "p1", "cpu" or "" (draw or undecided) for the round just decided. */
  roundWinner: string;
  separation: number;
  p1: FighterState;
  cpu: FighterState;
  last: LastHit;
  /** A short call the HUD shows, such as "ROUND 2", "FIGHT" or "KO". */
  message: string;
  camera: { distance: number; yaw: number };
  /** 1 while the CPU stands still (a playtest punching bag). */
  cpuDummy: number;
  /** Seconds since the page started, for the playtests' ready wait. */
  time: number;
};
