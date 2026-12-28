import { type CacheLike, cacheStorage, manifestFingerprint } from "./asset-cache.js";
import { isNative } from "./platform.js";

/**
 * Generated content kept between runs (PRD-860, PRD-993): `ctx.assets.memo(key, build)` returns
 * what `build` returned the last time this exact build of the game ran, read back from disk, and
 * calls `build` only when nothing is stored. A seeded world, a painted sky or a baked placement list
 * is the same every run of one build, so a repeat visit stops paying for it.
 *
 * The value is named typed arrays, the shape a generator hands to geometry, instancing and
 * textures. The key carries the build identity: the hashed entry script on the web
 * (`__TN_BUILD_ID__`) or the bundle content hash the native host installs
 * (`__TN_ASSET_BUILD_ID__`). A caller with explicit dependency identity passes it in
 * {@link IMemoOptions}: content identity, generator version, seed, parameters and layout all enter
 * the key, so an edit to one generator misses only that entry. On the web the store is CacheStorage;
 * on a native host it is the bounded app-private filesystem store behind the `__tnAssetMemo*`
 * bridge. With no store, no build identity, or the explicit bypass, `build` runs every time and
 * `TN_ASSET_MEMO` says why.
 */
export type MemoArray =
  | Float32Array
  | Float64Array
  | Int8Array
  | Int16Array
  | Int32Array
  | Uint8Array
  | Uint8ClampedArray
  | Uint16Array
  | Uint32Array;

export type MemoArrays = Readonly<Record<string, MemoArray>>;
/** Every field a typed array: a record or an interface, which has no index signature. */
export type MemoShape<T> = { readonly [K in keyof T]: MemoArray };

/**
 * What a generator depends on besides its name. `content` names the generator/layout family and
 * `version` is bumped when the algorithm changes what it produces. `seed`, `params` and `layout`
 * are canonicalized into the key, so changing any of them invalidates only the entries that name
 * the changed value.
 */
export interface IMemoIdentity {
  readonly content: string;
  readonly version: string | number;
  readonly seed?: string | number;
  /** Parameters that change the generated values, in any plain JSON-compatible shape. */
  readonly params?: unknown;
  /** The named arrays and lengths the generator produces. */
  readonly layout?: unknown;
}

export interface IMemoOptions {
  /** Explicit dependency identity; without it the entry keys on the build identity alone. */
  readonly identity?: IMemoIdentity;
  /** Explicit per-call bypass for paired measurements: build every time, never touch the store. */
  readonly bypass?: boolean;
}

export type AssetMemo = <T extends MemoShape<T>>(
  key: string,
  build: () => T | Promise<T>,
  options?: IMemoOptions,
) => Promise<T>;

const KINDS = {
  Float32Array,
  Float64Array,
  Int16Array,
  Int32Array,
  Int8Array,
  Uint16Array,
  Uint32Array,
  Uint8Array,
  Uint8ClampedArray,
} as const;
type Kind = keyof typeof KINDS;

const BUILD_ID_GLOBAL = "__TN_BUILD_ID__";
const ASSET_BUILD_ID_GLOBAL = "__TN_ASSET_BUILD_ID__";
const BYPASS_GLOBAL = "__TN_ASSET_MEMO_BYPASS__";
const MEMO_CACHE = "threenative-memo";
/** A host no request ever reaches: the Cache API only needs an absolute url to key on. */
const MEMO_ORIGIN = "https://memo.threenative.invalid/";
/** "TNM3": PRD-993 envelope with a checksum over the header and every array's bytes. */
const MAGIC = 0x334d4e54;
const HASH_SEED = 0x811c9dc5;
/** magic + JSON header length + checksum = 12 bytes before the JSON header. */
const PREFIX_BYTES = 12;

function invalid(detail: string): Error {
  return new Error(`TN_ASSET_MEMO_INVALID: ${detail}`);
}

function kindOf(value: unknown): Kind | undefined {
  for (const kind of Object.keys(KINDS) as Kind[]) if (value instanceof KINDS[kind]) return kind;
  return undefined;
}

const align8 = (value: number): number => Math.ceil(value / 8) * 8;

function hashWord(hash: number, word: number): number {
  const mixed = Math.imul(hash ^ word, 0x5bd1e995);
  // Carries the high bits down: without it two flipped sign bits cancel.
  return mixed ^ (mixed >>> 15);
}

/**
 * Continues `hash` over a byte range, by 32-bit word: a sky and its clouds are 12 MB, hashed on the
 * main thread before the reveal, and by byte that took 170 ms.
 */
