// PRD-088 AC-5: the headless inventory state marks a move pending until the
// server delta arrives, and a rejected call restores the item to its first
// slot and emits the server error code, with no ghost item.

import { describe, expect, it } from "vitest";
import type {
  InventoryChanged,
  InventoryEvents,
  InventoryFailure,
  InventoryItem,
} from "../../../src/full/api/inventory.js";
import { InventoryState } from "../../../src/full/ui-state/inventory.js";

function item(
  id: string,
  container: string,
  slot: number,
  templateId = "bread",
  quantity = 1,
): InventoryItem {
  return { id, container, slot, templateId, quantity, version: 3 };
}

class FakeInventory {
  readonly calls: unknown[] = [];
  items: InventoryItem[] = [];
  private readonly listeners = new Map<keyof InventoryEvents, Set<(detail: unknown) => void>>();

  load(): Promise<InventoryItem[]> {
    return Promise.resolve(this.items.map((entry) => ({ ...entry })));
  }

  move(itemId: string, toContainer: string, toSlot: number, expectedVersion?: number): void {
    this.calls.push({
      op: "move",
      itemId,
      toContainer,
      toSlot,
      expectedVersion,
    });
  }

  split(itemId: string, quantity: number, toSlot: number, expectedVersion?: number): void {
    this.calls.push({ op: "split", itemId, quantity, toSlot, expectedVersion });
  }

  equip(itemId: string, slot: string): void {
    this.calls.push({ op: "equip", itemId, slot });
  }

  unequip(slot: string): void {
    this.calls.push({ op: "unequip", slot });
  }

  destroy(itemId: string, expectedVersion?: number): void {
    this.calls.push({ op: "destroy", itemId, expectedVersion });
  }

  use(itemId: string): void {
    this.calls.push({ op: "use", itemId });
  }

  on<E extends keyof InventoryEvents>(
    event: E,
    listener: (detail: InventoryEvents[E]) => void,
  ): () => void {
    const listeners = this.listeners.get(event) ?? new Set<(detail: unknown) => void>();
    listeners.add(listener as (detail: unknown) => void);
    this.listeners.set(event, listeners);
    return () => {
      listeners.delete(listener as (detail: unknown) => void);
    };
  }

  emit<E extends keyof InventoryEvents>(event: E, detail: InventoryEvents[E]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(detail);
  }

  changed(delta: InventoryChanged["delta"]): void {
    this.emit("changed", {
      tick: 10,
      eventId: "e1",
      characterId: "char-1",
      delta,
    });
  }

  fail(code: string, message = code): void {
    this.emit("error", { code, message });
  }
}

async function loaded(source: FakeInventory): Promise<InventoryState> {
  const state = new InventoryState(source);
  await state.load();
  return state;
}

