import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAssetMemo, decodeMemo, encodeMemo } from "../src/asset-memo.js";
import { FakeCacheStorage } from "./fixtures/fake-cache.js";

const scope = globalThis as {
  caches?: unknown;
  __TN_BUILD_ID__?: unknown;
  __TN_ASSET_BUILD_ID__?: unknown;
  __TN_ASSET_MEMO_BYPASS__?: unknown;
  __tnAssetMemoRead?: unknown;
  __tnAssetMemoWrite?: unknown;
  __tnAssetMemoDelete?: unknown;
};

function reports(): Array<Record<string, unknown>> {
  return vi
    .mocked(console.info)
    .mock.calls.map(([line]) => String(line))
    .filter((line) => line.startsWith("TN_ASSET_MEMO:"))
    .map((line) => JSON.parse(line.slice("TN_ASSET_MEMO:".length)) as Record<string, unknown>);
}

/** Recompute the envelope checksum over every 32-bit word but the checksum itself, as the codec defines it. */
function setChecksum(buffer: ArrayBuffer): void {
  const words = new Uint32Array(buffer);
  let hash = 0x811c9dc5;
  words.forEach((word, index) => {
    if (index === 2) return;
    hash = Math.imul(hash ^ word, 0x5bd1e995);
    hash ^= hash >>> 15;
  });
  words[2] = hash;
}

