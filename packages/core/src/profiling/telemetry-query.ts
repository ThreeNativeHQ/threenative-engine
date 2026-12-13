/** Shared by the Game and the bundled MCP. Only completed, serialized windows enter this reader. */
export interface ITelemetrySelector {
  session?: string;
  recent?: number;
  area?: string;
  name?: string;
  limit?: number;
}
export const DEBUG_MARKER = "TN_DEBUG_REPORT:";
export const WINDOW_LIMIT = 8;
const MAX_BYTES = 256 * 1024;
function check(condition: unknown, why: string): asserts condition {
  if (!condition) throw new Error(`TN_TELEMETRY: ${why}`);
}
function record(value: unknown): Record<string, unknown> {
  check(value !== null && typeof value === "object" && !Array.isArray(value), "expected object");
  return value as Record<string, unknown>;
}
function label(value: unknown, bytes = 256) {
  check(
    typeof value === "string" &&
      value.length > 0 &&
      value.length <= bytes &&
      new TextEncoder().encode(value).length <= bytes &&
      !/[\r\n?#]|\/\/[^/\s]*@/u.test(value) &&
      !Object.hasOwn(Object.prototype, value) &&
      value !== "prototype",
    "invalid label",
  );
  return value;
}
function number(value: unknown) {
  check(typeof value === "number" && Number.isFinite(value) && value >= 0, "invalid measurement");
  return value;
}
function integer(value: unknown, max: number) {
  check(
    typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= max,
    "invalid range",
  );
  return value;
}
function rows(value: unknown) {
  check(Array.isArray(value) && value.length <= 512, "invalid rows");
  return value.map(record);
}
function unitOf(value: unknown) {
  const unit = label(value, 32);
  check(
    [
      "ms",
      "estimated-ms",
      "async-ms",
      "gauge",
      "count",
      "bytes",
      "estimated-bytes",
      "encoded bytes",
    ].includes(unit),
    "unsupported unit",
  );
  return unit;
}
function summary(item: Record<string, unknown>, frames: number) {
  const samples = integer(item.samples, Math.min(1024, frames));
  const mean = number(item.mean);
  const max = number(item.max);
  const p95 = number(item.p95);
  const p50 = item.p50 === undefined ? undefined : number(item.p50);
  const p99 = item.p99 === undefined ? undefined : number(item.p99);
  check(
    mean <= max &&
      p95 <= max &&
      (p50 === undefined || p50 <= p95) &&
      (p99 === undefined || (p95 <= p99 && p99 <= max)),
    "inconsistent measurement",
  );
  return { samples, mean, max, p50, p95, p99 };
}
function decode(line: string) {
  check(
    line.startsWith(DEBUG_MARKER) &&
      line.length <= MAX_BYTES &&
      new TextEncoder().encode(line).length <= MAX_BYTES,
    "invalid window size",
  );
  const data = record(JSON.parse(line.slice(DEBUG_MARKER.length)));
  check(data.schemaVersion === 1, "unsupported schema version");
  const session = label(data.session);
  const runtime = label(data.runtime);
  const backend = label(data.backend);
  const window = integer(data.window, Number.MAX_SAFE_INTEGER);
  const frames = integer(data.frames, Number.MAX_SAFE_INTEGER);
  const durationMs = data.durationMs === null ? null : number(data.durationMs);
  const dropped = number(data.dropped);
  check(Number.isSafeInteger(dropped), "invalid drop count");
  for (const flag of [data.truncated, data.incomplete])
    check(flag === undefined || typeof flag === "boolean", "invalid availability");
  const observations = Object.entries(record(data.observations)).map(([name, value]) => {
    const item = record(value);
    const unit = unitOf(item.unit);
    return {
      name: label(name),
      area: label(item.area, 64),
      caller: label(item.caller, 512),
      unit,
      ...summary(item, frames),
      basis: unit.startsWith("estimated") ? "estimated" : "measured",
      kind:
        unit === "async-ms"
          ? "async-wall"
          : unit.endsWith("ms")
            ? "cpu"
            : unit === "gauge"
              ? "gauge"
              : "counter",
    };
  });
  check(observations.length <= 512, "too many observations");
  const gpu =
    data.gpu === undefined
      ? undefined
      : {
          name: "gpu",
          area: "gpu",
          unit: "ms",
          basis: "gpu-execution",
          ...summary(record(data.gpu), frames),
        };
  const content = data.contentScaled === undefined ? {} : record(data.contentScaled);
  const totals = Object.entries(record(content.byUnit ?? {})).flatMap(([unit, group]) => {
    const values = rows(group);
    check(values.length <= 10, "invalid ranking");
    return values.map((item) => {
      check(unit === unitOf(item.unit), "inconsistent ranking units");
      return {
        name: label(item.name),
        area: label(item.area, 64),
        caller: label(item.caller, 512),
        unit,
        total: number(item.total),
        basis: "run-total",
      };
    });
  });
  const offenders = rows(data.offenders).map((item) => ({
    name: label(item.name),
    area: label(item.area, 64),
    caller: label(item.caller, 512),
    ms: number(item.ms),
    basis: label(item.basis),
  }));
  const findings = rows(data.findings).map((item) => ({
    code: label(item.code),
    caller: label(item.caller, 512),
    ...(item.ratio === undefined ? {} : { ratio: number(item.ratio) }),
    ...(item.perFrame === undefined ? {} : { perFrame: number(item.perFrame) }),
  }));
  return {
    gpu,
    totals,
    session,
    runtime,
    backend,
    window,
    frames,
    durationMs,
    dropped,
    truncated: data.truncated === true,
    incomplete: data.incomplete === true,
    observations,
    offenders,
    findings,
  };
}
export function queryTelemetry(
  lines: readonly string[],
  selector: ITelemetrySelector = {},
  capture?: string,
) {
  check(
    Object.keys(record(selector)).every((key) =>
      ["session", "recent", "area", "name", "limit"].includes(key),
    ),
    "unknown selector",
  );
  const limit = integer(selector.limit === undefined ? 20 : selector.limit, 100);
  const recent = integer(selector.recent === undefined ? 1 : selector.recent, WINDOW_LIMIT);
  for (const field of [selector.session, selector.area, selector.name])
    if (field !== undefined) label(field);
  check(lines.length > 0, "no completed window");
  // A live budget contains one session. Captures may interleave several.
  const decoded = (capture === undefined ? lines.slice(-recent) : lines).map(decode);
  const session = selector.session ?? decoded.at(-1)?.session;
  const selected = decoded.filter((row) => row.session === session);
  const latest = selected.at(-1);
  check(latest, "unknown session");
  const matches = (row: { area: string; name: string }) =>
    (selector.area === undefined || selector.area === row.area) &&
    (selector.name === undefined || selector.name === row.name);
  const windows = selected.slice(-recent).map((row, index, all) => {
    const previous = all[index - 1];
    check(
      row.runtime === latest.runtime &&
        row.backend === latest.backend &&
        (!previous || previous.window < row.window),
      "inconsistent window history",
    );
    const old = new Map(previous?.observations.map((item) => [item.name, item]));
    const matching = row.observations.filter(matches);
    const observations = matching.slice(0, limit).map((item) => {
      const prior = old.get(item.name);
      return {
        ...item,
        ...(prior && prior.unit === item.unit && !previous?.incomplete && !row.incomplete
          ? { change: item.mean - prior.mean }
          : {}),
      };
    });
    const gpu = row.gpu && matches(row.gpu) ? row.gpu : undefined;
    const totals = row.totals.filter(matches);
    const offenders = row.offenders.filter(matches);
    const findings = row.findings.filter(
      (f) =>
        (!selector.name && !selector.area) || matching.some((item) => item.caller === f.caller),
    );
    return {
      window: row.window,
      durationMs: row.durationMs,
      frames: row.frames,
      dropped: row.dropped,
      gpu,
      totals: totals.slice(0, limit),
      truncated:
        row.truncated ||
        totals.length > limit ||
        matching.length > limit ||
        offenders.length > limit ||
        findings.length > limit,
      availability:
        row.incomplete || row.truncated
          ? "incomplete"
          : observations.length || offenders.length || gpu || totals.length
            ? "available"
            : "missing",
      observations,
      offenders: offenders.slice(0, limit),
      findings: findings.slice(0, limit),
    };
  });
  const answer = {
    schemaVersion: 1,
    provenance: capture === undefined ? "live" : "captured",
    capture,
    session,
    runtime: latest.runtime,
    backend: latest.backend,
    windows,
  };
  check(
    new TextEncoder().encode(JSON.stringify(answer)).length <= MAX_BYTES,
    "response exceeds 256 KiB, narrow the selectors",
  );
  return answer;
}
