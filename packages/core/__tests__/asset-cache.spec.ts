import { afterEach, describe, expect, it, vi } from "vitest";
import { createAssetCache } from "../src/asset-cache.js";
import { createAssetLoader } from "../src/assets.js";
import { FakeCacheStorage, fakeKey, seedEntry } from "./fixtures/fake-cache.js";

function stubStorage(
  quotaBytes?: number,
  extra: { failPuts?: number; openError?: boolean; putDelayMs?: number } = {},
): FakeCacheStorage {
  const storage = new FakeCacheStorage({ quotaBytes, ...extra });
  vi.stubGlobal("caches", storage);
  vi.stubGlobal("navigator", {
    connection: { saveData: false },
    storage: {
      estimate: async () => (quotaBytes === undefined ? {} : { quota: quotaBytes, usage: 0 }),
      persist: async () => true,
    },
  });
  return storage;
}

describe("asset cache", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("should serve a second request from disk without touching the network", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "a.aaaa.bin" }];
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0, 0, 0] });
    cache.setManifest(entries);
    await cache.startFill();

    await cache.fetchBytes("a.aaaa.bin", "now", 4);
    const second = await cache.fetchBytes("a.aaaa.bin", "now", 4);

    expect(new Uint8Array(second)).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.report).toMatchObject({ bytesOnDisk: 4, hits: 1, misses: 1, persisted: true });
  });

  it("should never write a body shorter than the manifest size", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(2)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "short.bbbb.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0, 0, 0] });
    cache.setManifest(entries);

    await expect(cache.fetchBytes("short.bbbb.bin", "now", 4)).rejects.toThrow(
      "incomplete download (2 of 4 bytes)",
    );

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(cache.report.bytesOnDisk).toBe(0);
  });

  it("should retry a failed fetch and resolve on the next attempt", async () => {
    stubStorage();
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("network down");
      return new Response(new Uint8Array(4));
    });
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "retry.cccc.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0, 0, 0] });
    cache.setManifest(entries);

    await expect(cache.fetchBytes("retry.cccc.bin", "now", 4)).resolves.toBeInstanceOf(ArrayBuffer);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("should reject after three retries and name the url and last status", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response("gone", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "dead.dddd.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0, 0, 0] });
    cache.setManifest(entries);

    await expect(cache.fetchBytes("dead.dddd.bin", "now", 4)).rejects.toThrow("status 503");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("should not retry a 404, so the next candidate url starts at once", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response("gone", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "missing.jjjj.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0, 0, 0] });
    cache.setManifest(entries);

    await expect(cache.fetchBytes("missing.jjjj.bin", "now", 4)).rejects.toThrow("status 404");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should still load from the network when the cache cannot be opened", async () => {
    stubStorage(undefined, { openError: true });
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "blocked.kkkk.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest(entries);

    await expect(cache.fetchBytes("blocked.kkkk.bin", "now", 4)).resolves.toBeInstanceOf(
      ArrayBuffer,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("should evict an earlier session's entry on a quota error and retry once", async () => {
    const storage = stubStorage(100, { failPuts: 1 });
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(50)));
    const entries = [
      { bytes: 80, url: "old.eeee.bin" },
      { bytes: 50, url: "new.ffff.bin" },
    ];
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    const disk = await storage.open("threenative-assets");
    seedEntry(disk, "old.eeee.bin", 80);
    cache.setManifest(entries);
    await cache.startFill();
    expect(cache.report.bytesOnDisk).toBe(80);

    await cache.fetchBytes("new.ffff.bin", "now", 50);
    // A `now` caller gets its bytes before the disk write lands.
    await vi.waitFor(() => expect(disk.store.has(fakeKey("new.ffff.bin"))).toBe(true));

    expect(disk.store.has(fakeKey("old.eeee.bin"))).toBe(false);
    expect(disk.store.has(fakeKey("new.ffff.bin"))).toBe(true);
  });

  it("should drop a truncated cache entry and fetch the file again", async () => {
    const storage = stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "broken.hhhh.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0] });
    const disk = await storage.open("threenative-assets");
    seedEntry(disk, "broken.hhhh.bin", 2);
    cache.setManifest(entries);

    const bytes = await cache.fetchBytes("broken.hhhh.bin", "now", 4);

    expect(new Uint8Array(bytes)).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cache.report).toMatchObject({ hits: 0, misses: 1 });
  });

  it("should free the whole cache on clear()", async () => {
    const storage = stubStorage();
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(4)));
    const entries = [{ bytes: 4, url: "clear.iiii.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest(entries);
    await cache.fetchBytes("clear.iiii.bin", "now", 4);
    expect(storage.caches.size).toBe(1);

    await cache.clear();

    expect(storage.caches.size).toBe(0);
    expect(cache.report.bytesOnDisk).toBe(0);
  });

  it("should stay off on a native host and name the reason", () => {
    // The native host installs no `caches` global; the loader must not invent one.
    vi.stubGlobal("caches", undefined);
    vi.stubGlobal("__THREENATIVE_NATIVE__", {
      platform: { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" },
    });
    const cache = createAssetCache();

    expect(cache.enabled).toBe(false);
    expect(cache.report).toMatchObject({
      enabled: false,
      reason: "native host reads installed files",
    });
  });

  it("should serve any GET from disk, including a loader the framework does not wrap", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "shared.aaaa.ktx2" }];
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest(entries);
    await cache.fetchBytes("shared.aaaa.ktx2", "now", 4);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const viaLoader = await fetch("shared.aaaa.ktx2");

    expect(new Uint8Array(await viaLoader.arrayBuffer())).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should still start and cache its own downloads when the page locks fetch behind a getter", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    const saved = Object.getOwnPropertyDescriptor(globalThis, "fetch");
    Object.defineProperty(globalThis, "fetch", { configurable: true, get: () => fetchMock });
    try {
      const cache = createAssetCache({ retryDelaysMs: [0] });
      expect(() => cache.setManifest([{ bytes: 4, url: "a.aaaa.bin" }])).not.toThrow();
      await cache.fetchBytes("a.aaaa.bin", "now", 4);
      await cache.fetchBytes("a.aaaa.bin", "now", 4);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      cache.dispose();
    } finally {
      if (saved) Object.defineProperty(globalThis, "fetch", saved);
      else Reflect.deleteProperty(globalThis, "fetch");
    }
  });

  it("should serve a loader the framework does not wrap from disk while the prefetch write still lands", async () => {
    stubStorage(undefined, { putDelayMs: 50 });
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 4, url: "shared.cccc.ktx2" }]);
    await cache.fetchBytes("shared.cccc.ktx2", "soon", 4);

    const viaLoader = await fetch("shared.cccc.ktx2");

    expect(new Uint8Array(await viaLoader.arrayBuffer())).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should match a Request url to the cache key a string put produced", async () => {
    stubStorage();
    vi.stubGlobal("location", { href: "http://localhost/app/" });
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "shared.bbbb.ktx2" }];
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest(entries);
    await cache.fetchBytes("shared.bbbb.ktx2", "now", 4);

    const viaLoader = await fetch(new Request("http://localhost/app/shared.bbbb.ktx2"));

    expect(new Uint8Array(await viaLoader.arrayBuffer())).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should evict the least recently accessed entry, not the first inserted", async () => {
    const storage = stubStorage(100);
    vi.stubGlobal("navigator", {
      connection: { saveData: false },
      storage: {
        estimate: async () => ({ quota: 100, usage: 80 }),
        persist: async () => true,
      },
    });
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(50)));
    const entries = [
      { bytes: 40, url: "first-inserted.llll.bin" },
      { bytes: 40, url: "second-inserted.mmmm.bin" },
      { bytes: 50, url: "fresh.nnnn.bin" },
    ];
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    const disk = await storage.open("threenative-assets");
    // The first entry was accessed most recently, so insertion order and access order disagree.
    seedEntry(disk, "first-inserted.llll.bin", 40, 2);
    seedEntry(disk, "second-inserted.mmmm.bin", 40, 1);
    cache.setManifest(entries);
    await cache.startFill();
    expect(cache.report.bytesOnDisk).toBe(80);

    await cache.fetchBytes("fresh.nnnn.bin", "now", 50);
    // A `now` caller gets its bytes before the disk write lands.
    await vi.waitFor(() => expect(disk.store.has(fakeKey("fresh.nnnn.bin"))).toBe(true));

    expect(disk.store.has(fakeKey("first-inserted.llll.bin"))).toBe(true);
    expect(disk.store.has(fakeKey("second-inserted.mmmm.bin"))).toBe(false);
    expect(disk.store.has(fakeKey("fresh.nnnn.bin"))).toBe(true);
  });

  it("should not evict an entry this session read", async () => {
    const storage = stubStorage(100);
    vi.stubGlobal("navigator", {
      connection: { saveData: false },
      storage: {
        estimate: async () => ({ quota: 100, usage: 80 }),
        persist: async () => true,
      },
    });
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(50)));
    const entries = [
      { bytes: 40, url: "read-now.oooo.bin" },
      { bytes: 40, url: "untouched.pppp.bin" },
      { bytes: 50, url: "fresh.qqqq.bin" },
    ];
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    const disk = await storage.open("threenative-assets");
    // The one this session reads has the oldest access stamp; it still must not be evicted.
    seedEntry(disk, "read-now.oooo.bin", 40, 1);
    seedEntry(disk, "untouched.pppp.bin", 40, 2);
    cache.setManifest(entries);
    await cache.startFill();
    expect(cache.report.bytesOnDisk).toBe(80);
    await cache.fetchBytes("read-now.oooo.bin", "now", 40);

    await cache.fetchBytes("fresh.qqqq.bin", "now", 50);
    // A `now` caller gets its bytes before the disk write lands.
    await vi.waitFor(() => expect(disk.store.has(fakeKey("fresh.qqqq.bin"))).toBe(true));

    expect(disk.store.has(fakeKey("read-now.oooo.bin"))).toBe(true);
    expect(disk.store.has(fakeKey("untouched.pppp.bin"))).toBe(false);
    expect(disk.store.has(fakeKey("fresh.qqqq.bin"))).toBe(true);
  });

  it("should not download both candidates when there is no manifest to cache", async () => {
    stubStorage();
    const fetchMock = vi.fn(async (url: string) =>
      String(url).endsWith("m.json")
        ? new Response("gone", { status: 404 })
        : new Response(new Uint8Array(4)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const assets = createAssetLoader({ manifest: "m.json" });

    await expect(assets.prefetch(["rock.png"])).resolves.toMatchObject({ settled: 1 });

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["m.json"]);
  });

  it("should release the fill gate when the manifest is malformed", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response("not json", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const assets = createAssetLoader({ manifest: "m.json" });

    await expect(assets.startBackgroundFill()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(assets.cache.filling).toBe(false);
  });

  it("should keep another game's cache on the same origin", async () => {
    const storage = stubStorage();
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(4)));
    const one = createAssetCache({
      backgroundFill: false,
      namespace: "/game-one|assets",
      retryDelaysMs: [0],
    });
    const entriesOne = [{ bytes: 4, url: "one.rrrr.bin" }];
    one.setManifest(entriesOne);
    await one.startFill();
    expect(storage.caches.size).toBe(1);
    const two = createAssetCache({
      backgroundFill: false,
      namespace: "/game-two|assets",
      retryDelaysMs: [0],
    });
    const entriesTwo = [{ bytes: 4, url: "two.ssss.bin" }];
    two.setManifest(entriesTwo);

    await two.startFill();
    expect(storage.caches.size).toBe(2);
    one.dispose();
    two.dispose();
  });

  it("should keep a file the next release still lists and drop only the files it removed", async () => {
    const storage = stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const first = [
      { bytes: 4, url: "kept.aaaa.bin" },
      { bytes: 4, url: "stale.bbbb.bin" },
    ];
    const one = createAssetCache({ retryDelaysMs: [0] });
    one.setManifest(first);
    await one.prefetch(first);
    one.dispose();
    const second = [
      { bytes: 4, url: "kept.aaaa.bin" },
      { bytes: 4, url: "fresh.cccc.bin" },
    ];
    const two = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    two.setManifest(second);
    await two.startFill();
    expect(two.report.bytesOnDisk).toBe(4);

    await two.fetchBytes("kept.aaaa.bin", "now", 4);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(storage.caches.size).toBe(1);
    const disk = [...storage.caches.values()][0];
    expect(disk?.store.has(fakeKey("stale.bbbb.bin"))).toBe(false);
    two.dispose();
  });

  it("should hand over the first file while the browser still asks about persistent storage", async () => {
    stubStorage();
    vi.stubGlobal("navigator", {
      connection: { saveData: false },
      // Firefox answers `persist()` only after the player answers its permission prompt.
      storage: { persist: () => new Promise<boolean>(() => undefined) },
    });
    vi.stubGlobal("fetch", async () => new Response(new Uint8Array(4)));
    const entries = [{ bytes: 4, url: "first.dddd.bin" }];
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest(entries);

    const bytes = await cache.fetchBytes("first.dddd.bin", "now", 4);

    expect(bytes.byteLength).toBe(4);
    cache.dispose();
  }, 1000);

  it("should send a GET outside the manifest to the network, never to disk", async () => {
    const storage = stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(2)));
    vi.stubGlobal("fetch", fetchMock);
    const entries = [{ bytes: 4, url: "model.cccc.glb" }];
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    cache.setManifest(entries);
    await cache.startFill();
    const disk = [...storage.caches.values()][0];
    if (disk === undefined) throw new Error("the cache was not opened");
    seedEntry(disk, "api/scores", 9);

    const response = await fetch("api/scores");

    expect(new Uint8Array(await response.arrayBuffer())).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should honour assets.cache: false", () => {
    stubStorage();
    const cache = createAssetCache({ enabled: false });
    expect(cache.enabled).toBe(false);
    expect(cache.report.reason).toBe("assets.cache is false");
  });

  it("should open the cache once for this generation, and again after clear()", async () => {
    const storage = stubStorage();
    const openSpy = vi.spyOn(storage, "open");
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    cache.setManifest([
      { bytes: 4, url: "memo.aaaa.bin" },
      { bytes: 4, url: "memo.bbbb.bin" },
    ]);
    await cache.startFill();

    await cache.fetchBytes("memo.aaaa.bin", "now", 4);
    const second = await cache.fetchBytes("memo.aaaa.bin", "now", 4);

    expect(new Uint8Array(second)).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(openSpy).toHaveBeenCalledTimes(1);

    // The freed cache is not the one a later write lands in: the next generation opens again.
    await cache.clear();
    await cache.fetchBytes("memo.bbbb.bin", "now", 4);

    expect(openSpy).toHaveBeenCalledTimes(2);
    cache.dispose();
  });

  it("should ask to open the cache again after the browser refuses once", async () => {
    const storage = stubStorage();
    const open = storage.open.bind(storage);
    let opens = 0;
    storage.open = async (name) => {
      opens += 1;
      if (opens === 1) throw new Error("storage blocked");
      return open(name);
    };
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 4, url: "open-again.aaaa.bin" }]);

    // The refused open costs the disk and not the game: the read goes to the network.
    await cache.fetchBytes("open-again.aaaa.bin", "now", 4);
    // A refusal is not remembered, so this read opens the cache and keeps the file.
    await cache.fetchBytes("open-again.aaaa.bin", "now", 4);

    const disk = [...storage.caches.values()][0];
    if (disk === undefined) throw new Error("the cache was never opened");
    await vi.waitFor(() => expect(disk.store.has(fakeKey("open-again.aaaa.bin"))).toBe(true));
    expect(opens).toBe(2);
  });

  it("should prune and measure the cache at the fill, never at boot", async () => {
    const storage = stubStorage();
    const disk = await storage.open("threenative-assets");
    seedEntry(disk, "release.aaaa.bin", 4);
    seedEntry(disk, "gone.bbbb.bin", 4);
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(4)));
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 4, url: "release.aaaa.bin" }]);

    // The boot path pays no scan: the previous build's files stay until the reveal.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.report.bytesOnDisk).toBe(0);
    expect(disk.store.has(fakeKey("gone.bbbb.bin"))).toBe(true);

    // A game that opted out of the fill still reads and writes the same disk, so it still gets
    // the prune and the size — it just gets no download it did not ask for.
    await cache.startFill();

    expect(disk.store.has(fakeKey("gone.bbbb.bin"))).toBe(false);
    expect(cache.report.bytesOnDisk).toBe(4);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should not read a file the last visit stored, and should fetch only what is missing", async () => {
    const storage = stubStorage();
    const disk = await storage.open("threenative-assets");
    seedEntry(disk, "stored.aaaa.bin", 4);
    seedEntry(disk, "short.bbbb.bin", 2);
    const bodies = vi.spyOn(Response.prototype, "arrayBuffer");
    const fetched: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request) => {
        fetched.push(String(input));
        return new Response(new Uint8Array(4));
      }),
    );
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([
      { bytes: 4, url: "stored.aaaa.bin" },
      { bytes: 4, url: "short.bbbb.bin" },
      { bytes: 4, url: "absent.cccc.bin" },
    ]);

    await cache.startFill();
    await vi.waitFor(() => expect(cache.report.bytesOnDisk).toBe(12));

    expect(fetched.map((url) => url.split("/").at(-1)).sort()).toEqual([
      "absent.cccc.bin",
      "short.bbbb.bin",
    ]);
    // The short entry's body on disk, never the complete one's.
    const read = await Promise.all(bodies.mock.results.map((result) => result.value));
    bodies.mockRestore();
    expect(read.filter((body: ArrayBuffer) => body.byteLength === 4)).toHaveLength(2);
  });

  it("should not evict a stored file of this release to make room for a missing one", async () => {
    const storage = stubStorage(8);
    const disk = await storage.open("threenative-assets");
    seedEntry(disk, "last.bbbb.bin", 4);
    seedEntry(disk, "late.cccc.bin", 4);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array(4))),
    );
    const cache = createAssetCache({ concurrency: 1, retryDelaysMs: [0] });
    cache.setManifest([
      { bytes: 4, url: "first.aaaa.bin" },
      { bytes: 4, url: "last.bbbb.bin" },
      { bytes: 4, url: "late.cccc.bin" },
    ]);
    await cache.startFill();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(disk.store.has(fakeKey("last.bbbb.bin"))).toBe(true);
    expect(disk.store.has(fakeKey("late.cccc.bin"))).toBe(true);
  });

  it("should answer a Range read from the cached whole body with a 206 slice", async () => {
    stubStorage();
    const body = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
    const fetchMock = vi.fn(async () => new Response(body));
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 8, url: "sliced.aaaa.ktx2" }]);
    await cache.fetchBytes("sliced.aaaa.ktx2", "now", 8);

    // A mip read slices the stored body: a multi-MB file is not read whole for each level.
    const wholeReads = vi.spyOn(Response.prototype, "arrayBuffer");
    const middle = await fetch("sliced.aaaa.ktx2", { headers: { range: "bytes=2-4" } });
    expect(wholeReads).not.toHaveBeenCalled();
    wholeReads.mockRestore();

    expect(middle.status).toBe(206);
    expect(middle.headers.get("content-range")).toBe("bytes 2-4/8");
    expect(middle.headers.get("content-length")).toBe("3");
    expect(middle.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await middle.arrayBuffer())).toEqual(new Uint8Array([2, 3, 4]));

    const tail = await fetch(
      new Request("http://localhost/sliced.aaaa.ktx2", { headers: { range: "bytes=6-" } }),
    );

    expect(tail.status).toBe(206);
    expect(tail.headers.get("content-range")).toBe("bytes 6-7/8");
    expect(new Uint8Array(await tail.arrayBuffer())).toEqual(new Uint8Array([6, 7]));
    const suffix = await fetch("sliced.aaaa.ktx2", { headers: { range: "bytes=-20" } });
    expect(suffix.status).toBe(206);
    expect(suffix.headers.get("content-range")).toBe("bytes 0-7/8");
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should send a Range read the cached body cannot serve to the host", async () => {
    stubStorage();
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(8)));
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 8, url: "unsliced.aaaa.ktx2" }]);
    await cache.fetchBytes("unsliced.aaaa.ktx2", "now", 8);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A list and a bound past the end are not one range this body answers, so the host decides.
    await fetch("unsliced.aaaa.ktx2", { headers: { range: "bytes=0-1,4-5" } });
    await fetch("unsliced.aaaa.ktx2", { headers: { range: "bytes=9-12" } });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    cache.dispose();
  });

  it("should answer a Range read from a download still in flight", async () => {
    stubStorage();
    const body = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]);
    let release = (): void => undefined;
    const fetchMock = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(body);
    });
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 8, url: "inflight.aaaa.ktx2" }]);
    const download = cache.fetchBytes("inflight.aaaa.ktx2", "idle", 8);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const ranged = fetch("inflight.aaaa.ktx2", { headers: { range: "bytes=1-2" } });
    release();
    const response = await ranged;

    expect(response.status).toBe(206);
    expect(response.headers.get("content-range")).toBe("bytes 1-2/8");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2]));
    await download;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should share one download between two concurrent callers", async () => {
    stubStorage();
    let release = (): void => undefined;
    const fetchMock = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(new Uint8Array(4));
    });
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ retryDelaysMs: [0] });
    cache.setManifest([{ bytes: 4, url: "shared.aaaa.bin" }]);

    const soon = cache.fetchBytes("shared.aaaa.bin", "soon", 4);
    const now = cache.fetchBytes("shared.aaaa.bin", "now", 4);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    release();

    const [first, second] = await Promise.all([soon, now]);

    expect(new Uint8Array(first)).toHaveLength(4);
    expect(new Uint8Array(second)).toHaveLength(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    cache.dispose();
  });

  it("should run twelve downloads at once by default, and still start a now file at once", async () => {
    stubStorage();
    const releases: (() => void)[] = [];
    const fetchMock = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        releases.push(resolve);
      });
      return new Response(new Uint8Array(4));
    });
    vi.stubGlobal("fetch", fetchMock);
    const entries = Array.from({ length: 14 }, (_, index) => ({
      bytes: 4,
      url: `wide.${String(index)}.bin`,
    }));
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    cache.setManifest(entries);
    await cache.startFill();

    const fill = Promise.all(entries.map((entry) => cache.fetchBytes(entry.url, "idle", 4)));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(12));

    const urgent = cache.fetchBytes("urgent.now.bin", "now", 4);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(13));
    expect(releases).toHaveLength(13);

    await vi.waitFor(() => {
      for (const release of releases.splice(0)) release();
      // The fourteen fill files and the `now` file have all started.
      expect(fetchMock).toHaveBeenCalledTimes(15);
    });
    for (const release of releases.splice(0)) release();

    await Promise.all([fill, urgent]);
    cache.dispose();
  });

  it("should hold soon and idle starts while a network Range fetch is in flight", async () => {
    stubStorage();
    let releaseRange = (): void => undefined;
    const rangeStarted: string[] = [];
    const started: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const range =
        init?.headers !== undefined
          ? new Headers(init.headers).get("range")
          : input instanceof Request
            ? input.headers.get("range")
            : null;
      if (range !== null) {
        rangeStarted.push(url);
        await new Promise<void>((resolve) => {
          releaseRange = resolve;
        });
        return new Response(new Uint8Array([1, 2]), {
          headers: { "content-range": "bytes 0-1/8" },
          status: 206,
        });
      }
      started.push(url);
      return new Response(new Uint8Array(4));
    });
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    cache.setManifest([
      { bytes: 8, url: "streamed.aaaa.ktx2" },
      { bytes: 4, url: "fill-soon.aaaa.bin" },
      { bytes: 4, url: "fill-idle.aaaa.bin" },
      { bytes: 4, url: "urgent.aaaa.bin" },
    ]);

    const ranged = fetch("streamed.aaaa.ktx2", { headers: { range: "bytes=0-1" } });
    await vi.waitFor(() => expect(rangeStarted).toEqual(["streamed.aaaa.ktx2"]));

    const soon = cache.fetchBytes("fill-soon.aaaa.bin", "soon", 4);
    const idle = cache.fetchBytes("fill-idle.aaaa.bin", "idle", 4);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toEqual([]);

    const urgent = cache.fetchBytes("urgent.aaaa.bin", "now", 4);
    await urgent;
    expect(started).toEqual(["urgent.aaaa.bin"]);

    releaseRange();
    await ranged;
    await Promise.all([soon, idle]);
    expect(started).toEqual(["urgent.aaaa.bin", "fill-soon.aaaa.bin", "fill-idle.aaaa.bin"]);
    cache.dispose();
  });

  it("should hold soon and idle starts while backgroundHeld is true", async () => {
    stubStorage();
    const started: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      started.push(url);
      return new Response(new Uint8Array(4));
    });
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    cache.setManifest([
      { bytes: 4, url: "bg-soon.bin" },
      { bytes: 4, url: "bg-idle.bin" },
      { bytes: 4, url: "urgent.bin" },
    ]);

    (
      cache as typeof cache & {
        setBackgroundHeld(held: boolean): void;
      }
    ).setBackgroundHeld(true);
    const soon = cache.fetchBytes("bg-soon.bin", "soon", 4);
    const idle = cache.fetchBytes("bg-idle.bin", "idle", 4);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toEqual([]);

    await cache.fetchBytes("urgent.bin", "now", 4);
    expect(started).toEqual(["urgent.bin"]);

    (
      cache as typeof cache & {
        setBackgroundHeld(held: boolean): void;
      }
    ).setBackgroundHeld(false);
    await Promise.all([soon, idle]);
    expect(started).toEqual(["urgent.bin", "bg-soon.bin", "bg-idle.bin"]);
    cache.dispose();
  });

  it("should drop a write the page cancelled with clear()", async () => {
    const storage = stubStorage();
    let release = (): void => undefined;
    const fetchMock = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return new Response(new Uint8Array(4));
    });
    vi.stubGlobal("fetch", fetchMock);
    const cache = createAssetCache({ backgroundFill: false, retryDelaysMs: [0] });
    const disk = await storage.open("threenative-assets");
    cache.setManifest([{ bytes: 4, url: "cancelled.aaaa.bin" }]);
    const download = cache.fetchBytes("cancelled.aaaa.bin", "now", 4);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    // The player freed the cache while the download was still in flight: those bytes belong to
    // the retired generation and must not reappear on the disk.
    await cache.clear();
    release();
    await download;
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(disk.store.size).toBe(0);
  });
});

