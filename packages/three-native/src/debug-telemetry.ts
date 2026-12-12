import { PLAYTEST_OBSERVING_GLOBAL, callerOf } from "./bridge-meter.js";

// The bridge meter and uniform sync ask every frame; parsing an unchanged `location.search` again
// cost 0.82% self CPU on the browser profile. A changed search string (pushState) reparses.
let cachedSearch: string | undefined;
let cachedSearchParam: string | null = null;

/**
 * Kept local to the bridge so three-native does not depend on core, and held to core's rule by
 * `scripts/__tests__/launch-flag-parity.spec.ts`: `0` and `false` are off, a named-but-empty value
 * is on, an empty variable is unset, and every seam that names the flag is heard. The two copies
 * disagreed before — core accepted `?tnDebug=true` and this did not — which is drift nobody sees
 * until one layer's telemetry is off while the other's is on.
 */
export function debugRequested(): boolean {
  return debugValues().some((value) => value !== "0" && value !== "false");
}

/**
 * `tnDebug=writes` (any seam) is debug plus a count of every shared transform lane write. Off by
 * default: at 4,096 moving instances that hook alone kept PRD-769's web L2 debug cost above budget.
 */
export function debugWritesRequested(): boolean {
  return debugValues().includes("writes");
}

function debugValues(): string[] {
  const host = globalThis as {
    process?: { env?: Record<string, unknown> };
    [name: string]: unknown;
  };
  const values: string[] = [];
  const env = host.process?.env?.TN_DEBUG;
  if (typeof env === "string" && env !== "") values.push(env);
  const search = globalThis.location?.search;
  if (typeof search === "string") {
    if (search !== cachedSearch) {
      cachedSearchParam = new URLSearchParams(search).get("tnDebug");
      cachedSearch = search;
    }
    if (cachedSearchParam !== null) values.push(cachedSearchParam);
  }
  const set = host.__THREENATIVE_DEBUG__;
  if (typeof set === "string") values.push(set);
  else if (typeof set === "number") values.push(String(set));
  else if (typeof set === "boolean") values.push(set ? "true" : "false");
  return values;
}

// Core owns the per-Game admission budget. The standalone bridge keeps its own bounded fallback.
export function recordDebug(
  name: string,
  value: number,
  area: string,
  caller: string,
  unit: string,
) {
  return (
    globalThis as {
      __tnRecordDebug?: (
        name: string,
        value: number,
        area: string,
        caller: string,
        unit: string,
      ) => boolean;
    }
  ).__tnRecordDebug?.(name, value, area, caller, unit);
}

type DebugSource = { area: string; caller: string; lever?: string; unit?: string };

/** Debug-only cumulative totals; the existing engine counter reader owns windows and reports. */
export class DebugTelemetry {
  readonly #totals: Record<string, number> = Object.create(null);
  // Hot-path counts (every crossing, every scratch allocation) wait here and fold into the totals
  // through `add` on the next read. A full `add` per call cost the PRD-769 web L2 bench (4,096
  // instance `updateMatrix` calls a frame) about a millisecond.
  readonly #counts = new Map<string, { n: number }>();
  readonly #crossings = this.counter("bridgeCrossings");
  readonly #otherNames = this.counter("bridgeOtherNameCrossings");
  // kind -> its count, and type -> name -> the counter a crossing bumps (null once the name cap
  // rejected it). A crossing with no type string is keyed by the engine type id, named on a miss.
  readonly #crossingNames = new Map<
    string,
    { count: { n: number }; byType: Map<number | string, Map<string, { n: number } | null>> }
  >();
  /** Set by the back end: the class name of an engine type id, undefined while it is unknown. */
  typeName: (type: number) => string | undefined = () => undefined;
  #stable = 0;
  dropped = 0;

  constructor() {
    // Each crossing reads the playtest observation mark. An absent global misses down `window`'s
    // prototype chain, about a third of a crossing's cost (PRD-769 web L2: 4,096 a frame); an
    // own 0 hits. Writers (playtest, core's `unbilled`) already read it as `?? 0`.
    (globalThis as Record<string, unknown>)[PLAYTEST_OBSERVING_GLOBAL] ??= 0;
  }
  #names = new Map<string, string>();
  #reads = new Map<string, Set<string>>();
  #readCount = 0;

