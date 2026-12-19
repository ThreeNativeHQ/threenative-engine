import { create, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  AppearanceSchema,
  DespawnSchema,
  type EntityUpdate,
  EntityUpdateSchema,
  PosSchema,
  ReliableEventsSchema,
  SnapshotSchema,
  SpawnSchema,
} from "../../../src/full/gen/snapshot_pb.js";
import { ServerClock } from "../../../src/full/world/clock.js";
import { SnapshotStream } from "../../../src/full/world/snapshot.js";
import { EntityStore } from "../../../src/full/world/store.js";

function pos(x: number, y: number, z: number) {
  return create(PosSchema, { x, y, z });
}

function spawnBytes(id: bigint, x: number, z: number, slots = {}): Uint8Array {
  const spawn = create(SpawnSchema, {
    entityId: id,
    position: pos(x, 0, z),
    yaw: 0,
    appearance: create(AppearanceSchema, { slots }),
  });
  return toBinary(ReliableEventsSchema, create(ReliableEventsSchema, { spawns: [spawn] }));
}

function despawnBytes(id: bigint): Uint8Array {
  return toBinary(
    ReliableEventsSchema,
    create(ReliableEventsSchema, {
      despawns: [create(DespawnSchema, { entityId: id })],
    }),
  );
}

function absolute(id: bigint, x: number, z: number): EntityUpdate {
  return create(EntityUpdateSchema, {
    entityId: id,
    position: { case: "absolute", value: pos(x, 0, z) },
  });
}

function delta(id: bigint, x: number, z: number): EntityUpdate {
  return create(EntityUpdateSchema, {
    entityId: id,
    position: { case: "delta", value: pos(x, 0, z) },
  });
}

function snapshotBytes(tick: number, ackTick: number, updates: EntityUpdate[]): Uint8Array {
  return toBinary(SnapshotSchema, create(SnapshotSchema, { tick, ackTick, updates }));
}

function setup() {
  const clock = new ServerClock();
  const store = new EntityStore(clock);
  const snapshots = new SnapshotStream(store, clock);
  const events = {
    spawn: [] as bigint[],
    update: [] as bigint[],
    despawn: [] as bigint[],
  };
  store.on("spawn", (entity) => events.spawn.push(entity.id));
  store.on("update", (entity) => events.update.push(entity.id));
  store.on("despawn", (id) => events.despawn.push(id));
  return { clock, store, snapshots, events };
}

