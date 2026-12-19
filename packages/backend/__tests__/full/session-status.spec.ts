// PRD-110 SES-02: the SDK session reports queued, resumed (reconnected) and
// terminal status during a reconnect, and cancelling a queued wait ends it
// without a terminal status.

import type { INetworkMessage, INetworkPoll } from "@threenative/core/net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MmoError } from "../../src/full/errors.js";
import { Session } from "../../src/full/session.js";
import type { IMmoNetworkStats, MmoConnection } from "../../src/full/transport/select.js";

const { connectTransport } = vi.hoisted(() => ({ connectTransport: vi.fn() }));
vi.mock("../../src/full/transport/select.js", () => ({ connectTransport }));

class FakeConnection implements MmoConnection {
  closed = false;
  private reported = false;
  private readonly id: string;
  readonly sent: { channel: number; data: Uint8Array }[] = [];
  incoming: INetworkMessage[] = [];

  constructor(id: string) {
    this.id = id;
  }

  send(channel: number, data: Uint8Array): boolean {
    this.sent.push({ channel, data });
    return true;
  }

  poll(): INetworkPoll {
    const messages = this.incoming;
    this.incoming = [];
    if (!this.closed || this.reported) {
      return { messages, disconnected: false, reason: null };
    }
    this.reported = true;
    return { messages, disconnected: true, reason: "gateway restart" };
  }

  getStats(): IMmoNetworkStats {
    return {
      transport: "websocket",
      state: this.closed ? "closed" : "connected",
      sessionId: this.id,
      maxDatagramPayload: 1_200,
      maxReliableMessageBytes: 65_536,
      maxQueuedReliableBytes: 1_048_576,
      maxQueuedDatagrams: 256,
      queuedReliableBytes: 0,
      queuedDatagrams: 0,
      droppedDatagrams: 0,
      rttMs: null,
    };
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }
}

function sessionWith(
  connection: FakeConnection,
  mintJoinToken: ConstructorParameters<typeof Session>[0]["mintJoinToken"],
): Session {
  return new Session({
    gatewayUrl: "https://gateway.test/",
    characterId: "char-1",
    connection,
    transport: "websocket",
    mintJoinToken,
  });
}

describe("session status events (SES-02)", () => {
  afterEach(() => {
    vi.useRealTimers();
    connectTransport.mockReset();
  });

  it("rejects pending reads immediately on close", async () => {
    vi.useFakeTimers();
    const session = sessionWith(new FakeConnection("one"), async () => "jwt");
    const result = session.inventory.load().catch((error) => error.code);
    await session.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe("disconnected");
  });

  it("removes only the failed read when a reliable send throws or hits capacity", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection("one");
    const session = sessionWith(connection, async () => "jwt");
    const send = vi.spyOn(connection, "send");
    const first = session.inventory.load().catch((error) => error.code);
    send.mockImplementationOnce(() => {
      throw new Error("closed");
    });
    await expect(session.inventory.load()).rejects.toThrow("closed");
    expect(vi.getTimerCount()).toBe(2); // poll and first read
    send.mockReturnValueOnce(false);
    const full = session.mail.list().catch((error) => error.code);
    await session.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await full).toBe("queue_full");
    expect(await first).toBe("disconnected");
  });

  it("reports reconnecting, each queued answer and the resumed session", async () => {
    vi.useFakeTimers();
    const first = new FakeConnection("session-1");
    connectTransport.mockResolvedValueOnce(new FakeConnection("session-2"));
    const session = sessionWith(first, (wait) => {
      wait?.onQueued?.({ position: 3, retryAfterMs: 1000 });
      wait?.onQueued?.({ position: 1, retryAfterMs: 500 });
      return Promise.resolve("join-jwt");
    });
    const events: string[] = [];
    session.on("reconnecting", (detail) => events.push(`reconnecting#${detail.attempt}`));
    session.on("queued", (status) => events.push(`queued@${status.position}`));
    session.on("reconnected", (detail) => events.push(`reconnected:${detail.sessionId}`));
    session.on("disconnected", (detail) => events.push(`disconnected:${detail.code}`));

    first.closed = true;
    await vi.advanceTimersByTimeAsync(20);
    expect(events).toEqual(["reconnecting#1"]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(events).toEqual(["reconnecting#1", "queued@3", "queued@1", "reconnected:session-2"]);
    expect(session.sessionId).toBe("session-2");
    expect(connectTransport).toHaveBeenCalledTimes(1);
    await session.close();
  });

  it("emits the terminal disconnected status when the join token is refused", async () => {
    vi.useFakeTimers();
    const first = new FakeConnection("session-1");
    const session = sessionWith(first, () =>
      Promise.reject(new MmoError("not_found", "character deleted")),
    );
    const events: string[] = [];
    session.on("reconnecting", () => events.push("reconnecting"));
    session.on("reconnected", (detail) => events.push(`reconnected:${detail.sessionId}`));
    session.on("disconnected", (detail) => events.push(`disconnected:${detail.code}`));

    first.closed = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(events).toEqual(["reconnecting", "disconnected:not_found"]);
    expect(session.sessionId).toBe("session-1");
    expect(connectTransport).not.toHaveBeenCalled();
    await session.close();
  });

  it("cancels a queued wait without a terminal status", async () => {
    vi.useFakeTimers();
    const first = new FakeConnection("session-1");
    let signal: AbortSignal | undefined;
    const session = sessionWith(
      first,
      (wait) =>
        new Promise((_resolve, reject) => {
          wait?.onQueued?.({ position: 0, retryAfterMs: 5_000 });
          signal = wait?.signal;
          signal?.addEventListener("abort", () =>
            reject(new MmoError("cancelled", "the join wait was cancelled")),
          );
        }),
    );
    const events: string[] = [];
    session.on("reconnecting", () => events.push("reconnecting"));
    session.on("queued", (status) => events.push(`queued@${status.position}`));
    session.on("disconnected", (detail) => events.push(`disconnected:${detail.code}`));

    first.closed = true;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(events).toEqual(["reconnecting", "queued@0"]);
    await session.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(signal?.aborted).toBe(true);
    expect(events).toEqual(["reconnecting", "queued@0"]);
    expect(connectTransport).not.toHaveBeenCalled();
  });
});
