import { isNative } from "./platform.js";

/**
 * What a request is worth relative to the rest of the queue.
 *
 * `now` is a file the running scene awaits, `soon` is a `WorldCells` prefetch, and `idle` is the
 * background fill. A `now` request starts at once and pauses new `soon` and `idle` starts until it
 * settles, so a fill can never sit in front of the file the frame needs.
 */
export type AssetPriority = "now" | "soon" | "idle";

export interface IAssetCacheEntry {
  /** The compiled size the manifest records, when it records one. */
  readonly bytes?: number;
  readonly url: string;
}

export interface IAssetCacheReport {
  /** False on a native host, with `reason`, or when the game passed `assets.cache: false`. */
  readonly enabled: boolean;
  /** Whether the browser granted persistent storage. False when it refused or could not answer. */
  readonly persisted: boolean;
  readonly hits: number;
  readonly misses: number;
  readonly bytesOnDisk: number;
  readonly bytesTotal: number;
  readonly filling: boolean;
  /** True when the post-reveal fill is allowed (`assets.backgroundFill` and no `saveData`). */
  readonly backgroundFill: boolean;
  readonly reason?: string;
}

export interface IAssetCacheOptions {
  /** `assets.cache: false` — the named override. */
  readonly enabled?: boolean;
  /** `assets.backgroundFill: false` — the named override. */
  readonly backgroundFill?: boolean;
  /** Lets an active Range stream keep its file out of the whole-body background fill. */
  readonly shouldFill?: (url: string) => boolean;
  /**
   * Downloads running at once. Defaults to twelve, the connection budget an HTTP/2+ host
   * multiplexes; a `now` file still starts ahead of every fill.
   */
  readonly concurrency?: number;
  /** Retry delays in milliseconds. Defaults to 500, 1000 and 2000. */
  readonly retryDelaysMs?: readonly number[];
  /** A stable game identity, so two games on one origin do not delete each other's cache. */
  readonly namespace?: string;
}

export interface IAssetCache {
  readonly enabled: boolean;
  readonly report: IAssetCacheReport;
  /** Bytes for `url`, from disk when present and from the network otherwise. */
  fetchBytes(url: string, priority?: AssetPriority, expectedBytes?: number): Promise<ArrayBuffer>;
  /**
   * Whether `url`'s last read came from disk (`hit`) or the network after a lookup (`miss`);
   * undefined when this cache never looked it up (disabled, or a read it did not serve).
   */
  outcomeOf(url: string): "hit" | "miss" | undefined;
  /** Raise a download still in flight to `priority`. A url with no download in flight is a no-op. */
  promote(url: string, priority: AssetPriority): void;
  /** Warm the disk with these files. Resolves when every request settles. */
  prefetch(entries: readonly IAssetCacheEntry[]): Promise<void>;
  /** Name the release and the files it publishes. Called once, when the manifest lands. */
  setManifest(entries: readonly IAssetCacheEntry[]): void;
  /**
   * Prune a previous build's files, measure the cache, then start the post-reveal fill of
   * everything not on disk yet. Idempotent. The prune and the measurement run even when
   * `backgroundFill` is false, since that game still reads and writes the same disk.
   */
  startFill(): Promise<void>;
  /** Delete the whole cache. */
  clear(): Promise<void>;
  /** Hold or release new `soon` and `idle` starts while keeping `now` requests unblocked. */
  setBackgroundHeld(held: boolean): void;
  /** Remove the disk-first fetch bridge. Idempotent. */
  dispose(): void;
}

const CACHE_NAME = "threenative-assets";
const DEFAULT_CONCURRENCY = 12;
const DEFAULT_RETRY_DELAYS_MS = [500, 1000, 2000] as const;
const BYTES_HEADER = "x-tn-bytes";
const ACCESS_HEADER = "x-tn-access";
/** How often a read refreshes an entry's access stamp. Unreal purges at the same granularity. */
const ACCESS_REFRESH_MS = 3_600_000;

/** Lower is more urgent. */
export const PRIORITY_ORDER: Record<AssetPriority, number> = { now: 0, soon: 1, idle: 2 };

export type CacheStorageLike = {
  delete(name: string): Promise<boolean>;
  keys(): Promise<readonly string[]>;
  open(name: string): Promise<CacheLike>;
};

