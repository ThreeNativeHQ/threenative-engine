// Face-to-face trade (PRD-051, PRD-082): request, offer, lock, confirm and
// cancel, plus the server's `updated` and `completed` events.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  TradeCancelSchema,
  TradeCompletedSchema,
  TradeConfirmSchema,
  TradeLockSchema,
  TradeOfferSchema,
  TradeRequestSchema,
  type TradeSide as TradeSideProto,
  TradeUpdatedSchema,
} from "../gen/gameplay_pb.js";
import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, type PendingEvent, encodeFrame } from "./frame.js";

/** One trader's side: locked and confirmed flags and the offered items. */
export interface TradeSide {
  locked: boolean;
  confirmed: boolean;
  itemIds: string[];
}

export interface TradeUpdated {
  tick: number;
  tradeId: string;
  own: TradeSide;
  other: TradeSide;
}

export interface TradeCompleted {
  tick: number;
  tradeId: string;
  /** True when the swap committed; false when it failed and nothing moved. */
  completed: boolean;
}

export interface TradeEvents {
  updated: TradeUpdated;
  completed: TradeCompleted;
}

function sideOf(side: TradeSideProto | undefined): TradeSide {
  return {
    locked: side?.locked ?? false,
    confirmed: side?.confirmed ?? false,
    itemIds: side?.itemIds ?? [],
  };
}

const PREFIX = "mmo.gameplay.";

/**
 * Player-to-player trade over a joined full-host session.
 *
 * @situation trade items between two players with the full host's trade window
 * @requires npm i @threenative/backend
 * @example session.trade.request(targetId);
 */
export class Trade extends Emitter<TradeEvents> {
  private readonly write: (channel: number, data: Uint8Array) => void;

  constructor(send: (channel: number, data: Uint8Array) => void) {
    super();
    this.write = send;
  }

  /** Asks to trade with `target` (a character id). */
  request(target: string): void {
    this.send("TradeRequest", toBinary(TradeRequestSchema, create(TradeRequestSchema, { target })));
  }

  /** Offers whole bag items. Any change after a lock resets both sides. */
  offer(tradeId: string, itemIds: string[]): void {
    this.send(
      "TradeOffer",
      toBinary(TradeOfferSchema, create(TradeOfferSchema, { tradeId, itemIds })),
    );
  }

  /** Locks this side of the trade. */
  lock(tradeId: string): void {
    this.send("TradeLock", toBinary(TradeLockSchema, create(TradeLockSchema, { tradeId })));
  }

  /** Confirms this side; both confirmations commit the swap. */
  confirm(tradeId: string): void {
    this.send(
      "TradeConfirm",
      toBinary(TradeConfirmSchema, create(TradeConfirmSchema, { tradeId })),
    );
  }

  /** Cancels the trade. */
  cancel(tradeId: string): void {
    this.send("TradeCancel", toBinary(TradeCancelSchema, create(TradeCancelSchema, { tradeId })));
  }

  /** Decodes one trade frame; `undefined` when it is not a trade event. */
  handle(type: string, frameTick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (!type.startsWith(PREFIX)) return undefined;
    try {
      switch (type.slice(PREFIX.length)) {
        case "TradeUpdated": {
          const message = fromBinary(TradeUpdatedSchema, payload);
          const detail: TradeUpdated = {
            tick: frameTick,
            tradeId: message.tradeId,
            own: sideOf(message.own),
            other: sideOf(message.other),
          };
          return [{ tick: frameTick, emit: () => this.emit("updated", detail) }];
        }
        case "TradeCompleted": {
          const message = fromBinary(TradeCompletedSchema, payload);
          const detail: TradeCompleted = {
            tick: frameTick,
            tradeId: message.tradeId,
            completed: message.completed,
          };
          return [{ tick: frameTick, emit: () => this.emit("completed", detail) }];
        }
        default:
          return type.slice(PREFIX.length).startsWith("Trade") ? [] : undefined;
      }
    } catch {
      return [];
    }
  }

  private send(message: string, payload: Uint8Array): void {
    this.write(GAMEPLAY_CHANNEL, encodeFrame(`${PREFIX}${message}`, payload));
  }
}
