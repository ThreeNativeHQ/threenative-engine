// PRD-105 AC-1: the SDK shows reserved critical entities and overflow threat
// warnings through the crowd cap, while a stealthed entity never appears.

import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  EntityUpdateSchema,
  PosSchema,
  ReliableEventsSchema,
  SnapshotSchema,
  SpawnSchema,
  ThreatWarningSchema,
} from "../../../src/full/gen/snapshot_pb.js";
import { WorldClient } from "../../../src/full/world/world.js";

function position(x: number, z: number) {
  return create(PosSchema, { x: x * 100, y: 0, z: z * 100 });
}

function spawn(id: bigint, x: number, z: number) {
  return create(SpawnSchema, {
    entityId: id,
    position: position(x, z),
    yaw: 0,
    appearance: undefined,
  });
}

function snapshotBytes(
  tick: number,
  ackTick: number,
  entities: bigint[],
  warnings: { sourceId: bigint; direction: number }[],
): Uint8Array {
  return toBinary(
    SnapshotSchema,
    create(SnapshotSchema, {
      tick,
      ackTick,
      updates: entities.map((id) =>
        create(EntityUpdateSchema, {
          entityId: id,
          position: { case: "absolute", value: position(80, 80) },
        }),
      ),
      warnings: warnings.map((warning) => create(ThreatWarningSchema, warning)),
    }),
  );
}

describe("WorldClient crowd overflow", () => {
  it("shows reserved critical entities and threat warnings, never a stealthed one", () => {
    const world = new WorldClient({ send: () => {} });
    const target = 1000n;
    const party = 1001n;
    const threat = 3000n;
    const stealth = 4000n;

    world.receive(
      3,
      toBinary(
        ReliableEventsSchema,
        create(ReliableEventsSchema, {
          spawns: [
            spawn(target, 90, 0),
            spawn(party, 85, 0),
            // A stealthed actor is never part of the visible set.
          ],
        }),
      ),
      1_000,
    );
    world.receive(
      2,
      snapshotBytes(1, 0, [target, party], [{ sourceId: threat, direction: 77 }]),
      1_100,
    );

    expect(world.store.get(target)?.state.transform.pos).toEqual({
      x: 80,
      y: 0,
      z: 80,
    });
    expect(world.store.get(party)?.state.transform.pos).toEqual({
      x: 80,
      y: 0,
      z: 80,
    });
    expect(world.store.get(threat)).toBeUndefined();
    expect(world.store.get(stealth)).toBeUndefined();
    expect(world.warnings).toEqual([{ tick: 1, sourceId: threat, direction: 77 }]);

    // A stale snapshot is ignored, so its warnings never replace the live ones.
    world.receive(2, snapshotBytes(0, 0, [], [{ sourceId: stealth, direction: 1 }]), 1_200);
    expect(world.warnings).toEqual([{ tick: 1, sourceId: threat, direction: 77 }]);

    // The next snapshot clears warnings that no longer apply.
    world.receive(2, snapshotBytes(2, 1, [], []), 1_300);
    expect(world.warnings).toEqual([]);

    // Reconnect clears the world and its warnings.
    world.receive(2, snapshotBytes(3, 2, [], [{ sourceId: threat, direction: 3 }]), 1_400);
    expect(world.warnings).toEqual([{ tick: 3, sourceId: threat, direction: 3 }]);
    world.reset();
    expect(world.warnings).toEqual([]);
    expect(world.store.size).toBe(0);
  });
});
