import type { Refusal } from "./systems/interaction.js";

export type GamePhase = "playing" | "won";

/** The body off the ground: rising, falling, or in water. */
export type AirState = "ground" | "jump" | "fall" | "swim";

/**
 * What the UI and the playtests read. Lists are flat strings so every target publishes them the same
 * way: `pack` is the 32 slots as `name:count` (a tool as `name:count:wear`), comma separated, empty
 * for a free slot; `grid` is the 9 craft cells as names.
 */
export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  /** "won" once the ore is in the pack. */
  phase: GamePhase;
  /** Hit points, 20 at most. */
  health: number;
  maxHealth: number;
  /** Breath points, 10 at most; a point goes every 2 s with the head under water. */
  breath: number;
  air: AirState;
  dead: number;
  deaths: number;
  /** What last took health: "fall", "drown" or "prowler"; "" for nothing yet. */
  hurtBy: string;
  /** Hit points the last fall cost. */
  fallDamage: number;
  pack: string;
  /** The pack slot in hand, 0 to 31. */
  slot: number;
  /** The item in hand, by name; "" for the bare hand. */
  held: string;
  /** Pack slots in use. */
  packSlots: number;
  /** The block the player aims at, and how far the dig has come (0 to 1) and how long it takes. */
  aim: string;
  digProgress: number;
  digTime: number;
  /** Blocks dug and placed this run. */
  digs: number;
  placed: number;
  /** The current dig or place refusal, or "" when there is none. */
  refusal: Refusal;
  craftOpen: number;
  grid: string;
  gridCursor: number;
  /** What the grid makes now as `name:count`, or "". */
  craftResult: string;
  crafted: number;
  /** The clock in time units out of 24000, the day count, and the sunlight 0.175 to 1. */
  clock: number;
  day: number;
  night: number;
  sunlight: number;
  /** Prowlers alive, spawned this run, and put down by the player. */
  hostiles: number;
  spawned: number;
  kills: number;
  /** Prowler strikes that hit. */
  hitsTaken: number;
  prompt: string;
  message: string;
  playerX: number;
  playerY: number;
  playerZ: number;
  /** Seconds since the run began. */
  runTime: number;
};
