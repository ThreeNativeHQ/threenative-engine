// Where the login lives (PRD-132): one value with the login JWT and the refresh
// token, plus the lock that lets one tab at a time use the refresh token. The
// server ends a refresh token at its first use, so the stored value is the truth.

/** Persistence for the login JWT only, for a game that keeps its own store. */
export interface TokenStorage {
  get(): string | null;
  set(token: string | null): void;
}

/**
 * `shared` keeps one login for all tabs (`localStorage`), `tab` one login per tab
 * (`sessionStorage`) and `memory` none after a reload.
 */
export type LoginStorage = "shared" | "tab" | "memory" | TokenStorage;

export interface StoredLogin {
  token: string;
  refreshToken: string | null;
  /** End of the login JWT on this device's clock. */
  expiresAt: number;
}

export interface LoginStore {
  read(): StoredLogin | null;
  write(login: StoredLogin | null): void;
  /** Forgets the login and changes `lastLogout`, also when no login is stored. */
  logout(): void;
  /** Mark of the last logout in any tab: a login that began before it is dropped. */
  lastLogout(): string;
  /** Runs `task` while no other tab with the same login runs one. */
  lock<T>(task: () => Promise<T>): Promise<T>;
  /** Another tab changed the login; the returned function unsubscribes. */
  watch(listener: () => void): () => void;
}

/** Longest refresh request. Shorter than the lock, so a lock ends after its request. */
export const REFRESH_TIMEOUT_MS = 30_000;
const LOCK_MS = REFRESH_TIMEOUT_MS + 5_000;
/** Two tabs can take a free storage lock at once: the last write wins after this. */
const LOCK_SETTLE_MS = 50;

function claims(token: string): Record<string, unknown> {
  try {
    const part = (token.split(".")[1] ?? "").replace(/-/gu, "+").replace(/_/gu, "/");
    return JSON.parse(atob(part)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** The account user id of a login JWT, empty when it has none. */
export function userIdOf(token: string): string {
  const { sub } = claims(token);
  return typeof sub === "string" ? sub : "";
}

/** The seat of a match token: a player who lost an open seat gets another one in the same match. */
export function seatKeyOf(matchId: string, token: string): string {
  const { reservation_id: reservation } = claims(token);
  return `${matchId}/${typeof reservation === "string" ? reservation : ""}`;
}

/** The life of the JWT from now, so a wrong device clock does not end it early. */
export function storedLogin(token: string, refreshToken: string | null): StoredLogin {
  const { iat, exp } = claims(token);
  const life =
    typeof iat === "number" && typeof exp === "number"
      ? (exp - iat) * 1000
      : Number.MAX_SAFE_INTEGER;
  return { token, refreshToken, expiresAt: Math.min(Date.now() + life, Number.MAX_SAFE_INTEGER) };
}

function parse(text: string | null): StoredLogin | null {
  if (text === null) return null;
  try {
    const { token, refreshToken, expiresAt } = JSON.parse(text) as Partial<StoredLogin>;
    if (typeof token !== "string" || typeof expiresAt !== "number") return null;
    return {
      token,
      refreshToken: typeof refreshToken === "string" ? refreshToken : null,
      expiresAt,
    };
  } catch {
    return null;
  }
}

/** One page, no other tab. A game's own `TokenStorage` keeps the JWT, not the refresh token. */
class MemoryStore implements LoginStore {
  private login: StoredLogin | null = null;
  private readonly storage: TokenStorage | undefined;
  private last: Promise<unknown> = Promise.resolve();

  constructor(storage?: TokenStorage) {
    this.storage = storage;
  }

  read(): StoredLogin | null {
    if (this.storage === undefined) return this.login;
    const token = this.storage.get();
    if (token === null) return null;
    if (this.login?.token !== token) this.login = storedLogin(token, null);
    return this.login;
  }

  write(login: StoredLogin | null): void {
    this.login = login;
    this.storage?.set(login?.token ?? null);
  }

  logout(): void {
    this.write(null);
  }

  /** `Auth` knows its own logouts, and there is no other tab. */
  lastLogout(): string {
    return "";
  }

  lock<T>(task: () => Promise<T>): Promise<T> {
    const run = this.last.then(task);
    this.last = run.catch(() => undefined);
    return run;
  }

  watch(): () => void {
    return () => {};
  }
}

class WebStore implements LoginStore {
  private readonly area: Storage;
  private readonly key: string;

  constructor(area: Storage, key: string) {
    this.area = area;
    this.key = key;
  }

  read(): StoredLogin | null {
    return parse(this.area.getItem(this.key));
  }

  write(login: StoredLogin | null): void {
    if (login === null) this.area.removeItem(this.key);
    else this.area.setItem(this.key, JSON.stringify(login));
  }

  logout(): void {
    this.area.setItem(`${this.key}.logout`, String(Math.random()));
    this.write(null);
  }

  lastLogout(): string {
    return this.area.getItem(`${this.key}.logout`) ?? "";
  }

  lock<T>(task: () => Promise<T>): Promise<T> {
    // Web Locks need a secure page; `http://` on a local network has none.
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    return locks === undefined
      ? this.storageLock(task)
      : (locks.request(this.key, task) as Promise<T>);
  }

  watch(listener: () => void): () => void {
    const changed = (event: StorageEvent): void => {
      // A null key is `localStorage.clear()`.
      if (event.storageArea === this.area && (event.key === this.key || event.key === null))
        listener();
    };
    globalThis.addEventListener?.("storage", changed);
    return () => globalThis.removeEventListener?.("storage", changed);
  }

  private async storageLock<T>(task: () => Promise<T>): Promise<T> {
    const name = `${this.key}.lock`;
    const own = String(Math.random());
    const holder = (): string => {
      const [owner = "", until] = (this.area.getItem(name) ?? "").split("|");
      return Number(until) > Date.now() ? owner : "";
    };
    while (holder() !== own) {
      if (holder() === "") this.area.setItem(name, `${own}|${Date.now() + LOCK_MS}`);
      await new Promise((resolve) => setTimeout(resolve, LOCK_SETTLE_MS));
    }
    try {
      return await task();
    } finally {
      if (holder() === own) this.area.removeItem(name);
    }
  }
}

/** Opens the store for one API; a page without web storage keeps the login in memory. */
export function openLoginStore(storage: LoginStorage, apiUrl: string): LoginStore {
  if (typeof storage === "object") return new MemoryStore(storage);
  if (storage === "memory") return new MemoryStore();
  const key = `threenative.login:${apiUrl}`;
  try {
    const area = storage === "shared" ? globalThis.localStorage : globalThis.sessionStorage;
    // Private modes can refuse a write, or the property itself.
    area.setItem(`${key}.probe`, "1");
    area.removeItem(`${key}.probe`);
    return new WebStore(area, key);
  } catch {
    return new MemoryStore();
  }
}