export type CacheLike = {
  delete(request: string): Promise<boolean>;
  keys(): Promise<readonly Request[]>;
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
};

interface IJob {
  readonly expectedBytes: number | undefined;
  readonly reject: (error: unknown) => void;
  readonly resolve: (buffer: ArrayBuffer) => void;
  readonly url: string;
  priority: AssetPriority;
}

export function cacheStorage(): CacheStorageLike | undefined {
  return (globalThis as { caches?: CacheStorageLike }).caches;
}

function storageManager():
  | {
      persist?: () => Promise<boolean>;
      persisted?: () => Promise<boolean>;
    }
  | undefined {
  return (
    globalThis as {
      navigator?: {
        storage?: {
          persist?: () => Promise<boolean>;
          persisted?: () => Promise<boolean>;
        };
      };
    }
  ).navigator?.storage;
}

function saveDataEnabled(): boolean {
  return (
    (globalThis as { navigator?: { connection?: { saveData?: boolean } } }).navigator?.connection
      ?.saveData === true
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Cache keys are compared as absolute urls; a `Request.url` always is one. */
/** The absolute url the Cache API stores `url` under. */
export function canonicalUrl(url: string): string {
  try {
    const base = (globalThis as { location?: { href?: string } }).location?.href;
    return new URL(url, base ?? "http://localhost/").href;
  } catch {
    return url;
  }
}

/** One `bytes=` range: `A-B`, `A-` or `-N`. Anything else is not a range this bridge serves. */
const RANGE_HEADER = /^bytes=(\d*)-(\d*)$/u;

/**
 * The `206` a whole body answers a `Range` read with, or undefined for a range this bridge does not
 * serve (a list, another unit, a bound past the end). That read goes to the host instead: a server
 * answers it correctly, and a host that ignores `Range` sends the whole file, as it always has.
 */
function sliceResponse(body: ArrayBuffer | Blob, header: string): Response | undefined {
  const match = RANGE_HEADER.exec(header.trim());
  if (match === null) return undefined;
  const total = body instanceof Blob ? body.size : body.byteLength;
  const [, first = "", last = ""] = match;
  if (total === 0 || (first === "" && last === "")) return undefined;
  const start = first === "" ? Math.max(0, total - Number(last)) : Number(first);
  const end = first === "" || last === "" ? total - 1 : Math.min(Number(last), total - 1);
  if (!Number.isSafeInteger(Number(first)) || !Number.isSafeInteger(Number(last))) return undefined;
  if (start < 0 || start > end || start >= total) return undefined;
  return new Response(body.slice(start, end + 1), {
    headers: {
      "accept-ranges": "bytes",
      "content-length": String(end - start + 1),
      "content-range": `bytes ${String(start)}-${String(end)}/${String(total)}`,
    },
    status: 206,
  });
}

/** A request header: `init` wins over the input, as it does for `fetch` itself. */
function requestHeader(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  name: string,
): string | null {
  if (init?.headers !== undefined) return new Headers(init.headers).get(name);
  return input instanceof Request ? input.headers.get(name) : null;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/** FNV-1a over the release's own file names and sizes: stable, cheap and not a security claim. */
export function manifestFingerprint(entries: readonly IAssetCacheEntry[]): string {
  let hash = 0x811c9dc5;
  for (const entry of entries) {
    const text = `${entry.url}:${entry.bytes ?? 0};`;
    for (let index = 0; index < text.length; index += 1) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The disk and network layer under the asset loader.
 *
 * Content-addressed outputs never go stale, so an entry needs no revalidation. Each game keeps one
 * cache across releases: a new build deletes only the files its manifest no longer lists, so a
 * one-file patch downloads one file. Only a complete body reaches the disk, and a `now` request
 * starts ahead of every fill.
 */
export function createAssetCache(options: IAssetCacheOptions = {}): IAssetCache {
  const storage = cacheStorage();
  const reason =
    options.enabled === false
      ? "assets.cache is false"
      : storage === undefined
        ? isNative()
          ? "native host reads installed files"
          : "cache API unavailable"
        : undefined;
  const enabled = reason === undefined;
  const backgroundFill = options.backgroundFill !== false;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  let cacheName: string | undefined;
  const gameCacheName =
    options.namespace === undefined || options.namespace === ""
      ? CACHE_NAME
      : `${CACHE_NAME}-${manifestFingerprint([{ url: options.namespace }]).slice(0, 8)}`;
  let entries: readonly IAssetCacheEntry[] = [];
  /** Every manifest output and its compiled size, for the fetch bridge's hit and write checks. */
  const known = new Map<string, number | undefined>();
  let resolveManifest: (() => void) | undefined;
  const manifestReady = new Promise<void>((resolve) => {
    resolveManifest = resolve;
  });

  let persisted = false;
  let persistAsked = false;
  let hits = 0;
  let misses = 0;
  /** The last lookup per canonical url, for the opt-in startup trace (PRD-991). One entry a file. */
  const outcomes = new Map<string, "hit" | "miss">();
  let bytesOnDisk = 0;
  let measured = false;
  let bytesTotal = 0;
  let filling = false;
  let fillStarted = false;
  let cleared = false;
  let storageFull = false;
  let cacheGeneration = 0;
  let restoreFetch: (() => void) | undefined;
  /** The fetch before the disk-first bridge: the loader's own downloads must not re-enter it. */
  let nativeFetch: typeof fetch = globalThis.fetch.bind(globalThis);

  /** Every url this session read or wrote. Those are the entries a quota error must not evict. */
  const touched = new Set<string>();
  /** The whole lookup, cache read included, keyed by url so two callers share one download. */
  const requests = new Map<string, { priority: AssetPriority; promise: Promise<ArrayBuffer> }>();
  /** Disk writes a `now` or `soon` caller did not wait for, keyed by url. */
  const writes = new Map<string, Promise<void>>();
  const queues: Record<AssetPriority, IJob[]> = { now: [], soon: [], idle: [] };
  let active = 0;
  let activeNow = 0;
  let backgroundHeld = false;

  /**
   * The open cache for this generation, opened once and shared by every read and write.
   *
   * A browser answers `caches.open` with the same `Cache` for the same name, so opening per read
   * only pays a promise and a lookup on the frame's path. A refused open is not remembered: the
   * next read asks the browser again, since a storage block can be lifted. A retired generation
   * (after `clear`) reopens, so no write lands in the cache the player just freed.
   */
  let opened: { generation: number; promise: Promise<CacheLike> } | undefined;
  const openCache = (): Promise<CacheLike | undefined> => {
    if (!enabled || cacheName === undefined || storage === undefined) {
      return Promise.resolve(undefined);
    }
    if (opened === undefined || opened.generation !== cacheGeneration) {
      const promise = storage.open(cacheName);
      opened = { generation: cacheGeneration, promise };
      void promise.catch(() => {
        if (opened?.promise === promise) opened = undefined;
      });
    }
    return opened.promise.catch(() => undefined);
  };

  const stamped = (buffer: ArrayBuffer): Response =>
    new Response(buffer, {
      headers: {
        [ACCESS_HEADER]: String(Date.now()),
        [BYTES_HEADER]: String(buffer.byteLength),
      },
    });

  /**
   * Delete the files this release no longer lists and sum the ones it keeps. Answers the keys stored
   * at their manifest size, which the fill has no reason to read.
   */
  const pruneAndMeasure = async (
    cache: CacheLike,
    generation: number,
  ): Promise<ReadonlySet<string>> => {
    let total = 0;
    const complete = new Set<string>();
    for (const request of await cache.keys()) {
      if (!known.has(canonicalUrl(request.url))) {
        await cache.delete(request.url);
        continue;
      }
      const response = await cache.match(request.url);
      const size = Number(response?.headers.get(BYTES_HEADER) ?? "0");
      if (Number.isFinite(size) && size > 0) total += size;
      const key = canonicalUrl(request.url);
      if (size > 0 && size === known.get(key)) complete.add(key);
    }
    if (generation === cacheGeneration) {
      bytesOnDisk = total;
      measured = true;
    }
    return complete;
  };

  /**
   * One whole cached body, or undefined on a miss. A truncated entry is dropped, not served: one
   * bad write must not leave a game permanently broken on that file.
   */
  const readWhole = async (
    cache: CacheLike,
    url: string,
    expected: number | undefined,
    key: string,
  ): Promise<ArrayBuffer | undefined> => {
    const hit = await cache.match(url);
    if (hit === undefined) return undefined;
    const access = Number(hit.headers.get(ACCESS_HEADER) ?? "0");
    const cached = await hit.arrayBuffer();
    if (expected === undefined || cached.byteLength === expected) {
      touched.add(key);
      // One write per hour at most keeps the eviction order honest without paying for a metadata
      // write on every asset the game reads.
      if (Date.now() - access > ACCESS_REFRESH_MS) {
        void cache.put(url, stamped(cached)).catch(() => undefined);
      }
      return cached;
    }
    console.warn(
      `TN_ASSETS_CACHE_TRUNCATED '${url}': stored ${String(cached.byteLength)} of ${String(expected)} bytes; fetching again.`,
    );
    bytesOnDisk = Math.max(0, bytesOnDisk - cached.byteLength);
    await cache.delete(url).catch(() => undefined);
    return undefined;
  };

  const askToPersist = async (): Promise<void> => {
    if (persistAsked) return;
    persistAsked = true;
    try {
      persisted = (await storageManager()?.persist?.()) === true;
    } catch {
      persisted = false;
    }
  };

  /** Read the stored entries' sizes and access stamps, unsorted. */
  const readCandidates = async (
    cache: CacheLike,
  ): Promise<{ access: number; size: number; url: string }[]> => {
    const candidates: { access: number; size: number; url: string }[] = [];
    for (const request of await cache.keys()) {
      const response = await cache.match(request.url);
      candidates.push({
        access: Number(response?.headers.get(ACCESS_HEADER) ?? "0"),
        size: Number(response?.headers.get(BYTES_HEADER) ?? "0"),
        url: request.url,
      });
    }
    return candidates;
  };

  const isQuotaError = (error: unknown): boolean =>
    error instanceof Error &&
    (error.name === "QuotaExceededError" || /quota/iu.test(error.message));

  /**
   * Write one complete body. The browser's own quota is the only limit consulted: a refused write
   * gives up the least recently accessed entry this session has not touched, one at a time, and
   * retries, so a write that fits costs no quota query and no index scan.
   */
  const store = async (
    cache: CacheLike,
    url: string,
    buffer: ArrayBuffer,
    generation: number,
  ): Promise<void> => {
    if (generation !== cacheGeneration) return;
    const put = (): Promise<void> => cache.put(url, stamped(buffer));
    try {
      await put();
      if (measured) bytesOnDisk += buffer.byteLength;
      return;
    } catch (error) {
      if (!isQuotaError(error)) return;
    }
    try {
      const candidates = await readCandidates(cache);
      candidates.sort((left, right) => left.access - right.access);
      for (const candidate of candidates) {
        if (touched.has(canonicalUrl(candidate.url))) continue;
        if (!(await cache.delete(candidate.url))) continue;
        bytesOnDisk = Math.max(0, bytesOnDisk - candidate.size);
        try {
          await put();
          if (measured) bytesOnDisk += buffer.byteLength;
          return;
        } catch (error) {
          if (!isQuotaError(error)) return;
        }
      }
    } catch {
      // A storage failure while evicting is the same outcome as nothing left to evict.
    }
    // The bytes are in hand and the game still gets them; only the disk write failed. Stop the
    // fill: every later file would be downloaded again on the next visit.
    storageFull = true;
  };

  const download = async (
    url: string,
    priority: AssetPriority,
    expectedBytes: number | undefined,
  ): Promise<ArrayBuffer> => {
    let last: unknown;
    for (let attempt = 0; attempt <= retryDelays.length; attempt += 1) {
      try {
        const init = priority === "idle" ? ({ priority: "low" } satisfies RequestInit) : undefined;
        const response = await (init === undefined ? nativeFetch(url) : nativeFetch(url, init));
        if (!response.ok) {
          const status = response.status;
          const error = new Error(`status ${String(status)}`);
          // A 404 or a 403 will answer the same on every attempt. Retrying it only adds the
          // backoff to a startup that could already be trying its next candidate url.
          const retryable = status === 408 || status === 425 || status === 429 || status >= 500;
          if (!retryable) throw Object.assign(error, { retryable: false });
          throw error;
        }
        const buffer = await response.arrayBuffer();
        if (expectedBytes !== undefined && buffer.byteLength !== expectedBytes) {
          throw new Error(
            `incomplete download (${String(buffer.byteLength)} of ${String(expectedBytes)} bytes)`,
          );
        }
        return buffer;
      } catch (error) {
        last = error;
        if ((error as { retryable?: boolean }).retryable === false) break;
        const wait = retryDelays[attempt];
        if (wait === undefined) break;
        await delay(wait);
      }
    }
    throw new Error(errorMessage(last));
  };

  const load = async (
    url: string,
    request: { readonly priority: AssetPriority },
    expectedBytes: number | undefined,
  ): Promise<ArrayBuffer> => {
    if (!enabled) {
      const response = await nativeFetch(url);
      if (!response.ok) throw new Error(`status ${String(response.status)}`);
      return response.arrayBuffer();
    }
    const generation = cacheGeneration;
    const key = canonicalUrl(url);
    // A write still on its way to disk finishes first, so the read after it is a hit. No await
    // otherwise: a `now` request must reach the queue in the tick it was made.
    const pendingWrite = writes.get(key);
    if (pendingWrite !== undefined) await pendingWrite;
    let cache = expectedBytes === undefined ? undefined : await openCache();
    if (cache !== undefined) {
      try {
        const cached = await readWhole(cache, url, expectedBytes, key);
        if (cached !== undefined) {
          hits += 1;
          outcomes.set(key, "hit");
          return cached;
        }
      } catch {
        // A storage read that fails is a cache miss, never a failed asset: the network can serve
        // the bytes the player is waiting for.
        cache = undefined;
      }
    }
    misses += 1;
    outcomes.set(key, "miss");
    // Read at enqueue time, not at call time: a `now` caller may have promoted this request while
    // it was still reading the disk.
    const buffer = await enqueue(url, request.priority, expectedBytes);
    if (cache !== undefined) {
      touched.add(key);
      // Never awaited: Firefox resolves `persist()` only after the player answers its prompt.
      void askToPersist();
      const write = store(cache, url, buffer, generation);
      // The fill waits for its own write, so it never holds more downloaded bytes than the disk
      // took. A file the frame waits on goes to the caller first.
      if (request.priority === "idle") {
        await write;
      } else {
        writes.set(key, write);
        void write.then(() => {
          if (writes.get(key) === write) writes.delete(key);
        });
      }
    }
    return buffer;
  };

  const take = (): IJob | undefined => {
    if (queues.now.length > 0) return queues.now.shift();
    // A `now` starts at once and holds every new `soon` and `idle` start until it settles.
    if (activeNow > 0 || backgroundHeld) return undefined;
    if (queues.soon.length > 0) return queues.soon.shift();
    return queues.idle.shift();
  };

  const pump = (): void => {
    // A `now` file starts at once even when every lane is busy with the fill. Only `soon` and
    // `idle` respect the concurrency cap, so a large idle download can never sit in front of the
    // file the frame is waiting on.
    while (queues.now.length > 0 || active < concurrency) {
      const job = take();
      if (job === undefined) return;
      active += 1;
      if (job.priority === "now") activeNow += 1;
      void download(job.url, job.priority, job.expectedBytes)
        .then(
          (buffer) => {
            job.resolve(buffer);
          },
          (error: unknown) => {
            job.reject(error);
          },
        )
        .then(() => {
          active -= 1;
          if (job.priority === "now") activeNow -= 1;
          pump();
        });
    }
  };

  const enqueue = (
    url: string,
    priority: AssetPriority,
    expectedBytes: number | undefined,
  ): Promise<ArrayBuffer> =>
    new Promise((resolve, reject) => {
      queues[priority].push({ expectedBytes, priority, reject, resolve, url });
      pump();
    });

  const fetchBytes = (
    url: string,
    priority: AssetPriority = "now",
    expectedBytes?: number,
  ): Promise<ArrayBuffer> => {
    const key = canonicalUrl(url);
    const existing = requests.get(key);
    if (existing !== undefined) {
      if (PRIORITY_ORDER[priority] < PRIORITY_ORDER[existing.priority]) {
        existing.priority = priority;
        // A queued request is already in a queue; move it so the new priority is honoured.
        for (const queue of Object.values(queues)) {
          const job = queue.find((candidate) => canonicalUrl(candidate.url) === key);
          if (job === undefined) continue;
          queue.splice(queue.indexOf(job), 1);
          job.priority = priority;
          queues[priority].push(job);
          break;
        }
      }
      // A promoted job must start now if a lane is free; otherwise it waits for the next settle.
      pump();
      return existing.promise;
    }
    const request = { priority } as { priority: AssetPriority; promise: Promise<ArrayBuffer> };
    request.promise = load(url, request, expectedBytes);
    requests.set(key, request);
    const promise = request.promise;
    void promise.then(
      () => requests.delete(key),
      () => requests.delete(key),
    );
    return promise;
  };

  const prefetch = async (
    targets: readonly IAssetCacheEntry[],
    priority: AssetPriority,
  ): Promise<void> => {
    if (!enabled) return;
    await Promise.allSettled(targets.map((entry) => fetchBytes(entry.url, priority, entry.bytes)));
  };

  /**
   * Serve a cache hit for any GET the page makes, so a loader core does not wrap — three's
   * `KTX2Loader`, `RGBELoader`, `AudioLoader` — also reads the bytes the fill already stored.
   * Only a manifest output with a recorded size is ever on disk, so every other request goes
   * straight to the original fetch without a storage lookup. Web-only, like the cache itself.
   */
  const installFetchBridge = (): void => {
    if (typeof globalThis.fetch !== "function" || storage === undefined) return;
    const original = globalThis.fetch;
    nativeFetch = original.bind(globalThis);
    const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const key = canonicalUrl(url);
      const expected = known.get(key);
      if (method.toUpperCase() !== "GET" || expected === undefined) return original(input, init);
      const generation = cacheGeneration;
      const range = requestHeader(input, init, "range");
      // A whole body this bridge holds answers a `Range` read with a `206` slice, so a mip stream
      // reads its next levels off the disk instead of re-fetching the file. A range the body cannot
      // answer goes to the host, whose response the caller already knows how to take.
      const serve = (buffer: ArrayBuffer): Response | undefined =>
        range === null
          ? new Response(buffer, { headers: { [BYTES_HEADER]: String(buffer.byteLength) } })
          : sliceResponse(buffer, range);
      // A core download for the same url is already in flight: wait for it instead of fetching
      // the same bytes a second time. The loader asking is on the frame's path, so a queued
      // `soon` or `idle` download is raised to `now` rather than left behind the queue.
      if (requests.has(key)) {
        const served = serve(await fetchBytes(url, "now", expected));
        if (served !== undefined) return served;
      }
      // A download that settled before its disk write landed: the read after the write is a hit.
      const pendingWrite = writes.get(key);
      if (pendingWrite !== undefined) await pendingWrite;
      const cache = await openCache();
      if (cache !== undefined && range !== null) {
        // A mip read slices the stored body as a Blob: the rest of a multi-MB file stays on disk.
        try {
          const hit = await cache.match(url);
          const blob = await hit?.blob();
          if (blob !== undefined && blob.size === expected) {
            touched.add(key);
            const served = sliceResponse(blob, range);
            if (served !== undefined) return served;
          }
        } catch {
          // A storage failure falls through to the whole read and then the network.
        }
      }
      if (cache !== undefined) {
        try {
          const cached = await readWhole(cache, url, expected, key);
          if (cached !== undefined) {
            const served = serve(cached);
            if (served !== undefined) return served;
          }
        } catch {
          // A storage failure falls through to the network; the game still loads.
        }
      }
      let response: Response;
      if (range !== null) {
        activeNow += 1;
        try {
          response = await original(input, init);
        } finally {
          activeNow -= 1;
          pump();
        }
      } else {
        response = await original(input, init);
      }
      // The bridge normally only reads. When a loader core does not wrap fetches a manifest
      // output the fill has not reached yet, keep it: otherwise the first visit downloads that
      // file twice, once here and once in the fill.
      // A 206 is part of the file, never the whole body the cache stores: do not copy it.
      if (cache !== undefined && response.ok && response.status !== 206 && !requests.has(key)) {
        const copy = response.clone();
        void copy
          .arrayBuffer()
          .then((buffer) => {
            if (buffer.byteLength !== expected || generation !== cacheGeneration) return undefined;
            // This session read it, so a later quota eviction must not take it.
            touched.add(key);
            return store(cache, url, buffer, generation);
          })
          .catch(() => undefined);
      }
      return response;
    };
    try {
      globalThis.fetch = wrapped as typeof fetch;
    } catch {
      // The page locked fetch behind a getter: loaders the framework does not wrap skip the
      // disk cache, but the game still starts and fetchBytes still caches its own downloads.
      return;
    }
    restoreFetch = () => {
      if (globalThis.fetch === wrapped) globalThis.fetch = original;
    };
  };

  /**
   * Drop a previous build's files and sum the ones it keeps. Run at the reveal, never at boot: a
   * scan of the whole cache is a handful of sequential `cache.match` calls no frame should pay for.
   * Nothing goes stale in between: a file this build still lists is content-addressed under the
   * same url, and one it dropped is never read.
   */
  const pruneCache = async (): Promise<ReadonlySet<string>> => {
    const generation = cacheGeneration;
    const cache = await openCache();
    if (cache === undefined) return new Set();
    try {
      return await pruneAndMeasure(cache, generation);
    } catch {
      // A storage failure must not stop a game from starting, and the fill still has the network.
      return new Set();
    }
  };

  const runFill = async (): Promise<void> => {
    await manifestReady;
    if (!enabled || entries.length === 0) return;
    // It runs even when the game opted out of the fill: that game still reads and writes this disk,
    // and its size is still what `report` states, so it still gets the prune and the measurement.
    const complete = await pruneCache();
    if (!backgroundFill) return;
    filling = true;
    // A return visit has the release on disk. The fill does not read those bodies only to drop them,
    // and it keeps them all from eviction before a missing file needs room.
    if (!cleared && !saveDataEnabled())
      for (const { url } of entries) {
        const key = canonicalUrl(url);
        if (complete.has(key) && options.shouldFill?.(url) !== false) touched.add(key);
      }
    try {
      const chunk = Math.max(1, concurrency);
      for (let index = 0; index < entries.length; index += chunk) {
        // Checked between chunks, not once: a player who turns on data saving or frees the cache
        // mid-fill stops it at the next file boundary instead of paying for the rest of the
        // release.
        if (cleared || storageFull || saveDataEnabled()) break;
        const batch = entries.slice(index, index + chunk);
        await prefetch(
          batch.filter(
            ({ url }) => !complete.has(canonicalUrl(url)) && options.shouldFill?.(url) !== false,
          ),
          "idle",
        );
      }
    } finally {
      filling = false;
    }
  };

  return {
    get enabled() {
      return enabled;
    },
    get report(): IAssetCacheReport {
      return {
        enabled,
        persisted,
        hits,
        misses,
        bytesOnDisk,
        bytesTotal,
        filling,
        backgroundFill: enabled && backgroundFill && !saveDataEnabled(),
        ...(reason === undefined ? {} : { reason }),
      };
    },
    fetchBytes,
    outcomeOf: (url) => outcomes.get(canonicalUrl(url)),
    promote: (url, priority) => {
      if (requests.has(canonicalUrl(url))) void fetchBytes(url, priority).catch(() => undefined);
    },
    prefetch: async (targets) => prefetch(targets, "soon"),
    setManifest: (manifestEntries) => {
      if (cacheName !== undefined) return;
      // Nothing content-addressed to store: a project with no manifest keeps the web path it had.
      if (manifestEntries.length === 0) {
        resolveManifest?.();
        return;
      }
      entries = manifestEntries;
      known.clear();
      for (const entry of manifestEntries) known.set(canonicalUrl(entry.url), entry.bytes);
      bytesTotal = manifestEntries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);
      void storageManager()
        ?.persisted?.()
        .then((granted) => {
          persisted = granted === true;
        })
        .catch(() => undefined);
      if (!enabled) {
        resolveManifest?.();
        return;
      }
      cacheName = gameCacheName;
      installFetchBridge();
      resolveManifest?.();
    },
    startFill: () => {
      if (fillStarted || cleared) return Promise.resolve();
      fillStarted = true;
      return runFill().catch(() => undefined);
    },
    clear: async () => {
      cleared = true;
      fillStarted = true;
      cacheGeneration += 1;
      storageFull = false;
      if (cacheName === undefined || storage === undefined) {
        bytesOnDisk = 0;
        return;
      }
      await storage.delete(cacheName);
      bytesOnDisk = 0;
      touched.clear();
    },
    setBackgroundHeld: (held) => {
      backgroundHeld = held;
      if (!held) pump();
    },
    dispose: () => {
      restoreFetch?.();
      restoreFetch = undefined;
    },
  };
}
