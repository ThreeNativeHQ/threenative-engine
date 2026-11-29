export type GamePhase = "playing" | "won";

/** The player's body off the ground: rising, falling, or gliding on the ability. */
export type AirState = "ground" | "jump" | "fall" | "glide";

export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  /** "won" once both pickups are held and the run is saved at the far save point. */
  phase: GamePhase;
  health: number;
  maxHealth: number;
  /** Health upgrades held. Each one adds a level of health. */
  upgrades: number;
  /** 1 once the glide ability is held. */
  glide: number;
  /** 1 once the gate under the gallery is open. */
  gateOpen: number;
  air: AirState;
  /** 1 while the player is dead and the save point has not taken it back yet. */
  dead: number;
  deaths: number;
  /** The save point the run returns to on death, by id. */
  savePoint: string;
  saves: number;
  /** Sentry strikes that hit the player, and sentries put down. */
  hitsTaken: number;
  sentryDown: number;
  /** The interaction the player can do right now, as a HUD prompt; "" for none. */
  prompt: string;
  /** A short message the HUD shows for a moment, such as "Ability: glide". */
  message: string;
  /** The floor the player is over: hub, hall, north, gallery, shortcut, east, or pit. */
  zone: string;
  playerX: number;
  playerY: number;
  playerZ: number;
  /** Seconds since the run began. */
  runTime: number;
};
