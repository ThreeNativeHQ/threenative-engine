export type GamePhase = "playing" | "won" | "lost";

export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  phase: GamePhase;
  health: number;
  lives: number;
  shards: number;
  shardsTotal: number;
  /** "ground", "air", "launch" or "dead". */
  motion: string;
  /** The planetoid under the feet, "" in the air. */
  ground: string;
  /** The strongest gravity field at the hero, "" when adrift. */
  gravity: string;
  /** The last planetoid stood on: where a fall-out respawns. */
  checkpoint: string;
  /** The clip the hero's rig plays now. */
  clip: string;
  /** Walk ratio 0..1 and ground speed, m/s. */
  walkRatio: number;
  speed: number;
  /** Radians walked round the current planetoid since the last landing or station. */
  orbit: number;
  /** Alignment of the camera's up direction with the hero's local up, from -1 to 1. */
  cameraUpDot: number;
  /** World Z of the hero's feet and facing, used to check movement from spawn. */
  positionZ: number;
  facingZ: number;
  jumps: number;
  /** 0, 1 or 2: the step of the three-jump chain the last jump was. */
  jumpKind: number;
  /** Highest point above the planetoid jumped from, metres. */
  peak: number;
  /** Soles above the ground planetoid's surface, metres: 0 while running round it. */
  altitude: number;
  spins: number;
  airSpins: number;
  spinRefused: number;
  /** 1 while the spin hit window is open. */
  spinning: number;
  knockouts: number;
  hurts: number;
  invulnerable: number;
  /** Seconds outside every field. */
  adrift: number;
  fallOuts: number;
  /** The nearest pad's state: "ready", "pull", "windUp", "flight" or "cooldown". */
  pad: string;
  launches: number;
  beaconRefusals: number;
  /** The interaction the player can do right now, as a HUD prompt; "" for none. */
  prompt: string;
  /** A short message the HUD shows for a moment. */
  message: string;
  /** Seconds since the run began. */
  time: number;
  /** 1 once shaders settled and the crawlers move: scenarios wait for it. */
  live: number;
};
