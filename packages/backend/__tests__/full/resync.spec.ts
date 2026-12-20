// PRD-111 PLT-02: after a reconnect the session drops the old connection's
// events, reloads the inventory gap once and keeps one listener per stream.

import { create, toBinary } from "@bufbuild/protobuf";
import type { INetworkMessage, INetworkPoll } from "@threenative/core/net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GAMEPLAY_CHANNEL, decodeFrame, encodeFrame } from "../../src/full/api/frame.js";
import type { InventoryItem } from "../../src/full/api/inventory.js";
import {
  InventoryEventSchema,
  ItemSchema,
  ListResponseSchema,
} from "../../src/full/gen/inventory_pb.js";
import { Session } from "../../src/full/session.js";
import type { IMmoNetworkStats, MmoConnection } from "../../src/full/transport/select.js";
import { InventoryState } from "../../src/full/ui-state/inventory.js";

const pending = vi.hoisted(() => ({ connections: [] as unknown[] }));
vi.mock("../../src/full/transport/select.js", () => ({
  connectTransport: vi.fn(async () => pending.connections.shift()),
}));

function frame(type: string, payload: Uint8Array): INetworkMessage {
  return { channel: GAMEPLAY_CHANNEL, data: encodeFrame(type, payload, 1) };
}

function inventoryEvent(eventId: string): INetworkMessage {
  return frame(
    "mmo.inventory.InventoryEvent",
    toBinary(
      InventoryEventSchema,
      create(InventoryEventSchema, { eventId, characterId: "char-1" }),
    ),
  );
}

class FakeConnection implements MmoConnection {
  readonly sent: string[] = [];
  incoming: INetworkMessage[] = [];
  dropped = false;

  constructor(
    private readonly sessionId: string,
    private readonly items: string[] = [],
  ) {}

  send(_channel: number, data: Uint8Array): boolean {
    const type = decodeFrame(data)?.type ?? "";
    this.sent.push(type);
    // The world answers `inventory.load()` with the current items.
    if (type === "mmo.inventory.ListRequest") {
      const items = this.items.map((id) =>
        create(ItemSchema, { id, container: "bag", templateId: "potion" }),
      );
      this.incoming.push(
        frame(
          "mmo.inventory.ListResponse",
          toBinary(ListResponseSchema, create(ListResponseSchema, { items })),
        ),
      );
    }
    return true;
  }

  poll(): INetworkPoll {
    const messages = this.incoming;
    this.incoming = [];
    return {
      messages,
      disconnected: this.dropped,
      reason: this.dropped ? "gateway restart" : null,
    };
  }

  getStats(): IMmoNetworkStats {
    return { sessionId: this.sessionId } as IMmoNetworkStats;
  }

  async close(): Promise<void> {}
}

describe("resync after a reconnect (PLT-02)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("drops old-session events, reloads the gap once and emits each change once", async () => {
    vi.useFakeTimers();
    const old = new FakeConnection("old-session");
    const session = new Session({
      gatewayUrl: "https://gateway.test/",
      characterId: "char-1",
      connection: old,
      mintJoinToken: () => Promise.resolve("join-jwt"),
    });
    const inventory = new InventoryState(session.inventory);
    session.on("resynced", ({ items }) => inventory.replaceItems(items));
    const changed: string[] = [];
    const resynced: { sessionId: string; items: InventoryItem[] }[] = [];
    session.inventory.on("changed", (event) => changed.push(event.eventId));
    session.on("resynced", (detail) => resynced.push(detail));

    old.incoming.push(inventoryEvent("before-drop"));
    await vi.advanceTimersByTimeAsync(50);
    expect(changed).toEqual(["before-drop"]);

    // The gateway restarts: an event the old session never delivered stays with it.
    old.dropped = true;
    await vi.advanceTimersByTimeAsync(50);
    old.incoming.push(inventoryEvent("old-session-late"));
    const fresh = new FakeConnection("new-session", ["gap-item"]);
    pending.connections.push(fresh);
    await vi.advanceTimersByTimeAsync(1_500);

    // The gap (an item granted while away) arrives as one reload.
    expect(resynced.map((r) => r.sessionId)).toEqual(["new-session"]);
    expect(resynced[0]?.items.map((item) => item.id)).toEqual(["gap-item"]);
    expect(fresh.sent.filter((type) => type === "mmo.inventory.ListRequest")).toHaveLength(1);

    expect(inventory.getSnapshot().items.has("gap-item")).toBe(true);

    // One subscription per stream: a new change is emitted exactly once.
    fresh.incoming.push(inventoryEvent("after-resync"));
    await vi.advanceTimersByTimeAsync(50);
    expect(changed).toEqual(["before-drop", "after-resync"]);
    await session.close();
  });
});
