/** Who holds the floor: the player to act, the player mid-action, the monsters, or the stairs. */
export type TurnGate = "player" | "acting" | "monsters" | "descending" | "dead";

export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  gate: TurnGate;
  /** Whole turns that have finished: the player acted and every monster answered. */
  turn: number;
  floor: number;
  /** The deepest floor reached on any run. */
  bestFloor: number;
  /** Runs begun before this one: a death starts the next. */
  runs: number;
  /** Floors left behind by the stairs on this run. */
  descents: number;
  /** A number that names this floor's layout. */
  layout: number;
  hall: number;
  rooms: number;
  hp: number;
  maxHp: number;
  attack: number;
  /** HP regeneration accumulator, in 1/256 HP. */
  regen: number;
  herbs: number;
  blades: number;
  charms: number;
  /** Items carried: herbs, blades and charms together. */
  carried: number;
  itemsOnFloor: number;
  monsters: number;
  /** Monsters that are chasing right now. */
  awake: number;
  /** Cumulative monster steps and strikes on this run. */
  monsterSteps: number;
  monsterStrikes: number;
  /** Path distance to the nearest monster, or -1 for none. */
  nearest: number;
  nearestHp: number;
  kills: number;
  /** Steps that landed, and pushes into a wall that did not. */
  steps: number;
  bumps: number;
  /** Player turns until the next monster spawns, and how far from the player the last one landed. */
  spawnTimer: number;
  lastSpawnDistance: number;
  tileX: number;
  tileY: number;
  dead: number;
  message: string;
  runTime: number;
};
