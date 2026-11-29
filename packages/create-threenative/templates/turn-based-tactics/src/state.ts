export type GamePhase = "playing" | "won" | "lost";
export type Team = "squad" | "hostile";

/** One squad unit as the HUD draws it. */
export type UnitCard = {
  readonly id: string;
  readonly name: string;
  readonly tu: number;
  readonly hp: number;
  readonly stance: "stand" | "crouch";
  /** 1 while overwatch holds a reaction shot in reserve. */
  readonly overwatch: number;
  readonly alive: number;
  readonly selected: number;
};

export type GameState = {
  /** Set from the UI's pause and resume intents, and read back by the menu. */
  paused: boolean;
  /** True once the UI layer has rendered and published its interactive rectangles. */
  uiReady: boolean;
  /** The mission: playing until one team is gone, then won or lost. */
  phase: GamePhase;
  /** Whose turn it is. */
  turn: Team;
  round: number;
  squad: UnitCard[];
  /** The unit you control: its time units, health, stance and overwatch. */
  selected: string;
  tu: number;
  /** Time units left once the overwatch reserve is set aside. */
  usable: number;
  hp: number;
  stance: "stand" | "crouch";
  overwatch: number;
  clip: string;
  /** The cell the cursor marks, and what a move there would cost (-1: nowhere to go). */
  cursorCol: number;
  cursorRow: number;
  pathCost: number;
  /** 1 when the move fits in the unit's usable time units. */
  pathAffordable: number;
  /** The enemy the selected unit would shoot: its exposure (0 to 1) and the hit chance of a snap shot. */
  aimTarget: string;
  aimExposure: number;
  aimHitChance: number;
  /** Enemies the squad sees right now. */
  hostilesVisible: number;
  shots: number;
  reactionShots: number;
  hits: number;
  kills: number;
  /** Enemy units that took an action on the last enemy turn, and the time units they spent. */
  hostileActions: number;
  hostileTuSpent: number;
  /** Seconds before the mission ends once one team is gone. */
  endIn: number;
  prompt: string;
  message: string;
};
