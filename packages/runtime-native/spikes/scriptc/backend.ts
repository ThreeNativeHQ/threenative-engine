// The native player has no HTTP host. Use the backend's offline cache policy.
import { type ICachedValue, isValidName, item, putItem } from "player-cache";

declare function playerStorageRead(key: Uint8Array, result: Uint8Array): number;
declare function playerStorageWrite(key: Uint8Array, value: Uint8Array): boolean;

class Storage {
  getItem(key: string): string | null {
    const bytes = new TextEncoder().encode(key);
    const size = playerStorageRead(bytes, new Uint8Array(0));
    if (size === -1) return null;
    if (size < 0) throw new Error("TN_NATIVE_STORAGE_READ");
    const data = new Uint8Array(size);
    if (playerStorageRead(bytes, data) !== size) throw new Error("TN_NATIVE_STORAGE_READ");
    return new TextDecoder().decode(data);
  }
  setItem(key: string, value: string): void {
    const encoder = new TextEncoder();
    if (!playerStorageWrite(encoder.encode(key), encoder.encode(value)))
      throw new Error("TN_NATIVE_STORAGE_WRITE");
  }
}
export const localStorage = new Storage();
class BackendDb {
  private context = { storage: localStorage };
  async get(key: string): Promise<unknown> {
    if (!isValidName(key)) throw new Error("invalid_key");
    return item<ICachedValue>(this.context, `kv:${key}`)?.value;
  }
  async set(key: string, value: unknown, options: { ifVersion?: number } = {}): Promise<number> {
    if (!isValidName(key)) throw new Error("invalid_key");
    const cacheKey = `kv:${key}`;
    const version = options.ifVersion ?? item<ICachedValue>(this.context, cacheKey)?.version ?? 0;
    putItem(this.context, cacheKey, { value, version, dirty: true });
    return version;
  }
}
export function createBackend() {
  return { db: new BackendDb() };
}
