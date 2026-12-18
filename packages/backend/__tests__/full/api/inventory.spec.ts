import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GAMEPLAY_CHANNEL, decodeFrame } from "../../../src/full/api/frame.js";
import { Inventory } from "../../../src/full/api/inventory.js";
import { REPLY_TIMEOUT_MS, Replies } from "../../../src/full/api/replies.js";
import {
  EquipSchema,
  LootSchema,
  UnequipSchema,
  UseItemSchema,
} from "../../../src/full/gen/gameplay_pb.js";
import {
  type Delta,
  DeltaSchema,
  DestroyRequestSchema,
  InventoryEventSchema,
  type Item,
  ItemSchema,
  ListRequestSchema,
  ListResponseSchema,
  MoveRequestSchema,
  SplitRequestSchema,
} from "../../../src/full/gen/inventory_pb.js";

function item(id: string, templateId: string, quantity = 1): Item {
  return create(ItemSchema, {
    id,
    ownerCharacterId: "char-1",
    container: "bag",
    slot: 0,
    templateId,
    quantity,
    version: 3n,
  });
}

function harness() {
  const sent: { channel: number; data: Uint8Array }[] = [];
  const replies = new Replies();
  const inventory = new Inventory(
    (channel, data) => sent.push({ channel, data }),
    "char-1",
    replies,
  );
  return { sent, inventory };
}

function sentFrame(sent: { channel: number; data: Uint8Array }[]) {
  const last = sent[sent.length - 1];
  if (last === undefined) throw new Error("nothing sent");
  expect(last.channel).toBe(GAMEPLAY_CHANNEL);
  const frame = decodeFrame(last.data);
  if (frame === undefined) throw new Error("not a gameplay frame");
  return frame;
}

describe("inventory API (PRD-082 AC-2)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("load() sends inventory.list and resolves with the characters items", async () => {
    const { sent, inventory } = harness();
    const loading = inventory.load();
    const request = sentFrame(sent);
    expect(request.type).toBe("mmo.inventory.ListRequest");
    expect(fromBinary(ListRequestSchema, request.payload).characterId).toBe("char-1");

    inventory.handle(
      "mmo.inventory.ListResponse",
      0,
      toBinary(
        ListResponseSchema,
        create(ListResponseSchema, {
          items: [item("i1", "rusty_sword")],
        }),
      ),
    );
    expect(await loading).toEqual([
      {
        id: "i1",
        container: "bag",
        slot: 0,
        templateId: "rusty_sword",
        quantity: 1,
        version: 3,
      },
    ]);
  });

  it("emits one changed delta per InventoryEvent with the server tick", () => {
    const { inventory } = harness();
    const changed: unknown[] = [];
    inventory.on("changed", (detail) => changed.push(detail));
    const delta: Delta = create(DeltaSchema, {
      opKey: "loot:corpse:0",
      upserted: [item("i9", "bread", 2)],
      removed: ["i1"],
    });
    const pending = inventory.handle(
      "mmo.inventory.InventoryEvent",
      77,
      toBinary(
        InventoryEventSchema,
        create(InventoryEventSchema, {
          eventId: "evt-1",
          characterId: "char-1",
          delta,
        }),
      ),
    );
    expect(pending?.map((event) => event.tick)).toEqual([77]);
    for (const event of pending ?? []) event.emit();
    expect(changed).toEqual([
      {
        tick: 77,
        eventId: "evt-1",
        characterId: "char-1",
        delta: {
          opKey: "loot:corpse:0",
          upserted: [
            {
              id: "i9",
              container: "bag",
              slot: 0,
              templateId: "bread",
              quantity: 2,
              version: 3,
            },
          ],
          removed: ["i1"],
        },
      },
    ]);
  });

  it("sends equip, unequip, move, split, destroy, use and loot frames", () => {
    const { sent, inventory } = harness();

    inventory.equip("i1", "main_hand");
    let frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.Equip");
    expect(fromBinary(EquipSchema, frame.payload)).toMatchObject({
      itemId: "i1",
      slot: "main_hand",
    });

    inventory.unequip("main_hand");
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.Unequip");
    expect(fromBinary(UnequipSchema, frame.payload).slot).toBe("main_hand");

    inventory.move("i1", "bag", 4, 3);
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.MoveRequest");
    const move = fromBinary(MoveRequestSchema, frame.payload);
    expect(move).toMatchObject({
      characterId: "char-1",
      itemId: "i1",
      toContainer: "bag",
      toSlot: 4,
      expectedVersion: 3n,
    });
    expect(move.idempotencyKey.startsWith("move:")).toBe(true);

    inventory.split("i1", 2, 5);
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.SplitRequest");
    const split = fromBinary(SplitRequestSchema, frame.payload);
    expect(split).toMatchObject({ itemId: "i1", quantity: 2, toSlot: 5 });
    expect(split.idempotencyKey.startsWith("split:")).toBe(true);

    inventory.destroy("i1", 3);
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.inventory.DestroyRequest");
    expect(fromBinary(DestroyRequestSchema, frame.payload)).toMatchObject({
      itemId: "i1",
      expectedVersion: 3n,
    });

    inventory.use("i1", 5n);
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.UseItem");
    expect(fromBinary(UseItemSchema, frame.payload)).toMatchObject({
      itemId: "i1",
      target: 5n,
    });

    inventory.loot(77n, 0);
    frame = sentFrame(sent);
    expect(frame.type).toBe("mmo.gameplay.Loot");
    expect(fromBinary(LootSchema, frame.payload)).toMatchObject({
      corpse: 77n,
      index: 0,
    });
  });

  it("times out a call the server never answers and claims only inventory frames", async () => {
    vi.useFakeTimers();
    const { inventory } = harness();
    const loading = inventory.load();
    const settled = expect(loading).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(REPLY_TIMEOUT_MS + 1);
    await settled;
    expect(inventory.handle("mmo.gameplay.Ping", 0, new Uint8Array())).toBeUndefined();
    expect(inventory.handle("mmo.inventory.Unknown", 0, new Uint8Array())).toEqual([]);
  });
});
