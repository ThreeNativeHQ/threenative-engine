import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { SnapshotSchema } from "../../../src/full/gen/snapshot_pb.js";
import { WorldClient } from "../../../src/full/world/world.js";

describe("WorldClient stats", () => {
  it("counts channel 2 snapshot bytes and channel 3 reliable bytes", () => {
    const sent: number[] = [];
    const world = new WorldClient({ send: (channel) => sent.push(channel) });
    const snapshot = toBinary(
      SnapshotSchema,
      create(SnapshotSchema, { tick: 4, ackTick: 0, updates: [] }),
    );
    world.receive(2, snapshot, 1_000);
    expect(world.stats.snapshotFrames).toBe(1);
    expect(world.stats.snapshotBytes).toBe(snapshot.byteLength);
    const correction = new Uint8Array([8, 7, 18, 2, 8, 1]);
    world.receive(3, correction, 1_000);
    expect(world.stats.reliableBytes).toBe(correction.byteLength);
    expect(world.stats.snapshotBytes).toBe(snapshot.byteLength);
    expect(sent).toEqual([]);
  });
});

it("drops queued movement and recalibrates the clock on reconnect", () => {
  const sent: number[] = [];
  const world = new WorldClient({ send: (channel) => sent.push(channel) });
  const snapshot = (tick: number) => toBinary(SnapshotSchema, create(SnapshotSchema, { tick }));
  world.receive(2, snapshot(100), 5000);
  const move = { pos: { x: 1, y: 0, z: 0 }, yaw: 0 };
  world.own.sendMove(move, 5000);
  world.own.sendMove(move, 5010);
  world.reset();
  world.tick(5100);
  expect(sent).toEqual([1]);
  world.receive(2, snapshot(1), 5200);
  expect(world.clock.tickAt(5200)).toBe(1);
});
