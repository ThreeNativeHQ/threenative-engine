// Delta snapshot application (PRD-032, PRD-081): each channel 2 snapshot is a
// delta against the last tick the client acknowledged. The client keeps tick
// history, applies deltas against that base and acks the applied tick in the
// next input message.

import { fromBinary } from "@bufbuild/protobuf";
import { type ReliableEvents, ReliableEventsSchema, SnapshotSchema } from "../gen/snapshot_pb.js";
import type { ServerClock } from "./clock.js";
import type { EntityId, EntityStore } from "./store.js";
import { metres, yawRadians } from "./types.js";

/**
 * Compact directional warning for an eligible threat that exceeded the
 * 120-entity cap (PRD-032, PRD-105). `direction` is the 0..255 compass sector
 * of the threat source around the observer.
 */
export interface ThreatWarning {
  /** Server tick of the snapshot that carried this warning. */
  tick: number;
  /** Entity id of the threat source. */
  sourceId: EntityId;
  /** Compass sector 0..255. */
  direction: number;
}

/** Baselines kept for delayed or lost acknowledgements (PRD-032 STATE_HISTORY_TICKS). */
const HISTORY_TICKS = 64;

/** Wire state in centimetres and a 1-byte yaw, the unit deltas are applied in. */
interface Quantized {
  x: number;
  y: number;
  z: number;
  yaw: number;
  slots: Record<string, string>;
}

/**
 * Decodes full-host world snapshots against their baselines into the entity store.
 *
 * @situation decode the full host's world snapshots with baselines
 * @requires npm i @threenative/backend
 * @example const stream = new SnapshotStream(store, clock); // a WorldClient owns one
 */
export class SnapshotStream {
  private readonly store: EntityStore;
  private readonly clock: ServerClock;
  private readonly history = new Map<number, Map<bigint, Quantized>>();
  private readonly spawns = new Map<bigint, Quantized>();
  private appliedTick = 0;
  private currentWarnings: ThreatWarning[] = [];

  constructor(store: EntityStore, clock: ServerClock) {
    this.store = store;
    this.clock = clock;
    this.history.set(0, new Map());
  }

  /** The tick to acknowledge in the next input message (0 before any snapshot). */
  get ackTick(): number {
    return this.appliedTick;
  }

  /** Overflow threat warnings of the newest applied snapshot (PRD-105). */
  get warnings(): readonly ThreatWarning[] {
    return this.currentWarnings;
  }

  /**
   * Decodes one channel 2 snapshot, feeds the server clock and applies its
   * deltas against the acknowledged base. Returns the applied tick, or null
   * for a stale snapshot or one whose base is not in history.
   */
  apply(bytes: Uint8Array, arrivalMs: number): number | null {
    const snapshot = fromBinary(SnapshotSchema, bytes);
    this.clock.observe(snapshot.tick, arrivalMs);
    this.clock.observeAck(snapshot.ackTick, snapshot.tick);
    if (snapshot.tick <= this.appliedTick) return null;
    const base = this.history.get(snapshot.ackTick);
    if (base === undefined) return null;

    // A reliable spawn supplies the baseline even if its first update
    // didn't fit in the datagram. Share unchanged entries across ticks.
    const state = new Map(base);
    for (const update of snapshot.updates) {
      const current = {
        ...(state.get(update.entityId) ??
          this.spawns.get(update.entityId) ?? {
            x: 0,
            y: 0,
            z: 0,
            yaw: 0,
            slots: {},
          }),
      };
      const position = update.position;
      if (position.case === "absolute") {
        current.x = position.value.x;
        current.y = position.value.y;
        current.z = position.value.z;
      } else if (position.case === "delta") {
        // Delta arithmetic is signed 32-bit centimetre addition.
        current.x = (current.x + position.value.x) | 0;
        current.y = (current.y + position.value.y) | 0;
        current.z = (current.z + position.value.z) | 0;
      }
      if (update.yaw !== undefined) current.yaw = update.yaw & 0xff;
      if (update.appearance) current.slots = { ...update.appearance.slots };
      state.set(update.entityId, current);
    }

    // Omitted fields match the acknowledged tick, which can differ
    // from what we rendered on the previous tick.
    for (const [id, current] of state) {
      this.store.update(
        id,
        snapshot.tick,
        {
          pos: {
            x: metres(current.x),
            y: metres(current.y),
            z: metres(current.z),
          },
          yaw: yawRadians(current.yaw),
        },
        current.slots,
      );
    }

    this.history.set(snapshot.tick, state);
    this.appliedTick = snapshot.tick;
    this.currentWarnings = snapshot.warnings.map((warning) => ({
      tick: snapshot.tick,
      sourceId: warning.sourceId,
      direction: warning.direction,
    }));
    this.prune(snapshot.ackTick);
    return snapshot.tick;
  }

  /** Applies decoded channel 3 Spawn/Despawn lifecycle events (PRD-032). */
  applyEvents(events: ReliableEvents): void {
    for (const spawn of events.spawns) {
      if (this.spawns.has(spawn.entityId)) continue;
      const position = spawn.position ?? { x: 0, y: 0, z: 0 };
      this.spawns.set(spawn.entityId, {
        x: position.x,
        y: position.y,
        z: position.z,
        yaw: spawn.yaw,
        slots: { ...spawn.appearance?.slots },
      });
      this.store.spawn(
        spawn.entityId,
        {
          pos: {
            x: metres(position.x),
            y: metres(position.y),
            z: metres(position.z),
          },
          yaw: yawRadians(spawn.yaw),
        },
        { ...spawn.appearance?.slots },
      );
    }
    for (const { entityId } of events.despawns) {
      this.spawns.delete(entityId);
      for (const state of this.history.values()) state.delete(entityId);
      this.store.despawn(entityId);
    }
  }

  /** Decodes and applies a channel 3 ReliableEvents payload. */
  applyReliable(bytes: Uint8Array): void {
    this.applyEvents(fromBinary(ReliableEventsSchema, bytes));
  }

  /** Drops all snapshot state for a fresh session (reconnect). */
  reset(): void {
    this.spawns.clear();
    this.history.clear();
    this.history.set(0, new Map());
    this.appliedTick = 0;
    this.currentWarnings = [];
  }

  private prune(activeBase: number): void {
    for (const tick of [...this.history.keys()]) {
      if (tick !== 0 && tick !== activeBase && this.appliedTick - tick > HISTORY_TICKS) {
        this.history.delete(tick);
      }
    }
  }
}
