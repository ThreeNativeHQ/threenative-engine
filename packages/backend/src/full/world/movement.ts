// The local character (PRD-081): one movement input per 20 Hz server tick, and
// a server Correction that snaps the local position in the same frame.

import { create, toBinary } from "@bufbuild/protobuf";
import { MoveInputSchema, Vec3Schema } from "../gen/world_pb.js";
import type { ServerClock } from "./clock.js";
import type { Transform, Vec3 } from "./types.js";

/** One movement input per server tick (D1: 20 Hz), not per rendered frame. */
export const MOVE_INTERVAL_MS = 50;

/** What the game sends each tick (PRD-031). */
export interface Move {
  /** Local position in metres. */
  pos: Vec3;
  /** Facing in radians (three.js convention). */
  yaw: number;
  /** Bitfield: 1 walk, 2 run, 4 jump, 8 fall, 16 swim (PRD-031). */
  flags?: number;
}

export interface CorrectedEvent {
  /** Sequence of the rejected input (PRD-031). */
  seq: number;
  /** Authoritative position in metres. */
  pos: Vec3;
}

export interface LocalMovementOptions {
  /** Sends one encoded channel 1 frame. */
  send: (channel: number, data: Uint8Array) => void;
  clock: ServerClock;
  /** Local clock in ms; `Date.now` by default. */
  now?: () => number;
}

/**
 * Client-side prediction of the local character, reconciled with full-host corrections.
 *
 * @situation predict local player movement and accept full-host corrections
 * @requires npm i @threenative/backend
 * @example const movement = new LocalMovement(options); // a WorldClient owns one
 */
export class LocalMovement {
  /** Local character position; a Correction rewrites it immediately. */
  pos: Vec3 = { x: 0, y: 0, z: 0 };
  yaw = 0;
  flags = 0;
  /** Sequence of the last sent input (`uint32`). */
  seq = 0;
  /** Newest applied snapshot tick, acknowledged in the next input. */
  ackTick = 0;

  private pending: Move | null = null;
  private nextSendAt = Number.NEGATIVE_INFINITY;
  private readonly listeners = {
    corrected: new Set<(detail: CorrectedEvent) => void>(),
  };
  private readonly send: (channel: number, data: Uint8Array) => void;
  private readonly clock: ServerClock;
  private readonly now: () => number;

  constructor(options: LocalMovementOptions) {
    this.send = options.send;
    this.clock = options.clock;
    this.now = options.now ?? (() => Date.now());
  }

  reset(): void {
    this.pending = null;
    this.nextSendAt = Number.NEGATIVE_INFINITY;
    this.ackTick = 0;
  }

  transform(): Transform {
    return { pos: { ...this.pos }, yaw: this.yaw };
  }

  /**
   * Records the newest move intent and sends it, coalescing to one input per
   * 20 Hz tick: calling this every rendered frame never floods channel 1.
   */
  sendMove(move: Move, now = this.now()): void {
    this.pending = {
      pos: { ...move.pos },
      yaw: move.yaw,
      flags: move.flags ?? 0,
    };
    if (now >= this.nextSendAt) this.flush(now);
  }

  /** Flushes a coalesced move once its 20 Hz slot is due. */
  tick(now = this.now()): void {
    if (this.pending !== null && now >= this.nextSendAt) this.flush(now);
  }

  /**
   * A server Correction (PRD-031) snaps the local character now, so the very
   * same frame renders the corrected position, and emits `corrected`.
   */
  applyCorrection(correction: CorrectedEvent): void {
    this.pos = { ...correction.pos };
    if (this.pending !== null) {
      // The next 20 Hz input must not resend the rejected position.
      this.pending = { ...this.pending, pos: { ...correction.pos } };
    }
    for (const listener of this.listeners.corrected) {
      listener({ seq: correction.seq, pos: { ...correction.pos } });
    }
  }

  on(event: "corrected", listener: (detail: CorrectedEvent) => void): () => void {
    const listeners = this.listeners[event];
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  private flush(now: number): void {
    const move = this.pending;
    if (move === null) return;
    this.pending = null;
    this.pos = { ...move.pos };
    this.yaw = move.yaw;
    this.flags = move.flags ?? 0;
    this.seq = (this.seq + 1) >>> 0;
    this.nextSendAt = now + MOVE_INTERVAL_MS;
    if (this.ackTick > 0) this.clock.sent(this.ackTick, now);
    this.send(
      1,
      toBinary(
        MoveInputSchema,
        create(MoveInputSchema, {
          seq: this.seq,
          ackTick: this.ackTick,
          pos: create(Vec3Schema, this.pos),
          yaw: this.yaw,
          moveFlags: this.flags,
        }),
      ),
    );
  }
}
