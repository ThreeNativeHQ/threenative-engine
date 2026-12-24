// A lobby session (PRD-015): the gateway connection a session game opens with
// the login JWT and no character. It carries chat (whispers and friends reach
// it through `presence:{user}`) and matchmaking: party, queue, ready check and
// draft. It does not reconnect: open a new lobby after `disconnected`, or use
// `client.session()`, which does.

import { Chat } from "./api/chat.js";
import { CHAT_CHANNEL, GAMEPLAY_CHANNEL, type GameplayPayload, decodeFrame } from "./api/frame.js";
import { Matchmaking } from "./api/matchmaking.js";
import { Replies, serviceError } from "./api/replies.js";
import { Social } from "./api/social.js";
import { BackendFullError } from "./errors.js";
import type { MmoConnection } from "./transport/select.js";

// Same poll rate as `Session`: presence and draft turns feel instant.
const POLL_MS = 20;
const SERVICE_ERROR = "mmo.common.ServiceError";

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
  /** Friends by user id: list, request, accept, remove and block. */
  readonly social: Social;

  private readonly replies = new Replies();
  private readonly connection: MmoConnection;
  private readonly timer: ReturnType<typeof setInterval>;
  private readonly dropped = new Set<(reason: string | null) => void>();
  private closed = false;

  constructor(connection: MmoConnection, userId = "") {
    this.connection = connection;
    const send = (channel: number, data: Uint8Array): void => {
      if (!this.connection.send(channel, data)) {
        throw new BackendFullError("queue_full", "the reliable send queue is full");
      }
    };
    this.matchmaking = new Matchmaking(send);
    this.chat = new Chat(send);
    this.social = new Social(send, userId, this.replies);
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
    this.stop();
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
        if (frame !== undefined) this.route(frame);
      }
    }
    if (poll.disconnected) {
      this.stop();
      for (const listener of this.dropped) listener(poll.reason);
    }
  }

  private route(frame: GameplayPayload): void {
    if (frame.type === SERVICE_ERROR) {
      const { error, replyType } = serviceError(frame.payload);
      this.replies.fail(error, replyType);
      return;
    }
    if (this.matchmaking.handle(frame.type, frame.payload)) return;
    for (const event of this.social.handle(frame.type, frame.tick, frame.payload) ?? [])
      event.emit();
  }

  private stop(): void {
    this.closed = true;
    clearInterval(this.timer);
    this.replies.fail(new BackendFullError("unavailable", "the lobby is closed"));
  }
}
