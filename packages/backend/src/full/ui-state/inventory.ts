// Headless inventory state (PRD-088): the bag and equipment view from `load()`
// plus `changed` deltas. `move`, `split` and `equip` mark the item pending
// until the committed delta arrives; a rejected call restores the item to its
// first slot and emits the server error code, with no ghost item.

import { Emitter } from "../api/events.js";
import type { InventoryEvents, InventoryFailure, InventoryItem } from "../api/inventory.js";

/** The slice of the SDK `Inventory` module the state drives and listens to. */
export interface InventorySource {
  load(): Promise<InventoryItem[]>;
  move(itemId: string, toContainer: string, toSlot: number, expectedVersion?: number): void;
  split(itemId: string, quantity: number, toSlot: number, expectedVersion?: number): void;
  equip(itemId: string, slot: string): void;
  unequip(slot: string): void;
  destroy(itemId: string, expectedVersion?: number): void;
  use(itemId: string): void;
  on<E extends keyof InventoryEvents>(
    event: E,
    listener: (detail: InventoryEvents[E]) => void,
  ): () => void;
}

export interface InventoryStateValue {
  readonly items: ReadonlyMap<string, InventoryItem>;
  /** Item ids with a mutation in flight; the window dims them until the delta. */
  readonly pending: ReadonlySet<string>;
}

export interface InventoryStateError extends InventoryFailure {
  /** The item whose pending call was rolled back, or null when none was pending. */
  readonly itemId: string | null;
}

export interface InventoryStateEvents {
  error: InventoryStateError;
}

/**
 * Inventory window state kept in step with full-host inventory deltas.
 *
 * @situation keep an inventory window in step with the full host's inventory deltas
 * @requires npm i @threenative/backend
 * @example const inventory = new InventoryState();
 */
export class InventoryState extends Emitter<InventoryStateEvents> {
  private source: InventorySource | undefined;
  private offs: (() => void)[] = [];
  private items = new Map<string, InventoryItem>();
  private pending: string[] = [];
  private value: InventoryStateValue = {
    items: this.items,
    pending: new Set(),
  };

  constructor(source?: InventorySource) {
    super();
    if (source !== undefined) this.attach(source);
  }

  /** Stable `useSyncExternalStore` reader. */
  getSnapshot = (): InventoryStateValue => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  };

  private readonly subscribers = new Set<() => void>();

  attach(source: InventorySource): void {
    this.detach();
    this.source = source;
    this.offs = [
      source.on("changed", (detail) => {
        this.applyDelta(detail.delta.upserted, detail.delta.removed);
      }),
      source.on("error", (failure) => {
        this.reject(failure);
      }),
    ];
  }

  detach(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.source = undefined;
    if (this.items.size || this.pending.length) {
      this.items.clear();
      this.pending = [];
      this.update();
    }
  }

  /** Loads every container; the server ledger is the only truth. */
  async load(): Promise<InventoryItem[]> {
    const source = this.source;
    if (source === undefined) return [];
    const items = await source.load();
    if (source !== this.source) return [];
    this.replaceItems(items);
    return items;
  }

  /** Applies a complete inventory from load() or the session's resynced event. */
  replaceItems(items: readonly InventoryItem[]): void {
    this.items = new Map(items.map((item) => [item.id, item]));
    this.pending = [];
    this.update();
  }

  /** Moves an item; it stays pending until the committed delta touches it. */
  move(itemId: string, toContainer: string, toSlot: number): void {
    const item = this.items.get(itemId);
    if (item === undefined || this.source === undefined) return;
    this.source.move(itemId, toContainer, toSlot, item.version);
    this.markPending(itemId);
  }

  /** Splits a stack; pending until the delta with both stacks arrives. */
  split(itemId: string, quantity: number, toSlot: number): void {
    const item = this.items.get(itemId);
    if (item === undefined || this.source === undefined) return;
    this.source.split(itemId, quantity, toSlot, item.version);
    this.markPending(itemId);
  }

  /** Equips an item in a content slot; pending until the delta moves it. */
  equip(itemId: string, slot: string): void {
    const item = this.items.get(itemId);
    if (item === undefined || this.source === undefined) return;
    this.source.equip(itemId, slot);
    this.markPending(itemId);
  }

  /** Takes the equipped item of `slot` back to the bag. */
  unequip(slot: string): void {
    this.source?.unequip(slot);
  }

  /** Destroys an item after the window's confirm modal. */
  destroy(itemId: string): void {
    const item = this.items.get(itemId);
    if (item === undefined || this.source === undefined) return;
    this.source.destroy(itemId, item.version);
    this.markPending(itemId);
  }

  /** Uses a consumable from the bag (right-click or action bar). */
  use(itemId: string): void {
    if (!this.items.has(itemId)) return;
    this.source?.use(itemId);
  }

  /** The newest item in a container slot; undefined when empty. */
  itemAt(container: string, slot: number): InventoryItem | undefined {
    for (const item of this.items.values()) {
      if (item.container === container && item.slot === slot) return item;
    }
    return undefined;
  }

  private markPending(itemId: string): void {
    if (!this.pending.includes(itemId)) this.pending.push(itemId);
    this.update();
  }

  private applyDelta(upserted: InventoryItem[], removed: string[]): void {
    for (const id of removed) this.items.delete(id);
    for (const item of upserted) this.items.set(item.id, item);
    const touched = new Set<string>([...upserted.map((item) => item.id), ...removed]);
    this.pending = this.pending.filter((id) => !touched.has(id));
    this.update();
  }

  private reject(failure: InventoryFailure): void {
    const itemId = this.pending.shift() ?? null;
    this.update();
    this.emit("error", {
      code: failure.code,
      message: failure.message,
      itemId,
    });
  }

  private update(): void {
    this.value = {
      items: new Map(this.items),
      pending: new Set(this.pending),
    };
    for (const listener of this.subscribers) listener();
  }
}
