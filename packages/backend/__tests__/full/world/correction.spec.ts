import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import type { INetworkConnection, INetworkMessage, INetworkStats } from "@threenative/core/net";
import { describe, expect, it } from "vitest";
import {
  CorrectionSchema,
  ForcedMoveSchema,
  MoveInputSchema,
  Vec3Schema,
} from "../../../src/full/gen/world_pb.js";
import { Session } from "../../../src/full/session.js";
import type { CorrectedEvent } from "../../../src/full/world/movement.js";
import { WorldClient } from "../../../src/full/world/world.js";

function correctionBytes(seq: number, pos: { x: number; y: number; z: number }): Uint8Array {
  return toBinary(
    CorrectionSchema,
    create(CorrectionSchema, { seq, pos: create(Vec3Schema, pos) }),
  );
}

function fakeConnection() {
  const queue: INetworkMessage[] = [];
  const sent: { channel: number; data: Uint8Array }[] = [];
  const stats: INetworkStats = {
    transport: "webtransport",
    state: "connected",
    sessionId: "0".repeat(32),
    maxDatagramPayload: 1_100,
    maxReliableMessageBytes: 4_096,
    maxQueuedReliableBytes: 65_536,
    maxQueuedDatagrams: 64,
    queuedReliableBytes: 0,
    queuedDatagrams: 0,
    droppedDatagrams: 0,
    rttMs: null,
  };
  const connection: INetworkConnection = {
    send(channel, data) {
      sent.push({ channel, data });
      return true;
    },
    poll() {
      return { messages: queue.splice(0), disconnected: false, reason: null };
    },
    getStats() {
      return stats;
    },
    async close() {
      /* nothing to release */
    },
  };
  return { connection, queue, sent };
}

describe("Correction", () => {
  it("moves the local character to the corrected position in the same frame", () => {
    let now = 1_000;
    const sent: { channel: number; data: Uint8Array }[] = [];
    const world = new WorldClient({
      send: (channel, data) => sent.push({ channel, data }),
      now: () => now,
    });
    const corrected: CorrectedEvent[] = [];
    world.on("corrected", (event) => corrected.push(event));

    world.sendMove({ pos: { x: 1, y: 0, z: 2 }, yaw: 0, flags: 1 });
    expect(world.own.pos).toEqual({ x: 1, y: 0, z: 2 });
    const first = sent[0];
    expect(first?.channel).toBe(1);
    const move = fromBinary(MoveInputSchema, first?.data ?? new Uint8Array());
    expect(move.seq).toBe(1);
    expect(move.pos).toEqual(create(Vec3Schema, { x: 1, y: 0, z: 2 }));

    // No clock advance and no frame tick between the message and the read:
    // the correction must be visible in the very same frame.
    world.receive(3, correctionBytes(7, { x: 4, y: 0, z: 5 }), now);
    expect(world.own.pos).toEqual({ x: 4, y: 0, z: 5 });
    expect(world.own.transform()).toEqual({
      pos: { x: 4, y: 0, z: 5 },
      yaw: 0,
    });
    expect(corrected).toEqual([{ seq: 7, pos: { x: 4, y: 0, z: 5 } }]);

    // The move coalesced for the next 20 Hz tick must not undo the snap.
    world.sendMove({ pos: { x: 2, y: 0, z: 2 }, yaw: 0, flags: 1 });
    expect(sent).toHaveLength(1);
    world.receive(3, correctionBytes(8, { x: 6, y: 0, z: 6 }), now);
    now += 50;
    world.tick();
    const second = sent[1];
    expect(second?.channel).toBe(1);
    const next = fromBinary(MoveInputSchema, second?.data ?? new Uint8Array());
    expect(next.seq).toBe(2);
    expect(next.pos).toEqual(create(Vec3Schema, { x: 6, y: 0, z: 6 }));
  });

  it("snaps the local character on a channel 3 ForcedMove (BUG-13)", () => {
    const world = new WorldClient({ send: () => true, now: () => 0 });
    world.sendMove({ pos: { x: 1, y: 0, z: 2 }, yaw: 0, flags: 1 });
    const forced = toBinary(
      ForcedMoveSchema,
      create(ForcedMoveSchema, {
        seq: 1,
        pos: create(Vec3Schema, { x: 40, y: 3, z: 50 }),
        yaw: 1.5,
      }),
    );
    world.receive(3, forced, 0);
    expect(world.own.pos).toEqual({ x: 40, y: 3, z: 50 });
  });

  it("sends at most one move per 20 Hz tick, coalescing per-frame calls", () => {
    let now = 0;
    const sent: { channel: number; data: Uint8Array }[] = [];
    const world = new WorldClient({
      send: (channel, data) => sent.push({ channel, data }),
      now: () => now,
    });

    // 100 calls in 160 ms (one per 1.6 ms frame): four 20 Hz ticks go out.
    for (let call = 0; call < 100; call += 1) {
      world.sendMove({
        pos: { x: call / 100, y: 0, z: 0 },
        yaw: 0,
        flags: 1,
      });
      world.tick();
      now += 1.6;
    }
    expect(sent.length).toBe(4);
    const last = sent[sent.length - 1];
    const move = fromBinary(MoveInputSchema, last?.data ?? new Uint8Array());
    expect(move.pos?.x).toBeCloseTo(0.96, 5);
  });

  it("Session snaps on a channel 3 Correction and sends moves on channel 1", async () => {
    const fake = fakeConnection();
    const session = new Session({
      gatewayUrl: "https://localhost:4433/",
      characterId: "character-1",
      connection: fake.connection,
      mintJoinToken: async () => "join-token",
    });
    const corrected: CorrectedEvent[] = [];
    session.on("corrected", (event) => corrected.push(event));
    try {
      session.sendMove({ pos: { x: 1, y: 0, z: 1 }, yaw: 0, flags: 1 });
      expect(fake.sent[0]?.channel).toBe(1);

      fake.queue.push({
        channel: 3,
        data: correctionBytes(4, { x: 9, y: 0, z: 9 }),
      });
      const deadline = Date.now() + 1_000;
      while (corrected.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      expect(corrected).toEqual([{ seq: 4, pos: { x: 9, y: 0, z: 9 } }]);
      expect(session.world.own.pos).toEqual({ x: 9, y: 0, z: 9 });
    } finally {
      await session.close();
    }
  });
});