describe("asset loader disk cache", () => {
  afterEach(() => vi.unstubAllGlobals());

  const manifest = {
    entries: {
      "rock.png": { bytes: 4, kind: "texture", output: "rock.aaaa.png" },
      "tree.png": { bytes: 4, kind: "texture", output: "tree.bbbb.png" },
    },
    version: 1,
  };

  function assetFetch(): ReturnType<typeof vi.fn> {
    return vi.fn(async (url: string | URL | RequestInfo) =>
      String(url).endsWith("m.json") ? Response.json(manifest) : new Response(new Uint8Array(4)),
    );
  }

  function stubBitmap(): void {
    vi.stubGlobal("Image", class {});
    vi.stubGlobal("createImageBitmap", async () => ({ height: 4, width: 4 }) as ImageBitmap);
  }

  it("should prefetch to disk, then load the texture with no network call", async () => {
    stubStorage();
    const fetchMock = assetFetch();
    vi.stubGlobal("fetch", fetchMock);
    stubBitmap();
    const assets = createAssetLoader({ manifest: "m.json" });

    const progress = await assets.prefetch(["rock.png"]);

    expect(progress).toMatchObject({ requestedBytes: 4, settled: 1, settledBytes: 4 });
    const before = fetchMock.mock.calls.length;
    await assets.texture("rock.png");
    expect(fetchMock).toHaveBeenCalledTimes(before);
    expect(assets.cache).toMatchObject({ enabled: true, hits: 1, misses: 1 });
  });

  it("should trace each texture's cache outcome and decode span only when traced (PRD-991)", async () => {
    stubStorage();
    vi.stubGlobal("fetch", assetFetch());
    stubBitmap();
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const records = () =>
      logged
        .filter((line) => line.startsWith("TN_ASSET:"))
        .map((line) => JSON.parse(line.slice("TN_ASSET:".length)) as Record<string, unknown>);
    try {
      vi.stubGlobal("__TN_ASSET_TRACE__", true);
      const first = createAssetLoader({ manifest: "m.json" });
      await first.texture("rock.png");
      // A second loader in the same page reads the same file from disk: a persisted reuse.
      const second = createAssetLoader({ manifest: "m.json" });
      await second.texture("rock.png");
      const assets = records().filter((record) => record.stage === "asset");
      expect(assets.map((record) => record.cache)).toEqual(["miss", "hit"]);
      const decodes = records().filter((record) => record.stage === "decode");
      expect(decodes).toHaveLength(2);
      for (const [index, decode] of decodes.entries()) {
        expect(decode).toMatchObject({
          kind: "texture",
          parent: assets[index]?.id,
          path: "rock.png",
        });
        expect(decode.startMs as number).toBeGreaterThanOrEqual(assets[index]?.startMs as number);
        expect(decode.endMs as number).toBeLessThanOrEqual(assets[index]?.endMs as number);
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("should not download a path the manifest does not list, since the disk could not keep it", async () => {
    stubStorage();
    const fetchMock = assetFetch();
    vi.stubGlobal("fetch", fetchMock);
    const assets = createAssetLoader({ manifest: "m.json" });

    const progress = await assets.prefetch(["unbaked.png"]);

    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(["m.json"]);
    expect(progress).toMatchObject({ requested: 0, settled: 0 });
  });

  it("should share one cache between two urls of the same page", async () => {
    const storage = stubStorage();
    vi.stubGlobal("fetch", assetFetch());
    stubBitmap();
    vi.stubGlobal("location", { href: "http://localhost/", pathname: "/" });
    await createAssetLoader({ manifest: "m.json" }).prefetch(["rock.png"]);
    vi.stubGlobal("location", { href: "http://localhost/index.html", pathname: "/index.html" });
    await createAssetLoader({ manifest: "m.json" }).prefetch(["rock.png"]);

    expect([...storage.caches.keys()]).toHaveLength(1);
  });

  it("should fill the rest of the release after the reveal", async () => {
    stubStorage();
    const fetchMock = assetFetch();
    vi.stubGlobal("fetch", fetchMock);
    stubBitmap();
    const assets = createAssetLoader({ manifest: "m.json" });

    assets.startBackgroundFill();

    await vi.waitFor(() => expect(assets.cache.bytesOnDisk).toBe(8));
    expect(assets.cache).toMatchObject({ bytesTotal: 8, filling: false });
  });

  it("should not download a file the manifest records no size for, since the disk cannot keep it", async () => {
    stubStorage();
    const unsized = {
      entries: {
        "rock.glb": {
          bytes: 4,
          kind: "model",
          output: "rock.aaaa.glb",
          sharedImages: [{ output: "shared/rock.dddd.ktx2" }],
        },
        "loose.png": { kind: "texture", output: "loose.eeee.png" },
      },
      version: 1,
    };
    const fetchMock = vi.fn(async (url: string | URL | RequestInfo) =>
      String(url).endsWith("m.json") ? Response.json(unsized) : new Response(new Uint8Array(4)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const assets = createAssetLoader({ manifest: "m.json" });

    await assets.prefetch(["rock.glb"]);
    assets.startBackgroundFill();
    await vi.waitFor(() => expect(assets.cache).toMatchObject({ bytesOnDisk: 4, filling: false }));

    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => url.includes("dddd") || url.includes("eeee"))).toEqual([]);
  });

  it("should not fill when the browser reports saveData", async () => {
    stubStorage();
    vi.stubGlobal("navigator", {
      connection: { saveData: true },
      storage: { persist: async () => true },
    });
    const fetchMock = assetFetch();
    vi.stubGlobal("fetch", fetchMock);
    stubBitmap();
    const assets = createAssetLoader({ manifest: "m.json" });

    await assets.startBackgroundFill();

    const requested = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requested).toEqual(["m.json"]);
    expect(assets.cache.bytesOnDisk).toBe(0);
    expect(assets.cache.backgroundFill).toBe(false);
  });

  it("should honour backgroundFill: false", async () => {
    stubStorage();
    const fetchMock = assetFetch();
    vi.stubGlobal("fetch", fetchMock);
    stubBitmap();
    const assets = createAssetLoader({ backgroundFill: false, manifest: "m.json" });

    await assets.startBackgroundFill();

    expect(assets.cache.bytesOnDisk).toBe(0);
    expect(assets.cache.backgroundFill).toBe(false);
  });

  it("should resolve prefetch at once on native, with no asset request", async () => {
    vi.stubGlobal("caches", undefined);
    vi.stubGlobal("__THREENATIVE_NATIVE__", {
      platform: { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" },
    });
    const fetchMock = assetFetch();
    vi.stubGlobal("fetch", fetchMock);
    stubBitmap();
    const assets = createAssetLoader({ manifest: "m.json" });

    await expect(assets.prefetch(["rock.png"])).resolves.toMatchObject({ settled: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(assets.cache).toMatchObject({
      enabled: false,
      reason: "native host reads installed files",
    });
  });
});
