// PRD-088 AC-5: the headless trade state keeps both offers, lock and confirm
// flags, and a change after a lock resets both confirmations like the server.

import { describe, expect, it } from "vitest";
import type {
  TradeCompleted,
  TradeEvents,
  TradeSide,
  TradeUpdated,
} from "../../../src/full/api/trade.js";
import { TradeState } from "../../../src/full/ui-state/trade.js";

function side(locked = false, confirmed = false, itemIds: string[] = []): TradeSide {
  return { locked, confirmed, itemIds };
}

class FakeTrade {
  readonly calls: unknown[] = [];
  private readonly listeners = new Map<keyof TradeEvents, Set<(detail: unknown) => void>>();

  request(target: string): void {
    this.calls.push({ op: "request", target });
  }

  offer(tradeId: string, itemIds: string[]): void {
    this.calls.push({ op: "offer", tradeId, itemIds });
  }

  lock(tradeId: string): void {
    this.calls.push({ op: "lock", tradeId });
  }

  confirm(tradeId: string): void {
    this.calls.push({ op: "confirm", tradeId });
  }

  cancel(tradeId: string): void {
    this.calls.push({ op: "cancel", tradeId });
  }

  on<E extends keyof TradeEvents>(
    event: E,
    listener: (detail: TradeEvents[E]) => void,
  ): () => void {
    const listeners = this.listeners.get(event) ?? new Set<(detail: unknown) => void>();
    listeners.add(listener as (detail: unknown) => void);
    this.listeners.set(event, listeners);
    return () => {
      listeners.delete(listener as (detail: unknown) => void);
    };
  }

  updated(detail: TradeUpdated): void {
    for (const listener of this.listeners.get("updated") ?? []) listener(detail);
  }

  completed(detail: TradeCompleted): void {
    for (const listener of this.listeners.get("completed") ?? []) listener(detail);
  }
}

function updated(own: TradeSide, other: TradeSide, tradeId = "trade-1"): TradeUpdated {
  return { tick: 5, tradeId, own, other };
}

describe("trade ui state (PRD-088 AC-5)", () => {
  it("keeps both offers and flags from the server updates", () => {
    const source = new FakeTrade();
    const state = new TradeState(source);
    source.updated(updated(side(false, false, ["a1"]), side(false, false, ["b1"])));
    expect(state.getSnapshot()).toMatchObject({
      tradeId: "trade-1",
      own: { itemIds: ["a1"], locked: false, confirmed: false },
      other: { itemIds: ["b1"], locked: false, confirmed: false },
      reset: false,
      completed: null,
    });
    source.updated(updated(side(true, true, ["a1"]), side(true, true, ["b1"])));
    expect(state.getSnapshot().own).toMatchObject({
      locked: true,
      confirmed: true,
    });
    expect(state.getSnapshot().other).toMatchObject({
      locked: true,
      confirmed: true,
    });
  });

  it("resets both confirmations and highlights when an offer changes after a lock", () => {
    const source = new FakeTrade();
    const state = new TradeState(source);
    source.updated(updated(side(true, true, ["a1"]), side(true, true, ["b1"])));

    // Changing the offer after both locked/confirmed resets both sides.
    state.offer(["a1", "a2"]);
    expect(source.calls).toEqual([{ op: "offer", tradeId: "trade-1", itemIds: ["a1", "a2"] }]);
    const snapshot = state.getSnapshot();
    expect(snapshot.reset).toBe(true);
    expect(snapshot.own).toMatchObject({
      itemIds: ["a1", "a2"],
      locked: false,
      confirmed: false,
    });
    expect(snapshot.other).toMatchObject({
      itemIds: ["b1"],
      locked: false,
      confirmed: false,
    });

    // The server's authoritative update agrees; a later lock clears the highlight.
    source.updated(updated(side(false, false, ["a1", "a2"]), side(false, false, ["b1"])));
    expect(state.getSnapshot().reset).toBe(true);
    source.updated(updated(side(true, false, ["a1", "a2"]), side(true, false, ["b1"])));
    expect(state.getSnapshot().reset).toBe(false);
    expect(state.getSnapshot().own.locked).toBe(true);
  });

  it("detects a server-side reset after a lock and completes the trade", () => {
    const source = new FakeTrade();
    const state = new TradeState(source);
    source.updated(updated(side(true, true, ["a1"]), side(true, true, ["b1"])));
    // A change made by the other player arrives as an update with everything reset.
    source.updated(updated(side(false, false, ["a1"]), side(false, false, ["b1", "b2"])));
    expect(state.getSnapshot().reset).toBe(true);
    expect(state.getSnapshot().other.itemIds).toEqual(["b1", "b2"]);

    source.completed({ tick: 9, tradeId: "trade-1", completed: true });
    expect(state.getSnapshot()).toMatchObject({
      tradeId: "trade-1",
      completed: true,
      closed: true,
    });
  });

  it("forwards lock, confirm and cancel to the source", () => {
    const source = new FakeTrade();
    const state = new TradeState(source);
    source.updated(updated(side(), side()));
    state.lock();
    state.confirm();
    state.cancel();
    expect(source.calls).toEqual([
      { op: "lock", tradeId: "trade-1" },
      { op: "confirm", tradeId: "trade-1" },
      { op: "cancel", tradeId: "trade-1" },
    ]);
    expect(state.getSnapshot().closed).toBe(true);
  });
});
