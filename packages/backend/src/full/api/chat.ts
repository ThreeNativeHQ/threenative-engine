// Chat (PRD-060, PRD-082): `say`, `zone`, `global`, `whisper`, `party` and
// `guild` on reliable channel 4, plus the server's `message` and `error` frames.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import {
  ChatChannel,
  ChatErrorSchema,
  ChatMessageSchema,
  ChatSendSchema,
} from "../gen/social_pb.js";
import { Emitter } from "./events.js";
import { CHAT_CHANNEL } from "./frame.js";

export { ChatChannel };

export interface ChatMessageEvent {
  channel: ChatChannel;
  /** Sender character id. */
  from: string;
  text: string;
  /** Whisper recipient character id; empty for the other channels. */
  to: string;
}

export interface ChatErrorEvent {
  channel: ChatChannel;
  /** `rate_limited`, `muted`, `too_long`, `offline`, `blocked` or `invalid`. */
  code: string;
}

export interface ChatEvents {
  message: ChatMessageEvent;
  error: ChatErrorEvent;
}

/**
 * Chat channel of a joined full-host session: sends messages and emits received ones.
 *
 * @situation send and receive chat messages in a full-host game session
 * @requires npm i @threenative/backend
 * @example session.chat.send(ChatChannel.SAY, "hello");
 */
export class Chat extends Emitter<ChatEvents> {
  private readonly send_: (channel: number, data: Uint8Array) => void;

  constructor(send: (channel: number, data: Uint8Array) => void) {
    super();
    this.send_ = send;
  }

  /** Sends `text` on `channel` (say, zone, global, party or guild). */
  send(channel: ChatChannel, text: string): void {
    this.write(channel, text, "");
  }

  /**
   * Whispers `text` to `target`: the recipient's character id
   * (`ChatSend.target`). Names resolve to ids through
   * `Characters.lookup` (`GET /characters/directory`).
   */
  whisper(target: string, text: string): void {
    this.write(ChatChannel.WHISPER, text, target);
  }

  /** Decodes one channel 4 frame: a `ChatMessage` or a `ChatError`. */
  receive(data: Uint8Array): void {
    try {
      const message = fromBinary(ChatMessageSchema, data);
      // A rejected send has no text; every ChatMessage the server sends has one.
      if (message.text !== "") {
        this.emit("message", {
          channel: message.channel,
          from: message.from,
          text: message.text,
          to: message.to,
        });
        return;
      }
    } catch {
      // Not a ChatMessage; try the error frame.
    }
    try {
      const error = fromBinary(ChatErrorSchema, data);
      this.emit("error", { channel: error.channel, code: error.code });
    } catch {
      // An unknown channel 4 frame is ignored, like the world ignores bad frames.
    }
  }

  private write(channel: ChatChannel, text: string, target: string): void {
    this.send_(
      CHAT_CHANNEL,
      toBinary(ChatSendSchema, create(ChatSendSchema, { channel, text, target })),
    );
  }
}
