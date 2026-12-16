// The owned engine consumes verified TNPK entries, never browser loaders or network fallbacks.
import { createAssetMemo } from "../../../../core/src/asset-memo.ts";
import { audio } from "./core-audio.mjs";

// Desktop starts from its installed TNPK, so there is no browser manifest or raw ASTC probe.
export async function preloadAssetManifest() {}
export async function manifestNeedsRawAstc() { return false; }

export function createAssetLoader(options = {}) {
  if (Object.keys(options).some((key) => !["renderer", "basePath", "manifest", "sourcePath", "cache", "backgroundFill", "shareModelDecode"].includes(key)))
    throw new Error("TN_NATIVE_ASSET_OPTIONS_UNSUPPORTED: this player accepts cooked package paths only");
  if (options.shareModelDecode !== undefined && typeof options.shareModelDecode !== "boolean")
    throw new TypeError("assets.shareModelDecode must be a boolean");
  const canShareModels = options.shareModelDecode !== false &&
    typeof globalThis.tn?.assetIdentity === "function" &&
    typeof globalThis.tn?.acquireSharedModel === "function" &&
    typeof globalThis.tn?.releaseSharedModel === "function";
  // core's fallback for a game without a manifest: the verbatim path, then `<sourcePath>/<path>`.
  const sourcePath = (options.sourcePath ?? "assets").replace(/^\/+|\/+$/g, "");
  const read = (kind, path) => {
    try {
      return [globalThis.tn.loadAsset(kind, path), "manifest"];
    } catch (error) {
      if (!sourcePath || !/TN_NATIVE_ASSET_MISSING/.test(String(error?.message))) throw error;
      try { return [globalThis.tn.loadAsset(kind, `${sourcePath}/${path.replace(/^\/+/, "")}`), "source"]; }
      catch { throw error; }
    }
  };
  const modelDecode = { instantiateMs: 0, parseMs: 0, parses: 0, requests: 0, retainedBytes: 0 };
  if (options.shareModelDecode === false) {
    modelDecode.reason = "assets.shareModelDecode is false";
    console.info(`TN_ASSETS_MODEL_DECODE_OFF: ${modelDecode.reason}`);
  }
  const cache = new Map();
  const pending = new Set();
  const resolved = new Map();
  const releases = new Map();
  const sharedHandles = new Map();
  const identities = new Map();
  const identifyModel = (path) => {
    if (!canShareModels) return undefined;
    if (identities.has(path)) return identities.get(path);
    const probe = (candidate, via) => {
      try {
        const answer = globalThis.tn.assetIdentity("model", candidate);
        if (!answer || typeof answer !== "object") return undefined;
        return {
          bytes: Number(answer.bytes) || 0,
          identity: typeof answer.identity === "string" && answer.identity ? answer.identity : undefined,
          path: candidate,
          url: typeof answer.url === "string" && answer.url ? answer.url : `tnpk:${candidate}`,
          via,
        };
      } catch (error) {
        return { error };
      }
    };
    let found = probe(path, "manifest");
    if (found?.error && sourcePath && /TN_NATIVE_ASSET_MISSING/.test(String(found.error?.message))) {
      const next = probe(`${sourcePath}/${path.replace(/^\/+/, "")}`, "source");
      if (next && !next.error) found = next;
    }
    const answer = found && !found.error && found.identity !== undefined ? found : undefined;
    identities.set(path, answer);
    return answer;
  };
  const joinShared = (key, found) => {
    let handle = sharedHandles.get(found.identity);
    if (handle === undefined) {
      handle = { bytes: 0, refs: 0, retained: false };
      sharedHandles.set(found.identity, handle);
    }
    handle.refs += 1;
    const state = { acquired: false, released: false };
    const releaseOnce = () => {
      if (state.released) return;
      state.released = true;
      if (releases.get(key) === releaseOnce) releases.delete(key);
      if (state.acquired) {
        state.acquired = false;
        globalThis.tn.releaseSharedModel(found.identity);
      }
      handle.refs -= 1;
      if (handle.refs === 0) {
        if (sharedHandles.get(found.identity) === handle) sharedHandles.delete(found.identity);
        if (handle.retained) {
          modelDecode.retainedBytes -= handle.bytes;
          handle.retained = false;
          handle.bytes = 0;
        }
      }
    };
    releases.set(key, releaseOnce);
    return { found, handle, releaseOnce, state };
  };
  const progress = { requested: 0, settled: 0, requestedBytes: 0, settledBytes: 0,
    get pending() { return [...pending]; } };
  const loadRecord = (kind, path) => {
    const [record, via] = read(kind, path);
    if (kind === "model") {
      modelDecode.parses++;
      if (typeof record.modelDecodeMs === "number") modelDecode.parseMs += record.modelDecodeMs;
    }
    progress.requestedBytes += record.bytes;
    progress.settledBytes += record.bytes;
    resolved.set(path, { url: record.url, via });
    // Audio is a Buffer entry of encoded bytes; the shared context decodes it, as three's AudioLoader does.
    return kind === "audio" ? audio.AudioContext.getContext().decodeAudioData(record.value) : record.value;
  };
  const loadShared = (shared, path) => {
    const { found, handle, releaseOnce, state } = shared;
    if (state.released) return loadRecord("model", path);
    const answer = globalThis.tn.acquireSharedModel(found.path);
    if (!answer || answer.shared !== true) {
      releaseOnce();
      return loadRecord("model", path);
    }
    state.acquired = true;
    progress.requestedBytes += found.bytes;
    progress.settledBytes += found.bytes;
    resolved.set(path, { url: found.url, via: found.via });
    if (answer.created === true) {
      modelDecode.parses++;
      if (typeof answer.parseMs === "number") modelDecode.parseMs += answer.parseMs;
      handle.bytes = Number(answer.retainedBytes) || 0;
      if (handle.bytes > 0) {
        handle.retained = true;
        modelDecode.retainedBytes += handle.bytes;
      }
    } else if (typeof answer.parseMs === "number") {
      modelDecode.parseMs += answer.parseMs;
    }
    if (typeof answer.instantiateMs === "number") modelDecode.instantiateMs += answer.instantiateMs;
    return answer.value;
  };
  const load = (kind, path, copy = false) => {
    if (typeof path !== "string" || !path || path.includes("\0"))
      return Promise.reject(new Error("TN_NATIVE_ASSET_INVALID: expected a nonempty logical path"));
    const key = `${kind}:${path}`;
    if (!copy && cache.has(key)) return cache.get(key);
    progress.requested++;
    pending.add(path);
    const shared = kind === "model" && canShareModels ? (() => {
      const found = identifyModel(path);
      return found?.identity ? joinShared(key, found) : undefined;
    })() : undefined;
    const result = Promise.resolve().then(() => shared ? loadShared(shared, path) : loadRecord(kind, path))
      .finally(() => { pending.delete(path); progress.settled++; });
    if (!copy) {
      cache.set(key, result);
    }
    result.catch(() => {
      if (cache.get(key) === result) cache.delete(key);
      shared?.releaseOnce();
    });
    return result;
  };
  return {
    progress, resolved,
    get modelDecode() { return { ...modelDecode }; },
    model(path) { modelDecode.requests++; return load("model", path); },
    async texture(path, settings) {
      const value = await load("texture", path, settings !== undefined);
      if (settings === undefined) return value;
        if (settings.anisotropy !== undefined) value.anisotropy = settings.anisotropy;
        value.colorSpace = settings.data === true ? "" : "srgb";
        if (settings.wrap !== undefined) value.wrapS = value.wrapT = settings.wrap;
        if (typeof settings.repeat === "number") value.repeat.setScalar(settings.repeat);
        else if (settings.repeat !== undefined) value.repeat.set(...settings.repeat);
      return value;
    },
    audio: (path) => load("audio", path),
    resolve: async (path) => [resolved.get(path)?.url ?? `tnpk:${path}`],
    release: (kind, path) => {
      const key = `${kind}:${path}`;
      if (!cache.has(key)) return false;
      cache.delete(key);
      releases.get(key)?.();
      releases.delete(key);
      return true;
    },
    clear() {
      cache.clear();
      resolved.clear();
      for (const release of [...releases.values()]) release();
      releases.clear();
    },
    // Final disposal releases decoder worker pools in core; the TNPK host owns no such pool.
    // Keep this idempotent contract separate from clear(), which empties the reusable cache.
    dispose() {},
    // core's disk cache (PRD-743) is web-only: a native game reads its installed package, so the report
    // says so and prefetch and the background fill have nothing to fetch. `cache: false` changes nothing here.
    get cache() {
      return { enabled: false, persisted: false, hits: 0, misses: 0, bytesOnDisk: 0, bytesTotal: 0, filling: false,
        backgroundFill: false, reason: "native host reads installed files", clear: async () => {} };
    },
    prefetch: async () => ({ requested: 0, requestedBytes: 0, settled: 0, settledBytes: 0 }),
    startBackgroundFill: async () => {},
    // PRD-993: generated arrays persist in the native host's bounded derived-asset store; without a
    // usable store or build id, core's memo reports why and rebuilds every run.
    memo: createAssetMemo("native"),
  };
}

// core's fetchAsset, verbatim in behaviour: the player's fetch (core-host.mjs) reads `tnpk:` urls.
export async function fetchAsset(assets, path) {
  const candidates = await assets.resolve(path);
  const failures = [];
  let answered = false;
  let lastError;
  for (const url of candidates) {
    let response;
    try {
      response = await fetch(url);
    } catch (error) {
      lastError = error;
      failures.push(`${url} (${error instanceof Error ? error.message : String(error)})`);
      continue;
    }
    answered = true;
    if (response.ok) return response;
    failures.push(`${url} (status ${String(response.status)})`);
  }
  throw new Error(
    `TN_ASSET_NOT_SERVED: '${path}' is not served by any of ${String(candidates.length)} candidate url(s): ${failures.join("; ") || "none"}.`,
    answered || candidates.length === 0 ? undefined : { cause: lastError },
  );
}