describe("inventory ui state (PRD-088 AC-5)", () => {
  it("keeps an unsent move out of the pending queue", async () => {
    const source = new FakeInventory();
    source.items = [item("i1", "bag", 0)];
    const state = await loaded(source);
    source.move = () => {
      throw new Error("queue full");
    };
    expect(() => state.move("i1", "bag", 2)).toThrow("queue full");
    expect(state.getSnapshot().pending.size).toBe(0);
  });

  it("keeps the previous character's late load out of the new inventory", async () => {
    const old = new FakeInventory();
    old.items = [item("old", "bag", 0)];
    const state = await loaded(old);
    const late = state.load();
    state.attach(new FakeInventory());
    await late;
    expect(state.getSnapshot().items.size).toBe(0);
  });

  it("marks a move pending until the committed delta arrives, with no ghost item", async () => {
    const source = new FakeInventory();
    source.items = [item("i1", "bag", 0), item("i2", "bag", 1)];
    const state = await loaded(source);

    state.move("i1", "bag", 4);
    expect(source.calls).toEqual([
      {
        op: "move",
        itemId: "i1",
        toContainer: "bag",
        toSlot: 4,
        expectedVersion: 3,
      },
    ]);
    expect([...state.getSnapshot().pending]).toEqual(["i1"]);
    // No optimistic move: the item stays in its server slot while pending.
    expect(state.getSnapshot().items.get("i1")).toMatchObject({ slot: 0 });
    expect(state.getSnapshot().items.size).toBe(2);

    source.changed({
      opKey: "move:1",
      upserted: [item("i1", "bag", 4)],
      removed: [],
    });
    expect([...state.getSnapshot().pending]).toEqual([]);
    expect(state.getSnapshot().items.get("i1")).toMatchObject({ slot: 4 });
    expect(state.getSnapshot().items.size).toBe(2);
  });

  it("restores the item to its first slot and emits the error code on rejection", async () => {
    const source = new FakeInventory();
    source.items = [item("i1", "bag", 0), item("i2", "bag", 1)];
    const state = await loaded(source);
    const errors: InventoryFailure[] = [];
    state.on("error", (failure) => errors.push(failure));

    state.move("i1", "bag", 4);
    expect([...state.getSnapshot().pending]).toEqual(["i1"]);
    source.fail("bag_full", "bag is full");

    expect(errors).toEqual([{ code: "bag_full", message: "bag is full", itemId: "i1" }]);
    expect([...state.getSnapshot().pending]).toEqual([]);
    const restored = state.getSnapshot().items.get("i1");
    expect(restored).toMatchObject({ container: "bag", slot: 0 });
    // No ghost item was created in the target slot.
    expect(state.getSnapshot().items.size).toBe(2);
    expect([...state.getSnapshot().items.values()].filter((entry) => entry.slot === 4)).toEqual([]);
  });

  it("marks split and equip pending until their deltas, and emits equip errors", async () => {
    const source = new FakeInventory();
    source.items = [item("stack", "bag", 2, "bread", 5), item("sword", "bag", 3, "rusty_sword")];
    const state = await loaded(source);
    const errors: InventoryFailure[] = [];
    state.on("error", (failure) => errors.push(failure));

    state.split("stack", 2, 7);
    expect(source.calls.at(-1)).toEqual({
      op: "split",
      itemId: "stack",
      quantity: 2,
      toSlot: 7,
      expectedVersion: 3,
    });
    expect([...state.getSnapshot().pending]).toEqual(["stack"]);
    source.changed({
      opKey: "split:1",
      upserted: [item("stack", "bag", 2, "bread", 3), item("stack2", "bag", 7, "bread", 2)],
      removed: [],
    });
    expect([...state.getSnapshot().pending]).toEqual([]);

    state.equip("sword", "main_hand");
    expect(source.calls.at(-1)).toEqual({
      op: "equip",
      itemId: "sword",
      slot: "main_hand",
    });
    expect([...state.getSnapshot().pending]).toEqual(["sword"]);
    source.fail("class");
    expect(errors.at(-1)).toMatchObject({ code: "class", itemId: "sword" });
    expect([...state.getSnapshot().pending]).toEqual([]);
    expect(state.getSnapshot().items.get("sword")).toMatchObject({
      container: "bag",
      slot: 3,
    });

    // A successful equip delta lands the item in its equipment container.
    state.equip("sword", "main_hand");
    source.changed({
      opKey: "move:2",
      upserted: [item("sword", "equipment", 0, "rusty_sword")],
      removed: [],
    });
    expect(state.getSnapshot().items.get("sword")).toMatchObject({
      container: "equipment",
      slot: 0,
    });
  });

  it("applies load and removed items and notifies subscribers", async () => {
    const source = new FakeInventory();
    source.items = [item("i1", "bag", 0), item("i2", "bag", 1)];
    const state = await loaded(source);
    let notifications = 0;
    const stop = state.subscribe(() => {
      notifications += 1;
    });
    source.changed({ opKey: "destroy:1", upserted: [], removed: ["i2"] });
    expect(state.getSnapshot().items.has("i2")).toBe(false);
    expect(state.getSnapshot().items.size).toBe(1);
    expect(notifications).toBe(1);
    stop();
  });
});
