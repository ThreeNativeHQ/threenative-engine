// Account HTTP API (PRD-020, PRD-022): register, login, email flows and
// account settings, so game screens stay thin.

import { BackendFullError } from "./errors.js";
import { request } from "./http.js";
import {
  type LoginStorage,
  type LoginStore,
  REFRESH_TIMEOUT_MS,
  openLoginStore,
  storedLogin,
  userIdOf,
} from "./login-store.js";

export type { LoginStorage, TokenStorage } from "./login-store.js";

/** Client build named in the login JWT `client_runtime` claim. */
export type ClientRuntime = "unity_pc" | "unity_mobile" | "tn_web" | "tn_desktop";

/** Federated login provider: Steam session ticket, Apple identity token or Google Play Games server auth code. */
export type FederatedProvider = "steam" | "apple" | "google";

interface Registered {
  user_id: string;
}

interface LoggedIn {
  token: string;
  /** Absent from a host before token refresh. */
  refresh_token?: string;
}

/** A login JWT with less life than this is refreshed before its next use. */
const REFRESH_MARGIN_MS = 5 * 60_000;

const superseded = (): BackendFullError =>
  new BackendFullError("superseded", "a newer login or a logout replaced this login");

/**
 * Player account on the full host: register, log in, verify email and manage the password.
 *
 * @situation register, log in and manage a player account on the ThreeNative Backend full host
 * @requires npm i @threenative/backend
 * @example await client.auth.login(email, password);
 */
export class Auth {
  private readonly apiUrl: string;
  private readonly store: LoginStore;
  /** Number of the newest login or logout: the reply of an older login is dropped. */
  private turn = 0;
  private refreshing: Promise<void> | undefined;

  constructor(apiUrl: string, storage: LoginStorage = "memory") {
    this.apiUrl = apiUrl;
    this.store = openLoginStore(storage, apiUrl);
  }

  /** The stored login JWT, or null before login. It can be expired: see `freshToken`. */
  get loginToken(): string | null {
    return this.store.read()?.token ?? null;
  }

  /**
   * The login JWT for a call now, refreshed when its end is near; null before login. Rejects
   * with `superseded` when another tab changed the account meanwhile: the call belongs to the
   * player who made it.
   */
  async freshToken(): Promise<string | null> {
    const login = this.store.read();
    if (login === null) return null;
    const left = login.expiresAt - Date.now();
    if (login.refreshToken === null || left > REFRESH_MARGIN_MS) return login.token;
    try {
      await this.refresh();
    } catch (error) {
      const refused = error instanceof BackendFullError && error.code === "unauthorized";
      // The API can be down for a moment: the token still works until its end.
      if (refused || left <= 0) throw error;
    }
    const token = this.loginToken;
    if (token !== null && userIdOf(token) !== userIdOf(login.token)) throw superseded();
    return token;
  }

  /**
   * Trades the refresh token for a new login JWT, one at a time across tabs. The
   * server takes each refresh token once, so a tab that waited uses the new login
   * of the other tab. A refused refresh token ends the login.
   */
  refresh(): Promise<void> {
    const stale = this.loginToken;
    this.refreshing ??= this.store
      .lock(() => this.rotate(stale))
      .finally(() => {
        this.refreshing = undefined;
      });
    return this.refreshing;
  }

  /** Another tab logged in, logged out or refreshed; the returned function unsubscribes. */
  onChanged(listener: () => void): () => void {
    return this.store.watch(listener);
  }

  /**
   * Creates an account without an email and logs in. Its login is lost with the stored token,
   * so a stored login continues instead, also one that another tab stores meanwhile.
   */
  async guest(clientRuntime?: ClientRuntime): Promise<void> {
    const current = this.begin();
    await this.store.lock(async () => {
      if (!current()) throw superseded();
      if (this.store.read() !== null) return;
      const reply = (await this.post("/guest", { client_runtime: clientRuntime })) as LoggedIn;
      if (!current()) throw superseded();
      if (this.store.read() === null) this.keep(reply);
    });
  }

  /** Gives the logged-in guest an email and a password. The account and its progress stay. */
  async upgrade(email: string, password: string): Promise<void> {
    const token = await this.freshToken();
    // The server ends the guest's refresh token here, so no tab may refresh meanwhile.
    await this.store.lock(async () => {
      const login = this.store.read();
      if (login === null) throw new BackendFullError("unauthorized", "log in as a guest first");
      if (token !== null && userIdOf(token) !== userIdOf(login.token)) throw superseded();
      const body = (await this.post("/account/upgrade", { email, password }, login.token)) as {
        refresh_token: string;
      };
      if (this.store.read()?.token === login.token)
        this.store.write({ ...login, refreshToken: body.refresh_token });
    });
  }

  async register(email: string, password: string): Promise<{ userId: string }> {
    const body = (await this.post("/register", {
      email,
      password,
    })) as Registered;
    return { userId: body.user_id };
  }

  /** Logs in and stores the login. */
  async login(email: string, password: string, clientRuntime?: ClientRuntime): Promise<void> {
    await this.signIn("/login", { email, password, client_runtime: clientRuntime });
  }

  /** Logs in with a provider credential; the first login creates the account. */
  async loginFederated(
    provider: FederatedProvider,
    token: string,
    clientRuntime?: ClientRuntime,
  ): Promise<void> {
    await this.signIn("/login/federated", { provider, token, client_runtime: clientRuntime });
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

  /** Forgets the login now, in all tabs that share it, and tells the server to end it. */
  logout(): void {
    this.turn += 1;
    const refreshToken = this.store.read()?.refreshToken;
    this.store.logout();
    if (refreshToken)
      void this.post("/logout", { refresh_token: refreshToken }).catch(() => undefined);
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

  private async signIn(path: string, body: unknown): Promise<void> {
    const current = this.begin();
    const reply = (await this.post(path, body)) as LoggedIn;
    if (!current()) throw superseded();
    this.keep(reply);
  }

  /** Starts a login; the returned function tells whether it is still the newest one. */
  private begin(): () => boolean {
    this.turn += 1;
    const { turn } = this;
    const logout = this.store.lastLogout();
    return () => turn === this.turn && logout === this.store.lastLogout();
  }

  private keep(reply: LoggedIn): void {
    this.store.write(storedLogin(reply.token, reply.refresh_token ?? null));
  }

  private async rotate(stale: string | null): Promise<void> {
    const login = this.store.read();
    if (login === null) throw new BackendFullError("unauthorized", "logged out");
    // Another tab refreshed while this one waited for the lock.
    if (login.token !== stale) return;
    // A logout or a login during the request owns the store: this reply is older.
    const current = (): boolean => this.store.read()?.token === login.token;
    try {
      if (login.refreshToken === null)
        throw new BackendFullError("unauthorized", "the login ended");
      const reply = (await request(`${this.apiUrl}/refresh`, {
        method: "POST",
        body: { refresh_token: login.refreshToken },
        timeoutMs: REFRESH_TIMEOUT_MS,
      })) as LoggedIn;
      if (current()) this.keep(reply);
    } catch (error) {
      if (error instanceof BackendFullError && error.code === "unauthorized") {
        if (!current()) return;
        this.store.write(null);
      }
      throw error;
    }
  }

  private post(path: string, body: unknown, token?: string): Promise<unknown> {
    return request(`${this.apiUrl}${path}`, { method: "POST", body, token });
  }
}