  add(
    name: string,
    amount = 1,
    area = "bridge",
    // Every counter the back end adds keeps this name, including the ones `browser-wasm-runtime.ts`
    // adds since PRD-803 split it out: the split moved code, so the attribution a debug report shows
    // does not move with it.
    caller = "browser-backend.ts",
    unit?: string,
  ): void {
    if (!Number.isFinite(amount) || amount < 0)
      throw new Error(`TN_DEBUG: invalid ${name} observation.`);
    if (name.startsWith("bridge:")) {
      const accepted = recordDebug(name, amount, area, caller, unit ?? "count");
      if (accepted !== undefined) return;
    }
    if (!Object.hasOwn(this.#totals, name)) {
      if (
        this.#stable >= 512 ||
        Object.hasOwn(Object.prototype, name) ||
        name === "prototype" ||
        name.length > 256 ||
        caller.length > 512 ||
        /\/\/[^/\s]*@/u.test(name) ||
        /\/\/[^/\s]*@/u.test(caller) ||
        new TextEncoder().encode(name).length > 256 ||
        new TextEncoder().encode(caller).length > 512
      ) {
        this.dropped++;
        return;
      }
      this.#stable++;
    }
    this.#totals[name] = (this.#totals[name] ?? 0) + amount;
    const host = globalThis as { __tnDebugSources?: Record<string, DebugSource> };
    host.__tnDebugSources ??= {};
    host.__tnDebugSources[name] ??= {
      area,
      caller,
      ...(area === "bridge"
        ? {
            lever:
              "PERFORMANCE-LEARNINGS.md#2026-10-27--web-engine-bridge-keep-what-game-code-reads-again-three-native-back-end--keep",
          }
        : {}),
      ...(unit === undefined ? {} : { unit }),
    };
  }

  /** Cumulative totals, including counts still pending from the hot path. */
  get totals(): Record<string, number> {
    for (const [name, count] of this.#counts) {
      if (count.n === 0) continue;
      const amount = count.n;
      count.n = 0;
      this.add(name, amount);
    }
    return this.#totals;
  }

  /**
   * A hot-path count with `add`'s defaults (area bridge, this file's caller): the caller keeps the
   * returned slot and adds to `n`, which folds into the totals on the next read.
   */
  counter(name: string): { n: number } {
    let count = this.#counts.get(name);
    if (count === undefined) {
      count = { n: 0 };
      this.#counts.set(name, count);
    }
    return count;
  }

  crossing(kind: string, self: { key: string; type: number }, name: string, type?: string): void {
    if (((globalThis as Record<string, unknown>)[PLAYTEST_OBSERVING_GLOBAL] as number) > 0) return;
    this.#crossings.n++;
    let byKind = this.#crossingNames.get(kind);
    if (byKind === undefined) {
      const count = this.counter(`bridge${kind[0]?.toUpperCase()}${kind.slice(1)}Crossings`);
      byKind = { count, byType: new Map() };
      this.#crossingNames.set(kind, byKind);
    }
    byKind.count.n++;
    const typeKey = type ?? self.type;
    let byName = byKind.byType.get(typeKey);
    if (byName === undefined) {
      byName = new Map();
      byKind.byType.set(typeKey, byName);
    }
    let counter = byName.get(name);
    if (counter === undefined) {
      const typeLabel = type ?? this.typeName(self.type);
      const label = `${kind} ${typeLabel ?? self.type}.${name}`;
      let full = this.#names.get(label);
      if (
        full === undefined &&
        this.#names.size < 128 &&
        label.length <= 249 &&
        new TextEncoder().encode(label).length <= 249
      ) {
        full = `bridge:${label}`;
        this.#names.set(label, full);
        this.add(full, 0, "bridge", callerOf(captureStack()));
      }
      // ponytail: a rejected name stays rejected; the cap only fills, so a later slot never opens.
      counter = full === undefined ? null : this.counter(full);
      // An id not yet named is labelled by number each time, so it gains its name once known.
      if (typeLabel !== undefined) byName.set(name, counter);
    }
    if (counter !== null) counter.n++;
    else {
      this.dropped++;
      this.#otherNames.n++;
    }
    if (kind === "call" || kind === "attributeWrite") {
      if (this.#readCount === 0) return; // no remembered reads to forget
      this.#readCount -= this.#reads.get(self.key)?.size ?? 0;
      this.#reads.delete(self.key);
    } else if (kind === "set") {
      const reads = this.#reads.get(self.key);
      if (reads?.delete(name)) {
        this.#readCount--;
        if (!reads.size) this.#reads.delete(self.key);
      }
    }
    if (kind !== "get") return;
    if (!counter || self.key.length > 64) return;
    const reads = this.#reads.get(self.key);
    if (reads?.has(name)) {
      this.add("bridgeRedundantReads");
      return;
    }
    // Bound retained identities during a pathological frame; crossing totals remain complete.
    if (this.#readCount >= 1024) {
      this.dropped++;
      return;
    }
    if (reads === undefined) this.#reads.set(self.key, new Set([name]));
    else reads.add(name);
    this.#readCount++;
  }

  frame(): void {
    this.#reads.clear();
    this.#readCount = 0;
  }

  widen(value: { readonly byteLength: number }, property: string, encodedBytes: number): void {
    this.add("bridgeTypedSourceBytes", value.byteLength);
    this.add("bridgeTypedEncodedBytes", encodedBytes);
    if (encodedBytes <= value.byteLength) return;
    this.add("bridgeWidenings");
    this.add("bridgeWidenedBytes", encodedBytes);
    const label = `widen ${property}`;
    if (
      !this.#names.has(label) &&
      this.#names.size < 128 &&
      label.length <= 249 &&
      new TextEncoder().encode(label).length <= 249
    ) {
      const counter = `bridge:${label}`;
      this.#names.set(label, counter);
      this.add(counter, 0, "bridge", callerOf(captureStack()), "encoded bytes");
    }
    const counter = this.#names.get(label);
    if (counter !== undefined) this.add(counter, encodedBytes);
    else this.dropped++;
  }
}

const meters = new WeakMap<object, DebugTelemetry>();
export function debugTelemetry(owner: object): DebugTelemetry | undefined {
  if (!debugRequested()) return undefined;
  let meter = meters.get(owner);
  if (meter === undefined) {
    meter = new DebugTelemetry();
    meters.set(owner, meter);
  }
  return meter;
}

function captureStack(): string | undefined {
  return new Error().stack;
}
