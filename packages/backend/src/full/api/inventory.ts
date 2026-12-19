// Inventory (PRD-050, PRD-082): bag and equipment calls and the committed
// `changed` deltas the inventory service pushes after every mutation.

import { create, fromBinary, toBinary } from "@bufbuild/protobuf";
import { EquipSchema, LootSchema, UnequipSchema, UseItemSchema } from "../gen/gameplay_pb.js";
import {
  type Delta,
  DestroyRequestSchema,
  InventoryEventSchema,
  type Item,
  ListRequestSchema,
  ListResponseSchema,
  MoveRequestSchema,
  SplitRequestSchema,
} from "../gen/inventory_pb.js";
import type { EntityId } from "../world/store.js";
import { Emitter } from "./events.js";
import { GAMEPLAY_CHANNEL, type PendingEvent, encodeFrame } from "./frame.js";
import type { Replies } from "./replies.js";

/** One inventory item instance (`mmo.inventory.Item`). */
export interface InventoryItem {
  id: string;
  /** bag, equipment, bank, mail or escrow. */
  container: string;
  slot?: number;
  templateId: string;
  quantity: number;
  /** Optimistic lock for the expected version of a mutation. */
  version: number;
}

/** One committed mutation: new or updated items and removed item ids. */
export interface InventoryDelta {
  opKey: string;
  upserted: InventoryItem[];
  removed: string[];
}

export interface InventoryChanged {
  /** Server tick the delta was committed on. */
  tick: number;
  eventId: string;
  characterId: string;
  delta: InventoryDelta;
}

export interface InventoryFailure {
  code: string;
  message: string;
}

export interface InventoryEvents {
  changed: InventoryChanged;
  error: InventoryFailure;
}

/** Maps one wire item onto the SDK's inventory item. */
export function toInventoryItem(item: Item): InventoryItem {
  return {
    id: item.id,
    container: item.container,
    slot: item.slot,
    templateId: item.templateId,
    quantity: item.quantity,
    version: Number(item.version),
  };
}

function deltaOf(delta: Delta): InventoryDelta {
  return {
    opKey: delta.opKey,
    upserted: delta.upserted.map(toInventoryItem),
    removed: delta.removed,
  };
}

/** Channel 3 prefix of the inventory module's own request and reply frames. */
export const INVENTORY_PREFIX = "mmo.inventory.";
/** Channel 3 frame of the equip action; a rejection names it as the request. */
export const EQUIP_FRAME = "mmo.gameplay.Equip";
/** Channel 3 frame of the unequip action; a rejection names it as the request. */
export const UNEQUIP_FRAME = "mmo.gameplay.Unequip";

/** One idempotency key per mutation (PRD-050); a retry reuses it. */
function operationKey(op: string): string {
  return `${op}:${globalThis.crypto.randomUUID()}`;
}

/**
 * Inventory channel of a joined full-host session: item calls and changed deltas.
 *
 * @situation move, use and equip items that the full host owns
 * @requires npm i @threenative/backend
 * @example session.inventory.on("changed", (delta) => console.log(delta));
 */
export class Inventory extends Emitter<InventoryEvents> {
  private readonly write: (channel: number, data: Uint8Array) => void;
  private readonly characterId: string;
  private readonly replies: Replies;

  constructor(
    send: (channel: number, data: Uint8Array) => void,
    characterId: string,
    replies: Replies,
  ) {
    super();
    this.write = send;
    this.characterId = characterId;
    this.replies = replies;
  }

  /** `inventory.list`: every container of this character. */
  async load(): Promise<InventoryItem[]> {
    const reply = this.replies.expect(`${INVENTORY_PREFIX}ListResponse`, () =>
      this.send(
        `${INVENTORY_PREFIX}ListRequest`,
        toBinary(ListRequestSchema, create(ListRequestSchema, { characterId: this.characterId })),
      ),
    );
    const response = fromBinary(ListResponseSchema, await reply);
    return response.items.map(toInventoryItem);
  }

