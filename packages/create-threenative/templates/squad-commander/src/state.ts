/** `won`: every objective load is home. `sunset`: the day ran out first. */
export type GamePhase = "playing" | "won" | "sunset";

/** One load as the HUD lists it. */
export type CargoRow = {
  readonly id: string;
  /** Followers holding it now, and how many it needs to move. */
  readonly carriers: number;
  readonly min: number;
  readonly delivered: number;
};

export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  phase: GamePhase;
  /** The game hour, 7 to 19. */
  hour: number;
  /** Real seconds to sunset while the countdown runs (from 18.5); -1 before it. */
  countdown: number;
  /** Followers in the squad now. */
  squad: number;
  /** Followers alive on the field, squad included. */
  field: number;
  /** Followers standing idle, waiting for the whistle. */
  idle: number;
  /** Followers holding a load. */
  carrying: number;
  /** Followers swallowed. */
  eaten: number;
  /** Followers left out in the field at sunset. */
  stranded: number;
  /** Followers safe at sunset (the squad and the idle ones near the base). */
  saved: number;
  /** Loads brought home, and the objective loads among them. */
  delivered: number;
  objectives: number;
  objectivesTotal: number;
  cargo: CargoRow[];
  thrown: number;
  /** Throws asked for with nobody in the squad to throw. */
  emptyThrows: number;
  /** Followers that fell out of the squad by distance. */
  strayed: number;
  /** The farthest squad member from its slot, metres. */
  squadSpread: number;
  /** How far the last throw landed from its cursor, metres; -1 before the first. */
  landingError: number;
  /** "idle", "chase", "return", "bite", "shake" or "down". */
  predator: string;
  predatorHealth: number;
  /** The interaction the player can do right now, as a HUD prompt; "" for none. */
  prompt: string;
  /** A short message the HUD shows for a moment, such as "The sun is setting". */
  message: string;
  /** Seconds since the day began. */
  dayTime: number;
};
