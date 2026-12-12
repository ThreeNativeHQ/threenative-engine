import { readLaunchFlag } from "../debug.js";
import type { IFrameBudgetWindow } from "../frame-budget.js";

export interface IDebugSource {
  readonly area: string;
  readonly caller: string;
  readonly lever?: string;
  readonly unit?: string;
}

interface IDebugHost {
  process?: { env?: Record<string, unknown> };
  __tnEngineCost?: Record<string, number>;
  __tnDebugSources?: Record<string, IDebugSource>;
  /** The web back end's running totals by name, the same bag `createEngineCounterReader` differences. */
  __tnEngineCounters?: () => Readonly<Record<string, number>>;
}

// Owners may stop in either order. Retain only live slots, and leave external replacements alone.
const slots = new WeakMap<
  object,
  Map<PropertyKey, { original?: PropertyDescriptor; owners: Map<object, unknown> }>
>();
export function ownDiagnostic(host: object, key: PropertyKey, value: unknown) {
  let fields = slots.get(host);
  if (!fields) {
    fields = new Map();
    slots.set(host, fields);
  }
  let slot = fields.get(key);
  if (!slot) {
    const original = Object.getOwnPropertyDescriptor(host, key);
    slot = { ...(original ? { original } : {}), owners: new Map() };
    fields.set(key, slot);
  }
  const owner = {};
  const activate = () => {
    if (Reflect.get(host, key) === value && slot.owners.has(owner)) return;
    slot.owners.delete(owner);
    slot.owners.set(owner, value);
    Reflect.set(host, key, value);
  };
  activate();
  return {
    activate,
    dispose() {
      if (!slot.owners.delete(owner)) return;
      if (!slot.owners.size) fields.delete(key);
      if (Reflect.get(host, key) !== value) return;
      if (slot.owners.size) Reflect.set(host, key, [...slot.owners.values()].at(-1));
      else if (slot.original) Object.defineProperty(host, key, slot.original);
      else Reflect.deleteProperty(host, key);
    },
  };
}

export function startDebugSession() {
  const record = ownDiagnostic(globalThis, "__tnRecordDebug", countDebug);
  const costs = ownDiagnostic(globalThis, "__tnEngineCost", Object.create(null));
  const sources = ownDiagnostic(globalThis, "__tnDebugSources", Object.create(null));
  return {
    activate() {
      costs.activate();
      sources.activate();
    },
    dispose() {
      record.dispose();
      costs.dispose();
      sources.dispose();
    },
  };
}

/** The biggest content-scaled names one report lists; a series for each would never stop growing. */
const CONTENT_SCALED_LIMIT = 10;

/**
 * Counters whose name multiplies with the content: one per asset URL (`assetDispatch.<url>Ms`,
 * `textureDecode.<url>WallMs`, `assetLoad.<url>WallMs`) and one per bridged property
 * (`bridge:get DirectionalLight.intensity`). A scene with 500 textures makes 500 names, so a
 * per-frame series for each is an unbounded map; the reader skips them and the report ranks the
 * largest {@link CONTENT_SCALED_LIMIT} of the run instead.
 */
export function isContentScaled(name: string): boolean {
  return name.startsWith("bridge:") || /^(?:assetDispatch|assetLoad|textureDecode)\./u.test(name);
}

/** Read at installation, using the same launch seams as spansRequested(). */
/** The public launch flag shared with native and worker hosts; a string key keeps its spelling out of the naming lint. */
const DEBUG_GLOBAL = "__THREENATIVE_DEBUG__";

export function debugRequested(): boolean {
  return readLaunchFlag({ environment: "TN_DEBUG", global: DEBUG_GLOBAL, query: "tnDebug" });
}

// Per Game, keyed by the compatibility bag so a stopped Game cannot keep its labels alive.
const admissions = new WeakMap<object, { stable: number; dynamic: number; dropped: number }>();
const dynamicLabel =
  /^(?:bridge:|uniformCallback:|(?:assetDispatch|assetLoad|textureDecode|plugins|beforeUpdate|beforeRender)\.)/u;
export function fitsLabel(text: string, limit = 256) {
  if (
    !text ||
    text.length > limit ||
    /\/\/[^/\s]*@/u.test(text) ||
    Object.hasOwn(Object.prototype, text) ||
    text === "prototype"
  )
    return false;
  let bytes = 0;
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0;
    if (point < 32) return false;
    bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
    if (bytes > limit) return false;
  }
  return true;
}
export function droppedObservations() {
  const bag = (globalThis as IDebugHost).__tnEngineCost;
  return bag ? (admissions.get(bag)?.dropped ?? 0) : 0;
}
function admission(bag: Record<string, number>) {
  let state = admissions.get(bag);
  if (!state) {
    state = { stable: 0, dynamic: 0, dropped: 0 };
    for (const key in bag)
      if (Object.hasOwn(bag, key)) state[dynamicLabel.test(key) ? "dynamic" : "stable"]++;
    admissions.set(bag, state);
  }
  return state;
}