  /** Equips `itemId` in the content slot `slot` (for example "main_hand"). */
  equip(itemId: string, slot: string): void {
    this.send(EQUIP_FRAME, toBinary(EquipSchema, create(EquipSchema, { itemId, slot })));
  }

  /** Takes the equipped item of content slot `slot` back to the bag. */
  unequip(slot: string): void {
    this.send(UNEQUIP_FRAME, toBinary(UnequipSchema, create(UnequipSchema, { slot })));
  }

  /** Moves `itemId` into `toContainer` at `toSlot`. */
  move(itemId: string, toContainer: string, toSlot: number, expectedVersion?: number): void {
    this.send(
      `${INVENTORY_PREFIX}MoveRequest`,
      toBinary(
        MoveRequestSchema,
        create(MoveRequestSchema, {
          idempotencyKey: operationKey("move"),
          characterId: this.characterId,
          itemId,
          toContainer,
          toSlot,
          expectedVersion: version(expectedVersion),
        }),
      ),
    );
  }

  /** Splits `quantity` of a stack into bag slot `toSlot`. */
  split(itemId: string, quantity: number, toSlot: number, expectedVersion?: number): void {
    this.send(
      `${INVENTORY_PREFIX}SplitRequest`,
      toBinary(
        SplitRequestSchema,
        create(SplitRequestSchema, {
          idempotencyKey: operationKey("split"),
          characterId: this.characterId,
          itemId,
          quantity,
          toSlot,
          expectedVersion: version(expectedVersion),
        }),
      ),
    );
  }

  /** Destroys `itemId`. */
  destroy(itemId: string, expectedVersion?: number): void {
    this.send(
      `${INVENTORY_PREFIX}DestroyRequest`,
      toBinary(
        DestroyRequestSchema,
        create(DestroyRequestSchema, {
          idempotencyKey: operationKey("destroy"),
          characterId: this.characterId,
          itemId,
          expectedVersion: version(expectedVersion),
        }),
      ),
    );
  }

  /** Uses a consumable; `targetId` is an entity id, `0n` for self (PRD-043). */
  use(itemId: string, targetId: EntityId = 0n): void {
    this.send(
      "mmo.gameplay.UseItem",
      toBinary(UseItemSchema, create(UseItemSchema, { itemId, target: targetId })),
    );
  }

  /** Loots slot `index` of the corpse of `corpse`, a dead NPC entity (PRD-051). */
  loot(corpse: EntityId, index: number): void {
    this.send("mmo.gameplay.Loot", toBinary(LootSchema, create(LootSchema, { corpse, index })));
  }

  /** Emits a server rejection so the headless state can roll a pending move back. */
  fail(error: InventoryFailure): void {
    this.emit("error", error);
  }

  /** Decodes one inventory frame; `undefined` when it is not inventory. */
  handle(type: string, frameTick: number, payload: Uint8Array): PendingEvent[] | undefined {
    if (!type.startsWith(INVENTORY_PREFIX)) return undefined;
    try {
      switch (type.slice(INVENTORY_PREFIX.length)) {
        case "InventoryEvent": {
          const event = fromBinary(InventoryEventSchema, payload);
          const delta = event.delta;
          const detail: InventoryChanged = {
            tick: frameTick,
            eventId: event.eventId,
            characterId: event.characterId,
            delta: delta === undefined ? { opKey: "", upserted: [], removed: [] } : deltaOf(delta),
          };
          return [{ tick: frameTick, emit: () => this.emit("changed", detail) }];
        }
        case "ListResponse": {
          this.replies.settle(type, payload);
          return [];
        }
        default:
          return [];
      }
    } catch {
      return [];
    }
  }

  private send(type: string, payload: Uint8Array): void {
    this.write(GAMEPLAY_CHANNEL, encodeFrame(type, payload));
  }
}

function version(expected: number | undefined): bigint | undefined {
  return expected === undefined ? undefined : BigInt(expected);
}
