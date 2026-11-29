export type GameState = {
  /** Which checkpoint the runner would respawn at, as an index into the route's points. */
  checkpoint: number;
  coins: number;
  coyoteJumps: number;
  dashes: number;
  defeated: number;
  /** True once the runner has touched the goal flag; the run's clock stops here. */
  finished: boolean;
  tokenTotal: number;
  tokens: number;
  hearts: number;
  jumps: number;
  /** Moves done, so a scenario can prove each one fired. */
  longJumps: number;
  pounds: number;
  triples: number;
  wallKicks: number;
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** How high the runner has ever got, which is what proves a jump happened. */
  peakRise: number;
  playerX: number;
  grounded: boolean;
  respawns: number;
  bonuses: number;
  /** Seconds on the route, frozen when the run finishes. */
  time: number;
  /** A short line under the HUD — "TOKEN 2/5", "NICE!", "LEVEL CLEAR!". */
  toast: string;
  topSpeed: number;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
};
