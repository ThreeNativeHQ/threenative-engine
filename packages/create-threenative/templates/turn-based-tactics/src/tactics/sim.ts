// The turn rules, with no rendering in them: time units, stance, facing, reaction fire, the team
// turn and the end of the mission. The scene feeds it commands and plays back the events it
// returns, so every rule can be run (and a playtest can drive it) without a frame.
// Reference: `time-unit-budget`, `step-costs`, `reaction-fire`, `team-turns`, `mission-end`.
import { walkable } from "../level.js";
import {
  type IBullet,
  type ITarget,
  type Random,
  aimPoint,
  hitChance,
  rollDamage,
  traceBullet,
} from "./combat.js";
import {
  CROUCH_STEP_FACTOR,
  END_DELAY,
  END_DELAY_HOSTILE_TURN,
  type IFireMode,
  MAX_HP,
  MAX_REACTION_TARGETS,
  MIN_REACT_VISIBILITY,
  SNAP,
  STANCE_COST,
  STEP_DIAGONAL,
  STEP_STRAIGHT,
  TURN_COST,
  timeUnitPool,
} from "./rules.js";
import { DIRS, type Stance, type Team, canSee } from "./vision.js";

/** One unit's rule state. The scene owns the figure; the rules own these numbers. */
export interface IUnit extends ITarget {
  col: number;
  row: number;
  dir: number;
  hp: number;
  tu: number;
  stance: Stance;
  /** Overwatch: a snap shot at any enemy that spends time units in view. */
  reaction: boolean;
  alive: boolean;
  /** Speed skill, 0 to 100: `timeUnitPool` adds up to 20 time units. */
  readonly speed: number;
  /** Enemies this unit may react to this turn, with the time units each must drop to. */
  targets: { id: string; trigger: number }[];
}

export type SimEvent =
  | { readonly kind: "step"; readonly unit: IUnit; readonly col: number; readonly row: number }
  | { readonly kind: "turn"; readonly unit: IUnit }
  | { readonly kind: "stance"; readonly unit: IUnit }
  | {
      readonly kind: "shot";
      readonly shooter: IUnit;
      readonly target: IUnit;
      readonly reaction: boolean;
      readonly bullets: readonly (IBullet & { readonly damage: number })[];
    }
  | { readonly kind: "death"; readonly unit: IUnit }
  | { readonly kind: "turnStart"; readonly team: Team; readonly round: number }
  | { readonly kind: "end"; readonly winner: Team | "none" };

export type Refusal = "not-your-turn" | "no-time-units" | "blocked" | "no-sight" | "dead";

export function createUnit(
  id: string,
  team: Team,
  col: number,
  row: number,
  dir: number,
  speed = 0,
): IUnit {
  return {
    alive: true,
    col,
    dir,
    hp: MAX_HP,
    id,
    reaction: false,
    row,
    speed,
    stance: "stand",
    targets: [],
    team,
    tu: timeUnitPool(speed),
  };
}

export class Sim {
  readonly units: IUnit[];
  /** The team that may act. */
  phase: Team = "squad";
  round = 1;
  /** Set once fewer than two teams have a living unit. */
  winner: Team | "none" | undefined;
  /** Seconds left before the mission ends after `winner` is set. */
  endTimer = 0;
  /** Everything that happened since the scene last drained it. */
  readonly events: SimEvent[] = [];
  /** Counters the HUD and the playtests read. */
  readonly stats = { reactionShots: 0, shots: 0 };

  constructor(
    units: readonly IUnit[],
    private readonly random: Random,
  ) {
    this.units = [...units];
  }

  unit(id: string): IUnit {
    const found = this.units.find((unit) => unit.id === id);
    if (found === undefined) throw new Error(`No unit '${id}'.`);
    return found;
  }

  living(team: Team): IUnit[] {
    return this.units.filter((unit) => unit.team === team && unit.alive);
  }

  occupied(col: number, row: number, except?: IUnit): boolean {
    return this.units.some(
      (unit) => unit.alive && unit !== except && unit.col === col && unit.row === row,
    );
  }

  /** Time units a unit may spend on its own turn: the pool minus the units reserved for overwatch. */
  usable(unit: IUnit): number {
    return unit.tu - (unit.reaction ? SNAP.tu : 0);
  }

