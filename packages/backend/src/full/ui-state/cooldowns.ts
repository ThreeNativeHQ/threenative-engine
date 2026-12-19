// Headless cooldown clock (PRD-087): remaining ability and global cooldown on
// the server clock estimate (PRD-081). Plain TypeScript, no React.

import { CastOutcome, type CastResultEvent } from "../api/combat.js";
import type { ServerClock } from "../world/clock.js";

export interface AbilityTiming {
  id: string;
  cooldownMs: number;
  globalCooldownMs: number;
}

/** The server clock estimate `CooldownState` reads; `ServerClock` matches it. */
export interface CooldownClock {
  timeOf(tick: number): number;
}

/**
 * Cooldowns start at the server `CastResult` tick (the server spends cost and
 * starts them on completion) and end on the server clock estimate.
 *
 * @situation show ability cooldowns that the full host reports
 * @requires npm i @threenative/backend
 * @example const cooldowns = new CooldownState(session.world.clock, abilities);
 */
export class CooldownState {
  private readonly clock: CooldownClock;
  private readonly now: () => number;
  private readonly abilities = new Map<string, AbilityTiming>();
  private readonly cooldowns = new Map<string, { start: number; end: number }>();
  private global = { start: 0, end: 0 };

  constructor(
    clock: CooldownClock,
    abilities: readonly AbilityTiming[],
    now: () => number = () => Date.now(),
  ) {
    this.clock = clock;
    this.now = now;
    for (const ability of abilities) this.abilities.set(ability.id, ability);
  }

  /** Starts the ability and global cooldown when the cast completed. */
  onCastResult(event: CastResultEvent): void {
    if (event.outcome !== CastOutcome.COMPLETED) return;
    const timing = this.abilities.get(event.ability);
    if (timing === undefined) return;
    const start = this.clock.timeOf(event.tick);
    if (timing.cooldownMs > 0) {
      this.cooldowns.set(event.ability, {
        start,
        end: start + timing.cooldownMs,
      });
    }
    if (timing.globalCooldownMs > 0) {
      const end = start + timing.globalCooldownMs;
      if (end > this.global.end) {
        this.global = { start, end };
      }
    }
  }

  /** Remaining ms of one ability's cooldown (0 when ready). */
  remainingMs(abilityId: string, nowMs: number = this.now()): number {
    const cooldown = this.cooldowns.get(abilityId);
    if (cooldown === undefined) return 0;
    return Math.max(0, cooldown.end - nowMs);
  }

  /** Remaining ms of the global cooldown (0 when ready). */
  globalRemainingMs(nowMs: number = this.now()): number {
    return Math.max(0, this.global.end - nowMs);
  }

  /** 0..1 remaining fraction of an ability's cooldown, for the slot sweep. */
  cooldownFraction(abilityId: string, nowMs: number = this.now()): number {
    const cooldown = this.cooldowns.get(abilityId);
    if (cooldown === undefined) return 0;
    const duration = cooldown.end - cooldown.start;
    if (duration <= 0) return 0;
    return Math.min(1, Math.max(0, (cooldown.end - nowMs) / duration));
  }

  /** 0..1 remaining fraction of the global cooldown. */
  globalFraction(nowMs: number = this.now()): number {
    const duration = this.global.end - this.global.start;
    if (duration <= 0) return 0;
    return Math.min(1, Math.max(0, (this.global.end - nowMs) / duration));
  }
}

/** Convenience for `ServerClock` users. */
export function cooldownState(
  clock: ServerClock,
  abilities: readonly AbilityTiming[],
  now?: () => number,
): CooldownState {
  return new CooldownState(clock, abilities, now);
}
