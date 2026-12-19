// PRD-082: the session routes channel 3 gameplay envelopes to the typed
// modules in server-tick order, channel 4 to chat, and unclaimed frames to
// `session.game`, while entity sync keeps working on the same channel.

import { create, toBinary } from "@bufbuild/protobuf";
import type { INetworkMessage, INetworkPoll } from "@threenative/core/net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CHAT_CHANNEL, GAMEPLAY_CHANNEL, encodeFrame } from "../../src/full/api/frame.js";
import {
  CastOutcome,
  CastResultSchema,
  CastStartSchema,
  HealthChangeSchema,
  HitOutcome,
} from "../../src/full/gen/combat_pb.js";
import { ServiceErrorSchema } from "../../src/full/gen/common_pb.js";
import { MailListResponseSchema } from "../../src/full/gen/inventory_pb.js";
import { PosSchema, ReliableEventsSchema, SpawnSchema } from "../../src/full/gen/snapshot_pb.js";
import { ChatChannel, ChatMessageSchema } from "../../src/full/gen/social_pb.js";
import { Session } from "../../src/full/session.js";
import type { IMmoNetworkStats, MmoConnection } from "../../src/full/transport/select.js";

const STATS: IMmoNetworkStats = {
  transport: "websocket",
  state: "connected",
  sessionId: "0123456789abcdef0123456789abcdef",
  maxDatagramPayload: 1_200,
  maxReliableMessageBytes: 65_536,
  maxQueuedReliableBytes: 1_048_576,
  maxQueuedDatagrams: 256,
  queuedReliableBytes: 0,
  queuedDatagrams: 0,
  droppedDatagrams: 0,
  rttMs: null,
};

class FakeConnection implements MmoConnection {
  readonly sent: { channel: number; data: Uint8Array }[] = [];
  incoming: INetworkMessage[] = [];

  send(channel: number, data: Uint8Array): boolean {
    this.sent.push({ channel, data });
    return true;
  }

  poll(): INetworkPoll {
    const messages = this.incoming;
    this.incoming = [];
    return { messages, disconnected: false, reason: null };
  }

  getStats(): IMmoNetworkStats {
    return STATS;
  }

  async close(): Promise<void> {}
}

function newSession(connection: FakeConnection): Session {
  return new Session({
    gatewayUrl: "https://gateway.test/",
    characterId: "char-1",
    connection,
    mintJoinToken: () => Promise.resolve("join-jwt"),
  });
}

function frame(type: string, payload: Uint8Array, tick: number): INetworkMessage {
  return {
    channel: GAMEPLAY_CHANNEL,
    data: encodeFrame(type, payload, tick),
  };
}

