// Headless trade state (PRD-088): both offers, lock and confirm flags. A change
// after a lock resets both confirmations, the same rule the server enforces
// (PRD-051). The window highlights the reset until the next update.

import type { TradeCompleted, TradeEvents, TradeSide, TradeUpdated } from "../api/trade.js";

/** The slice of the SDK `Trade` module the state drives and listens to. */
export interface TradeSource {
  offer(tradeId: string, itemIds: string[]): void;
  lock(tradeId: string): void;
  confirm(tradeId: string): void;
  cancel(tradeId: string): void;
  on<E extends keyof TradeEvents>(event: E, listener: (detail: TradeEvents[E]) => void): () => void;
}

export interface TradeStateValue {
  readonly tradeId: string | null;
  readonly own: TradeSide;
  readonly other: TradeSide;
  /** True after a change reset both sides' locks and confirmations. */
  readonly reset: boolean;
  /** Null while open; true when the swap committed, false when it failed. */
  readonly completed: boolean | null;
  readonly closed: boolean;
}

const EMPTY_SIDE: TradeSide = { locked: false, confirmed: false, itemIds: [] };

function initial(): TradeStateValue {
  return {
    tradeId: null,
    own: EMPTY_SIDE,
    other: EMPTY_SIDE,
    reset: false,
    completed: null,
    closed: false,
  };
}

function lockedOrConfirmed(side: TradeSide): boolean {
  return side.locked || side.confirmed;
}

/**
 * Trade window state driven by full-host trade events.
 *
 * @situation drive a trade window from the full host's trade events
 * @requires npm i @threenative/backend
 * @example const trade = new TradeState();
 */
export class TradeState {
  private source: TradeSource | undefined;
  private offs: (() => void)[] = [];
  private value: TradeStateValue = initial();
  private readonly listeners = new Set<() => void>();

  constructor(source?: TradeSource) {
    if (source !== undefined) this.attach(source);
  }

  /** Stable `useSyncExternalStore` reader. */
  getSnapshot = (): TradeStateValue => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  attach(source: TradeSource): void {
    this.detach();
    this.source = source;
    this.offs = [
      source.on("updated", (detail) => {
        this.applyUpdated(detail);
      }),
      source.on("completed", (detail) => {
        this.applyCompleted(detail);
      }),
    ];
  }

  detach(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.source = undefined;
  }

  /** Applies the server's authoritative trade update. */
  applyUpdated(detail: TradeUpdated): void {
    const previous = this.value;
    const sameTrade = previous.tradeId === detail.tradeId;
    const hadFlags =
      sameTrade && (lockedOrConfirmed(previous.own) || lockedOrConfirmed(previous.other));
    const nowClear = !lockedOrConfirmed(detail.own) && !lockedOrConfirmed(detail.other);
    const keepReset = sameTrade && previous.reset && nowClear;
    this.set({
      tradeId: detail.tradeId,
      own: detail.own,
      other: detail.other,
      reset: (hadFlags && nowClear) || keepReset,
      completed: sameTrade ? previous.completed : null,
      closed: sameTrade ? previous.closed : false,
    });
  }

  /** Applies the server's completion (committed or failed) event. */
  applyCompleted(detail: TradeCompleted): void {
    this.set({
      ...this.value,
      tradeId: this.value.tradeId ?? detail.tradeId,
      completed: detail.completed,
      closed: true,
      reset: false,
    });
  }

  /** Replaces this side's offer; any change resets both lock and confirm. */
  offer(itemIds: string[]): void {
    const tradeId = this.value.tradeId;
    if (tradeId === null || this.source === undefined) return;
    const hadFlags = lockedOrConfirmed(this.value.own) || lockedOrConfirmed(this.value.other);
    this.set({
      ...this.value,
      own: { itemIds, locked: false, confirmed: false },
      other: { ...this.value.other, locked: false, confirmed: false },
      reset: hadFlags,
    });
    this.source.offer(tradeId, itemIds);
  }

  lock(): void {
    const tradeId = this.value.tradeId;
    if (tradeId === null) return;
    this.source?.lock(tradeId);
  }

  confirm(): void {
    const tradeId = this.value.tradeId;
    if (tradeId === null) return;
    this.source?.confirm(tradeId);
  }

  cancel(): void {
    const tradeId = this.value.tradeId;
    if (tradeId === null) return;
    this.source?.cancel(tradeId);
    this.set({ ...this.value, closed: true, reset: false });
  }

  private set(next: TradeStateValue): void {
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}
