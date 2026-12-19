// A lobby session (PRD-015): the gateway connection a session game opens with
// the login JWT and no character. It carries chat (whispers and friends reach
// it through `presence:{user}`) and matchmaking: party, queue, ready check and
// draft. It does not reconnect: open a new lobby after `disconnected`.

import { Chat } from "./api/chat.js";
import { CHAT_CHANNEL, GAMEPLAY_CHANNEL, decodeFrame } from "./api/frame.js";
import { Matchmaking } from "./api/matchmaking.js";
import { MmoError } from "./errors.js";
import type { MmoConnection } from "./transport/select.js";

// Same poll rate as `Session`: presence and draft turns feel instant.
const POLL_MS = 20;

/**
 * Lobby session without a character: party, queue, ready check, draft and chat over the gateway.
 *
 * @situation party up, queue, accept a ready check and draft heroes on the ThreeNative Backend full host
 * @requires npm i @threenative/backend
 * @example const lobby = await client.lobby(); lobby.matchmaking.queue("casual_5v5", "local");
 */
export class Lobby {
  /** Party, queue, ready check and draft calls and events. */
  readonly matchmaking: Matchmaking;
  /** Chat on channel 4 (whisper, party, global); `say` needs a world. */
  readonly chat: Chat;

  private readonly connection: MmoConnection;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly dropped = new Set<(reason: string | null) => void>();
  private closed = false;

  constructor(connection: MmoConnection) {
    this.connection = connection;
    const send = (channel: number, data: Uint8Array): void => {
      if (!this.connection.send(channel, data)) {
        throw new MmoError("queue_full", "the reliable send queue is full");
      }
    };
    this.matchmaking = new Matchmaking(send);
    this.chat = new Chat(send);
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  /** Gateway session id of the lobby connection. */
  get sessionId(): string {
    return this.connection.getStats().sessionId;
  }

  /** The connection dropped (kick, ban, gateway restart); the returned function unsubscribes. */
  onDisconnected(listener: (reason: string | null) => void): () => void {
    this.dropped.add(listener);
    return () => {
      this.dropped.delete(listener);
    };
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await this.connection.close();
  }

  private poll(): void {
    if (this.closed) return;
    const poll = this.connection.poll();
    for (const message of poll.messages) {
      if (message.channel === CHAT_CHANNEL) {
        this.chat.receive(message.data);
      } else if (message.channel === GAMEPLAY_CHANNEL) {
        const frame = decodeFrame(message.data);
        if (frame !== undefined) {
          this.matchmaking.handle(frame.type, frame.payload);
        }
      }
    }
    if (poll.disconnected) {
      this.closed = true;
      clearInterval(this.timer);
      for (const listener of this.dropped) listener(poll.reason);
    }
  }
}