describe("session gameplay routing (PRD-082)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("emits one poll batch's combat events in tick order and keeps entity sync", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    const session = newSession(connection);
    const order: string[] = [];
    session.combat.on("castStart", (e) => order.push(`castStart@${e.tick}`));
    session.combat.on("damage", (e) => order.push(`damage@${e.tick}`));
    session.combat.on("castResult", (e) => order.push(`castResult@${e.tick}`));
    connection.incoming = [
      frame(
        "mmo.combat.HealthChange",
        toBinary(
          HealthChangeSchema,
          create(HealthChangeSchema, {
            tick: 30n,
            source: 1n,
            target: 2n,
            amount: -5,
            outcome: HitOutcome.HIT,
          }),
        ),
        30,
      ),
      {
        channel: GAMEPLAY_CHANNEL,
        data: toBinary(
          ReliableEventsSchema,
          create(ReliableEventsSchema, {
            spawns: [
              create(SpawnSchema, {
                entityId: 2n,
                position: create(PosSchema, { x: 0, y: 0, z: 0 }),
                yaw: 0,
              }),
            ],
          }),
        ),
      },
      frame(
        "mmo.combat.CastStart",
        toBinary(
          CastStartSchema,
          create(CastStartSchema, {
            tick: 10n,
            caster: 1n,
            ability: "slash",
            target: 2n,
            endsAt: 12n,
          }),
        ),
        10,
      ),
      frame(
        "mmo.combat.CastResult",
        toBinary(
          CastResultSchema,
          create(CastResultSchema, {
            tick: 30n,
            caster: 1n,
            ability: "slash",
            outcome: CastOutcome.COMPLETED,
          }),
        ),
        30,
      ),
    ];
    await vi.advanceTimersByTimeAsync(20);
    expect(order).toEqual(["castStart@10", "damage@30", "castResult@30"]);
    expect(session.store.get(2n)).toBeDefined();
    await session.close();
  });

  it("routes channel 4 to chat and unclaimed frames to session.game", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    const session = newSession(connection);
    const messages: unknown[] = [];
    const game: unknown[] = [];
    session.chat.on("message", (message) => messages.push(message));
    session.game.on("game.Ping", (message) => game.push(message));
    connection.incoming = [
      {
        channel: CHAT_CHANNEL,
        data: toBinary(
          ChatMessageSchema,
          create(ChatMessageSchema, {
            channel: ChatChannel.WHISPER,
            from: "char-2",
            text: "psst",
            to: "char-1",
          }),
        ),
      },
      frame("game.Ping", new Uint8Array([1]), 5),
    ];
    await vi.advanceTimersByTimeAsync(20);
    expect(messages).toEqual([
      {
        channel: ChatChannel.WHISPER,
        from: "char-2",
        text: "psst",
        to: "char-1",
      },
    ]);
    expect(game).toEqual([{ type: "game.Ping", tick: 5, payload: new Uint8Array([1]) }]);
    await session.close();
  });

  it("sends calls on channel 3 and rejects a pending reply on ServiceError", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    const session = newSession(connection);
    const loading = session.inventory.load();
    const settled = expect(loading).rejects.toMatchObject({
      code: "not_found",
      message: "no bag",
    });
    expect(connection.sent[0]?.channel).toBe(GAMEPLAY_CHANNEL);
    connection.incoming = [
      frame(
        "mmo.common.ServiceError",
        toBinary(
          ServiceErrorSchema,
          create(ServiceErrorSchema, { code: "not_found", message: "no bag" }),
        ),
        0,
      ),
    ];
    await vi.advanceTimersByTimeAsync(20);
    await settled;
    await session.close();
  });

  it("rejects only the call a ServiceError names; another call in flight still resolves", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    const session = newSession(connection);
    const mail = session.mail.list().then(
      (list) => list,
      (error: unknown) => error,
    );
    const friends = session.social.listFriends();
    const friendsSettled = expect(friends).rejects.toMatchObject({
      code: "denied",
      message: "not in a party",
    });
    connection.incoming = [
      frame(
        "mmo.common.ServiceError",
        toBinary(
          ServiceErrorSchema,
          create(ServiceErrorSchema, {
            code: "denied",
            message: "not in a party",
            replyType: "mmo.social.ListFriendsReply",
          }),
        ),
        0,
      ),
    ];
    await vi.advanceTimersByTimeAsync(20);
    await friendsSettled;
    connection.incoming = [
      frame(
        "mmo.inventory.MailListResponse",
        toBinary(MailListResponseSchema, create(MailListResponseSchema, { mails: [] })),
        1,
      ),
    ];
    await vi.advanceTimersByTimeAsync(20);
    expect(await mail).toEqual([]);
    await session.close();
  });

  it("leaves a pending inventory move alone when another call's ServiceError arrives", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    const session = newSession(connection);
    const inventoryErrors: unknown[] = [];
    const sessionErrors: unknown[] = [];
    session.inventory.on("error", (failure) => inventoryErrors.push(failure));
    session.on("error", (detail) => sessionErrors.push(detail));
    session.inventory.move("item-1", "bag", 1);
    connection.incoming = [
      frame(
        "mmo.common.ServiceError",
        toBinary(
          ServiceErrorSchema,
          create(ServiceErrorSchema, {
            code: "denied",
            message: "not in a party",
            replyType: "mmo.social.PartyView",
          }),
        ),
        0,
      ),
    ];
    await vi.advanceTimersByTimeAsync(20);
    expect(inventoryErrors).toEqual([]);
    expect(sessionErrors).toEqual([{ code: "denied", message: "not in a party" }]);
    await session.close();
  });

  it("rolls a pending inventory move back on an inventory or old-server ServiceError", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    const session = newSession(connection);
    const inventoryErrors: unknown[] = [];
    session.inventory.on("error", (failure) => inventoryErrors.push(failure));
    const errorFrame = (code: string, replyType: string) =>
      frame(
        "mmo.common.ServiceError",
        toBinary(
          ServiceErrorSchema,
          create(ServiceErrorSchema, { code, message: code, replyType }),
        ),
        0,
      );
    for (const [code, replyType] of [
      ["conflict", "mmo.inventory.MoveRequest"],
      ["denied", "mmo.gameplay.Equip"],
      ["timeout", ""],
    ] as const) {
      connection.incoming = [errorFrame(code, replyType)];
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(inventoryErrors).toEqual([
      { code: "conflict", message: "conflict" },
      { code: "denied", message: "denied" },
      { code: "timeout", message: "timeout" },
    ]);
    await session.close();
  });
});

/** A connection that closes: `send` throws and `poll` reports it once, like `ws.ts`. */
class ClosingConnection extends FakeConnection {
  closed = false;
  private reported = false;

  override send(channel: number, data: Uint8Array): boolean {
    if (this.closed) throw new Error("TN_NET_CLOSED: connection is closed");
    return super.send(channel, data);
  }

  override poll(): INetworkPoll {
    const poll = super.poll();
    if (!this.closed || this.reported) return poll;
    this.reported = true;
    return { ...poll, disconnected: true, reason: "gateway restart" };
  }
}

describe("session reconnect (PRD-037 AC-4)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the reconnect when the drop is reported while a move is due", () => {
    vi.useFakeTimers();
    const connection = new ClosingConnection();
    const session = newSession(connection);
    const attempts: number[] = [];
    session.on("reconnecting", (detail) => attempts.push(detail.attempt));
    const move = { pos: { x: 1, y: 0, z: 1 }, yaw: 0 };
    session.sendMove(move);
    session.sendMove(move); // coalesced: due at the next 20 Hz slot
    vi.advanceTimersByTime(45);
    // The drop lands just before the slot: the poll that reports it also flushes.
    connection.closed = true;
    try {
      vi.advanceTimersByTime(100);
    } catch {
      // The failed send of the due move must not lose the drop.
    }
    expect(attempts).toEqual([1]);
    void session.close();
  });
});
