import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { GAMEPLAY_FRAME_MAGIC, decodeFrame, encodeFrame } from "../../../src/full/api/frame.js";
import { GameplayFrameSchema } from "../../../src/full/gen/gameplay_pb.js";
import { PosSchema, ReliableEventsSchema, SpawnSchema } from "../../../src/full/gen/snapshot_pb.js";
import { CorrectionSchema, Vec3Schema } from "../../../src/full/gen/world_pb.js";

describe("channel 3 gameplay envelope (PRD-082)", () => {
  it("round-trips type, tick and payload", () => {
    const payload = new Uint8Array([1, 2, 3]);
    const frame = decodeFrame(encodeFrame("game.Ping", payload, 42));
    expect(frame?.type).toBe("game.Ping");
    expect(frame?.tick).toBe(42);
    expect([...(frame?.payload ?? [])]).toEqual([1, 2, 3]);
  });

  it("leaves ReliableEvents and Correction frames to the world client", () => {
    const events = toBinary(
      ReliableEventsSchema,
      create(ReliableEventsSchema, {
        spawns: [
          create(SpawnSchema, {
            entityId: 7n,
            position: create(PosSchema, { x: 100, y: 0, z: 200 }),
            yaw: 0,
          }),
        ],
      }),
    );
    expect(decodeFrame(events)).toBeUndefined();
    const correction = toBinary(
      CorrectionSchema,
      create(CorrectionSchema, {
        // The worst case: a correction whose seq equals the envelope magic.
        seq: GAMEPLAY_FRAME_MAGIC,
        pos: create(Vec3Schema, { x: 1, y: 2, z: 3 }),
      }),
    );
    expect(decodeFrame(correction)).toBeUndefined();
    expect(decodeFrame(new Uint8Array())).toBeUndefined();
  });

  it("rejects a frame with the wrong magic or an empty type", () => {
    const wrongMagic = toBinary(
      GameplayFrameSchema,
      create(GameplayFrameSchema, {
        magic: 1,
        type: "game.Ping",
        tick: 0n,
        payload: new Uint8Array(),
      }),
    );
    expect(decodeFrame(wrongMagic)).toBeUndefined();
    const emptyType = toBinary(
      GameplayFrameSchema,
      create(GameplayFrameSchema, {
        magic: GAMEPLAY_FRAME_MAGIC,
        type: "",
        tick: 0n,
        payload: new Uint8Array(),
      }),
    );
    expect(decodeFrame(emptyType)).toBeUndefined();
  });
});
