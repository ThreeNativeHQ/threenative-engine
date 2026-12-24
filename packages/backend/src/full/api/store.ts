// Stripe store (PRD-053): `mmo.store` over the authenticated `/store/*` API.
// The client sends only ids; the server prices every order from its catalog.

import type { Auth } from "../auth.js";
import { request } from "../http.js";

export interface StoreItem {
  templateId: string;
  qty: number;
  soulbound: boolean;
}

export interface StoreProduct {
  id: string;
  name: string;
  description: string;
  icon?: string;
  priceCents: number;
  currency: string;
  kind: "item_bundle" | "currency_pack" | "entitlement";
  items: StoreItem[];
  maxPerAccount?: number;
}

export interface StoreCheckout {
  orderId: string;
  /** Stripe Checkout page; card data never touches the game servers. */
  checkoutUrl: string;
}

export interface StoreOrder {
  id: string;
  characterId: string;
  productId: string;
  productName: string;
  amountCents: number;
  currency: string;
  status: "pending" | "paid" | "fulfilled" | "refunded" | "disputed" | "failed";
  createdAtUnix: number;
}

export interface StoreEntitlement {
  id: string;
  characterId: string;
  productId: string;
  orderId: string;
  revoked: boolean;
}

interface ProductJson {
  id: string;
  name: string;
  description?: string;
  icon?: string | null;
  price_cents: number;
  currency: string;
  kind: StoreProduct["kind"];
  items?: { template_id: string; qty: number; soulbound?: boolean }[];
  max_per_account?: number | null;
}

interface OrderJson {
  id: string;
  character_id: string;
  product_id: string;
  product_name: string;
  amount_cents: number;
  currency: string;
  status: StoreOrder["status"];
  created_at_unix: number;
}

interface EntitlementJson {
  id: string;
  character_id: string;
  product_id: string;
  order_id: string;
  revoked: boolean;
}

/**
 * Stripe store HTTP API on the full host: products, checkout, orders and entitlements.
 *
 * @situation sell real-money products with the full host's Stripe store
 * @requires npm i @threenative/backend
 * @example const products = await client.store.listProducts();
 */
export class Store {
  private readonly apiUrl: string;
  private readonly auth: Auth;

  constructor(apiUrl: string, auth: Auth) {
    this.apiUrl = apiUrl;
    this.auth = auth;
  }

  /** `GET /store/products`: the catalog with server-side prices. */
  async listProducts(): Promise<StoreProduct[]> {
    const body = (await this.authed("GET", "/store/products")) as {
      products?: ProductJson[];
    };
    return (body.products ?? []).map((product) => ({
      id: product.id,
      name: product.name,
      description: product.description ?? "",
      icon: product.icon ?? undefined,
      priceCents: product.price_cents,
      currency: product.currency,
      kind: product.kind,
      items: (product.items ?? []).map((item) => ({
        templateId: item.template_id,
        qty: item.qty,
        soulbound: item.soulbound ?? false,
      })),
      maxPerAccount: product.max_per_account ?? undefined,
    }));
  }

  /** `POST /store/checkout`: a pending order and its Stripe Checkout URL. */
  async createCheckout(characterId: string, productId: string): Promise<StoreCheckout> {
    const body = (await this.authed("POST", "/store/checkout", {
      character_id: characterId,
      product_id: productId,
    })) as { order_id: string; checkout_url: string };
    return { orderId: body.order_id, checkoutUrl: body.checkout_url };
  }

  /** `GET /store/orders`: this account's orders, newest first. */
  async listOrders(): Promise<StoreOrder[]> {
    const body = (await this.authed("GET", "/store/orders")) as {
      orders?: OrderJson[];
    };
    return (body.orders ?? []).map((order) => ({
      id: order.id,
      characterId: order.character_id,
      productId: order.product_id,
      productName: order.product_name,
      amountCents: order.amount_cents,
      currency: order.currency,
      status: order.status,
      createdAtUnix: order.created_at_unix,
    }));
  }

  /** `GET /store/entitlements`: this account's entitlements. */
  async listEntitlements(): Promise<StoreEntitlement[]> {
    const body = (await this.authed("GET", "/store/entitlements")) as {
      entitlements?: EntitlementJson[];
    };
    return (body.entitlements ?? []).map((entitlement) => ({
      id: entitlement.id,
      characterId: entitlement.character_id,
      productId: entitlement.product_id,
      orderId: entitlement.order_id,
      revoked: entitlement.revoked,
    }));
  }

  private async authed(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(`${this.apiUrl}${path}`, {
      method,
      token: await this.auth.freshToken(),
      body,
    });
  }
}