function hashBytes(hash: number, buffer: ArrayBufferLike, offset: number, length: number): number {
  // A view that starts off a word boundary is copied to one: rare enough not to need a loop of its own.
  if (offset % 4 !== 0) return hashBytes(hash, buffer.slice(offset, offset + length), 0, length);
  let next = hash;
  const words = new Uint32Array(buffer, offset, Math.floor(length / 4));
  for (let index = 0; index < words.length; index += 1)
    next = hashWord(next, words[index] as number);
  for (const byte of new Uint8Array(buffer, offset + words.byteLength, length & 3))
    next = hashWord(next, byte);
  return next;
}

/** Hash of everything except the checksum field at bytes 8..12. */
function envelopeChecksum(buffer: ArrayBuffer): number {
  const magicAndLength = hashBytes(HASH_SEED, buffer, 0, 8);
  return hashBytes(magicAndLength, buffer, PREFIX_BYTES, buffer.byteLength - PREFIX_BYTES) >>> 0;
}

/** Header (magic, JSON length, checksum, JSON) then each array's bytes at an 8-byte boundary. */
export function encodeMemo(value: MemoArrays): ArrayBuffer {
  const entries = Object.entries(value).map(([name, array]) => {
    const kind = kindOf(array);
    if (kind === undefined) throw invalid(`"${name}" is not a typed array.`);
    return { array, kind, name };
  });
  const header = new TextEncoder().encode(
    JSON.stringify(entries.map(({ array, kind, name }) => ({ kind, length: array.length, name }))),
  );
  let offset = align8(PREFIX_BYTES + header.byteLength);
  const placed = entries.map((entry) => {
    const at = offset;
    offset = align8(at + entry.array.byteLength);
    return { ...entry, at };
  });
  const buffer = new ArrayBuffer(offset);
  const view = new DataView(buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, header.byteLength, true);
  new Uint8Array(buffer, PREFIX_BYTES, header.byteLength).set(header);
  for (const { array, at } of placed)
    new Uint8Array(buffer, at, array.byteLength).set(
      new Uint8Array(array.buffer, array.byteOffset, array.byteLength),
    );
  view.setUint32(8, envelopeChecksum(buffer), true);
  return buffer;
}

/** The inverse of `encodeMemo`; throws on anything it did not write. */
export function decodeMemo(buffer: ArrayBuffer): Record<string, MemoArray> {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < PREFIX_BYTES)
    throw invalid("stored entry is truncated.");
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC) throw invalid("stored entry is not a memo.");
  const headerBytes = view.getUint32(4, true);
  if (buffer.byteLength % 8 !== 0 || PREFIX_BYTES + headerBytes > buffer.byteLength)
    throw invalid("stored entry is truncated.");
  if (envelopeChecksum(buffer) !== view.getUint32(8, true))
    throw invalid("stored entry checksum does not match.");
  let header: unknown;
  try {
    header = JSON.parse(
      new TextDecoder().decode(new Uint8Array(buffer, PREFIX_BYTES, headerBytes)),
    );
  } catch {
    throw invalid("stored entry has a malformed header.");
  }
  if (!Array.isArray(header)) throw invalid("stored entry has no array list.");
  const result: Record<string, MemoArray> = {};
  let offset = align8(PREFIX_BYTES + headerBytes);
  for (const entry of header as Array<{ kind?: unknown; length?: unknown; name?: unknown }>) {
    if (typeof entry !== "object" || entry === null)
      throw invalid("stored entry has a malformed array.");
    const kind = entry.kind as Kind;
    const Ctor = KINDS[kind];
    if (
      Ctor === undefined ||
      typeof entry.name !== "string" ||
      entry.name === "" ||
      !Number.isInteger(entry.length) ||
      (entry.length as number) < 0 ||
      Object.hasOwn(result, entry.name)
    )
      throw invalid("stored entry has a malformed array.");
    const length = entry.length as number;
    const byteLength = length * Ctor.BYTES_PER_ELEMENT;
    if (!Number.isSafeInteger(byteLength) || offset + byteLength > buffer.byteLength)
      throw invalid("stored entry is truncated.");
    // A defined own key: an assignment to "__proto__" would set the prototype and drop the array.
    Object.defineProperty(result, entry.name, {
      configurable: true,
      enumerable: true,
      value: new Ctor(buffer, offset, length),
      writable: true,
    });
    offset = align8(offset + byteLength);
  }
  return result;
}

