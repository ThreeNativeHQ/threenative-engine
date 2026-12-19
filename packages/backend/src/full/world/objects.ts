// Stateful zone objects (PRD-037): gate commands and the server's accepted gate
// states on reliable channel 3. The SDK keeps the newest (generation, revision)
// per object and ignores older frames, so a late or repeated state never wins.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { Emitter } from "../api/events.js";
import { GAMEPLAY_CHANNEL, type PendingEvent, encodeFrame } from "../api/frame.js";
import { ObjectCommandSchema, ObjectStateSchema } from "../gen/gameplay_pb.js";

/** The accepted state of one stateful zone object. */
export interface ObjectState {
  object: string;
  /** Raised by a world restart; its revisions start again. */
  generation: number;
  revision: number;
  /** Current collision profile, for example `open_gate`. */
  profile: string;
  /** Server tick the state took effect. */
  tick: number;
}

export interface ObjectEvents {
  /** A newer state of one object. */
  changed: ObjectState;
}

const STATE = "mmo.gameplay.ObjectState";

/**
 * Interactive world objects that the full host streams to a session.
 *
 * @situation track interactive world objects that the full host streams
 * @requires npm i @threenative/backend
 * @example session.objects.on("changed", (object) => console.log(object));
 */
export class ZoneObjects extends Emitter<ObjectEvents> {
  private readonly send: (channel: number, data: Uint8Array) => void;
  private readonly states = new Map<string, ObjectState>();
  private nextCommand = 1;

  constructor(send: (channel: number, data: Uint8Array) => void) {
    super();
    this.send = send;
  }

  /** The newest state of `object`, once the server sent one. */
  get(object: string): ObjectState | undefined {
    return this.states.get(object);
  }

  /** Every object state the server sent. */
  all(): ObjectState[] {
    return [...this.states.values()];
  }

  /**
   * Asks the server to switch `object` to `profile` at the revision this
   * client knows. The server applies it once, within reach, never on an
   * occupant; the answer is a `changed` event to every session.
   */
  command(object: string, profile: string): void {
    const command = create(ObjectCommandSchema, {
      object,
      commandId: BigInt(this.nextCommand),
      expectedRevision: BigInt(this.states.get(object)?.revision ?? 0),
      profile,
    });
    this.nextCommand += 1;
    this.send(
      GAMEPLAY_CHANNEL,
      encodeFrame("mmo.gameplay.ObjectCommand", toBinary(ObjectCommandSchema, command)),
    );
  }

  /** Claims `mmo.gameplay.ObjectState`; `undefined` for other frames. */
  handle(type: string, tick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (type !== STATE) return undefined;
    const message = fromBinary(ObjectStateSchema, payload);
    const state: ObjectState = {
      object: message.object,
      generation: Number(message.generation),
      revision: Number(message.revision),
      profile: message.profile,
      tick: Number(message.tick),
    };
    return [{ tick, emit: () => this.apply(state) }];
  }

  /** Keeps `state` when it is newer than the known one; true when it was. */
  apply(state: ObjectState): boolean {
    const known = this.states.get(state.object);
    const newer =
      known === undefined ||
      state.generation > known.generation ||
      (state.generation === known.generation && state.revision > known.revision);
    if (!newer) return false;
    this.states.set(state.object, state);
    this.emit("changed", state);
    return true;
  }
}
