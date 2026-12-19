// Game-defined messages (PRD-082): `session.game.send(type, bytes)` and
// `session.game.on(type, ...)` for the messages a game crate defines in its own
// `.proto`. Any channel 3 frame that no built-in module claims arrives here.

import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, type GameplayPayload, type PendingEvent, encodeFrame } from "./frame.js";

/** One game-defined message from the server. */
export interface GameMessage {
  /** The game crate's message name, for example `game.RespawnRequest`. */
  type: string;
  /** Server tick that produced the message; 0 when none. */
  tick: number;
  /** The encoded message bytes, decoded with the game's own schema. */
  payload: Uint8Array;
}

/**
 * Game-defined messages in both directions over a joined full-host session.
 *
 * @situation exchange game-defined messages with the full host over a joined session
 * @requires npm i @threenative/backend
 * @example session.game.on("quest", (message) => console.log(message));
 */
export class Game extends Emitter<Record<string, GameMessage>> {
  private readonly write: (channel: number, data: Uint8Array) => void;

  constructor(send: (channel: number, data: Uint8Array) => void) {
    super();
    this.write = send;
  }

  /** Sends a game-defined message to the game crate's handler on channel 3. */
  send(type: string, bytes: Uint8Array): void {
    this.write(GAMEPLAY_CHANNEL, encodeFrame(type, bytes));
  }

  /** Delivers one unclaimed gameplay frame, ordered by its server tick. */
  receive(frame: GameplayPayload): PendingEvent[] {
    const detail: GameMessage = {
      type: frame.type,
      tick: frame.tick,
      payload: frame.payload,
    };
    return [{ tick: frame.tick, emit: () => this.emit(frame.type, detail) }];
  }
}