/** A stable JSON form: object keys sorted, undefined omitted, non-finite numbers refused. */
function canonical(value: unknown, stack: Set<unknown> = new Set()): string {
  if (value === undefined) return "undefined";
  if (value === null) return "null";
  if (typeof value === "boolean" || typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw invalid("identity contains a non-finite number.");
    return JSON.stringify(value);
  }
  if (typeof value !== "object")
    throw invalid(`identity contains a ${typeof value}, not a JSON value.`);
  if (stack.has(value)) throw invalid("identity contains a cycle.");
  stack.add(value);
  try {
    if (Array.isArray(value)) return `[${value.map((item) => canonical(item, stack)).join(",")}]`;
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonical(record[key], stack)}`)
      .join(",")}}`;
  } finally {
    stack.delete(value);
  }
}

function checkedIdentity(identity: IMemoIdentity): string {
  if (typeof identity !== "object" || identity === null)
    throw invalid("identity must be an object.");
  if (typeof identity.content !== "string" || identity.content === "")
    throw invalid("identity.content must be a non-empty string.");
  if (typeof identity.version !== "string" && typeof identity.version !== "number")
    throw invalid("identity.version must be a string or a number.");
  if (
    identity.seed !== undefined &&
    typeof identity.seed !== "string" &&
    typeof identity.seed !== "number"
  )
    throw invalid("identity.seed must be a string or a number.");
  return [
    `content=${encodeURIComponent(identity.content)}`,
    `version=${encodeURIComponent(String(identity.version))}`,
    `seed=${identity.seed === undefined ? "" : encodeURIComponent(String(identity.seed))}`,
    `params=${encodeURIComponent(canonical(identity.params))}`,
    `layout=${encodeURIComponent(canonical(identity.layout))}`,
  ].join("|");
}

function now(): number {
  return globalThis.performance?.now() ?? Date.now();
}

function report(fields: Record<string, unknown>): void {
  console.info(`TN_ASSET_MEMO:${JSON.stringify(fields)}`);
}

function arrayBytes(value: MemoArrays): number {
  let bytes = 0;
  for (const array of Object.values(value)) bytes += array.byteLength;
  return bytes;
}

/** Hash of the named arrays' values, so a hit and a rebuild can be compared across processes. */
function valueHash(value: MemoArrays): string {
  let hash = HASH_SEED;
  for (const name of Object.keys(value).sort()) {
    const array = value[name] as MemoArray;
    const label = new TextEncoder().encode(JSON.stringify([name, kindOf(array), array.length]));
    hash = hashBytes(hash, label.buffer, label.byteOffset, label.byteLength);
    hash = hashBytes(hash, array.buffer, array.byteOffset, array.byteLength);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

type NativeReadResult = {
  readonly status?: unknown;
  readonly bytes?: unknown;
  readonly reason?: unknown;
};
type NativeWriteResult = {
  readonly status?: unknown;
  readonly bytes?: unknown;
  readonly evicted?: unknown;
  readonly reason?: unknown;
};

interface INativeBridge {
  readonly buildId?: string;
  read(key: string): NativeReadResult | undefined;
  write(key: string, bytes: ArrayBuffer): NativeWriteResult | undefined;
  delete(key: string): boolean;
}

function nativeBridge(scope: Record<string, unknown>): INativeBridge | undefined {
  const read = scope.__tnAssetMemoRead;
  const write = scope.__tnAssetMemoWrite;
  const remove = scope.__tnAssetMemoDelete;
  if (typeof read !== "function" || typeof write !== "function" || typeof remove !== "function")
    return undefined;
  const assetBuild = scope[ASSET_BUILD_ID_GLOBAL];
  return {
    ...(typeof assetBuild === "string" && assetBuild !== "" ? { buildId: assetBuild } : {}),
    read: (key) => (read as (key: string) => NativeReadResult).call(scope, key),
    write: (key, bytes) =>
      (write as (key: string, bytes: ArrayBuffer) => NativeWriteResult).call(scope, key, bytes),
    delete: (key) => Boolean((remove as (key: string) => boolean).call(scope, key)),
  };
}

function asArrayBuffer(value: unknown): ArrayBuffer | undefined {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value))
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
  return undefined;
}

function reasonText(value: unknown, fallback: string): string {
  return typeof value === "string" && value !== "" ? value : fallback;
}

