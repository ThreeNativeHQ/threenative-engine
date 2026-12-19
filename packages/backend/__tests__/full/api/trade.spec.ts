import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { decodeFrame } from "../../../src/full/api/frame.js";
import { Trade } from "../../../src/full/api/trade.js";
import {
  TradeCancelSchema,
  TradeCompletedSchema,
  TradeConfirmSchema,
  TradeLockSchema,
  TradeOfferSchema,
  TradeRequestSchema,
  TradeSideSchema,
  TradeUpdatedSchema,
} from "../../../src/full/gen/gameplay_pb.js";

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const trade = new Trade((channel, data) => sent.push({ channel, data }));
  return { sent, trade };
}

function sentFrame(sent: { channel: number; data: Uint8Array }[]) {
  const last = sent[sent.length - 1];
  if (last === undefined) throw new Error("nothing sent");
  const frame = decodeFrame(last.data);
  if (frame === undefined) throw new Error("not a gameplay frame");
  return frame;
}

describe("trade API (PRD-082)", () => {
  it("sends request, offer, lock, confirm and cancel frames", () => {
    const { sent, trade } = harness();

    trade.request("char-2");
    let frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.TradeRequest");
    expect(fromBinary(TradeRequestSchema, frame.payload).target).toBe("char-2");

    trade.offer("trade-1", ["i1", "i2"]);
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.TradeOffer");
    expect(fromBinary(TradeOfferSchema, frame.payload)).toMatchObject({
      tradeId: "trade-1",
      itemIds: ["i1", "i2"],
    });

    trade.lock("trade-1");
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.TradeLock");
    expect(fromBinary(TradeLockSchema, frame.payload).tradeId).toBe("trade-1");

    trade.confirm("trade-1");
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.TradeConfirm");
    expect(fromBinary(TradeConfirmSchema, frame.payload).tradeId).toBe("trade-1");

    trade.cancel("trade-1");
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.TradeCancel");
    expect(fromBinary(TradeCancelSchema, frame.payload).tradeId).toBe("trade-1");
  });

  it("emits updated and completed events with their server tick", () => {
    const { trade } = harness();
    const events: unknown[] = [];
    trade.on("updated", (detail) => events.push({ updated: detail }));
    trade.on("completed", (detail) => events.push({ completed: detail }));

    const updated = trade.handle(
      "mmo.gameplay.TradeUpdated",
      15,
      toBinary(
        TradeUpdatedSchema,
        create(TradeUpdatedSchema, {
          tradeId: "trade-1",
          own: create(TradeSideSchema, {
            locked: true,
            confirmed: true,
            itemIds: ["i1"],
          }),
          other: create(TradeSideSchema, {
            locked: true,
            confirmed: false,
            itemIds: ["i2"],
          }),
        }),
      ),
    );
    const completed = trade.handle(
      "mmo.gameplay.TradeCompleted",
      16,
      toBinary(
        TradeCompletedSchema,
        create(TradeCompletedSchema, { tradeId: "trade-1", completed: true }),
      ),
    );
    for (const event of [...(updated ?? []), ...(completed ?? [])]) {
      event.emit();
    }
    expect(updated?.map((event) => event.tick)).toEqual([15]);
    expect(completed?.map((event) => event.tick)).toEqual([16]);
    expect(events).toEqual([
      {
        updated: {
          tick: 15,
          tradeId: "trade-1",
          own: { locked: true, confirmed: true, itemIds: ["i1"] },
          other: { locked: true, confirmed: false, itemIds: ["i2"] },
        },
      },
      {
        completed: { tick: 16, tradeId: "trade-1", completed: true },
      },
    ]);
  });

  it("claims trade frames only", () => {
    const { trade } = harness();
    expect(trade.handle("mmo.combat.Death", 0, new Uint8Array())).toBeUndefined();
    expect(trade.handle("mmo.gameplay.TradeOffer", 0, new Uint8Array())).toEqual([]);
  });
});
