/**
 * The opt-in `TN_ASSET` startup trace (PRD-991), shared by core's web loader, the startup warm-up
 * and the native player's loader shim, so every target emits the same record shape. Off by default
 * and free when off: set `globalThis.__TN_ASSET_TRACE__ = true` before boot (the native player sets
 * it from `TN_ASSET_TRACE=1`). Timestamps are on the `performance` clock `scripts/load-bench.ts`
 * reads; a path is a logical path, never a full URL.
 */

/** `asset` is the request through settlement; the rest are sub-stage spans inside a request. */
export type AssetTraceStage = "asset" | "parse" | "decode" | "compile";

/**
 * Where a request's bytes came from: the persistent byte cache (`hit`), the network after a cache
 * lookup (`miss`), no byte cache on this path (`off`: disabled, or the native installed package),
 * or not observable (`unknown`, e.g. a game-supplied loader).
 */
export type AssetCacheOutcome = "hit" | "miss" | "off" | "unknown";

export interface IAssetTraceSpan {
  readonly stage: AssetTraceStage;
  readonly kind: string;
  readonly path: string;
  readonly startMs: number;
  readonly endMs: number;
  /** `"reveal"` when readiness waits on this record, a parent record id, or absent (background). */
  readonly parent?: "reveal" | number;
  readonly bytes?: number;
  readonly source?: string;
  readonly cache?: AssetCacheOutcome;
  /** Reuse a reserved id (an `asset` record whose children already name it). */
  readonly id?: number;
}

/** Request ids on the opt-in startup trace, unique across every loader in a process. */
let traceRequestId = 0;

/** True when the caller asked for per-asset timing; read once per settle, not per frame. */
export function assetTraceEnabled(): boolean {
  // quality-allow: the playtest runner and native player set this global by its exact name.
  // biome-ignore lint/style/useNamingConvention: a global the playtest runner sets by this exact name.
  return (globalThis as { __TN_ASSET_TRACE__?: unknown }).__TN_ASSET_TRACE__ === true;
}

/** Reserves the next trace id, for a record whose children are logged before it settles. */
export function nextAssetTraceId(): number {
  traceRequestId += 1;
  return traceRequestId;
}

export function traceClockMs(): number {
  return globalThis.performance?.now() ?? Date.now();
}

/** Logs one `TN_ASSET:` record and returns its id. Call only when `assetTraceEnabled()`. */
export function traceAssetSpan(span: IAssetTraceSpan): number {
  const id = span.id ?? nextAssetTraceId();
  console.log(
    `TN_ASSET:${JSON.stringify({
      ...(span.bytes === undefined ? {} : { bytes: span.bytes }),
      ...(span.cache === undefined ? {} : { cache: span.cache }),
      clock: "performance",
      endMs: span.endMs,
      id,
      kind: span.kind,
      ms: Math.round((span.endMs - span.startMs) * 10) / 10,
      ...(span.parent === undefined ? {} : { parent: span.parent }),
      path: span.path,
      ...(span.source === undefined ? {} : { source: span.source }),
      stage: span.stage,
      startMs: span.startMs,
    })}`,
  );
  return id;
}