describe("ctx.assets.memo (PRD-860)", () => {
  let storage: FakeCacheStorage;
  beforeEach(() => {
    storage = new FakeCacheStorage();
    scope.caches = storage;
    scope.__TN_BUILD_ID__ = "/assets/index-AAAA.js";
    vi.spyOn(console, "info").mockImplementation(() => undefined);
  });
  afterEach(() => {
    Reflect.deleteProperty(scope, "caches");
    Reflect.deleteProperty(scope, "__TN_BUILD_ID__");
    Reflect.deleteProperty(scope, "__TN_ASSET_BUILD_ID__");
    Reflect.deleteProperty(scope, "__TN_ASSET_MEMO_BYPASS__");
    Reflect.deleteProperty(scope, "__tnAssetMemoRead");
    Reflect.deleteProperty(scope, "__tnAssetMemoWrite");
    Reflect.deleteProperty(scope, "__tnAssetMemoDelete");
    vi.restoreAllMocks();
  });

  it("builds once, then a later run of the same build reads the stored arrays back", async () => {
    const build = vi.fn(() => ({
      pixels: new Uint8Array([1, 2, 3]),
      at: new Float32Array([0.5, -2]),
    }));
    const first = await createAssetMemo("game")("sky", build);
    await vi.waitFor(async () =>
      expect((await storage.open([...storage.caches.keys()][0] ?? "")).store.size).toBe(1),
    );
    const second = await createAssetMemo("game")("sky", build);
    expect(build).toHaveBeenCalledTimes(1);
    expect([...second.pixels]).toEqual([...first.pixels]);
    expect(second.at).toBeInstanceOf(Float32Array);
    expect([...second.at]).toEqual([0.5, -2]);
  });

  it("does not rebuild while the first build's cache write is still landing", async () => {
    storage = new FakeCacheStorage({ putDelayMs: 20 });
    scope.caches = storage;
    const build = vi.fn(() => ({ v: new Uint8Array([4]) }));
    const memo = createAssetMemo("game");
    const first = await memo("k", build);
    const second = await memo("k", build);
    expect(build).toHaveBeenCalledTimes(1);
    expect([...first.v]).toEqual([4]);
    expect([...second.v]).toEqual([4]);
  });

  it("rebuilds after a new build and deletes the old build's entries", async () => {
    const build = vi.fn(() => ({ v: new Uint16Array([7]) }));
    await createAssetMemo("game")("k", build);
    await vi.waitFor(() => expect(storage.caches.size).toBe(1));
    scope.__TN_BUILD_ID__ = "/assets/index-BBBB.js";
    await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(2);
    const cache = [...storage.caches.values()][0];
    await vi.waitFor(async () => {
      const urls = (await cache?.keys())?.map((request) => request.url) ?? [];
      expect(urls).toHaveLength(1);
      expect(urls[0]).toContain(encodeURIComponent("/assets/index-BBBB.js"));
    });
  });

  it("builds every run, and says why, with no build id or no cache storage", async () => {
    Reflect.deleteProperty(scope, "__TN_BUILD_ID__");
    const build = vi.fn(() => ({ v: new Int32Array([1]) }));
    await createAssetMemo("game")("k", build);
    await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(2);
    expect(storage.caches.size).toBe(0);
    expect(String(vi.mocked(console.info).mock.calls.at(-1)?.[0])).toContain(
      '"reason":"no build id',
    );
  });

  it("takes a build typed by an interface, the shape a generator module exports", async () => {
    interface IPainted {
      readonly sky: Float32Array;
      readonly mask: Uint8Array;
    }
    const paint = (): IPainted => ({ mask: new Uint8Array([1]), sky: new Float32Array([0.5]) });
    const painted: IPainted = await createAssetMemo("game")("painted", paint);
    expect([...painted.mask]).toEqual([1]);
  });

  it("rebuilds over a corrupt entry instead of failing the load", async () => {
    const build = vi.fn(() => ({ v: new Float64Array([3]) }));
    const memo = createAssetMemo("game");
    await memo("k", build);
    const cache = [...storage.caches.values()][0];
    await vi.waitFor(async () => expect((await cache?.keys())?.length).toBe(1));
    const url = (await cache?.keys())?.[0]?.url ?? "";
    await cache?.put(url, new Response(new Uint8Array([9, 9])));
    const again = await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(2);
    expect([...again.v]).toEqual([3]);
  });

  it("rejects a key or a value it cannot store", async () => {
    const memo = createAssetMemo("game");
    await expect(memo("", () => ({ v: new Uint8Array(1) }))).rejects.toThrow(
      "TN_ASSET_MEMO_INVALID",
    );
    await expect(memo("k", () => ({ v: [1, 2] as unknown as Uint8Array }))).rejects.toThrow(
      "TN_ASSET_MEMO_INVALID",
    );
  });

  it("round-trips every typed array kind with its exact values", () => {
    const value = {
      a: new Float32Array([1.5]),
      b: new Float64Array([Math.PI]),
      c: new Int8Array([-3]),
      d: new Int16Array([-300]),
      e: new Int32Array([-70000]),
      f: new Uint8Array([250]),
      g: new Uint8ClampedArray([255]),
      h: new Uint16Array([65000]),
      i: new Uint32Array([4000000000]),
      empty: new Float32Array(0),
    };
    const decoded = decodeMemo(encodeMemo(value));
    for (const [name, array] of Object.entries(value)) {
      expect(decoded[name]?.constructor).toBe(array.constructor);
      expect([...(decoded[name] ?? [])]).toEqual([...array]);
    }
  });

  it("keeps an array named __proto__ as an own key through a round trip", () => {
    const value = { ["__proto__"]: new Uint8Array([7, 8]), next: new Float32Array([2.5]) };
    const decoded = decodeMemo(encodeMemo(value));
    expect(Object.keys(decoded)).toEqual(["__proto__", "next"]);
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect(decoded.__proto__).toBeInstanceOf(Uint8Array);
    expect([...(Object.getOwnPropertyDescriptor(decoded, "__proto__")?.value ?? [])]).toEqual([
      7, 8,
    ]);
    expect([...(decoded.next ?? [])]).toEqual([2.5]);
  });

  it("validates array types, lengths and the envelope checksum before use", () => {
    const encoded = encodeMemo({ v: new Float32Array([1, 2]) });
    expect([...(decodeMemo(encoded).v ?? [])]).toEqual([1, 2]);
    const flipped = new Uint8Array(encoded.slice(0));
    flipped[flipped.length - 1] = (flipped[flipped.length - 1] ?? 0) ^ 0xff;
    expect(() => decodeMemo(flipped.buffer)).toThrow(/TN_ASSET_MEMO_INVALID/);
    expect(() => decodeMemo(encoded.slice(0, encoded.byteLength - 4))).toThrow(
      /TN_ASSET_MEMO_INVALID/,
    );
    // Cut inside the padding: every array byte is still there, but the write did not finish.
    const padded = encodeMemo({ v: new Uint8Array([1, 2, 3, 4, 5]) });
    expect(() => decodeMemo(padded.slice(0, -3))).toThrow(/truncated/u);
    const crafted = (headerJson: string): ArrayBuffer => {
      const header = new TextEncoder().encode(headerJson);
      const buffer = new ArrayBuffer(Math.ceil((12 + header.byteLength) / 8) * 8 + 8);
      const view = new DataView(buffer);
      view.setUint32(0, 0x334d4e54, true);
      view.setUint32(4, header.byteLength, true);
      new Uint8Array(buffer, 12, header.byteLength).set(header);
      setChecksum(buffer);
      return buffer;
    };
    expect(() =>
      decodeMemo(crafted(JSON.stringify([{ kind: "Float32Array", length: 1000, name: "v" }]))),
    ).toThrow(/TN_ASSET_MEMO_INVALID/);
    expect(() =>
      decodeMemo(crafted(JSON.stringify([{ kind: "BogusArray", length: 1, name: "v" }]))),
    ).toThrow(/TN_ASSET_MEMO_INVALID/);
    expect(() =>
      decodeMemo(
        crafted(
          JSON.stringify([
            { kind: "Uint8Array", length: 1, name: "v" },
            { kind: "Uint8Array", length: 1, name: "v" },
          ]),
        ),
      ),
    ).toThrow(/TN_ASSET_MEMO_INVALID/);
  });

  it("rejects an entry whose arrays changed anywhere, sign bits in pairs included", () => {
    const encoded = encodeMemo({ v: new Float32Array(64).fill(1.5) });
    const flip = (...bits: number[]): ArrayBuffer => {
      const bytes = new Uint8Array(encoded.slice(0));
      for (const bit of bits) {
        const at = bytes.length - 1 - (bit >> 3);
        bytes[at] = (bytes[at] ?? 0) ^ (1 << (bit & 7));
      }
      return bytes.buffer;
    };
    for (let bit = 0; bit < 64 * 32; bit += 1)
      expect(() => decodeMemo(flip(bit))).toThrow(/checksum does not match/u);
    expect(() => decodeMemo(flip(7, 39))).toThrow(/checksum does not match/u);
  });

  it("writes the checksum that the codec defines, so an entry survives into the next release", () => {
    const encoded = encodeMemo({ v: new Float32Array([1, 2, 3]), w: new Uint8Array([1, 2, 3]) });
    const expected = encoded.slice(0);
    setChecksum(expected);
    expect(new Uint8Array(encoded)).toEqual(new Uint8Array(expected));
  });

  it("reports one hash for equal values, whatever built them, and another for a changed one", async () => {
    // A view that starts off a word boundary, with a tail shorter than a word.
    const odd = new Uint8Array([9, 1, 2, 3, 4, 5]).subarray(1);
    await createAssetMemo("game")("k", () => ({ b: odd, a: new Float32Array([0.5]) }));
    await createAssetMemo("game")("k", () => ({}));
    const rebuilt = (last: number) => () => ({
      a: new Float32Array([0.5]),
      b: new Uint8Array([1, 2, 3, 4, last]),
    });
    await createAssetMemo("game")("k", rebuilt(5), { bypass: true });
    await createAssetMemo("game")("k", rebuilt(6), { bypass: true });
    await vi.waitFor(() => expect(reports()).toHaveLength(4));
    const hit = reports().find((entry) => entry.hit === true)?.hash;
    const others = reports().filter((entry) => entry.hit === false);
    expect(others.map((entry) => entry.hash === hit).sort()).toEqual([false, true, true]);
  });

  it("shares one build between concurrent callers with the same inputs and retries a failed build", async () => {
    const identity = {
      content: "terrain",
      version: 1,
      seed: 6402,
      params: { cells: 4, octaves: 3 },
      layout: { heights: 4 },
    };
    let calls = 0;
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const build = vi.fn(async () => {
      calls += 1;
      await gate;
      return { heights: new Float32Array([1, 2, 3, 4]) };
    });
    const memo = createAssetMemo("game");
    const first = memo("terrain", build, { identity });
    const second = memo("terrain", build, { identity });
    release?.();
    const [left, right] = await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(right).toBe(left);

    let fail = true;
    const flaky = vi.fn(async () => {
      if (fail) {
        fail = false;
        throw new Error("generator failed");
      }
      return { values: new Int32Array([9]) };
    });
    await expect(createAssetMemo("game")("flaky", flaky)).rejects.toThrow("generator failed");
    expect([...(await createAssetMemo("game")("flaky", flaky)).values]).toEqual([9]);
    expect(flaky).toHaveBeenCalledTimes(2);
  });

  it("keys on content, version, seed, params and layout so only changed dependencies miss", async () => {
    const base = {
      content: "terrain",
      version: 1,
      seed: 6402,
      params: { cells: 4, octaves: 3 },
      layout: { heights: 4 },
    };
    const terrain = vi.fn(() => ({ heights: new Float32Array([1, 2, 3, 4]) }));
    const planting = vi.fn(() => ({ trees: new Float64Array([9]) }));
    const plantingIdentity = {
      content: "planting",
      version: 1,
      seed: 6402,
      params: { share: 1 },
      layout: { trees: 1 },
    };
    await createAssetMemo("game")("terrain", terrain, { identity: base });
    await createAssetMemo("game")("planting", planting, { identity: plantingIdentity });
    expect(terrain).toHaveBeenCalledTimes(1);
    // Identical inputs hit, even when the params object's keys arrive in another order.
    await createAssetMemo("game")("terrain", terrain, {
      identity: { ...base, params: { octaves: 3, cells: 4 } },
    });
    expect(terrain).toHaveBeenCalledTimes(1);
    for (const [field, value] of [
      ["content", "terrain-hd"],
      ["version", 2],
      ["seed", 6403],
      ["params", { cells: 8, octaves: 3 }],
      ["layout", { heights: 8 }],
    ] as const) {
      const changed = { ...base, [field]: value };
      const before = terrain.mock.calls.length;
      await createAssetMemo("game")("terrain", terrain, { identity: changed });
      expect(terrain).toHaveBeenCalledTimes(before + 1);
      await createAssetMemo("game")("terrain", terrain, { identity: changed });
      expect(terrain).toHaveBeenCalledTimes(before + 1);
    }
    // The unrelated entry with unchanged inputs is still read from the store.
    await createAssetMemo("game")("planting", planting, { identity: plantingIdentity });
    expect(planting).toHaveBeenCalledTimes(1);
  });

  it("builds every call without touching the store when bypassed", async () => {
    const build = vi.fn(() => ({ v: new Uint8Array([5]) }));
    const memo = createAssetMemo("game");
    await memo("k", build, { bypass: true });
    await memo("k", build, { bypass: true });
    expect(build).toHaveBeenCalledTimes(2);
    expect(storage.caches.size).toBe(0);
    expect(reports().at(-1)?.reason).toContain("bypass");
    scope.__TN_ASSET_MEMO_BYPASS__ = true;
    await memo("k2", build);
    expect(build).toHaveBeenCalledTimes(3);
    expect(storage.caches.size).toBe(0);
  });

  it("rejects corrupt entries, reports it, deletes them and rebuilds; reports read time, rebuilt bytes and hash", async () => {
    const build = vi.fn(() => ({ v: new Float32Array([0.5, -1]) }));
    await createAssetMemo("game")("k", build);
    const cache = [...storage.caches.values()][0];
    await vi.waitFor(async () => expect((await cache?.keys())?.length).toBe(1));
    const url = (await cache?.keys())?.[0]?.url ?? "";
    const miss = reports().find((entry) => entry.key === "k" && entry.hit === false);
    expect(Number(miss?.rebuiltBytes)).toBeGreaterThan(0);
    expect(typeof miss?.readMs).toBe("number");
    const hash = miss?.hash;
    await createAssetMemo("game")("k", build);
    const hit = reports().find((entry) => entry.key === "k" && entry.hit === true);
    expect(hit?.hash).toBe(hash);
    expect(typeof hit?.readMs).toBe("number");
    expect(build).toHaveBeenCalledTimes(1);

    const good = new Uint8Array(
      await ((await cache?.match(url))?.arrayBuffer() ?? new ArrayBuffer(0)),
    );
    const badChecksum = good.slice();
    badChecksum[badChecksum.length - 1] = (badChecksum[badChecksum.length - 1] ?? 0) ^ 0xff;
    await cache?.put(url, new Response(badChecksum));
    await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(2);
    expect(reports().some((entry) => entry.key === "k" && entry.rejected === true)).toBe(true);

    await cache?.put(url, new Response(good.slice(0, 20)));
    await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(3);
    await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(3);
  });

  it("reports a quota failure from the store and rebuilds safely next visit", async () => {
    storage = new FakeCacheStorage({ failPuts: 1 });
    scope.caches = storage;
    const build = vi.fn(() => ({ v: new Float32Array([1, 2, 3]) }));
    const value = await createAssetMemo("game")("k", build);
    expect([...value.v]).toEqual([1, 2, 3]);
    await vi.waitFor(() =>
      expect(
        reports().some((entry) => entry.stored === false && /quota/i.test(String(entry.reason))),
      ).toBe(true),
    );
    await createAssetMemo("game")("k", build);
    expect(build).toHaveBeenCalledTimes(2);
  });

  it("fails safe when a native bridge has no content build id instead of using __TN_BUILD_ID__", async () => {
    Reflect.deleteProperty(scope, "caches");
    scope.__TN_BUILD_ID__ = "native";
    const calls: string[] = [];
    scope.__tnAssetMemoRead = (key: string) => {
      calls.push(`read:${key}`);
      return { status: "miss" };
    };
    scope.__tnAssetMemoWrite = (key: string) => {
      calls.push(`write:${key}`);
      return { status: "stored", bytes: 0, evicted: 0 };
    };
    scope.__tnAssetMemoDelete = (key: string) => {
      calls.push(`delete:${key}`);
      return false;
    };
    const build = vi.fn(() => ({ v: new Uint8Array([1]) }));
    const memo = createAssetMemo("native");
    await memo("k", build);
    await memo("k", build);
    expect(build).toHaveBeenCalledTimes(2);
    expect(calls).toEqual([]);
    expect(reports().some((entry) => /build id/.test(String(entry.reason)))).toBe(true);
  });

  it("uses the native host store when Cache API is absent and falls back safely", async () => {
    Reflect.deleteProperty(scope, "caches");
    const files = new Map<string, ArrayBuffer>();
    const calls: Array<{ op: string; key: string }> = [];
    let failWrite = false;
    scope.__TN_ASSET_BUILD_ID__ = "native-build-hash";
    scope.__tnAssetMemoRead = (key: string) => {
      calls.push({ op: "read", key });
      const bytes = files.get(key);
      return bytes === undefined ? { status: "miss" } : { status: "hit", bytes: bytes.slice(0) };
    };
    scope.__tnAssetMemoWrite = (key: string, bytes: ArrayBuffer) => {
      calls.push({ op: "write", key });
      if (failWrite)
        return { status: "unavailable", reason: "quota-exhausted", bytes: 0, evicted: 0 };
      files.set(key, bytes.slice(0));
      return { status: "stored", bytes: bytes.byteLength, evicted: 0 };
    };
    scope.__tnAssetMemoDelete = (key: string) => {
      calls.push({ op: "delete", key });
      return files.delete(key);
    };
    const identity = {
      content: "terrain",
      version: 3,
      seed: 9,
      params: { cells: 4 },
      layout: { heights: 2 },
    };
    const build = vi.fn(() => ({ heights: new Float32Array([1, 2]) }));
    const first = await createAssetMemo("native")("terrain", build, { identity });
    expect([...first.heights]).toEqual([1, 2]);
    expect(build).toHaveBeenCalledTimes(1);
    const written = calls.find((call) => call.op === "write");
    expect(written?.key).toContain("native-build-hash");
    expect(written?.key).toContain("terrain");
    expect(written?.key).toContain("version=3");
    expect(written?.key).toContain("seed=9");
    const second = await createAssetMemo("native")("terrain", build, { identity });
    expect([...second.heights]).toEqual([1, 2]);
    expect(build).toHaveBeenCalledTimes(1);
    expect(calls.some((call) => call.op === "read")).toBe(true);

    for (const key of files.keys()) files.set(key, new Uint8Array([1, 2, 3]).buffer);
    const third = await createAssetMemo("native")("terrain", build, { identity });
    expect([...third.heights]).toEqual([1, 2]);
    expect(build).toHaveBeenCalledTimes(2);
    expect(reports().some((entry) => entry.rejected === true)).toBe(true);
    expect(calls.some((call) => call.op === "delete")).toBe(true);

    failWrite = true;
    const fourth = await createAssetMemo("native")("other", build);
    expect([...fourth.heights]).toEqual([1, 2]);
    expect(
      reports().some(
        (entry) =>
          entry.key === "other" &&
          entry.stored === false &&
          /quota-exhausted/.test(String(entry.reason)),
      ),
    ).toBe(true);
  });
});
