// PRD-087 AC-6: the SDK cooldown clock ends within one tick of the server
// cooldown, and the reconnect state goes reconnecting 1/5 ... failed in order.

import { describe, expect, it } from "vitest";
import { CastOutcome } from "../../../src/full/api/combat.js";
import { CooldownState } from "../../../src/full/ui-state/cooldowns.js";
import {
  RECONNECT_MAX_ATTEMPTS,
  type ReconnectEvent,
  type ReconnectEvents,
  type ReconnectSource,
  ReconnectState,
} from "../../../src/full/ui-state/reconnect.js";
import { TICK_MS } from "../../../src/full/world/clock.js";

class FakeSession implements ReconnectSource {
  private readonly listeners = new Map<ReconnectEvent, Set<(detail: unknown) => void>>();

  on<E extends ReconnectEvent>(
    event: E,
    listener: (detail: ReconnectEvents[E]) => void,
  ): () => void {
    const listeners = this.listeners.get(event) ?? new Set<(detail: unknown) => void>();
    listeners.add(listener as (detail: unknown) => void);
    this.listeners.set(event, listeners);
    return () => {
      listeners.delete(listener as (detail: unknown) => void);
    };
  }

  emit<E extends ReconnectEvent>(event: E, detail: ReconnectEvents[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(detail);
  }
}

describe("cooldown clock (PRD-087 AC-6)", () => {
  it("ends within one server tick of the server cooldown on the clock estimate", () => {
    // Fake server clock: local = server tick * 50 ms + 40 ms offset.
    let offset = 40;
    const clock = {
      timeOf: (tick: number) => tick * TICK_MS + offset,
    };
    const cooldowns = new CooldownState(
      clock,
      [
        { id: "fireball", cooldownMs: 3000, globalCooldownMs: 1000 },
        { id: "slash", cooldownMs: 1500, globalCooldownMs: 1000 },
      ],
      () => 0,
    );
    const startTick = 100;
    cooldowns.onCastResult({
      tick: startTick,
      caster: 1n,
      ability: "fireball",
      outcome: CastOutcome.COMPLETED,
      error: "",
    });
    const start = clock.timeOf(startTick);
    expect(cooldowns.remainingMs("fireball", start)).toBe(3000);
    expect(cooldowns.globalRemainingMs(start)).toBe(1000);
    expect(cooldowns.cooldownFraction("fireball", start)).toBe(1);
    expect(cooldowns.globalFraction(start)).toBe(1);
    expect(cooldowns.remainingMs("fireball", start + 2999)).toBe(1);
    expect(cooldowns.remainingMs("fireball", start + 3000)).toBe(0);
    // Server cooldown end in ticks: 100 + 60 ticks. One tick before it is
    // still active; at it, ready.
    const serverEnd = clock.timeOf(startTick + 3000 / TICK_MS);
    expect(cooldowns.remainingMs("fireball", serverEnd - 1)).toBeLessThanOrEqual(TICK_MS);
    expect(cooldowns.remainingMs("fireball", serverEnd)).toBe(0);
    expect(cooldowns.globalRemainingMs(start + 999)).toBe(1);
    expect(cooldowns.globalRemainingMs(start + 1000)).toBe(0);
    offset = 40;
  });

  it("starts no cooldown for an interrupted or failed cast", () => {
    const clock = { timeOf: (tick: number) => tick * TICK_MS };
    const cooldowns = new CooldownState(clock, [
      { id: "slash", cooldownMs: 1500, globalCooldownMs: 1000 },
    ]);
    cooldowns.onCastResult({
      tick: 10,
      caster: 1n,
      ability: "slash",
      outcome: CastOutcome.INTERRUPTED,
      error: "",
    });
    cooldowns.onCastResult({
      tick: 10,
      caster: 1n,
      ability: "slash",
      outcome: CastOutcome.FAILED,
      error: "cooldown",
    });
    expect(cooldowns.remainingMs("slash", 500)).toBe(0);
    expect(cooldowns.globalRemainingMs(500)).toBe(0);
  });
});

describe("reconnect state (PRD-087 AC-6)", () => {
  it("goes reconnecting 1/5 ... 5/5 then failed in order", () => {
    const source = new FakeSession();
    const reconnect = new ReconnectState(source);
    const seen: string[] = [];
    const record = () => {
      const state = reconnect.state;
      if (state.status === "reconnecting") {
        seen.push(`reconnecting ${state.attempt}/${state.max}`);
      } else if (state.status === "failed") {
        seen.push(`failed ${state.reason}`);
      } else {
        seen.push(state.status);
      }
    };
    reconnect.subscribe(record);
    record();
    for (let attempt = 1; attempt <= RECONNECT_MAX_ATTEMPTS; attempt += 1) {
      source.emit("reconnecting", { attempt, delayMs: attempt * 1000 });
    }
    expect(reconnect.state).toEqual({
      status: "reconnecting",
      attempt: 5,
      max: 5,
    });
    source.emit("disconnected", {
      reason: "Reconnect failed after 5 tries: unavailable",
    });
    expect(seen).toEqual([
      "connected",
      "reconnecting 1/5",
      "reconnecting 2/5",
      "reconnecting 3/5",
      "reconnecting 4/5",
      "reconnecting 5/5",
      "failed Reconnect failed after 5 tries: unavailable",
    ]);
  });

  it("returns to connected on reconnected and keeps a kick reason", () => {
    const source = new FakeSession();
    const reconnect = new ReconnectState(source);
    source.emit("reconnecting", { attempt: 2, delayMs: 2000 });
    expect(reconnect.state).toEqual({
      status: "reconnecting",
      attempt: 2,
      max: 5,
    });
    source.emit("reconnected", { sessionId: "abc" });
    expect(reconnect.state).toEqual({ status: "connected" });
    source.emit("disconnected", { reason: "kicked", code: "denied" });
    expect(reconnect.state).toEqual({
      status: "failed",
      reason: "kicked",
      code: "denied",
    });
    const kick = new ReconnectState();
    kick.markFailed("You were kicked.", "denied");
    expect(kick.getSnapshot()).toEqual({
      status: "failed",
      reason: "You were kicked.",
      code: "denied",
    });
  });
});