  /** Cost of one step: 2 straight, 3 diagonal, 1.5 times that crouched and rounded down, plus a turn. */
  stepCost(unit: IUnit, dir: number): number {
    const [dc, dr] = DIRS[dir] ?? [0, 0];
    const base = dc !== 0 && dr !== 0 ? STEP_DIAGONAL : STEP_STRAIGHT;
    const move = unit.stance === "crouch" ? Math.floor(base * CROUCH_STEP_FACTOR) : base;
    return move + (dir === unit.dir ? 0 : TURN_COST);
  }

  /** Why a step in this direction cannot happen, or undefined. Corners are not cut. */
  stepBlocked(unit: IUnit, dir: number): Refusal | undefined {
    const [dc, dr] = DIRS[dir] ?? [0, 0];
    const col = unit.col + dc;
    const row = unit.row + dr;
    if (!walkable(col, row) || this.occupied(col, row, unit)) return "blocked";
    if (
      dc !== 0 &&
      dr !== 0 &&
      (!walkable(unit.col + dc, unit.row) || !walkable(unit.col, unit.row + dr))
    )
      return "blocked";
    return undefined;
  }

  #turnOf(unit: IUnit): Refusal | undefined {
    if (!unit.alive) return "dead";
    return unit.team === this.phase && this.winner === undefined ? undefined : "not-your-turn";
  }

  /** Walk one cell. It pays the step, faces the unit that way, then gives watchers their reaction. */
  step(unit: IUnit, dir: number): Refusal | undefined {
    const refusal = this.#turnOf(unit) ?? this.stepBlocked(unit, dir);
    if (refusal !== undefined) return refusal;
    const cost = this.stepCost(unit, dir);
    if (cost > this.usable(unit)) return "no-time-units";
    const [dc, dr] = DIRS[dir] ?? [0, 0];
    unit.tu -= cost;
    unit.dir = dir;
    unit.col += dc;
    unit.row += dr;
    this.events.push({ col: unit.col, kind: "step", row: unit.row, unit });
    this.#react(unit);
    return undefined;
  }

  /** Face a direction. One time unit however far the turn. */
  turn(unit: IUnit, dir: number): Refusal | undefined {
    const refusal = this.#turnOf(unit);
    if (refusal !== undefined) return refusal;
    if (dir === unit.dir) return undefined;
    if (TURN_COST > this.usable(unit)) return "no-time-units";
    unit.tu -= TURN_COST;
    unit.dir = dir;
    this.events.push({ kind: "turn", unit });
    this.#react(unit);
    return undefined;
  }

  setStance(unit: IUnit, stance: Stance): Refusal | undefined {
    const refusal = this.#turnOf(unit);
    if (refusal !== undefined) return refusal;
    if (unit.stance === stance) return undefined;
    if (STANCE_COST > this.usable(unit)) return "no-time-units";
    unit.tu -= STANCE_COST;
    unit.stance = stance;
    this.events.push({ kind: "stance", unit });
    this.#react(unit);
    return undefined;
  }

  /** Overwatch on needs enough time units for one snap shot, and keeps them aside. */
  setReaction(unit: IUnit, on: boolean): Refusal | undefined {
    const refusal = this.#turnOf(unit);
    if (refusal !== undefined) return refusal;
    if (on && unit.tu < SNAP.tu) return "no-time-units";
    unit.reaction = on;
    return undefined;
  }

  /** Fire at a visible enemy. Overwatch shots that would beat this one happen first. */
  fire(unit: IUnit, target: IUnit, mode: IFireMode): Refusal | undefined {
    const refusal = this.#turnOf(unit);
    if (refusal !== undefined) return refusal;
    if (!target.alive || target.team === unit.team) return "blocked";
    if (mode.tu > this.usable(unit)) return "no-time-units";
    if (canSee(unit, target) < MIN_REACT_VISIBILITY) return "no-sight";
    this.#reactBeforeShot(unit, mode.tu);
    if (!unit.alive) return "dead";
    unit.tu -= mode.tu;
    this.#shoot(unit, target, mode, false);
    return undefined;
  }

  /** The fraction of ten mock bullets that would hit, for the preview and the enemy AI. */
  hitChance(shooter: ITarget, target: ITarget): number {
    return hitChance(this.units, shooter, target);
  }

  /** End the turn: drop every reaction target list, hand over, and refill the next team's pool. */
  endTurn(): void {
    if (this.winner !== undefined) return;
    for (const unit of this.units) unit.targets = [];
    const next: Team = this.phase === "squad" ? "hostile" : "squad";
    if (this.phase === "hostile") this.round += 1;
    this.phase = next;
    for (const unit of this.living(next)) unit.tu = timeUnitPool(unit.speed);
    this.events.push({ kind: "turnStart", round: this.round, team: next });
  }

  /** Run down the mission-end delay; true on the tick the mission is over. */
  tick(dt: number): boolean {
    if (this.winner === undefined || this.endTimer <= 0) return false;
    this.endTimer = Math.max(0, this.endTimer - dt);
    return this.endTimer === 0;
  }

  /** True once a winner is set and the end delay has run out. */
  get over(): boolean {
    return this.winner !== undefined && this.endTimer === 0;
  }

  #shoot(unit: IUnit, target: IUnit, mode: IFireMode, reaction: boolean): void {
    this.stats.shots += 1;
    if (reaction) this.stats.reactionShots += 1;
    const bullets: (IBullet & { damage: number })[] = [];
    for (let shot = 0; shot < mode.shots; shot += 1) {
      const bullet = traceBullet(this.units, unit, aimPoint(unit, target), this.random);
      const damage = bullet.hit === undefined ? 0 : rollDamage(this.random);
      bullets.push({ ...bullet, damage });
      const struck = this.units.find((candidate) => candidate.id === bullet.hit?.id);
      if (struck !== undefined) this.#hurt(struck, damage);
    }
    this.events.push({ bullets, kind: "shot", reaction, shooter: unit, target });
    this.#checkEnd();
  }

  #hurt(unit: IUnit, damage: number): void {
    unit.hp = Math.max(0, unit.hp - damage);
    if (unit.hp > 0) return;
    unit.alive = false;
    unit.reaction = false;
    unit.targets = [];
    this.events.push({ kind: "death", unit });
  }

  /** A mission ends when fewer than two teams still have a unit standing. */
  #checkEnd(): void {
    if (this.winner !== undefined) return;
    const teams = new Set(this.units.filter((unit) => unit.alive).map((unit) => unit.team));
    if (teams.size >= 2) return;
    this.winner = teams.size === 1 ? ([...teams][0] as Team) : "none";
    this.endTimer = this.phase === "hostile" ? END_DELAY_HOSTILE_TURN : END_DELAY;
    this.events.push({ kind: "end", winner: this.winner });
  }

  #watchers(mover: IUnit): IUnit[] {
    return this.units.filter((unit) => unit.alive && unit.team !== mover.team && unit.reaction);
  }

  /**
   * After a unit spends time units in view of an overwatcher: the overwatcher notes it with a
   * trigger of (the mover's units now - the cost of its own shot), and fires each time the mover's
   * pool drops to the trigger, the trigger then dropping by the cost again.
   */
  #react(mover: IUnit): void {
    for (const watcher of this.#watchers(mover)) {
      if (canSee(watcher, mover) < MIN_REACT_VISIBILITY) continue;
      let entry = watcher.targets.find((target) => target.id === mover.id);
      if (entry === undefined) {
        if (watcher.targets.length >= MAX_REACTION_TARGETS) continue;
        entry = { id: mover.id, trigger: mover.tu - SNAP.tu };
        watcher.targets.push(entry);
        continue;
      }
      this.#reactWhileDue(watcher, mover, entry, mover.tu);
    }
  }

  /** The mover is about to fire a shot of `cost`: watchers whose trigger it would pass shoot first. */
  #reactBeforeShot(mover: IUnit, cost: number): void {
    for (const watcher of this.#watchers(mover)) {
      const entry = watcher.targets.find((target) => target.id === mover.id);
      if (entry === undefined || canSee(watcher, mover) < MIN_REACT_VISIBILITY) continue;
      this.#reactWhileDue(watcher, mover, entry, mover.tu - cost);
    }
  }

  #reactWhileDue(watcher: IUnit, mover: IUnit, entry: { trigger: number }, units: number): void {
    // A reaction shot checks the whole remaining pool: the units it reserved are available to it.
    while (mover.alive && watcher.alive && units <= entry.trigger && watcher.tu >= SNAP.tu) {
      watcher.tu -= SNAP.tu;
      entry.trigger -= SNAP.tu;
      this.#shoot(watcher, mover, SNAP, true);
    }
  }
}
