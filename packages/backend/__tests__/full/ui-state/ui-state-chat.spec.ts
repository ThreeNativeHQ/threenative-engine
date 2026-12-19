// PRD-089 AC-2 (SDK half): the chat parser maps every slash command to the
// right channel, keeps the last whisper sender for `/r` and keeps 200 lines per
// channel.

import { describe, expect, it } from "vitest";
import { ChatChannel } from "../../../src/full/api/chat.js";
import {
  CHAT_LINES_PER_CHANNEL,
  CHAT_MAX_CHARS,
  ChatState,
} from "../../../src/full/ui-state/chat.js";

describe("chat parser (PRD-089 AC-2)", () => {
  it("maps every slash command to its channel and text", () => {
    const chat = new ChatState();
    const cases: Array<[string, ChatChannel, string]> = [
      ["/s hello there", ChatChannel.SAY, "hello there"],
      ["/z any mage here", ChatChannel.ZONE, "any mage here"],
      ["/g lfg dungeon", ChatChannel.GLOBAL, "lfg dungeon"],
      ["/p pull in 10", ChatChannel.PARTY, "pull in 10"],
      ["/gu raid friday", ChatChannel.GUILD, "raid friday"],
    ];
    for (const [input, channel, text] of cases) {
      expect(chat.parse(input), input).toEqual({
        ok: true,
        channel,
        target: "",
        text,
      });
    }
  });

  it("sends /w <name> to the whisper channel with that target", () => {
    const chat = new ChatState();
    expect(chat.parse("/w Bob hi there")).toEqual({
      ok: true,
      channel: ChatChannel.WHISPER,
      target: "Bob",
      text: "hi there",
    });
    expect(chat.parse("/w Bob")).toEqual({ ok: false, code: "empty" });
    expect(chat.parse("/w")).toEqual({ ok: false, code: "no_target" });
  });

  it("replies with /r to the last whisper sender", () => {
    const chat = new ChatState();
    expect(chat.parse("/r hello")).toEqual({ ok: false, code: "no_target" });
    chat.receive({
      channel: ChatChannel.WHISPER,
      from: "char-bob",
      to: "char-me",
      text: "psst",
    });
    expect(chat.lastWhisperFrom).toBe("char-bob");
    expect(chat.parse("/r hello back")).toEqual({
      ok: true,
      channel: ChatChannel.WHISPER,
      target: "char-bob",
      text: "hello back",
    });
    // A message on another channel never becomes the reply target.
    chat.receive({
      channel: ChatChannel.PARTY,
      from: "char-cara",
      text: "pull",
    });
    expect(chat.lastWhisperFrom).toBe("char-bob");
    // Plain text in the Whispers tab is a reply too.
    expect(chat.parse("still here", ChatChannel.WHISPER)).toEqual({
      ok: true,
      channel: ChatChannel.WHISPER,
      target: "char-bob",
      text: "still here",
    });
  });

  it("plain text goes to the open tab channel; unknown commands and empty input fail", () => {
    const chat = new ChatState();
    expect(chat.parse("  hello world  ")).toEqual({
      ok: true,
      channel: ChatChannel.SAY,
      target: "",
      text: "hello world",
    });
    expect(chat.parse("for the horde", ChatChannel.PARTY)).toEqual({
      ok: true,
      channel: ChatChannel.PARTY,
      target: "",
      text: "for the horde",
    });
    expect(chat.parse("   ")).toEqual({ ok: false, code: "empty" });
    expect(chat.parse("/x boom")).toEqual({ ok: false, code: "unknown" });
    expect(chat.parse("/s")).toEqual({ ok: false, code: "empty" });
  });

  it("keeps the newest 200 lines per channel and records system lines", () => {
    const chat = new ChatState();
    for (let index = 0; index < CHAT_LINES_PER_CHANNEL + 50; index += 1) {
      chat.receive({
        channel: ChatChannel.SAY,
        from: "char-a",
        text: `line ${index}`,
      });
    }
    const lines = chat.lines(ChatChannel.SAY);
    expect(lines).toHaveLength(CHAT_LINES_PER_CHANNEL);
    expect(lines[0]?.text).toBe("line 50");
    expect(lines.at(-1)?.text).toBe(`line ${CHAT_LINES_PER_CHANNEL + 49}`);
    expect(chat.lines(ChatChannel.PARTY)).toHaveLength(0);
    chat.system(ChatChannel.WHISPER, "offline");
    expect(chat.lines(ChatChannel.WHISPER)).toEqual([
      {
        seq: expect.any(Number),
        kind: "system",
        channel: ChatChannel.WHISPER,
        from: "",
        to: "",
        text: "offline",
      },
    ]);
  });

  it("groups say, zone and global into the General tab in arrival order", () => {
    const chat = new ChatState();
    chat.receive({ channel: ChatChannel.ZONE, from: "a", text: "zone" });
    chat.receive({ channel: ChatChannel.SAY, from: "b", text: "say" });
    chat.receive({ channel: ChatChannel.GLOBAL, from: "c", text: "global" });
    chat.receive({ channel: ChatChannel.PARTY, from: "d", text: "party" });
    expect(chat.tabLines("general").map((line) => line.text)).toEqual(["zone", "say", "global"]);
    expect(chat.tabLines("party").map((line) => line.text)).toEqual(["party"]);
    expect(chat.tabLines("guild")).toHaveLength(0);
    expect(chat.tabLines("whispers")).toHaveLength(0);
  });

  it("exposes the server character limit for the input counter", () => {
    expect(CHAT_MAX_CHARS).toBe(500);
    const chat = new ChatState();
    expect(chat.parse(`/s ${"x".repeat(CHAT_MAX_CHARS + 1)}`)).toEqual({
      ok: false,
      code: "too_long",
    });
  });
});
