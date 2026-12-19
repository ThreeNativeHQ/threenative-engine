// Account HTTP API (PRD-020, PRD-022): register, login, email flows and
// account settings, so game screens stay thin.

import { request } from "./http.js";

/** Optional persistence for the login JWT; without it the token lives in memory only. */
export interface TokenStorage {
  get(): string | null;
  set(token: string | null): void;
}

/** Client build named in the login JWT `client_runtime` claim. */
export type ClientRuntime = "unity_pc" | "unity_mobile" | "tn_web" | "tn_desktop";

/** Federated login provider: Steam session ticket, Apple identity token or Google Play Games server auth code. */
export type FederatedProvider = "steam" | "apple" | "google";

interface Registered {
  user_id: string;
}

interface LoggedIn {
  token: string;
}

/**
 * Player account on the full host: register, log in, verify email and manage the password.
 *
 * @situation register, log in and manage a player account on the ThreeNative Backend full host
 * @requires npm i @threenative/backend
 * @example await client.auth.login(email, password);
 */
export class Auth {
  private token: string | null;
  private readonly apiUrl: string;
  private readonly storage: TokenStorage | undefined;

  constructor(apiUrl: string, storage?: TokenStorage) {
    this.apiUrl = apiUrl;
    this.storage = storage;
    this.token = storage?.get() ?? null;
  }

  /** The stored login JWT, or null before login. */
  get loginToken(): string | null {
    return this.token;
  }

  async register(email: string, password: string): Promise<{ userId: string }> {
    const body = (await this.post("/register", {
      email,
      password,
    })) as Registered;
    return { userId: body.user_id };
  }

  /** Stores the login JWT in memory and in the optional storage adapter. */
  async login(email: string, password: string, clientRuntime?: ClientRuntime): Promise<void> {
    const body = (await this.post("/login", {
      email,
      password,
      client_runtime: clientRuntime,
    })) as LoggedIn;
    this.setToken(body.token);
  }

  /** Logs in with a provider credential; the first login creates the account. */
  async loginFederated(
    provider: FederatedProvider,
    token: string,
    clientRuntime?: ClientRuntime,
  ): Promise<void> {
    const body = (await this.post("/login/federated", {
      provider,
      token,
      client_runtime: clientRuntime,
    })) as LoggedIn;
    this.setToken(body.token);
  }

  /** Links a provider account to this email account (one per provider). */
  async linkProvider(
    email: string,
    password: string,
    provider: FederatedProvider,
    token: string,
  ): Promise<void> {
    await this.post("/account/link", { email, password, provider, token });
  }

  logout(): void {
    this.setToken(null);
  }

  async verifyEmail(token: string): Promise<void> {
    await this.post("/verify-email", { token });
  }

  async resendVerification(email: string): Promise<void> {
    await this.post("/resend-verification", { email });
  }

  async forgotPassword(email: string): Promise<void> {
    await this.post("/forgot-password", { email });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    await this.post("/reset-password", { token, password });
  }

  async changePassword(email: string, password: string, newPassword: string): Promise<void> {
    await this.post("/account/password", {
      email,
      password,
      new_password: newPassword,
    });
  }

  async changeEmail(email: string, password: string, newEmail: string): Promise<void> {
    await this.post("/account/email", { email, password, new_email: newEmail });
  }

  async deleteAccount(email: string, password: string): Promise<void> {
    await this.post("/account/delete", { email, password });
  }

  private setToken(token: string | null): void {
    this.token = token;
    this.storage?.set(token);
  }

  private post(path: string, body: unknown): Promise<unknown> {
    return request(`${this.apiUrl}${path}`, { method: "POST", body });
  }
}
