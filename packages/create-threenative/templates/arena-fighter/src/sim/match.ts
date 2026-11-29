import { type AttackDef, hitstunFrames, stanceOf } from "./attacks.js";
import {
  BLOCK_PUSH_PER_STUN,
  CROUCH_HEIGHT,
  DOWN_HEIGHT,
  HEAVY_CEILING,
  HURT_RADIUS,
  JUGGLE_SHARE,
  LAUNCH_SPEED,
  LIGHT_CEILING,
  MEDIUM_CEILING,
  RECOIL_FRAMES,
  ROUND_END_FRAMES,
  ROUND_INTRO_FRAMES,
  ROUND_SECONDS,
  STAND_HEIGHT,
  WINS_TO_TAKE_MATCH,
  blockstunFrames,
  hitlagFrames,
} from "./constants.js";
import { type IWorld, createFighter, setMode, stepFighter } from "./fighter.js";
import {
  type FighterId,
  type IAttackRun,
  type IFighter,
  type Pad,
  type Reaction,
  type SimEvent,
  neutralPad,
} from "./types.js";

export type RoundPhase = "intro" | "fight" | "ko" | "timeup" | "over";

/** The latest hit, kept so the HUD and the playtests can read what the rules did. */
export interface ILastHit {
  victim: FighterId | "";
  attack: string;
  damage: number;
  hitlag: number;
  hitstun: number;
  reaction: Reaction;
}

export interface IStats {
  hits: number;
  blocks: number;
  whiffs: number;
  sidesteps: number;
  clashesWon: number;
  clashesLost: number;
  launches: number;
  juggles: number;
  buffered: number;
}

const newStats = (): IStats => ({
  blocks: 0,
  buffered: 0,
  clashesLost: 0,
  clashesWon: 0,
  hits: 0,
  juggles: 0,
  launches: 0,
  sidesteps: 0,
  whiffs: 0,
});

const COUNTED: Readonly<Record<string, keyof IStats>> = {
  buffered: "buffered",
  sidestep: "sidesteps",
  whiff: "whiffs",
};

const OTHER: Readonly<Record<FighterId, FighterId>> = { cpu: "p1", p1: "cpu" };
/** Where each round starts: 2.4 m apart on the x axis. Tuned for this kit. */
export const SPAWN: Readonly<Record<FighterId, { x: number; z: number }>> = {
  cpu: { x: 1.2, z: 0 },
  p1: { x: -1.2, z: 0 },
};

/** How tall a fighter's hurt volume is in its current pose. */
function hurtHeight(f: IFighter): number {
  if ((f.mode === "down" || f.mode === "ko") && f.y === 0) return DOWN_HEIGHT;
  if (f.mode === "crouch" || (f.mode === "blockstun" && f.prev.crouch)) return CROUCH_HEIGHT;
  return STAND_HEIGHT;
}

/** True when the victim stands in the attack's lane and its height band. */
function inLane(attacker: IFighter, victim: IFighter, def: AttackDef, heading: number): boolean {
  const dx = victim.x - attacker.x;
  const dz = victim.z - attacker.z;
  const forward = dx * Math.cos(heading) + dz * Math.sin(heading);
  const lateral = -dx * Math.sin(heading) + dz * Math.cos(heading);
  if (forward < def.reach0 - HURT_RADIUS || forward > def.reach1 + HURT_RADIUS) return false;
  if (Math.abs(lateral) > def.halfWidth + HURT_RADIUS) return false;
  const y0 = attacker.y + def.y0;
  const y1 = attacker.y + def.y1;
  return y0 < victim.y + hurtHeight(victim) && y1 > victim.y;
}

/** The swing this fighter can land this frame, if any. */
function liveAttack(f: IFighter): IAttackRun | undefined {
  const run = f.attack;
  return f.mode === "attack" && run !== undefined && run.live && !run.spent ? run : undefined;
}

/**
 * Card `guard-parry-or-break`: a guard covers only the front half (impact angle past a quarter turn,
 * angle.h:7). A standing guard (hold back) stops high and mid; a crouch stops low, and a high
 * passes over it on its own height.
 */
function guards(victim: IFighter, attacker: IFighter, def: AttackDef): boolean {
  const toAttacker = Math.atan2(attacker.z - victim.z, attacker.x - victim.x);
  const front = Math.cos(toAttacker - victim.heading) > 0;
  if (!front) return false;
  const crouched = victim.mode === "crouch" || (victim.mode === "blockstun" && victim.prev.crouch);
  const standing = victim.mode === "guard" || (victim.mode === "blockstun" && !victim.prev.crouch);
  if (def.height === "low") return crouched;
  return standing;
}

function reactionFor(stun: number): Reaction {
  if (stun <= LIGHT_CEILING) return "light";
  if (stun <= MEDIUM_CEILING) return "medium";
  if (stun <= HEAVY_CEILING) return "heavy";
  return "airborne";
}

