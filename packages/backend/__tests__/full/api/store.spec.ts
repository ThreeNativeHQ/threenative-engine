// PRD-053: the SDK store wrapper over `/store/*`.

import { afterEach, describe, expect, it, vi } from "vitest";
import { Store } from "../../../src/full/api/store.js";
import { Auth } from "../../../src/full/auth.js";

interface Call {
  url: string;
  method: string;
  authorization: string | null;
  body: unknown;
}

const REPLIES: Record<string, unknown> = {
  "GET http://api.test/store/products": {
    products: [
      {
        id: "starter_bundle",
        name: "Starter Bundle",
        description: "A sword and some potions.",
        icon: null,
        price_cents: 499,
        currency: "USD",
        kind: "item_bundle",
        items: [{ template_id: "health_potion", qty: 3, soulbound: false }],
        max_per_account: 1,
      },
    ],
  },
  "POST http://api.test/store/checkout": {
    order_id: "order-1",
    checkout_url: "https://checkout.stripe.test/cs_1",
  },
  "GET http://api.test/store/orders": {
    orders: [
      {
        id: "order-1",
        character_id: "char-1",
        product_id: "starter_bundle",
        product_name: "Starter Bundle",
        amount_cents: 499,
        currency: "USD",
        status: "fulfilled",
        created_at_unix: 1_900_000_000,
      },
    ],
  },
  "GET http://api.test/store/entitlements": {
    entitlements: [
      {
        id: "ent-1",
        character_id: "char-1",
        product_id: "founder_badge",
        order_id: "order-2",
        revoked: false,
      },
    ],
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("store API (PRD-053)", () => {
  it("lists products, checks out with only ids, and lists orders and entitlements", async () => {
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
        return new Response(JSON.stringify(REPLIES[`${method} ${input}`]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    let token: string | null = "login-jwt";
    const store = new Store(
      "http://api.test",
      new Auth("http://api.test", {
        get: () => token,
        set: (next) => {
          token = next;
        },
      }),
    );

    expect(await store.listProducts()).toEqual([
      {
        id: "starter_bundle",
        name: "Starter Bundle",
        description: "A sword and some potions.",
        icon: undefined,
        priceCents: 499,
        currency: "USD",
        kind: "item_bundle",
        items: [{ templateId: "health_potion", qty: 3, soulbound: false }],
        maxPerAccount: 1,
      },
    ]);
    expect(await store.createCheckout("char-1", "starter_bundle")).toEqual({
      orderId: "order-1",
      checkoutUrl: "https://checkout.stripe.test/cs_1",
    });
    expect(calls[1]).toEqual({
      url: "http://api.test/store/checkout",
      method: "POST",
      authorization: "Bearer login-jwt",
      body: { character_id: "char-1", product_id: "starter_bundle" },
    });
    expect(await store.listOrders()).toEqual([
      {
        id: "order-1",
        characterId: "char-1",
        productId: "starter_bundle",
        productName: "Starter Bundle",
        amountCents: 499,
        currency: "USD",
        status: "fulfilled",
        createdAtUnix: 1_900_000_000,
      },
    ]);
    expect(await store.listEntitlements()).toEqual([
      {
        id: "ent-1",
        characterId: "char-1",
        productId: "founder_badge",
        orderId: "order-2",
        revoked: false,
      },
    ]);
  });
});
