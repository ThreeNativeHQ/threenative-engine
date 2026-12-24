// Auction house (PRD-052, PRD-088 Phase 3): a thin wrapper over the
// authenticated HTTP API under `/auctions` and `/characters/{id}/auctions`.

import type { Auth } from "../auth.js";
import { request } from "../http.js";
import type { InventoryDelta, InventoryItem } from "./inventory.js";

export interface AuctionSearchFilter {
  query?: string;
  templateId?: string;
  equipSlot?: string;
  maxRequiredLevel?: number;
  rarity?: string;
  sellerCharacterId?: string;
  offset?: number;
  limit?: number;
}

export interface AuctionListInput {
  itemId: string;
  buyout: number;
  minBid?: number;
  durationHours: number;
  searchName: string;
  equipSlot?: string;
  requiredLevel?: number;
  rarity?: string;
}

export interface AuctionListing {
  id: string;
  sellerCharacterId: string;
  item: InventoryItem;
  searchName: string;
  buyout: number;
  minBid: number;
  highBid: number;
  expiresAtUnix: number;
}

export interface AuctionListed {
  id: string;
  delta: InventoryDelta;
}

interface ItemJson {
  id: string;
  owner_character_id?: string;
  container: string;
  slot?: number | null;
  template_id: string;
  quantity: number;
  version?: number | string;
}

interface DeltaJson {
  op_key: string;
  upserted?: ItemJson[];
  removed?: string[];
}

interface ListingJson {
  id: string;
  seller_character_id: string;
  item?: ItemJson;
  search_name: string;
  buyout: number;
  min_bid: number;
  high_bid: number;
  expires_at_unix: number;
}

function itemOf(json: ItemJson): InventoryItem {
  return {
    id: json.id,
    container: json.container,
    slot: json.slot ?? undefined,
    templateId: json.template_id,
    quantity: json.quantity,
    version: Number(json.version ?? 0),
  };
}

function deltaOf(json: DeltaJson): InventoryDelta {
  return {
    opKey: json.op_key,
    upserted: (json.upserted ?? []).map(itemOf),
    removed: json.removed ?? [],
  };
}

function listingOf(json: ListingJson): AuctionListing {
  return {
    id: json.id,
    sellerCharacterId: json.seller_character_id,
    item:
      json.item === undefined
        ? {
            id: "",
            container: "escrow",
            templateId: "",
            quantity: 0,
            version: 0,
          }
        : itemOf(json.item),
    searchName: json.search_name,
    buyout: json.buyout,
    minBid: json.min_bid,
    highBid: json.high_bid,
    expiresAtUnix: json.expires_at_unix,
  };
}

/**
 * Auction house HTTP API on the full host: search, list, buy and cancel listings.
 *
 * @situation list, search and buy items on the auction house of a full-host game
 * @requires npm i @threenative/backend
 * @example const listings = await client.auction.search();
 */
export class Auction {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  /** `GET /auctions`: open listings matching the filters, soonest expiry first. */
  async search(filter: AuctionSearchFilter = {}): Promise<AuctionListing[]> {
    const params = new URLSearchParams();
    const put = (key: string, value: string | number | undefined): void => {
      if (value === undefined || value === "") return;
      params.set(key, String(value));
    };
    put("query", filter.query);
    put("template_id", filter.templateId);
    put("equip_slot", filter.equipSlot);
    const level = filter.maxRequiredLevel;
    if (level !== undefined && level > 0) {
      params.set("max_required_level", String(level));
    }
    put("rarity", filter.rarity);
    put("seller_character_id", filter.sellerCharacterId);
    put("offset", filter.offset);
    put("limit", filter.limit);
    const query = params.toString();
    const body = (await this.authed("GET", `/auctions${query === "" ? "" : `?${query}`}`)) as {
      auctions?: ListingJson[];
    };
    return (body.auctions ?? []).map(listingOf);
  }

  /** `POST /characters/{id}/auctions`: lists a whole bag item for sale. */
  async list(characterId: string, input: AuctionListInput): Promise<AuctionListed> {
    const body = (await this.authed("POST", this.characterPath(characterId), {
      item_id: input.itemId,
      buyout: input.buyout,
      min_bid: input.minBid ?? 0,
      duration_hours: input.durationHours,
      search_name: input.searchName,
      equip_slot: input.equipSlot ?? "",
      required_level: input.requiredLevel ?? 0,
      rarity: input.rarity ?? "",
    })) as { id?: string; delta: DeltaJson };
    return { id: body.id ?? "", delta: deltaOf(body.delta) };
  }

  /** `POST /characters/{id}/auctions/{auction}/bid`. */
  async bid(characterId: string, auctionId: string, amount: number): Promise<InventoryDelta> {
    const body = (await this.authed(
      "POST",
      `${this.characterPath(characterId)}/${encodeURIComponent(auctionId)}/bid`,
      { amount },
    )) as DeltaJson;
    return deltaOf(body);
  }

  /** `POST /characters/{id}/auctions/{auction}/buyout`. */
  async buyout(characterId: string, auctionId: string): Promise<InventoryDelta> {
    const body = (await this.authed(
      "POST",
      `${this.characterPath(characterId)}/${encodeURIComponent(auctionId)}/buyout`,
    )) as DeltaJson;
    return deltaOf(body);
  }

  /** `DELETE /characters/{id}/auctions/{auction}`. */
  async cancel(characterId: string, auctionId: string): Promise<InventoryDelta> {
    const body = (await this.authed(
      "DELETE",
      `${this.characterPath(characterId)}/${encodeURIComponent(auctionId)}`,
    )) as DeltaJson;
    return deltaOf(body);
  }

  /** The character's own open listings. */
  mine(characterId: string): Promise<AuctionListing[]> {
    return this.search({ sellerCharacterId: characterId });
  }

  private characterPath(characterId: string): string {
    return `/characters/${encodeURIComponent(characterId)}/auctions`;
  }

  private async authed(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(`${this.apiUrl}${path}`, {
      method,
      token: await this.auth.freshToken(),
      body,
    });
  }
}
