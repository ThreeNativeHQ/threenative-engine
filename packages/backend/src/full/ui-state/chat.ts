// Headless chat state (PRD-089): slash commands into a channel and text, the
// last whisper sender for `/r`, and 200 lines kept per channel. Plain
// TypeScript, no React: every game's chat window starts from it.

import { ChatChannel } from "../api/chat.js";

export { ChatChannel };

/** Server limit on one chat message (PRD-060). */
export const CHAT_MAX_CHARS = 500;
/** Scrollback kept per channel. */
export const CHAT_LINES_PER_CHANNEL = 200;

/** The chat window tabs: General holds say, zone and global. */
export type ChatTab = "general" | "party" | "guild" | "whispers";

/** One scrollback line: a chat message or a system line such as `offline`. */
export interface ChatLine {
  readonly seq: number;
  readonly kind: "message" | "system";
  readonly channel: ChatChannel;
  /** Sender character id; empty for a system line. */
  readonly from: string;
  /** Whisper recipient character id; empty for the other channels. */
  readonly to: string;
  readonly text: string;
}

/** One parse result: a sendable channel/target/text or why nothing is sent. */
export type ChatParse =
  | {
      readonly ok: true;
      readonly channel: ChatChannel;
      /** Whisper target: the typed name or the `/r` reply character id. */
      readonly target: string;
      readonly text: string;
    }
  | {
      readonly ok: false;
      readonly code: "empty" | "no_target" | "unknown" | "too_long";
    };

/** One incoming server message (`chat.message`), or this client's own line. */
export interface IncomingChat {
  readonly channel: ChatChannel;
  /** Sender character id. */
  readonly from: string;
  /** Whisper recipient character id; absent for the other channels. */
  readonly to?: string;
  readonly text: string;
}

/** The slash commands of the chat window (PRD-089). */
const CHANNELS: Readonly<Record<string, ChatChannel>> = {
  "/s": ChatChannel.SAY,
  "/z": ChatChannel.ZONE,
  "/g": ChatChannel.GLOBAL,
  "/p": ChatChannel.PARTY,
  "/gu": ChatChannel.GUILD,
};

/**
 * The tab one channel shows in.
 *
 * @situation pick the chat tab that shows a full-host chat channel
 * @requires npm i @threenative/backend
 * @example const tab = tabOf(ChatChannel.Guild);
 */
export function tabOf(channel: ChatChannel): ChatTab {
  switch (channel) {
    case ChatChannel.PARTY:
      return "party";
    case ChatChannel.GUILD:
      return "guild";
    case ChatChannel.WHISPER:
      return "whispers";
    default:
      return "general";
  }
}

/** Splits `name rest` at the first run of whitespace. */
function splitFirst(value: string): [string, string] {
  const match = /\s+/.exec(value);
  if (match === null) return [value, ""];
  return [value.slice(0, match.index), value.slice(match.index).trim()];
}

/**
 * Chat window state: tabs, history and unread counts from full-host chat events.
 *
 * @situation keep chat tabs and history for a full-host chat window
 * @requires npm i @threenative/backend
 * @example const chat = new ChatState();
 */
export class ChatState {
  private readonly scrolled = new Map<ChatChannel, ChatLine[]>();
  private readonly listeners = new Set<() => void>();
  private seq = 0;
  private version = 0;
  private whisperFrom = "";

  /** The last character that whispered this player; `/r` replies to it. */
  get lastWhisperFrom(): string {
    return this.whisperFrom;
  }

  /** Bumped on every change, for `useSyncExternalStore`. */
  get snapshot(): number {
    return this.version;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Parses one input line: `/s /z /g /p /gu <text>`, `/w <name> <text>`,
   * `/r <text>` or plain text on the open tab's channel (plain text in the
   * Whispers tab replies to the last whisper sender).
   */
  parse(input: string, plainChannel: ChatChannel = ChatChannel.SAY): ChatParse {
    const trimmed = input.trim();
    if (trimmed === "") return { ok: false, code: "empty" };
    if (!trimmed.startsWith("/")) {
      if (plainChannel === ChatChannel.WHISPER) {
        return this.whisper(this.whisperFrom, trimmed);
      }
      const parsed = this.text(plainChannel, trimmed);
      return parsed;
    }
    const [command = "", rest] = splitFirst(trimmed);
    const channel = CHANNELS[command];
    if (channel !== undefined) return this.text(channel, rest);
    if (command === "/w") {
      const [name, text] = splitFirst(rest);
      if (name === "") return { ok: false, code: "no_target" };
      return this.whisper(name, text);
    }
    if (command === "/r") return this.whisper(this.whisperFrom, rest);
    return { ok: false, code: "unknown" };
  }

  /** Records one incoming server message; a whisper becomes the `/r` target. */
  receive(message: IncomingChat): void {
    if (message.channel === ChatChannel.WHISPER && message.from !== "") {
      this.whisperFrom = message.from;
    }
    this.push({
      kind: "message",
      channel: message.channel,
      from: message.from,
      to: message.to ?? "",
      text: message.text,
    });
  }

  /** Records this client's own line; the server does not echo whispers. */
  sent(channel: ChatChannel, from: string, to: string, text: string): void {
    this.push({ kind: "message", channel, from, to, text });
  }

  /** Adds a system line, such as a server error code, to `channel`. */
  system(channel: ChatChannel, code: string): void {
    this.push({
      kind: "system",
      channel,
      from: "",
      to: "",
      text: code,
    });
  }

  /** Lines of one channel, oldest first; at most 200. */
  lines(channel: ChatChannel): readonly ChatLine[] {
    return this.scrolled.get(channel) ?? [];
  }

  /** Every line of one tab, in arrival order (General: say, zone, global). */
  tabLines(tab: ChatTab): readonly ChatLine[] {
    const merged: ChatLine[] = [];
    for (const [channel, lines] of this.scrolled) {
      if (tabOf(channel) === tab) merged.push(...lines);
    }
    return merged.sort((left, right) => left.seq - right.seq);
  }

  private text(channel: ChatChannel, text: string): ChatParse {
    if (text === "") return { ok: false, code: "empty" };
    if (text.length > CHAT_MAX_CHARS) return { ok: false, code: "too_long" };
    return { ok: true, channel, target: "", text };
  }

  private whisper(target: string, text: string): ChatParse {
    if (target === "") return { ok: false, code: "no_target" };
    if (text === "") return { ok: false, code: "empty" };
    if (text.length > CHAT_MAX_CHARS) return { ok: false, code: "too_long" };
    return { ok: true, channel: ChatChannel.WHISPER, target, text };
  }

  private push(line: Omit<ChatLine, "seq">): void {
    this.seq += 1;
    const list = this.scrolled.get(line.channel) ?? [];
    list.push({ ...line, seq: this.seq });
    if (list.length > CHAT_LINES_PER_CHANNEL) {
      list.splice(0, list.length - CHAT_LINES_PER_CHANNEL);
    }
    this.scrolled.set(line.channel, list);
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}