/** Debug-only producers call this; the existing engine-cost reader owns the per-frame difference. */
export function countDebug(
  rawName: string,
  value: number,
  area: string,
  rawCaller: string,
  unit = "count",
): boolean {
  if (!Number.isFinite(value) || value < 0)
    throw new Error("TN_DEBUG: invalid counter observation.");
  const host = globalThis as IDebugHost;
  host.__tnEngineCost ??= Object.create(null) as Record<string, number>;
  const bag = host.__tnEngineCost;
  let name = rawName;
  if (name.includes("?") || name.includes("#")) {
    const suffix = /(DispatchMs|WallMs|Calls|Ms)$/u.exec(name)?.[0] ?? "";
    name = name.split(/[?#]/u, 1)[0] + suffix;
  }
  if (Object.hasOwn(bag, name)) {
    const sum = (bag[name] ?? 0) + value;
    if (!Number.isFinite(sum)) throw new Error("TN_DEBUG: counter overflow.");
    bag[name] = sum;
    return true;
  }
  const state = admission(bag);
  const dynamic = dynamicLabel.test(name);
  const caller = rawCaller.split(/[?#]/u, 1)[0] ?? "";
  if (
    (dynamic ? state.dynamic >= 128 : state.stable >= 384) ||
    !fitsLabel(name) ||
    !fitsLabel(caller, 512) ||
    !fitsLabel(area, 64) ||
    !fitsLabel(unit, 32)
  ) {
    state.dropped++;
    return false;
  }
  state[dynamic ? "dynamic" : "stable"]++;
  bag[name] = value;
  host.__tnDebugSources ??= Object.create(null) as Record<string, IDebugSource>;
  const sources = host.__tnDebugSources;
  sources[name] = { area, caller, unit };
  return true;
}

/** Call only from an installed debug branch; preserves thrown errors and records their cost. */
export function measureDebug<T>(name: string, area: string, caller: string, run: () => T): T {
  const start = performance.now();
  try {
    return run();
  } finally {
    countDebug(`${name}Ms`, performance.now() - start, area, caller, "ms");
    countDebug(`${name}Calls`, 1, area, caller);
  }
}

/** GC entries are optional platform observations, and the observer exists only during a debug game. */
export function observeDebugGc(): (() => void) | undefined {
  if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes("gc")) return undefined;
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      countDebug("gcPauses", 1, "memory", "PerformanceObserver.gc");
      countDebug("gcPauseMs", entry.duration, "memory", "PerformanceObserver.gc", "ms");
    }
  });
  observer.observe({ type: "gc" });
  return () => observer.disconnect();
}

function sourceOf(name: string): IDebugSource {
  const source = (globalThis as IDebugHost).__tnDebugSources?.[name];
  if (source !== undefined)
    return { ...source, unit: source.unit ?? (name.endsWith("Ms") ? "ms" : "count") };
  const areas: readonly (readonly [RegExp, string])[] = [
    [/bridge|children|wrapper|share|scratch|widen|overflow/iu, "bridge"],
    [/velocity|temporal|history|rejected|clamped/iu, "temporal"],
    [
      /heap|memory|live|released|allocated|gc|CreatedBytes|FreedBytes|handleCreates|handleReleases/iu,
      "memory",
    ],
    [/gpu|map|timestamp|gate|submit|completion/iu, "gpu"],
    [/matrix|travers|transform|hierarchy|walk/iu, "scene"],
  ];
  const area = areas.find(([pattern]) => pattern.test(name))?.[1] ?? "renderer";
  const nativeCallers: readonly (readonly [RegExp, string])[] = [
    [/^gate/u, "renderer/frame_gate.h:FrameGate::decline"],
    [/^(pipeline|bindGroups)/u, "renderer/pipeline_cache.cpp"],
    [/^(buffer|texture|queue|readback)/u, "renderer/gpu_resources.cpp"],
    [/^handle/u, "foundation/handles.cpp"],
    [
      /^(velocity|temporal|timestamp|gpuTimestamp|render|shadow|aux|uniform|attribute)/u,
      "renderer/renderer.cpp",
    ],
    [/^cull/u, "scene/projected_cull.cpp"],
    [/scene|matrix|hierarchy/iu, "scene/object3d.cpp"],
  ];
  const site = nativeCallers.find(([pattern]) => pattern.test(name))?.[1];
  const async = /queueCallback|queueDelivery/iu.test(name);
  return {
    area,
    caller: /^gc/u.test(name)
      ? `packages/runtime-native/src/adapters/v8/adapter.cpp (${name})`
      : site === undefined
        ? `engine counter: ${name}`
        : `packages/runtime-native/src/engine/${site} (${name})`,
    unit: async ? "async-ms" : name.endsWith("Ms") ? "ms" : "count",
  };
}

