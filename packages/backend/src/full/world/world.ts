// Entity sync for one joined character (PRD-081): channel 2 delta snapshots,
// channel 3 Spawn/Despawn/Correction, local movement and the render clock.

import { fromBinary } from "@bufbuild/protobuf";
import { ReliableEventsSchema } from "../gen/snapshot_pb.js";
import { CorrectionSchema } from "../gen/world_pb.js";
import { ServerClock } from "./clock.js";
import { type CorrectedEvent, LocalMovement, type Move } from "./movement.js";
import { SnapshotStream, type ThreatWarning } from "./snapshot.js";
import { EntityStore } from "./store.js";

export interface WorldOptions {
  /** Sends one encoded frame on channel 1 (inputs) or 3 (events). */
  send: (channel: number, data: Uint8Array) => void;
  /** Local clock in ms for arrival and rendering; `Date.now` by default. */
  now?: () => number;
}

/**
 * The world view a game renders: `store.get(id).renderTransform(now)` for
 * remote entities and `own` for the local character. The SDK never touches a
 * renderer (PRD-081).
 *
 * @situation read a full-host world session's entities, clock and movement in one object
 * @requires npm i @threenative/backend
 * @example const entities = session.world.store;
 */
export class WorldClient {
  readonly clock = new ServerClock();
  readonly store: EntityStore;
  readonly own: LocalMovement;
  /** Channel byte counters for a debug net HUD (PRD-083); totals since the session opened. */
  readonly stats = { snapshotBytes: 0, snapshotFrames: 0, reliableBytes: 0 };
  private readonly snapshots: SnapshotStream;
  private readonly now: () => number;

  constructor(options: WorldOptions) {
    this.now = options.now ?? (() => Date.now());
    this.store = new EntityStore(this.clock);
    this.snapshots = new SnapshotStream(this.store, this.clock);
    this.own = new LocalMovement({
      send: options.send,
      clock: this.clock,
      now: this.now,
    });
  }

  /** Sends the local move, at most once per 20 Hz tick (PRD-031). */
  sendMove(move: Move): void {
    this.own.sendMove(move);
  }

  /** Overflow threat warnings from the newest applied snapshot (PRD-105). */
  get warnings(): readonly ThreatWarning[] {
    return this.snapshots.warnings;
  }

  /** Flushes a coalesced move when its 20 Hz slot is due. */
  tick(now = this.now()): void {
    this.own.tick(now);
  }

  on(event: "corrected", listener: (detail: CorrectedEvent) => void): () => void {
    return this.own.on(event, listener);
  }

  /** Routes one received transport frame to its channel handler. */
  receive(channel: number, data: Uint8Array, now = this.now()): void {
    if (channel === 2) {
      this.stats.snapshotBytes += data.byteLength;
      this.stats.snapshotFrames += 1;
      this.snapshots.apply(data, now);
      this.own.ackTick = this.snapshots.ackTick;
      return;
    }
    if (channel === 3) {
      this.stats.reliableBytes += data.byteLength;
      this.receiveReliable(data);
    }
  }

  /** A fresh session after a reconnect: the world re-sends every visible Spawn. */
  reset(): void {
    this.store.clear();
    this.snapshots.reset();
    this.clock.reset();
    this.own.reset();
  }

  private receiveReliable(data: Uint8Array): void {
    try {
      this.snapshots.applyEvents(fromBinary(ReliableEventsSchema, data));
      return;
    } catch {
      // Channel 3 has no type envelope until the PRD-082 codec: a payload
      // that does not decode as ReliableEvents is a movement Correction
      // (PRD-031). Field 1 is a message in one and a varint in the other,
      // so the two never decode as each other.
    }
    try {
      const correction = fromBinary(CorrectionSchema, data);
      const pos = correction.pos;
      this.own.applyCorrection({
        seq: correction.seq,
        pos: { x: pos?.x ?? 0, y: pos?.y ?? 0, z: pos?.z ?? 0 },
      });
    } catch {
      // An unknown reliable frame; gameplay envelopes are decoded by the
      // session before this (PRD-082).
    }
  }
}
