import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { Chat } from "../../../src/full/api/chat.js";
import { CHAT_CHANNEL } from "../../../src/full/api/frame.js";
import {
  ChatChannel,
  ChatErrorSchema,
  ChatMessageSchema,
  ChatSendSchema,
} from "../../../src/full/gen/social_pb.js";

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const chat = new Chat((channel, data) => sent.push({ channel, data }));
  return { sent, chat };
}

describe("chat API (PRD-082 AC-3)", () => {
  it("sends ChatSend on channel 4 for every channel and a whisper", () => {
    const { sent, chat } = harness();
    chat.send(ChatChannel.SAY, "hello nearby");
    chat.send(ChatChannel.ZONE, "hello zone");
    chat.send(ChatChannel.GLOBAL, "hello world");
    chat.send(ChatChannel.PARTY, "hello party");
    chat.send(ChatChannel.GUILD, "hello guild");
    chat.whisper("char-b", "psst");

    expect(sent.map((frame) => frame.channel)).toEqual([
      CHAT_CHANNEL,
      CHAT_CHANNEL,
      CHAT_CHANNEL,
      CHAT_CHANNEL,
      CHAT_CHANNEL,
      CHAT_CHANNEL,
    ]);
    const decoded = sent.map((frame) => fromBinary(ChatSendSchema, frame.data));
    expect(decoded[0]).toMatchObject({
      channel: ChatChannel.SAY,
      text: "hello nearby",
      target: "",
    });
    expect(decoded[1]?.channel).toBe(ChatChannel.ZONE);
    expect(decoded[2]?.channel).toBe(ChatChannel.GLOBAL);
    expect(decoded[3]?.channel).toBe(ChatChannel.PARTY);
    expect(decoded[4]?.channel).toBe(ChatChannel.GUILD);
    expect(decoded[5]).toMatchObject({
      channel: ChatChannel.WHISPER,
      text: "psst",
      target: "char-b",
    });
  });

  it("decodes a whisper ChatMessage into a message event", () => {
    const { chat } = harness();
    const messages: unknown[] = [];
    chat.on("message", (message) => messages.push(message));
    chat.receive(
      toBinary(
        ChatMessageSchema,
        create(ChatMessageSchema, {
          channel: ChatChannel.WHISPER,
          from: "char-a",
          text: "psst",
          to: "char-b",
        }),
      ),
    );
    expect(messages).toEqual([
      {
        channel: ChatChannel.WHISPER,
        from: "char-a",
        text: "psst",
        to: "char-b",
      },
    ]);
  });

  it("decodes a ChatError into an error event, not a message", () => {
    const { chat } = harness();
    const messages: unknown[] = [];
    const errors: unknown[] = [];
    chat.on("message", (message) => messages.push(message));
    chat.on("error", (error) => errors.push(error));
    chat.receive(
      toBinary(
        ChatErrorSchema,
        create(ChatErrorSchema, {
          channel: ChatChannel.WHISPER,
          code: "offline",
        }),
      ),
    );
    expect(messages).toEqual([]);
    expect(errors).toEqual([{ channel: ChatChannel.WHISPER, code: "offline" }]);
  });
});
