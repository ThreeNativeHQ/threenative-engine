// PRD-015: `backend.lobby()` opens a lobby session with the login JWT and no
// character, and routes channel 3 matchmaking pushes to `lobby.matchmaking`.

import { create, toBinary } from "@bufbuild/protobuf";
import type { INetworkMessage, INetworkPoll } from "@threenative/core/net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GAMEPLAY_CHANNEL, encodeFrame } from "../../src/full/api/frame.js";
import { createMmoClient } from "../../src/full/client.js";
import { PresenceChangedSchema, PresenceState } from "../../src/full/gen/matchmaking_pb.js";
import type { IMmoNetworkStats, MmoConnection } from "../../src/full/transport/select.js";

const { connectTransport } = vi.hoisted(() => ({ connectTransport: vi.fn() }));
vi.mock("../../src/full/transport/select.js", () => ({ connectTransport }));

class FakeConnection implements MmoConnection {
  incoming: INetworkMessage[] = [];
  drop = false;
  closed = false;

  send(): boolean {
    return true;
  }

  poll(): INetworkPoll {
    const messages = this.incoming;
    this.incoming = [];
    return { messages, disconnected: this.drop, reason: "kicked" };
  }

  getStats(): IMmoNetworkStats {
    return {
      transport: "websocket",
      state: "connected",
      sessionId: "lobby-1",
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

const storage = (token: string | null) => ({
  get: () => token,
  set: () => {},
});

afterEach(() => {
  connectTransport.mockReset();
  vi.useRealTimers();
});

describe("backend.lobby (PRD-015)", () => {
  it("needs a login JWT", async () => {
    const client = createMmoClient({
      apiUrl: "http://api",
      gatewayUrl: "https://gw/",
      storage: storage(null),
    });
    await expect(client.lobby()).rejects.toMatchObject({
      code: "unauthorized",
    });
    expect(connectTransport).not.toHaveBeenCalled();
  });

  it("connects with the login JWT and routes matchmaking pushes", async () => {
    vi.useFakeTimers();
    const connection = new FakeConnection();
    connectTransport.mockResolvedValue(connection);
    const client = createMmoClient({
      apiUrl: "http://api",
      gatewayUrl: "https://gw/",
      storage: storage("login-jwt"),
    });
    const lobby = await client.lobby();
    expect(connectTransport.mock.calls[0]?.[1]).toMatchObject({
      credential: "login-jwt",
    });
    expect(lobby.sessionId).toBe("lobby-1");

    const presence = vi.fn();
    lobby.matchmaking.on("presence", presence);
    const payload = toBinary(
      PresenceChangedSchema,
      create(PresenceChangedSchema, {
        userId: "mate",
        state: PresenceState.IN_DRAFT,
      }),
    );
    connection.incoming.push({
      channel: GAMEPLAY_CHANNEL,
      data: encodeFrame("mmo.matchmaking.PresenceChanged", payload),
    } as INetworkMessage);
    await vi.advanceTimersByTimeAsync(25);
    expect(presence).toHaveBeenCalledWith({
      userId: "mate",
      state: "in_draft",
    });

    const dropped = vi.fn();
    lobby.onDisconnected(dropped);
    connection.drop = true;
    await vi.advanceTimersByTimeAsync(25);
    expect(dropped).toHaveBeenCalledWith("kicked");
    await lobby.close();
    expect(connection.closed).toBe(true);
  });
});