function leverOf(area: string): string | undefined {
  const anchor: Record<string, string> = {
    bridge:
      "2026-10-27--web-engine-bridge-keep-what-game-code-reads-again-three-native-back-end--keep",
    renderer:
      "2026-10-27--wasted-work-on-the-shooter-counted-by-class--diagnostic-2-of-6-classes-have-a-fix-in-another-lane",
    scene:
      "2026-10-27--a-scratch-objects-death-leaves-the-hierarchy-counter-alone-native-engine--keep",
    ui: "2026-10-14--publishuistate-serializes-a-changed-hud-frame-once-instead-of-three-times--keep",
    update:
      "2026-10-27--rapier-step-grew-from-21-to-34-66-ms-a-frame-in-profiler-round-2--not-a-cause-host-load",
    host: "method-lessons",
  };
  return anchor[area] === undefined ? undefined : `PERFORMANCE-LEARNINGS.md#${anchor[area]}`;
}

/** One report from the budget's own completed window; counts remain counts, including unknown cost. */
export function formatDebugReport(
  window: IFrameBudgetWindow,
  identity?: { session: string; runtime: string; backend: string },
): string {
  const interval =
    window.presented.samples > 0 && window.presented.mean > 0 ? window.presented.mean : undefined;
  const engine = window.counters?.engine ?? {};
  const durationMs = window.durationMs;
  const observations = Object.fromEntries(
    Object.entries(engine).map(([name, series]) => {
      if (!Number.isFinite(series.mean) || series.mean < 0)
        throw new Error(`TN_DEBUG: invalid ${name} series.`);
      const source = sourceOf(name);
      const rate = source.unit === "count" || source.unit?.endsWith("bytes");
      return [
        name,
        {
          ...series,
          ...source,
          ...(rate
            ? {
                perSecond:
                  durationMs !== undefined && durationMs > 0 && series.samples === window.frames
                    ? (series.mean * series.samples * 1000) / durationMs
                    : null,
              }
            : {}),
        },
      ];
    }),
  );
  const offenders: Array<{
    name: string;
    area: string;
    caller: string;
    ms: number;
    share: number | null;
    basis: string;
    lever?: string;
  }> = [];
  const add = (name: string, ms: number, source: IDebugSource, basis: string): void => {
    if (ms <= 0) return;
    const lever = source.lever ?? leverOf(source.area);
    offenders.push({
      name,
      ms,
      area: source.area,
      caller: source.caller,
      share: interval === undefined ? null : ms / interval,
      basis,
      ...(lever === undefined ? {} : { lever }),
    });
  };
  for (const [name, series] of Object.entries(engine)) {
    const source = sourceOf(name);
    if (source.unit === "ms" || source.unit === "estimated-ms")
      add(
        name,
        series.mean,
        source,
        source.unit === "estimated-ms" ? "estimated-getter-equivalent" : "measured",
      );
  }
  for (const [name, series] of Object.entries(window.phases))
    add(
      `phase.${name}`,
      series.mean,
      { area: name === "hostGap" ? "host" : name, caller: "FixedStepLoop", unit: "ms" },
      "measured-parent",
    );
  for (const [name, ms] of [
    ["main", window.gpuMain],
    ["shadow", window.gpuShadow],
    ["other", window.gpuOther],
    ["compute", window.gpuCompute],
  ] as const)
    if (ms !== undefined)
      add(
        `gpu.${name}`,
        ms,
        { area: "gpu", caller: "GPU timestamp query", unit: "ms" },
        "gpu-execution",
      );
  // Async wall times are observations. They overlap the frame and are not CPU work.
  offenders.sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || a.name.localeCompare(b.name));
  const findings: Array<{
    code: string;
    ratio?: number;
    perFrame?: number;
    share: number | null;
    caller: string;
    lever?: string;
  }> = [];
  const total = (name: string): number | undefined => {
    const series = engine[name];
    return series === undefined ? undefined : series.mean * series.samples;
  };
  const ratio = (code: string, numerator: string, denominator: string, limit: number): void => {
    const n = total(numerator);
    const d = total(denominator);
    if (n === undefined || d === undefined || d <= 0 || n / d <= limit) return;
    const source = sourceOf(numerator);
    const timing = engine[`${numerator}Ms`];
    const lever = source.lever ?? leverOf(source.area);
    findings.push({
      code,
      ratio: n / d,
      share: timing === undefined || interval === undefined ? null : timing.mean / interval,
      caller: source.caller,
      ...(lever === undefined ? {} : { lever }),
    });
  };
  ratio("temporal-missing-velocity", "velocitySkipped", "velocityCandidates", 0);
  ratio("temporal-history-unavailable", "temporalInvalidFrames", "temporalActiveFrames", 0);
  const activity = (code: string, counter: string): void => {
    const value = engine[counter]?.mean;
    if (value === undefined || value <= 0) return;
    const source = sourceOf(counter);
    const lever = source.lever ?? leverOf(source.area);
    findings.push({
      code,
      perFrame: value,
      share: null,
      caller: source.caller,
      ...(lever === undefined ? {} : { lever }),
    });
  };
  activity("timestamp-oversampling", "gpuTimestampUnrequestedSamples");
  activity("bridge-arena-overflow", "bridgeOverflowAllocations");
  activity("gate-capacity-decline", "gateDeclinedCapacity");
  activity("gate-completion-age-decline", "gateDeclinedAge");
  ratio("bridge-typed-array-widening", "bridgeTypedEncodedBytes", "bridgeTypedSourceBytes", 1);
  // Memory/population changes are observations until measured cost or a lifetime invariant fails.
  // One name per asset URL and per bridged property cannot be a series, so the run's own totals are
  // ranked here: a slow decode or a hot crossing is named without a per-frame map growing with them.
  const host = globalThis as IDebugHost;
  const contentScaled = Object.entries({ ...host.__tnEngineCounters?.(), ...host.__tnEngineCost })
    .filter(([name, total]) => {
      if (!isContentScaled(name)) return false;
      if (!Number.isFinite(total) || total < 0)
        throw new Error(`TN_DEBUG: invalid ${name} counter.`);
      return total > 0;
    })
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, total]) => ({ name, total, ...sourceOf(name) }));
  const byUnit: Record<string, typeof contentScaled> = Object.create(null);
  for (const row of contentScaled) {
    const unit = row.unit ?? "count";
    byUnit[unit] ??= [];
    const group = byUnit[unit];
    if (group.length < CONTENT_SCALED_LIMIT) group.push(row);
  }
  const dropped = droppedObservations() + (total("bridgeDroppedObservations") ?? 0);
  // Keep the legacy flat list, with independent ranks inside each unit.
  const top = Object.values(byUnit).flat().slice(0, CONTENT_SCALED_LIMIT);
  const report = {
    schemaVersion: 1,
    ...identity,
    window: window.window,
    frames: window.frames,
    durationMs: durationMs ?? null,
    intervalMs: interval ?? null,
    offenders,
    findings,
    observations,
    contentScaled: {
      basis: "run-total",
      top,
      byUnit,
      incomplete: dropped > 0 || window.engineIncomplete === true,
    },
    dropped,
    ...(window.engineIncomplete ? { incomplete: true } : {}),
    longTasks: window.longTasks,
    gpu: window.gpu,
    passes: window.passes,
  };
  const line = `TN_DEBUG_REPORT:${JSON.stringify(report)}`;
  if (line.length <= 65536 || new TextEncoder().encode(line).length <= 256 * 1024) return line;
  return `TN_DEBUG_REPORT:${JSON.stringify({
    schemaVersion: 1,
    ...identity,
    window: window.window,
    frames: window.frames,
    durationMs: durationMs ?? null,
    observations: {},
    offenders: [],
    findings: [],
    dropped,
    truncated: true,
    contentScaled: { basis: "run-total", top: [], incomplete: true },
  })}`;
}

/** A single slow named callback exceeds the interval the loop actually observed. Debug-only. */
export function debugHotCalls(window: IFrameBudgetWindow): string | undefined {
  const interval = window.presented.mean;
  if (!(interval > 0)) return undefined;
  const calls = Object.entries(window.counters?.engine ?? {})
    .flatMap(([name, series]) => {
      const source = sourceOf(name);
      return source.area === "update" && source.unit === "ms" && series.p95 > interval
        ? [
            {
              name,
              caller: source.caller,
              ms: series.p95,
              share: series.p95 / interval,
              lever: source.lever ?? leverOf(source.area),
            },
          ]
        : [];
    })
    .sort((a, b) => b.share - a.share);
  return calls.length === 0
    ? undefined
    : `TN_HOT_CALL:${JSON.stringify({ window: window.window, intervalMs: interval, calls })}`;
}