/**
 * Two fighters, one round at a time, 60 Hz frames. `step` takes one pad per fighter and runs the
 * round flow, movement, clashes, guards, hits, the clock and the best-of-three count.
 */
export class Match {
  readonly fighters: Record<FighterId, IFighter> = {
    cpu: createFighter("cpu", SPAWN.cpu.x, SPAWN.cpu.z),
    p1: createFighter("p1", SPAWN.p1.x, SPAWN.p1.z),
  };
  readonly stats: Record<FighterId, IStats> = { cpu: newStats(), p1: newStats() };
  readonly last: ILastHit = {
    attack: "",
    damage: 0,
    hitlag: 0,
    hitstun: 0,
    reaction: "",
    victim: "",
  };
  readonly events: SimEvent[] = [];
  round = 1;
  phase: RoundPhase = "intro";
  /** Frames left in the intro or the end-of-round delay. */
  phaseTimer = ROUND_INTRO_FRAMES;
  /** Round clock, frames left. */
  clock = ROUND_SECONDS * 60;
  /** Who took the round just decided: a fighter, or "" for a drawn timeout. */
  roundWinner: FighterId | "" = "";
  winner: FighterId | undefined;
  readonly #world: IWorld = { emit: (event) => this.#emit(event) };

  #emit(event: SimEvent): void {
    this.events.push(event);
    const key = COUNTED[event.name];
    if (key !== undefined) this.stats[event.entity as FighterId][key] += 1;
  }

  step(pads: Record<FighterId, Pad>): void {
    this.events.length = 0;
    const fighting = this.phase === "fight";
    const { p1, cpu } = this.fighters;
    stepFighter(p1, cpu, fighting ? pads.p1 : neutralPad(), this.#world);
    stepFighter(cpu, p1, fighting ? pads.cpu : neutralPad(), this.#world);
    this.#pushApart(p1, cpu);
    if (fighting) {
      this.#resolve();
      this.clock -= 1;
      this.#checkRoundEnd();
      return;
    }
    if (this.phase === "over") return;
    this.phaseTimer -= 1;
    if (this.phaseTimer > 0) return;
    if (this.phase === "intro") {
      this.phase = "fight";
      this.#emit({ entity: "stage", name: "fight", round: this.round });
    } else this.#nextRound();
  }

  #pushApart(a: IFighter, b: IFighter): void {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const distance = Math.hypot(dx, dz);
    const gap = 2 * HURT_RADIUS - distance;
    if (gap <= 0 || distance === 0) return;
    const nx = dx / distance;
    const nz = dz / distance;
    a.x -= (nx * gap) / 2;
    a.z -= (nz * gap) / 2;
    b.x += (nx * gap) / 2;
    b.z += (nz * gap) / 2;
  }

  #resolve(): void {
    const { p1, cpu } = this.fighters;
    const p1Run = liveAttack(p1);
    const cpuRun = liveAttack(cpu);
    const p1Lands = p1Run !== undefined && inLane(p1, cpu, p1Run.def, p1Run.heading);
    const cpuLands = cpuRun !== undefined && inLane(cpu, p1, cpuRun.def, cpuRun.heading);
    if (p1Lands && cpuLands) {
      this.#clash(p1, p1Run, cpu, cpuRun);
      return;
    }
    if (p1Lands) this.#contact(p1, p1Run, cpu);
    if (cpuLands) this.#contact(cpu, cpuRun, p1);
  }

  /**
   * Card `stance-triangle`: two swings that meet clear each other. A fighter whose stance plus one,
   * modulo three, equals the opponent's holds its ground; the other recoils. The same stance makes
   * both recoil (combat_hit.c:320). The card's blade lock on equal stances is not built.
   */
  #clash(a: IFighter, aRun: IAttackRun, b: IFighter, bRun: IAttackRun): void {
    const sa = stanceOf(aRun.def.height);
    const sb = stanceOf(bRun.def.height);
    aRun.spent = true;
    bRun.spent = true;
    const aHolds = (sa + 1) % 3 === sb;
    const bHolds = (sb + 1) % 3 === sa;
    for (const [f, holds] of [
      [a, aHolds],
      [b, bHolds],
    ] as const) {
      if (holds) {
        this.stats[f.id].clashesWon += 1;
        continue;
      }
      this.stats[f.id].clashesLost += 1;
      f.attack = undefined;
      f.stun = RECOIL_FRAMES;
      setMode(f, "recoil");
    }
    this.#emit({
      entity: "stage",
      name: "clash",
      p1: a.attack?.def.id ?? "recoil",
      cpu: b.attack?.def.id ?? "recoil",
    });
  }

  #contact(attacker: IFighter, run: IAttackRun, victim: IFighter): void {
    const { def } = run;
    run.spent = true;
    if (victim.mode === "ko") return;
    const lag = hitlagFrames(def.damage);
    attacker.hitlag = lag;
    victim.hitlag = lag;
    if (guards(victim, attacker, def)) {
      const stun = blockstunFrames(def.damage);
      victim.stun = stun;
      const away = Math.atan2(victim.z - attacker.z, victim.x - attacker.x);
      victim.vx = Math.cos(away) * stun * BLOCK_PUSH_PER_STUN;
      victim.vz = Math.sin(away) * stun * BLOCK_PUSH_PER_STUN;
      setMode(victim, "blockstun");
      this.stats[victim.id].blocks += 1;
      this.#emit({ attack: def.id, entity: victim.id, from: attacker.id, name: "block" });
      return;
    }
    this.#hit(attacker, victim, def, lag);
  }

  #hit(attacker: IFighter, victim: IFighter, def: AttackDef, lag: number): void {
    victim.life = Math.max(0, victim.life - def.damage);
    victim.attack = undefined;
    victim.buffered = undefined;
    victim.combo += 1;
    const stun = hitstunFrames(def.knockback);
    const airborne = victim.mode === "air" || victim.y > 0;
    let reaction: Reaction = reactionFor(stun);
    if (victim.mode === "down") {
      // A low that reaches a fighter on the floor hurts it; it stays down on its own count.
      reaction = "light";
    } else if (airborne) {
      // A hit in the air is promoted to the airborne reaction (ftcommondamage.c:473): a juggle.
      reaction = "airborne";
      victim.launch *= JUGGLE_SHARE;
      victim.vy = victim.launch;
      victim.vx = victim.vz = 0;
      setMode(victim, "air");
      this.stats[attacker.id].juggles += 1;
      this.#emit({ combo: victim.combo, entity: victim.id, name: "juggle" });
    } else if (reaction === "airborne") {
      victim.launch = LAUNCH_SPEED;
      victim.vy = LAUNCH_SPEED;
      victim.y = 0.001;
      victim.vx = victim.vz = 0;
      setMode(victim, "air");
      this.stats[attacker.id].launches += 1;
      this.#emit({ entity: victim.id, name: "launch" });
    } else {
      victim.stun = stun;
      setMode(victim, "hitstun");
    }
    victim.reaction = reaction;
    if (victim.life <= 0) {
      victim.stun = 0;
      setMode(victim, "ko");
    }
    Object.assign(this.last, {
      attack: def.id,
      damage: def.damage,
      hitlag: lag,
      hitstun: stun,
      reaction,
      victim: victim.id,
    });
    this.stats[attacker.id].hits += 1;
    this.#emit({ attack: def.id, entity: attacker.id, name: "hit", victim: victim.id });
  }

  #checkRoundEnd(): void {
    const { p1, cpu } = this.fighters;
    const p1Out = p1.life <= 0;
    const cpuOut = cpu.life <= 0;
    if (p1Out || cpuOut) {
      // Player one updates first, so a kill on the same frame records player two (fighter.c:1292).
      this.#decide(p1Out ? "cpu" : "p1", "ko");
      return;
    }
    if (this.clock > 0) return;
    this.#decide(p1.life > cpu.life ? "p1" : cpu.life > p1.life ? "cpu" : "", "timeup");
  }

  #decide(winner: FighterId | "", how: "ko" | "timeup"): void {
    this.roundWinner = winner;
    // Each decided round adds a win to the side opposite the loser (story_state.c:323).
    if (winner !== "") this.fighters[winner].wins += 1;
    this.phase = how;
    this.phaseTimer = ROUND_END_FRAMES;
    this.#emit({
      entity: winner === "" ? "stage" : winner,
      name: "round-won",
      how,
      round: this.round,
    });
  }

  #nextRound(): void {
    const { p1, cpu } = this.fighters;
    if (p1.wins >= WINS_TO_TAKE_MATCH || cpu.wins >= WINS_TO_TAKE_MATCH) {
      this.phase = "over";
      this.winner = p1.wins >= WINS_TO_TAKE_MATCH ? "p1" : "cpu";
      this.#emit({ entity: this.winner, name: "match-won" });
      return;
    }
    this.round += 1;
    this.#resetFighters();
    this.phase = "intro";
    this.phaseTimer = ROUND_INTRO_FRAMES;
    this.clock = ROUND_SECONDS * 60;
    this.roundWinner = "";
  }

  #resetFighters(): void {
    for (const id of ["p1", "cpu"] as const) {
      const f = this.fighters[id];
      Object.assign(f, createFighter(id, SPAWN[id].x, SPAWN[id].z), { wins: f.wins });
    }
  }

  /** Station helper: puts a fighter on the floor at rest, facing the other. */
  place(id: FighterId, x: number, z: number): void {
    const f = this.fighters[id];
    Object.assign(f, createFighter(id, x, z), { life: f.life, wins: f.wins });
    const other = this.fighters[OTHER[id]];
    f.heading = Math.atan2(other.z - z, other.x - x);
  }

  /** Station helper: skips the intro so a scenario fights at once. */
  startFight(): void {
    this.phase = "fight";
    this.phaseTimer = 0;
  }

  get time(): number {
    return Math.max(0, Math.ceil(this.clock / 60));
  }
}
