// PRD-011 AC-3: under a 2 s stalled WebSocket, the SDK keeps at most one
// pending unreliable frame per channel and sends the newest one when it drains.

import { afterEach, describe, expect, it, vi } from "vitest";
import { connectWebSocket } from "../../../src/full/transport/ws.js";

const APPLICATION_PROTOCOL = "threenative-mmo/1";
const CHANNELS = [
  { id: 1, delivery: "unreliable" },
  { id: 2, delivery: "unreliable" },
  { id: 3, delivery: "reliable-ordered" },
  { id: 4, delivery: "reliable-ordered" },
] as const;
const LIMITS = {
  maxReliableMessageBytes: 65536,
  maxQueuedReliableBytes: 1048576,
  maxQueuedDatagrams: 256,
};
const OPTIONS = {
  applicationProtocol: APPLICATION_PROTOCOL,
  credential: "join-jwt-never-in-the-url",
  channels: CHANNELS,
  ...LIMITS,
};

const DATA = 16;

function encodeFrame(kind: number, channel: number, payload: Uint8Array): Uint8Array {
  const frame = new Uint8Array(8 + payload.length);
  frame[0] = 1;
  frame[1] = kind;
  frame[2] = channel >> 8;
  frame[3] = channel & 0xff;
  new DataView(frame.buffer).setUint32(4, payload.length, false);
  frame.set(payload, 8);
  return frame;
}

function welcome(): Uint8Array {
  return encodeFrame(
    2,
    0,
    new TextEncoder().encode(
      JSON.stringify({
        applicationProtocol: APPLICATION_PROTOCOL,
        sessionId: "0123456789abcdef0123456789abcdef",
        channels: CHANNELS,
        ...LIMITS,
      }),
    ),
  );
}

type Listener = (event: unknown) => void;

/** A WebSocket that can hold `bufferedAmount` high to simulate a stalled path. */
class FakeSocket {
  binaryType = "arraybuffer";
  bufferedAmount = 0;
  readonly sent: Uint8Array[] = [];
  private readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, listener: Listener): void {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  send(data: ArrayBuffer | ArrayBufferView): void {
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    const frame = new Uint8Array(bytes);
    this.sent.push(frame);
    // Answer the handshake like the gateway does, one binary message per frame.
    const kind = frame[1];
    if (kind === 1) {
      this.emit("message", { data: welcome().buffer });
    } else if (kind === 3) {
      const channel = (frame[2] ?? 0) * 256 + (frame[3] ?? 0);
      this.emit("message", {
        data: encodeFrame(4, channel, new Uint8Array()).buffer,
      });
    }
  }

  close(): void {
    this.emit("close", { code: 1000, reason: "" });
  }

  open(): void {
    this.emit("open", {});
  }

  private emit(type: string, event: unknown): void {
    queueMicrotask(() => {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    });
  }
}

function dataFrames(socket: FakeSocket): { channel: number; payload: string }[] {
  const decoder = new TextDecoder();
  return socket.sent
    .filter((frame) => frame[1] === DATA)
    .map((frame) => {
      const channel = (frame[2] ?? 0) * 256 + (frame[3] ?? 0);
      const length = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(
        4,
        false,
      );
      return {
        channel,
        payload: decoder.decode(frame.slice(8, 8 + length)),
      };
    });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("ws-coalesce", () => {
  it("keeps one input frame per unreliable channel during a 2 s stall", async () => {
    const socket = new FakeSocket();
    socket.open();
    const connection = await connectWebSocket("https://localhost:4433/", OPTIONS, () => socket);
    expect(connection.getStats().transport).toBe("websocket");
    expect(connection.getStats().sessionId).toBe("0123456789abcdef0123456789abcdef");
    expect(dataFrames(socket)).toEqual([]);

    vi.useFakeTimers();
    try {
      // A frame already handed to the path never drains: the SDK must coalesce.
      socket.bufferedAmount = 1024;
      const encoder = new TextEncoder();
      for (let seq = 0; seq < 40; seq += 1) {
        connection.send(1, encoder.encode(`input-${seq}`));
        connection.send(2, encoder.encode(`snapshot-${seq}`));
        await vi.advanceTimersByTimeAsync(50);
      }

      expect(connection.getStats().queuedDatagrams).toBe(2);
      expect(dataFrames(socket)).toEqual([]);

      socket.bufferedAmount = 0;
      await vi.advanceTimersByTimeAsync(10);
      expect(dataFrames(socket)).toEqual([
        { channel: 1, payload: "input-39" },
        { channel: 2, payload: "snapshot-39" },
      ]);
      expect(connection.getStats().queuedDatagrams).toBe(0);
    } finally {
      await connection.close();
    }
  });
});
