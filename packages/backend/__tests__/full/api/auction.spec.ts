// PRD-088 Phase 3: the SDK auction wrapper over the PRD-052 HTTP API.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Auction } from "../../../src/full/api/auction.js";
import { Auth } from "../../../src/full/auth.js";

interface Call {
  url: string;
  method: string;
  authorization: string | null;
  body: unknown;
}

function storage(token = "login-jwt"): {
  get(): string | null;
  set(token: string | null): void;
} {
  let stored: string | null = token;
  return {
    get: () => stored,
    set: (next) => {
      stored = next;
    },
  };
}

function listingJson(id = "auction-1") {
  return {
    id,
    seller_character_id: "seller-1",
    item: {
      id: "item-1",
      owner_character_id: "seller-1",
      container: "escrow",
      template_id: "rusty_sword",
      quantity: 1,
      version: 2,
    },
    search_name: "rusty sword",
    buyout: 800,
    min_bid: 100,
    high_bid: 150,
    expires_at_unix: 1_900_000_000,
  };
}

function deltaJson() {
  return {
    op_key: "auction-buyout:1",
    upserted: [
      {
        id: "item-2",
        owner_character_id: "buyer-1",
        container: "mail",
        template_id: "rusty_sword",
        quantity: 1,
        version: 3,
      },
    ],
    removed: ["item-1"],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("auction API (PRD-088 Phase 3)", () => {
  it("searches with filters and maps listings to camelCase", async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        calls.push({
          url: input,
          method: init.method ?? "GET",
          authorization: headers.Authorization ?? null,
          body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
        });
        return new Response(JSON.stringify({ auctions: [listingJson()] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const auction = new Auction("http://api.test", new Auth("http://api.test", storage()));

    const listings = await auction.search({
      query: "rusty sword",
      equipSlot: "main_hand",
      maxRequiredLevel: 5,
      rarity: "common",
      offset: 20,
      limit: 20,
    });
    expect(calls[0]).toEqual({
      url: "http://api.test/auctions?query=rusty+sword&equip_slot=main_hand&max_required_level=5&rarity=common&offset=20&limit=20",
      method: "GET",
      authorization: "Bearer login-jwt",
      body: undefined,
    });
    expect(listings).toEqual([
      {
        id: "auction-1",
        sellerCharacterId: "seller-1",
        item: {
          id: "item-1",
          container: "escrow",
          slot: undefined,
          templateId: "rusty_sword",
          quantity: 1,
          version: 2,
        },
        searchName: "rusty sword",
        buyout: 800,
        minBid: 100,
        highBid: 150,
        expiresAtUnix: 1_900_000_000,
      },
    ]);
  });

  it("lists, bids, buys out, cancels and lists the seller's own auctions", async () => {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: string, init: RequestInit = {}) => {
        const headers = (init.headers ?? {}) as Record<string, string>;
        const method = init.method ?? "GET";
        calls.push({
          url: input,
          method,
          authorization: headers.Authorization ?? null,
          body: init.body === undefined ? undefined : JSON.parse(String(init.body)),
        });
        if (method === "GET") {
          return new Response(JSON.stringify({ auctions: [] }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (method === "POST" && input.endsWith("/auctions")) {
          return new Response(JSON.stringify({ id: "auction-1", delta: deltaJson() }), {
            status: 201,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(JSON.stringify(deltaJson()), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const auction = new Auction("http://api.test", new Auth("http://api.test", storage()));

    const listed = await auction.list("seller-1", {
      itemId: "item-1",
      buyout: 800,
      minBid: 100,
      durationHours: 24,
      searchName: "rusty sword",
      equipSlot: "main_hand",
      requiredLevel: 1,
      rarity: "common",
    });
    expect(calls[0]).toEqual({
      url: "http://api.test/characters/seller-1/auctions",
      method: "POST",
      authorization: "Bearer login-jwt",
      body: {
        item_id: "item-1",
        buyout: 800,
        min_bid: 100,
        duration_hours: 24,
        search_name: "rusty sword",
        equip_slot: "main_hand",
        required_level: 1,
        rarity: "common",
      },
    });
    expect(listed).toEqual({
      id: "auction-1",
      delta: {
        opKey: "auction-buyout:1",
        upserted: [
          {
            id: "item-2",
            container: "mail",
            slot: undefined,
            templateId: "rusty_sword",
            quantity: 1,
            version: 3,
          },
        ],
        removed: ["item-1"],
      },
    });

    await auction.bid("buyer-1", "auction-1", 150);
    expect(calls[1]).toEqual({
      url: "http://api.test/characters/buyer-1/auctions/auction-1/bid",
      method: "POST",
      authorization: "Bearer login-jwt",
      body: { amount: 150 },
    });
    await auction.buyout("buyer-1", "auction-1");
    expect(calls[2]).toEqual({
      url: "http://api.test/characters/buyer-1/auctions/auction-1/buyout",
      method: "POST",
      authorization: "Bearer login-jwt",
      body: undefined,
    });
    await auction.cancel("seller-1", "auction-1");
    expect(calls[3]).toEqual({
      url: "http://api.test/characters/seller-1/auctions/auction-1",
      method: "DELETE",
      authorization: "Bearer login-jwt",
      body: undefined,
    });
    await auction.mine("seller-1");
    expect(calls[4]).toEqual({
      url: "http://api.test/auctions?seller_character_id=seller-1",
      method: "GET",
      authorization: "Bearer login-jwt",
      body: undefined,
    });
  });
});