describe("EntityStore", () => {
  it("emits exactly one spawn and one despawn for a Spawn and a later Despawn", () => {
    const { store, snapshots, events } = setup();

    snapshots.applyReliable(spawnBytes(7n, 12_800, 12_800, { chest: "iron" }));
    const spawned = store.get(7n);
    expect(spawned?.state.transform.pos).toEqual({ x: 128, y: 0, z: 128 });
    expect(spawned?.state.appearance).toEqual({ chest: "iron" });
    // Before any snapshot, the spawn position is the rendered position.
    expect(spawned?.renderTransform(0).pos).toEqual({ x: 128, y: 0, z: 128 });

    snapshots.applyReliable(despawnBytes(7n));
    expect(store.get(7n)).toBeUndefined();
    expect(events).toEqual({ spawn: [7n], update: [], despawn: [7n] });
  });

  it("ignores a duplicate Spawn and a duplicate Despawn", () => {
    const { store, snapshots, events } = setup();
    const bytes = spawnBytes(3n, 100, 200);

    snapshots.applyReliable(bytes);
    snapshots.applyReliable(bytes);
    expect(events.spawn).toEqual([3n]);

    const despawn = despawnBytes(3n);
    snapshots.applyReliable(despawn);
    snapshots.applyReliable(despawn);
    expect(events.despawn).toEqual([3n]);
    expect(store.get(3n)).toBeUndefined();
  });

  it("applies snapshot deltas against the acked base and emits one update each", () => {
    const { store, snapshots, events } = setup();
    snapshots.applyReliable(spawnBytes(1n, 0, 0));

    // First snapshot after a spawn has no baseline: absolute position.
    snapshots.apply(snapshotBytes(1, 0, [absolute(1n, 100, 200)]), 80);
    expect(store.get(1n)?.state.transform.pos).toEqual({ x: 1, y: 0, z: 2 });

    // Tick 2 acknowledges tick 1: its delta applies to tick 1's state.
    snapshots.apply(snapshotBytes(2, 1, [delta(1n, 50, -25)]), 130);
    expect(store.get(1n)?.state.transform.pos).toEqual({
      x: 1.5,
      y: 0,
      z: 1.75,
    });

    // Tick 2 never reached the client: tick 3 is encoded against tick 1's
    // state, not against the last state the client happened to hold.
    snapshots.apply(snapshotBytes(3, 1, [delta(1n, 10, 0)]), 180);
    expect(store.get(1n)?.state.transform.pos).toEqual({ x: 1.1, y: 0, z: 2 });

    expect(events.update).toEqual([1n, 1n, 1n]);
    expect(snapshots.ackTick).toBe(3);
  });

  it("keeps the active baseline while the player sends no moves", () => {
    const { store, snapshots } = setup();
    snapshots.applyReliable(spawnBytes(1n, 0, 0));
    snapshots.apply(snapshotBytes(1, 0, [absolute(1n, 100, 0)]), 50);
    for (let tick = 2; tick <= 100; tick++) {
      snapshots.apply(snapshotBytes(tick, 1, [delta(1n, tick, 0)]), tick * 50);
    }
    expect(snapshots.ackTick).toBe(100);
    expect(store.get(1n)?.state.transform.pos.x).toBe(2);
  });

  it("restores position and equipment when an entity returns to its baseline", () => {
    const { store, snapshots, events } = setup();
    snapshots.applyReliable(spawnBytes(1n, 0, 0));
    const base = absolute(1n, 100, 0);
    base.appearance = create(AppearanceSchema, { slots: { chest: "iron" } });
    snapshots.apply(snapshotBytes(1, 0, [base]), 50);
    const changed = delta(1n, 50, 0);
    changed.appearance = create(AppearanceSchema);
    snapshots.apply(snapshotBytes(2, 1, [changed]), 100);
    snapshots.apply(snapshotBytes(3, 1, []), 150);
    expect(store.get(1n)?.state.transform.pos.x).toBe(1);
    expect(store.get(1n)?.state.appearance).toEqual({ chest: "iron" });
    expect(events.update).toEqual([1n, 1n, 1n]);
  });

  it("uses reliable spawn coordinates when the first datagram ran out of room", () => {
    const { store, snapshots } = setup();
    snapshots.applyReliable(spawnBytes(1n, 500, 800));
    snapshots.apply(snapshotBytes(1, 0, []), 50);
    snapshots.apply(snapshotBytes(2, 1, [delta(1n, 50, 0)]), 100);
    expect(store.get(1n)?.state.transform.pos).toEqual({ x: 5.5, y: 0, z: 8 });
  });

  it("holds the latest absolute position if a later datagram has no baseline or room", () => {
    const { store, snapshots } = setup();
    snapshots.applyReliable(spawnBytes(1n, 500, 800));
    snapshots.apply(snapshotBytes(1, 0, [absolute(1n, 600, 800)]), 50);
    snapshots.apply(snapshotBytes(2, 0, []), 100);
    expect(store.get(1n)?.state.transform.pos.x).toBe(6);
  });

  it("ignores stale snapshots and updates for entities that never spawned", () => {
    const { store, snapshots, events } = setup();
    snapshots.applyReliable(spawnBytes(1n, 100, 200));
    snapshots.apply(snapshotBytes(2, 0, [absolute(1n, 200, 200)]), 130);
    expect(snapshots.apply(snapshotBytes(2, 0, [absolute(1n, 900, 900)]), 180)).toBeNull();
    expect(store.get(1n)?.state.transform.pos).toEqual({ x: 2, y: 0, z: 2 });

    snapshots.apply(snapshotBytes(3, 2, [absolute(9n, 900, 900)]), 230);
    expect(store.get(9n)).toBeUndefined();
    expect(events.spawn).toEqual([1n]);
    expect(events.update).toEqual([1n]);
  });
});