export function createAssetMemo(namespace: string): AssetMemo {
  const storage = cacheStorage();
  const scope = globalThis as Record<string, unknown>;
  const bridge = storage === undefined ? nativeBridge(scope) : undefined;
  // A native host owns its build identity: the production bundle injects
  // globalThis.__TN_BUILD_ID__ = "native", which must never qualify a store entry. Without a
  // host-supplied content id, fail safe and rebuild every run.
  const rawId = bridge !== undefined ? bridge.buildId : scope[BUILD_ID_GLOBAL];
  const buildId = typeof rawId === "string" && rawId !== "" ? rawId : undefined;
  const reason =
    storage === undefined && bridge === undefined
      ? isNative()
        ? "native host has no Cache API: generated content rebuilds each run"
        : "cache API unavailable: generated content rebuilds each run"
      : buildId === undefined
        ? bridge !== undefined
          ? "native host has no content build id: generated content rebuilds each run"
          : "no build id (dev server or a page the web build did not write): generated content rebuilds each run"
        : undefined;
  const prefix = buildId === undefined ? "" : `${MEMO_ORIGIN}${encodeURIComponent(buildId)}/`;
  const name = `${MEMO_CACHE}-${manifestFingerprint([{ url: namespace }]).slice(0, 8)}`;
  let opened: Promise<CacheLike | undefined> | undefined;
  /** Opens once, deleting what another build stored, so a cache holds one build's content. */
  const open = (): Promise<CacheLike | undefined> => {
    opened ??= (async () => {
      const cache = await storage?.open(name);
      if (cache === undefined) return undefined;
      for (const request of await cache.keys())
        if (!request.url.startsWith(prefix)) await cache.delete(request.url);
      return cache;
    })().catch(() => undefined);
    return opened;
  };
  const checked = <T extends MemoShape<T>>(key: string, value: T): T => {
    if (typeof value !== "object" || value === null)
      throw invalid(`build for "${key}" returned no object.`);
    for (const [field, array] of Object.entries(value))
      if (kindOf(array) === undefined)
        throw invalid(`build for "${key}" returned "${field}", not a typed array.`);
    return value;
  };
  const inFlight = new Map<string, Promise<MemoArrays>>();
  /** A completed build's cache write may still be landing when the next call arrives. */
  const pendingWrites = new Map<string, Promise<void>>();

  const buildDirect = async <T extends MemoShape<T>>(
    key: string,
    build: () => T | Promise<T>,
    why: string,
  ): Promise<T> => {
    const started = now();
    const value = checked(key, await build());
    const ms = Math.round(now() - started);
    report({
      key,
      hit: false,
      ms,
      rebuiltBytes: arrayBytes(value),
      hash: valueHash(value),
      reason: why,
    });
    return value;
  };

  return async <T extends MemoShape<T>>(
    key: string,
    build: () => T | Promise<T>,
    options?: IMemoOptions,
  ): Promise<T> => {
    if (typeof key !== "string" || key === "") throw invalid("key must be a non-empty string.");
    const identity = options?.identity === undefined ? "" : checkedIdentity(options.identity);
    if (options?.bypass === true || scope[BYPASS_GLOBAL] === true)
      return buildDirect(key, build, "explicit bypass: generated content rebuilds each run");
    if (reason !== undefined || buildId === undefined)
      return buildDirect(key, build, reason ?? "no build identity");
    const logicalKey = `${key}|${identity}`;
    const nativeKey = `${namespace}/${buildId}/${logicalKey}`;
    const url = `${prefix}${encodeURIComponent(logicalKey)}`;
    const entryId = storage !== undefined ? url : nativeKey;
    const existing = inFlight.get(entryId);
    if (existing !== undefined) return existing as Promise<T>;
    const task = (async (): Promise<MemoArrays> => {
      const started = now();
      let readMs = 0;
      let readNotice: string | undefined;
      if (storage !== undefined) {
        const cache = await open();
        if (cache !== undefined) {
          const pending = pendingWrites.get(url);
          if (pending !== undefined) await pending;
          try {
            const stored = await cache.match(url);
            if (stored !== undefined) {
              const buffer = await stored.arrayBuffer();
              const readDone = now();
              readMs = Math.round(readDone - started);
              try {
                const value = decodeMemo(buffer) as T;
                report({
                  key,
                  hit: true,
                  ms: readMs,
                  readMs,
                  bytes: buffer.byteLength,
                  hash: valueHash(value),
                });
                return value;
              } catch (error) {
                report({
                  key,
                  hit: false,
                  rejected: true,
                  reason: error instanceof Error ? error.message : String(error),
                  readMs,
                });
                await cache.delete(url).catch(() => undefined);
              }
            }
          } catch {
            // A cache read that failed is a miss: delete nothing here, build and let the put replace.
            readNotice = "cache read failed";
          }
          readMs = Math.max(readMs, Math.round(now() - started));
          const buildStart = now();
          const value = checked(key, await build());
          const buildDone = now();
          const encoded = encodeMemo(value as MemoArrays);
          const fields = {
            key,
            hit: false,
            ms: Math.round(now() - started),
            readMs,
            rebuildMs: Math.round(buildDone - buildStart),
            rebuiltBytes: encoded.byteLength,
            bytes: encoded.byteLength,
            hash: valueHash(value),
            ...(readNotice === undefined ? {} : { reason: readNotice }),
          };
          const writeDone = cache
            .put(url, new Response(encoded))
            .then(() => report({ ...fields, stored: true }))
            .catch((error: unknown) => report({ ...fields, stored: false, reason: String(error) }));
          pendingWrites.set(url, writeDone);
          void writeDone.finally(() => {
            if (pendingWrites.get(url) === writeDone) pendingWrites.delete(url);
          });
          return value;
        }
        // Cache storage refused to open: build, report why, and do not fail the load.
        const startedFallback = now();
        const value = checked(key, await build());
        report({
          key,
          hit: false,
          ms: Math.round(now() - startedFallback),
          rebuildMs: Math.round(now() - startedFallback),
          rebuiltBytes: arrayBytes(value),
          hash: valueHash(value),
          reason: "cache storage refused to open",
        });
        return value;
      }
      if (bridge === undefined) return buildDirect(key, build, "no memo store");
      // Native app-private filesystem store.
      let notice: string | undefined;
      try {
        const readStart = now();
        const result = bridge.read(nativeKey);
        readMs = Math.round(now() - readStart);
        const status =
          typeof result?.status === "string"
            ? result.status
            : result?.bytes === undefined
              ? "miss"
              : "hit";
        if (status === "hit") {
          const buffer = asArrayBuffer(result?.bytes);
          if (buffer === undefined) {
            notice = "native store returned no bytes";
          } else {
            try {
              const value = decodeMemo(buffer) as T;
              report({
                key,
                hit: true,
                ms: readMs,
                readMs,
                bytes: buffer.byteLength,
                hash: valueHash(value),
              });
              return value;
            } catch (error) {
              report({
                key,
                hit: false,
                rejected: true,
                reason: error instanceof Error ? error.message : String(error),
                readMs,
              });
              try {
                bridge.delete(nativeKey);
              } catch {
                // A delete that fails leaves the bad entry; the write below replaces it or reports why.
              }
            }
          }
        } else if (status === "rejected") {
          const rejectedReason = reasonText(result?.reason, "rejected entry");
          report({ key, hit: false, rejected: true, reason: rejectedReason, readMs });
          notice = rejectedReason;
          try {
            bridge.delete(nativeKey);
          } catch {
            // Fall through to the safe rebuild below.
          }
        } else if (status === "unavailable") {
          notice = reasonText(result?.reason, "native store unavailable");
        }
      } catch (error) {
        notice = error instanceof Error ? error.message : String(error);
      }
      const buildStart = now();
      const value = checked(key, await build());
      const buildDone = now();
      const encoded = encodeMemo(value as MemoArrays);
      const fields = {
        key,
        hit: false,
        ms: Math.round(now() - started),
        readMs,
        rebuildMs: Math.round(buildDone - buildStart),
        rebuiltBytes: encoded.byteLength,
        bytes: encoded.byteLength,
        hash: valueHash(value),
      };
      try {
        const write = bridge.write(nativeKey, encoded);
        const status =
          typeof write?.status === "string"
            ? write.status
            : write === undefined
              ? "unavailable"
              : "stored";
        if (status === "stored") {
          report({
            ...fields,
            stored: true,
            ...(typeof write?.evicted === "number" && write.evicted > 0
              ? { evicted: write.evicted }
              : {}),
          });
        } else {
          report({
            ...fields,
            stored: false,
            reason: reasonText(write?.reason, notice ?? status),
          });
        }
      } catch (error) {
        report({
          ...fields,
          stored: false,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
      return value;
    })();
    inFlight.set(entryId, task);
    try {
      return (await task) as T;
    } finally {
      if (inFlight.get(entryId) === task) inFlight.delete(entryId);
    }
  };
}
