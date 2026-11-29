export type GamePhase = "playing" | "won";

export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  phase: GamePhase;
  /** 1 while that portal is placed. */
  portal1: number;
  portal2: number;
  /** The marked panel each portal sits on, "" when unplaced. */
  portal1Panel: string;
  portal2Panel: string;
  /** Shots that placed a portal, and shots an unmarked surface (or the other portal) refused. */
  placedShots: number;
  refusedShots: number;
  /** Passes through the pair, by the player and by the cube. */
  passes: number;
  cubePasses: number;
  /** Speed in m/s going into and coming out of the latest pass. */
  lastEntrySpeed: number;
  lastExitSpeed: number;
  /** Vertical speed coming out of the latest pass, m/s. */
  lastExitVy: number;
  carrying: number;
  /** Reaches for the cube that found it out of reach. */
  refusedPickups: number;
  /** 1 while the cube or the player holds the button down. */
  buttonPressed: number;
  /** The exit door, 0 shut to 1 open. */
  doorOpen: number;
  /** Falls that reset the player to the start, and the cube to its spot. */
  resets: number;
  cubeResets: number;
  /** The interaction the player can do right now, as a HUD prompt; "" for none. */
  prompt: string;
  /** A short message the HUD shows for a moment. */
  message: string;
  playerX: number;
  playerY: number;
  playerZ: number;
  /** Seconds since the chamber began. */
  time: number;
};
