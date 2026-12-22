/**
 * PRD-860 load benchmark: how long a built web game takes from navigation to
 * `__TN_STARTUP_READY__`, on a first visit (empty browser profile) and on repeat visits
 * (the same profile, browser relaunched), served the way a production host serves it.
 *
 *   pnpm bench:load --prepare <out> [--kit collectathon]   scaffold from local packages, build
 *   pnpm bench:load --pair <a.json> <b.json>   pin median and same-build spread of two --json runs
 *   pnpm bench:load --dist <out>/dist [--page main.html] [--runs 5] [--network 20000:40] [--json]
 *     [--cpu-profile <file.cpuprofile>] [--asset-trace]
 *     the first repeat visit's main-thread CPU profile; --asset-trace reports the blocking
 *     startup interval and its unexplained remainder from the opt-in TN_ASSET trace
 *   pnpm bench:load --trace-log <player.log>   the same critical path from a native player's
 *     stdout, launched with TN_ASSET_TRACE=1 (PRD-991)
 *
 * The server sends the build's `.br` copies with `Content-Encoding: br` and applies the
 * `_headers` file, so the result reads the bytes and cache rules a player gets, not a dev server's.
 * A software WebGPU adapter fails the run: its timings describe a CPU rasteriser.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse, createServer } from "node:http";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { type Request, chromium } from "@playwright/test";
import { WEBGPU_BROWSER_ARGS } from "../packages/playtest/src/runner/browser.js";

const READY = "globalThis.__TN_STARTUP_READY__ === true && performance.now()";
const STAGE_MARKERS = ["TN_STATIC_COLLIDERS", "TN_STARTUP_WARMUP", "TN_AUTO_EXPOSURE"] as const;

export interface ILoadRun {
  readonly arm: "first" | "repeat";
  readonly readyMs: number;
  readonly requests: number;
  readonly wireBytes: number;
  /** Response body bytes by the ready boundary, split from fetches still pending there. */
  readonly delivery: IDeliveryVisit;
  readonly stages: Readonly<Record<string, number>>;
  readonly blockingMs?: number;
  readonly unexplainedMs?: number;
  /** Required pre-reveal model parse spans (GLB parse + accessor rebuild + meshopt), from the trace. */
  readonly parseMs?: number;
  /** Where the time before the reveal went, with `--asset-trace` (PRD-1027). */
  readonly split?: ILoadSplit;
}

interface IInterval {
  readonly endMs: number;
  readonly startMs: number;
}

/**
 * The time from navigation to reveal, each instant counted once. An instant with several causes
 * goes to the first in this order: a transfer in flight, a pipeline compile, a parse or decode,
 * a startup hold, unexplained. So the five terms add up to `readyMs`.
 */
export interface ILoadSplit {
  readonly transferMs: number;
  readonly compileMs: number;
  readonly decodeMs: number;
  readonly holdMs: number;
  readonly unexplainedMs: number;
  /** When the last byte before the reveal arrived: what is left after it is compute. */
  readonly lastByteMs: number;
  /** Each startup hold's own span, which overlaps the terms above. */
  readonly holds: readonly {
    readonly label: string;
    readonly startedMs: number;
    readonly ms: number | null;
  }[];
}

/** One opt-in startup trace record; timestamps are on the page `performance` clock. */
export interface IStartupTraceRecord {
  readonly id: string;
  /** `"reveal"` when startup readiness waits on this record; absent for background work. */
  readonly parent?: string;
  readonly stage?: string;
  readonly startMs: number;
  readonly endMs?: number;
  readonly clock?: string;
}

export interface IStartupCriticalPath {
  readonly revealMs: number;
  readonly blockingMs: number;
  readonly unexplainedMs: number;
  readonly intervals: readonly { readonly startMs: number; readonly endMs: number }[];
  readonly required: readonly string[];
  readonly background: readonly string[];
  readonly postReveal: readonly string[];
  readonly unknown: readonly string[];
  /** Clipped required time per record stage, so a sub-stage span (parse) is read on its own. */
  readonly stageMs: Readonly<Record<string, number>>;
}

const roundMs = (value: number): number => Math.round(value * 1000) / 1000;

/** Overlapping spans count once: sorted intervals whose gaps are not empty merge into one. */
function unionIntervals(
  intervals: readonly { endMs: number; startMs: number }[],
): { endMs: number; startMs: number }[] {
  const sorted = [...intervals].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const merged: { endMs: number; startMs: number }[] = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && interval.startMs <= last.endMs)
      last.endMs = Math.max(last.endMs, interval.endMs);
    else merged.push({ ...interval });
  }
  return merged;
}

/** `intervals` with every instant in `taken` removed; both are sorted unions. */
function subtractIntervals(
  intervals: readonly IInterval[],
  taken: readonly IInterval[],
): IInterval[] {
  return intervals.flatMap((interval) => {
    const left: IInterval[] = [];
    let { startMs } = interval;
    for (const cut of taken) {
      if (cut.endMs <= startMs || cut.startMs >= interval.endMs) continue;
      if (cut.startMs > startMs) left.push({ endMs: cut.startMs, startMs });
      startMs = Math.max(startMs, cut.endMs);
    }
    if (startMs < interval.endMs) left.push({ endMs: interval.endMs, startMs });
    return left;
  });
}

/** Partition the wait before the reveal; see `ILoadSplit` for the order of precedence. */
export function loadSplit(
  revealMs: number,
  transfers: readonly IInterval[],
  records: readonly IStartupTraceRecord[],
  holds: ILoadSplit["holds"],
): ILoadSplit {
  if (!Number.isFinite(revealMs) || revealMs < 0)
    throw new Error(`TN_LOAD_BENCH_TRACE_REVEAL: missing reveal timestamp (${revealMs}).`);
  const clip = (intervals: readonly IInterval[]) =>
    unionIntervals(
      intervals
        .map(({ endMs, startMs }) => ({
          endMs: Math.min(endMs, revealMs),
          startMs: Math.max(0, startMs),
        }))
        .filter(({ endMs, startMs }) => endMs > startMs),
    );
  const stage = (...names: string[]) =>
    records.flatMap(({ endMs, stage: name, startMs }) =>
      endMs !== undefined && names.includes(name ?? "") ? [{ endMs, startMs }] : [],
    );
  const wire = clip(transfers);
  let taken: IInterval[] = [];
  const claim = (intervals: readonly IInterval[]): number => {
    const own = subtractIntervals(clip(intervals), taken);
    taken = unionIntervals([...taken, ...own]);
    return roundMs(intervalMs(own));
  };
  const transferMs = claim(wire);
  const compileMs = claim(stage("compile"));
  const decodeMs = claim(stage("parse", "decode"));
  const holdMs = claim(
    holds.map(({ ms, startedMs }) => ({
      endMs: ms === null ? revealMs : startedMs + ms,
      startMs: startedMs,
    })),
  );
  return {
    compileMs,
    decodeMs,
    holdMs,
    holds,
    lastByteMs: roundMs(wire.at(-1)?.endMs ?? 0),
    transferMs,
    unexplainedMs: roundMs(revealMs - intervalMs(taken)),
  };
}

const intervalMs = (intervals: readonly { endMs: number; startMs: number }[]): number =>
  intervals.reduce((sum, interval) => sum + (interval.endMs - interval.startMs), 0);

/**
 * Union of the waits that hold startup readiness, clipped at the reveal. Overlapping and nested
 * waits count once; background waits, post-reveal upgrades and unknown clocks count zero.
 * Malformed records, missing end events and missing dependencies fail closed.
 */
export function startupCriticalPath(
  records: readonly IStartupTraceRecord[],
  revealMs: number,
): IStartupCriticalPath {
  if (!Number.isFinite(revealMs) || revealMs < 0)
    throw new Error(`TN_LOAD_BENCH_TRACE_REVEAL: missing reveal timestamp (${revealMs}).`);
  const byId = new Map<string, IStartupTraceRecord>();
  for (const record of records) {
    if (typeof record.id !== "string" || record.id === "")
      throw new Error("TN_LOAD_BENCH_TRACE_INVALID: trace record has no id.");
    if (byId.has(record.id))
      throw new Error(`TN_LOAD_BENCH_TRACE_INVALID: duplicate trace record "${record.id}".`);
    if (typeof record.startMs !== "number" || !Number.isFinite(record.startMs))
      throw new Error(`TN_LOAD_BENCH_TRACE_MISSING: record "${record.id}" has no start event.`);
    if (typeof record.endMs !== "number" || !Number.isFinite(record.endMs))
      throw new Error(`TN_LOAD_BENCH_TRACE_MISSING: record "${record.id}" has no end event.`);
    if (record.endMs < record.startMs)
      throw new Error(`TN_LOAD_BENCH_TRACE_INVALID: record "${record.id}" ends before it starts.`);
    if (record.clock === undefined)
      throw new Error(`TN_LOAD_BENCH_TRACE_CLOCK: record "${record.id}" has no clock domain.`);
    if (record.clock !== "performance" && record.clock !== "unknown")
      throw new Error(
        `TN_LOAD_BENCH_TRACE_CLOCK: record "${record.id}" is on unsupported clock "${record.clock}".`,
      );
    byId.set(record.id, record);
  }
  const states = new Map<string, "required" | "background">();
  const onPath = (id: string, stack: Set<string>): "required" | "background" => {
    const known = states.get(id);
    if (known !== undefined) return known;
    const record = byId.get(id);
    if (record === undefined)
      throw new Error(`TN_LOAD_BENCH_TRACE_MISSING: waited-on record "${id}" is missing.`);
    if (stack.has(id))
      throw new Error(`TN_LOAD_BENCH_TRACE_CYCLE: trace dependency cycle at "${id}".`);
    stack.add(id);
    let state: "required" | "background";
    if (record.parent === "reveal") state = "required";
    else if (record.parent === undefined) state = "background";
    else {
      if (!byId.has(record.parent))
        throw new Error(
          `TN_LOAD_BENCH_TRACE_MISSING: record "${id}" waits on missing record "${record.parent}".`,
        );
      state = onPath(record.parent, stack);
    }
    stack.delete(id);
    states.set(id, state);
    return state;
  };
  const required: string[] = [];
  const background: string[] = [];
  const postReveal: string[] = [];
  const unknown: string[] = [];
  const intervals: { endMs: number; startMs: number }[] = [];
  const stageIntervals = new Map<string, { endMs: number; startMs: number }[]>();
  for (const record of records) {
    const state = onPath(record.id, new Set());
    if (state === "background") {
      background.push(record.id);
      if (record.clock === "unknown") unknown.push(record.id);
      continue;
    }
    if (record.clock === "unknown")
      throw new Error(
        `TN_LOAD_BENCH_TRACE_CLOCK: required record "${record.id}" has an unknown clock.`,
      );
    if (record.startMs >= revealMs) {
      postReveal.push(record.id);
      continue;
    }
    required.push(record.id);
    const startMs = Math.max(0, record.startMs);
    const endMs = Math.min(record.endMs as number, revealMs);
    if (endMs > startMs) {
      const interval = { endMs, startMs };
      intervals.push(interval);
      const stage = record.stage ?? "unknown";
      const spans = stageIntervals.get(stage) ?? [];
      spans.push(interval);
      stageIntervals.set(stage, spans);
    }
  }
  const merged = unionIntervals(intervals);
  const blockingMs = intervalMs(merged);
  const stageMs = Object.fromEntries(
    [...stageIntervals].map(([stage, spans]) => [
      stage,
      roundMs(intervalMs(unionIntervals(spans))),
    ]),
  );
  return {
    background,
    blockingMs: roundMs(blockingMs),
    intervals: merged.map((interval) => ({
      endMs: roundMs(interval.endMs),
      startMs: roundMs(interval.startMs),
    })),
    postReveal,
    required,
    revealMs,
    stageMs,
    unexplainedMs: roundMs(Math.max(0, revealMs - blockingMs)),
    unknown,
  };
}

export function parseTracePayloads(lines: readonly string[]): unknown[] {
  return lines.map((line) => {
    try {
      return JSON.parse(line) as unknown;
    } catch {
      throw new Error("TN_LOAD_BENCH_TRACE_INVALID: TN_ASSET payload is not valid JSON.");
    }
  });
}

/**
 * A native player's log (stdout of a `TN_ASSET_TRACE=1` launch) read as the same critical path the
 * browser arm reports: every `TN_ASSET:` record, revealed at the traced `TN_ASSET_REVEAL` marker.
 * Fails closed on a log with no reveal or no trace records.
 */
export function logCriticalPath(log: string): IStartupCriticalPath {
  const payloads = parseTracePayloads(
    [...log.matchAll(/^TN_ASSET:(\{.*\})\s*$/gmu)].map((match) => match[1] as string),
  );
  const reveal = log.match(/^TN_ASSET_REVEAL:(\{.*\})\s*$/mu)?.[1];
  const readyMs = reveal === undefined ? Number.NaN : Number(JSON.parse(reveal).readyMs);
  if (!Number.isFinite(readyMs))
    throw new Error("TN_LOAD_BENCH_TRACE_REVEAL: the log has no TN_ASSET_REVEAL marker.");
  if (payloads.length === 0)
    throw new Error("TN_LOAD_BENCH_TRACE_MISSING: the log has no TN_ASSET records.");
  return startupCriticalPath(payloads.map(traceRecordFromPayload), readyMs);
}

function traceRecordFromPayload(payload: unknown): IStartupTraceRecord {
  if (typeof payload !== "object" || payload === null)
    throw new Error("TN_LOAD_BENCH_TRACE_INVALID: TN_ASSET payload is not an object.");
  const value = payload as Record<string, unknown>;
  const parent = value.parent;
  return {
    clock: typeof value.clock === "string" ? value.clock : undefined,
    endMs: typeof value.endMs === "number" ? value.endMs : undefined,
    id: value.id === undefined ? "" : String(value.id),
    ...(parent === undefined ? {} : { parent: String(parent) }),
    stage: typeof value.stage === "string" ? value.stage : undefined,
    startMs: typeof value.startMs === "number" ? value.startMs : Number.NaN,
  };
}

/** What must match between the two samples of a control pair, and between pairs. */
export interface IDeliveryIdentity {
  readonly adapter: string;
  readonly commit: string;
  readonly distSha256: string;
  readonly host: string;
  readonly kit: string;
  readonly network: string;
  readonly viewport: string;
}

/** Response body bytes of one visit: finished by ready, still pending at ready, and the server's own log. */
export interface IDeliveryVisit {
  readonly bodyBytes: number;
  readonly pendingBytes: number;
  readonly pendingRequests: number;
  readonly requests: number;
  /** Body bytes the production server logged for the same requests. */
  readonly serverBytes: number;
}

export interface IDeliverySample {
  readonly identity: IDeliveryIdentity;
  readonly first: IDeliveryVisit;
  readonly repeat: IDeliveryVisit;
}

export const DELIVERY_PAIRS = 5;
const VISIT_METRICS = ["bodyBytes", "pendingBytes", "pendingRequests", "requests"] as const;
const IDENTITY_FIELDS = [
  "kit",
  "commit",
  "distSha256",
  "adapter",
  "viewport",
  "network",
  "host",
] as const;

function checkVisit(visit: unknown, where: string): asserts visit is IDeliveryVisit {
  const value = visit as Record<string, unknown> | undefined;
  for (const key of [...VISIT_METRICS, "serverBytes"] as const) {
    const number = value?.[key];
    if (typeof number !== "number" || !Number.isFinite(number) || number < 0)
      throw new Error(`TN_LOAD_BENCH_SAMPLE: ${where} has no finite ${key}.`);
  }
  const { bodyBytes, pendingBytes, serverBytes } = visit as IDeliveryVisit;
  if (bodyBytes + pendingBytes !== serverBytes)
    throw new Error(
      `TN_LOAD_BENCH_RECONCILE: ${where} client ${bodyBytes}+${pendingBytes} pending bytes differ from the server log ${serverBytes}.`,
    );
}

/**
 * The median and the largest same-build absolute difference of each byte metric over five
 * control pairs. Fewer than five pairs, a missing or non-finite sample, a pair whose two samples
 * differ in build or conditions, pairs from different builds, and a visit whose client total
 * disagrees with the server's request log all fail closed.
 */
export function deliverySpread(pairs: readonly (readonly [IDeliverySample, IDeliverySample])[]) {
  if (pairs.length < DELIVERY_PAIRS)
    throw new Error(
      `TN_LOAD_BENCH_PAIRS: need ${DELIVERY_PAIRS} control pairs, got ${pairs.length}.`,
    );
  const reference = pairs[0]?.[0]?.identity;
  for (const [index, pair] of pairs.entries()) {
    for (const [side, sample] of pair.entries()) {
      const where = `pair ${index + 1} sample ${side + 1}`;
      if (typeof sample?.identity !== "object" || sample.identity === null)
        throw new Error(`TN_LOAD_BENCH_SAMPLE: ${where} has no identity.`);
      checkVisit(sample.first, `${where} first visit`);
      checkVisit(sample.repeat, `${where} repeat visit`);
    }
    for (const field of IDENTITY_FIELDS)
      for (const sample of pair)
        if (sample.identity[field] !== reference?.[field])
          throw new Error(
            `TN_LOAD_BENCH_IDENTITY: pair ${index + 1} ${field} ${sample.identity[field]} differs from ${reference?.[field]}.`,
          );
  }
  const stat = (arm: "first" | "repeat", metric: (typeof VISIT_METRICS)[number]) => ({
    median: median(pairs.flatMap((pair) => pair.map((sample) => sample[arm][metric]))),
    spread: Math.max(...pairs.map(([a, b]) => Math.abs(a[arm][metric] - b[arm][metric]))),
  });
  const arm = (name: "first" | "repeat") =>
    Object.fromEntries(VISIT_METRICS.map((metric) => [metric, stat(name, metric)])) as Record<
      (typeof VISIT_METRICS)[number],
      { median: number; spread: number }
    >;
  return { first: arm("first"), identity: reference as IDeliveryIdentity, repeat: arm("repeat") };
}

interface IArgs {
  readonly prepare?: string;
  readonly kit: string;
  readonly dist?: string;
  readonly runs: number;
  readonly network?: { readonly kbps: number; readonly latencyMs: number };
  readonly json: boolean;
  readonly cpuProfile?: string;
  readonly assetTrace: boolean;
  /** Entry page under `dist`, default `index.html`. The Starter's `index.html` hosts the game in a worker. */
  readonly page: string;
  readonly pair?: readonly [string, string];
}

function parseArgs(argv: readonly string[]): IArgs {
  const value = (name: string): string | undefined => {
    const index = argv.indexOf(name);
    if (index === -1) return undefined;
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--"))
      throw new Error(`TN_LOAD_BENCH_ARGS: ${name} needs a value.`);
    return next;
  };
  const runs = Number(value("--runs") ?? 5);
  if (!Number.isInteger(runs) || runs < 1)
    throw new Error("TN_LOAD_BENCH_ARGS: --runs must be a positive integer.");
  const net = value("--network");
  let network: IArgs["network"];
  if (net !== undefined) {
    const [kbps = Number.NaN, latencyMs = Number.NaN] = net.split(":").map(Number);
    if (!(kbps > 0) || !(latencyMs >= 0))
      throw new Error("TN_LOAD_BENCH_ARGS: --network is <kbps>:<latencyMs>, for example 20000:40.");
    network = { kbps, latencyMs };
  }
  const args = {
    assetTrace: argv.includes("--asset-trace"),
    cpuProfile: value("--cpu-profile"),
    dist: value("--dist"),
    json: argv.includes("--json"),
    kit: value("--kit") ?? "collectathon",
    network,
    page: value("--page") ?? "",
    pair: argv.includes("--pair")
      ? (argv.slice(argv.indexOf("--pair") + 1, argv.indexOf("--pair") + 3) as [string, string])
      : undefined,
    prepare: value("--prepare"),
    runs,
  };
  if (args.pair !== undefined) {
    if (
      args.pair.length !== 2 ||
      args.pair.some((file) => file === undefined || file.startsWith("--"))
    )
      throw new Error("TN_LOAD_BENCH_ARGS: --pair needs two --json result files.");
    return args;
  }
  if ((args.dist === undefined) === (args.prepare === undefined))
    throw new Error("TN_LOAD_BENCH_ARGS: pass exactly one of --prepare <out> or --dist <dir>.");
  return args;
}

const TYPES: Record<string, string> = {
  ".css": "text/css",
  ".glb": "model/gltf-binary",
  ".html": "text/html",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".mjs": "text/javascript",
  ".ogg": "audio/ogg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

/** Netlify/Cloudflare `_headers`: a path line, then indented `Name: value` lines. `*` matches any run. */
export function parseHeadersFile(
  text: string,
): Array<{ pattern: RegExp; headers: [string, string][] }> {
  const rules: Array<{ pattern: RegExp; headers: [string, string][] }> = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    if (!/^\s/.test(line)) {
      const source = line
        .trim()
        .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
        .replace(/\*/g, ".*");
      rules.push({ headers: [], pattern: new RegExp(`^${source}$`) });
      continue;
    }
    const rule = rules.at(-1);
    const colon = line.indexOf(":");
    if (rule === undefined || colon === -1)
      throw new Error(`TN_LOAD_BENCH_HEADERS: cannot read _headers line "${line.trim()}".`);
    rule.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  }
  return rules;
}

/** One response the production server sent: the request log the browser's own totals reconcile to. */
export interface IServedResponse {
  readonly bodyBytes: number;
  readonly path: string;
  readonly status: number;
}

export function serve(
  dist: string,
  log: IServedResponse[] = [],
): Promise<{ url: string; close: () => Promise<void> }> {
  const headersFile = path.join(dist, "_headers");
  const rules = existsSync(headersFile) ? parseHeadersFile(readFileSync(headersFile, "utf8")) : [];
  const handler = (request: IncomingMessage, response: ServerResponse): void => {
    const urlPath = decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname);
    const relative = urlPath.endsWith("/") ? `${urlPath}index.html` : urlPath;
    const file = path.join(dist, relative);
    if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
      log.push({ bodyBytes: 0, path: urlPath, status: 404 });
      response.writeHead(404).end();
      return;
    }
    // The response's position in the request log. A browser cache replays the header of the
    // response it stored, so a number from before this visit marks a cache hit that moved nothing.
    const headers: Record<string, string> = {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "X-TN-Body": "0",
      "X-TN-Seq": String(log.length + 1),
    };
    for (const rule of rules)
      if (rule.pattern.test(urlPath)) for (const [k, v] of rule.headers) headers[k] = v;
    // A production host revalidates a file with no cache rule; ETag lets the browser get a 304.
    const stat = statSync(file);
    const etag = `"${stat.size}-${stat.mtimeMs}"`;
    headers.ETag = etag;
    if (request.headers["if-none-match"] === etag) {
      log.push({ bodyBytes: 0, path: urlPath, status: 304 });
      response.writeHead(304, headers).end();
      return;
    }
    const brotli = `${file}.br`;
    const acceptsBr = String(request.headers["accept-encoding"] ?? "").includes("br");
    const body = acceptsBr && existsSync(brotli) ? readFileSync(brotli) : readFileSync(file);
    if (acceptsBr && existsSync(brotli)) headers["Content-Encoding"] = "br";
    headers.Vary = "Accept-Encoding";
    headers["Content-Length"] = String(body.length);
    headers["X-TN-Body"] = String(body.length);
    log.push({ bodyBytes: body.length, path: urlPath, status: 200 });
    response.writeHead(200, headers).end(body);
  };
  const server = createServer(handler);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({
        close: () => new Promise<void>((done) => server.close(() => done())),
        url: `http://127.0.0.1:${port}/`,
      });
    });
  });
}

async function visit(
  url: string,
  profile: string,
  arm: ILoadRun["arm"],
  network: IArgs["network"],
  cpuProfile?: string,
  marksFile?: string,
  assetTrace = false,
  served: readonly IServedResponse[] = [],
): Promise<ILoadRun & { adapter: string }> {
  const servedFrom = served.length;
  const context = await chromium.launchPersistentContext(profile, {
    // TN_LOAD_BENCH_CHROME_ARGS adds browser switches for one experiment, e.g. a Dawn toggle.
    args: [
      ...WEBGPU_BROWSER_ARGS,
      ...(process.env.TN_LOAD_BENCH_CHROME_ARGS?.split(" ").filter(Boolean) ?? []),
    ],
    headless: false,
    viewport: { height: 720, width: 1280 },
  });
  // TN_LOAD_BENCH_INIT=<file.js> runs a probe before the page's own scripts (for example, one that
  // logs a hash of every shader module), so a stage can be attributed without rebuilding the game.
  if (process.env.TN_LOAD_BENCH_INIT)
    await context.addInitScript({ path: process.env.TN_LOAD_BENCH_INIT });
  // --asset-trace turns on the opt-in TN_ASSET correlated records for this visit only.
  if (assetTrace) await context.addInitScript({ content: "globalThis.__TN_ASSET_TRACE__ = true;" });
  try {
    const page = await context.newPage();
    const stages: Record<string, number> = {};
    let started = 0;
    const marks: string[] = [];
    const traceLines: string[] = [];
    let holdLine: string | undefined;
    // A fresh profile's isolation service worker reloads once; only the final document's marks and
    // trace records describe the run (the pre-reload document shares the profile but not the run).
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      started = Date.now();
      marks.length = 0;
      traceLines.length = 0;
      holdLine = undefined;
      for (const key of Object.keys(stages)) delete stages[key];
    });
    page.on("console", (message) => {
      const text = message.text();
      // TN_LOAD_BENCH_LOG=1 echoes every page console line, to see why a visit never reaches ready.
      if (process.env.TN_LOAD_BENCH_LOG === "1")
        process.stderr.write(`[page ${message.type()}] ${text.slice(0, 300)}\n`);
      if (assetTrace && text.startsWith("TN_ASSET:"))
        traceLines.push(text.slice("TN_ASSET:".length));
      if (text.startsWith("TN_STARTUP_HOLDS:")) holdLine = text.slice("TN_STARTUP_HOLDS:".length);
      if (text.startsWith("TN_")) marks.push(`${Date.now() - started} ${text.slice(0, 240)}`);
      for (const marker of STAGE_MARKERS)
        if (text.startsWith(marker) && stages[marker] === undefined)
          stages[marker] = Date.now() - started;
    });
    let requests = 0;
    let wireBytes = 0;
    // Playwright sees page, worker and service-worker requests; its body size is the encoded body.
    const open = new Set<Request>();
    const finished = new Set<Request>();
    context.on("request", (request) => open.add(request));
    context.on("requestfinished", (request) => {
      open.delete(request);
      finished.add(request);
    });
    context.on("requestfailed", (request) => open.delete(request));
    const cdp = await context.newCDPSession(page);
    await cdp.send("Network.enable");
    cdp.on("Network.loadingFinished", (event) => {
      requests += 1;
      wireBytes += event.encodedDataLength;
    });
    if (network !== undefined)
      await cdp.send("Network.emulateNetworkConditions", {
        downloadThroughput: (network.kbps * 1000) / 8,
        latency: network.latencyMs,
        offline: false,
        uploadThroughput: (network.kbps * 1000) / 8,
      });
    if (cpuProfile !== undefined) {
      await cdp.send("Profiler.enable");
      await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
      await cdp.send("Profiler.start");
      // TN_LOAD_BENCH_TRACE=1: a whole-browser trace too, for the GPU process the CPU profile cannot see.
      if (process.env.TN_LOAD_BENCH_TRACE === "1")
        await cdp.send("Tracing.start", {
          transferMode: "ReturnAsStream",
          traceConfig: {
            includedCategories: [
              "toplevel",
              "gpu",
              "dawn",
              "disabled-by-default-gpu.dawn",
              "gpu.capture",
              "v8.execute",
              "blink",
            ],
          },
        });
    }
    started = Date.now();
    await page.goto(url, { waitUntil: "commit" });
    const ready = await page.waitForFunction<number>(READY, null, {
      polling: 16,
      timeout: 180_000,
    });
    const traffic = { requests, wireBytes };
    const doneAtReady = [...finished];
    const pendingAtReady = [...open];
    const rawReadyMs = await ready.jsonValue();
    const readyMs = Math.round(rawReadyMs);
    const records = parseTracePayloads(traceLines).map(traceRecordFromPayload);
    const criticalPath = assetTrace ? startupCriticalPath(records, rawReadyMs) : undefined;
    // Worker fetches are not on the page's timeline: a game that loads in a worker reads them as
    // unexplained time, never as zero transfer.
    const split = assetTrace
      ? loadSplit(
          rawReadyMs,
          await page.evaluate(() =>
            [
              ...performance.getEntriesByType("navigation"),
              ...performance.getEntriesByType("resource"),
            ]
              .map((entry) => entry as PerformanceResourceTiming)
              // A body from the disk cache has an encoded size and no transfer.
              .filter((entry) => entry.transferSize > 0)
              .map((entry) => ({ endMs: entry.responseEnd, startMs: entry.startTime })),
          ),
          records,
          holdLine === undefined ? [] : (JSON.parse(holdLine) as Pick<ILoadSplit, "holds">).holds,
        )
      : undefined;
    // TN_LOAD_BENCH_SHOTS=<dir>: the ready frame of every visit, for a visual judge (PRD-860 AC-4).
    if (marksFile !== undefined && process.env.TN_LOAD_BENCH_SHOTS)
      await page.screenshot({
        path: path.join(process.env.TN_LOAD_BENCH_SHOTS, `${path.basename(marksFile, ".txt")}.png`),
      });
    // TN_LOAD_BENCH_RESOURCES=1: each request's start and end since navigation, as `TN_RESOURCE` marks.
    if (process.env.TN_LOAD_BENCH_RESOURCES === "1")
      for (const line of await page.evaluate(() =>
        performance.getEntriesByType("resource").map((resource) => {
          const entry = resource as PerformanceResourceTiming;
          return `${Math.round(entry.responseEnd)} TN_RESOURCE ${Math.round(entry.startTime)}-${Math.round(entry.responseEnd)} ${entry.encodedBodySize} ${entry.name.split("/").pop()}`;
        }),
      ))
        marks.push(line);
    if (cpuProfile !== undefined) {
      const { profile } = await cdp.send("Profiler.stop");
      await writeFile(cpuProfile, JSON.stringify(profile));
      // Every TN_ line with its time since navigation, beside the profile it explains.
      await writeFile(`${cpuProfile}.marks.txt`, `${marks.join("\n")}\n`);
      if (process.env.TN_LOAD_BENCH_TRACE === "1") {
        const done = new Promise<{ stream?: string }>((resolve) =>
          cdp.once("Tracing.tracingComplete", resolve),
        );
        await cdp.send("Tracing.end");
        const { stream } = await done;
        const chunks: string[] = [];
        for (let eof = false; stream !== undefined && !eof; ) {
          const chunk = await cdp.send("IO.read", { handle: stream });
          chunks.push(chunk.data);
          eof = chunk.eof;
        }
        await writeFile(`${cpuProfile}.trace.json`, chunks.join(""));
      }
    }
    if (marksFile !== undefined) await writeFile(marksFile, `${marks.join("\n")}\n`);
    // Let the fetches that were pending at ready finish, so their size is counted and not guessed.
    for (let waited = 0; open.size > 0 && waited < 30_000; waited += 100)
      await new Promise((resolve) => setTimeout(resolve, 100));
    if (open.size > 0)
      throw new Error(
        `TN_LOAD_BENCH_PENDING: ${open.size} requests never finished after ready: ${[...open]
          .slice(0, 3)
          .map((request) => request.url())
          .join(", ")}`,
      );
    // Encoded body bytes of the server responses the browser received in this visit. A cache hit
    // replays the headers of the response it stored, so each sequence number counts once, and a
    // number from before the visit started was stored by an earlier visit and moved nothing. A 304
    // carries `X-TN-Body: 0`, which the browser merges over the stored response's length.
    const bodyBytes = async (list: readonly Request[]): Promise<number> => {
      const lengths = new Map<number, number>();
      for (const request of list) {
        const headers = (await request.response())?.headers() ?? {};
        const seq = Number(headers["x-tn-seq"]);
        if (seq > servedFrom) lengths.set(seq, Number(headers["x-tn-body"] ?? 0));
      }
      return [...lengths.values()].reduce((sum, length) => sum + length, 0);
    };
    const log = served.slice(servedFrom);
    const delivery: IDeliveryVisit = {
      bodyBytes: await bodyBytes(doneAtReady),
      pendingBytes: await bodyBytes(pendingAtReady),
      pendingRequests: pendingAtReady.length,
      requests: doneAtReady.length,
      serverBytes: log.reduce((sum, response) => sum + response.bodyBytes, 0),
    };
    const adapter = await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      const found = (await gpu?.requestAdapter()) as
        | { info?: { vendor?: string; architecture?: string }; isFallbackAdapter?: boolean }
        | null
        | undefined;
      if (found === null || found === undefined) return "none";
      return `${found.info?.vendor ?? "?"}/${found.info?.architecture ?? "?"}${found.isFallbackAdapter === true ? "/fallback" : ""}`;
    });
    return {
      adapter,
      arm,
      ...(criticalPath === undefined
        ? {}
        : {
            blockingMs: criticalPath.blockingMs,
            parseMs: criticalPath.stageMs.parse ?? 0,
            split,
            unexplainedMs: criticalPath.unexplainedMs,
          }),
      delivery,
      readyMs,
      stages,
      ...traffic,
    };
  } finally {
    await context.close();
  }
}

/** sha256 over each shipped file's relative path and bytes, in path order: the build's identity. */
export function hashDist(dist: string): string {
  const hash = createHash("sha256");
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile())
        hash.update(`${path.relative(dist, file)}\0`).update(readFileSync(file));
    }
  };
  walk(dist);
  return hash.digest("hex").slice(0, 12);
}

function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error("TN_LOAD_BENCH_EMPTY: no run to take a median of.");
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const at = (index: number): number => sorted[index] as number;
  return sorted.length % 2 === 1 ? at(middle) : Math.round((at(middle - 1) + at(middle)) / 2);
}

/** One sample per cycle: its first visit and the first repeat visit that follows it. */
function cycleSamples(
  runs: readonly ILoadRun[],
  identity: IDeliveryIdentity,
  cycles: number,
): IDeliverySample[] {
  return Array.from({ length: cycles }, (_, cycle) => {
    const [first, repeat] = [runs[cycle * 3], runs[cycle * 3 + 1]];
    if (first === undefined || repeat === undefined)
      throw new Error(`TN_LOAD_BENCH_SAMPLE: cycle ${cycle + 1} is missing a visit.`);
    return { first: first.delivery, identity, repeat: repeat.delivery };
  });
}

export async function measure(args: IArgs & { dist: string }) {
  const dist = path.resolve(args.dist);
  if (!existsSync(path.join(dist, "index.html")))
    throw new Error(`TN_LOAD_BENCH_DIST: ${dist} has no index.html; build the game first.`);
  const served: IServedResponse[] = [];
  const server = await serve(dist, served);
  const runs: Array<ILoadRun & { adapter: string }> = [];
  try {
    for (let cycle = 0; cycle < args.runs; cycle += 1) {
      const profile = await mkdtemp(path.join(tmpdir(), "tn-load-bench-"));
      try {
        // TN_LOAD_BENCH_MARKS=<dir> keeps every visit's TN_ lines, to compare one stage across visits.
        const marks = (n: number) =>
          process.env.TN_LOAD_BENCH_MARKS &&
          path.join(process.env.TN_LOAD_BENCH_MARKS, `${cycle}-${n}.txt`);
        const profileOut = cycle === 0 ? args.cpuProfile : undefined;
        // TN_LOAD_BENCH_PROFILE=first profiles the first visit instead of the first repeat.
        const first = process.env.TN_LOAD_BENCH_PROFILE === "first";
        runs.push(
          await visit(
            `${server.url}${args.page}`,
            profile,
            "first",
            args.network,
            first ? profileOut : undefined,
            marks(0),
            args.assetTrace,
            served,
          ),
        );
        runs.push(
          await visit(
            `${server.url}${args.page}`,
            profile,
            "repeat",
            args.network,
            first ? undefined : profileOut,
            marks(1),
            args.assetTrace,
            served,
          ),
        );
        runs.push(
          await visit(
            `${server.url}${args.page}`,
            profile,
            "repeat",
            args.network,
            undefined,
            marks(2),
            args.assetTrace,
            served,
          ),
        );
      } finally {
        await rm(profile, { force: true, recursive: true });
      }
    }
  } finally {
    await server.close();
  }
  const adapters = [...new Set(runs.map((run) => run.adapter))];
  if (adapters.some((adapter) => adapter === "none" || /fallback|swiftshader|cpu/i.test(adapter)))
    throw new Error(
      `TN_LOAD_BENCH_ADAPTER: a run had no hardware WebGPU adapter (${adapters.join(", ")}).`,
    );
  const summary = (arm: ILoadRun["arm"]) => {
    const own = runs.filter((run) => run.arm === arm);
    const stage = (marker: string) => {
      const seen = own
        .map((run) => run.stages[marker])
        .filter((ms): ms is number => ms !== undefined);
      return seen.length === own.length ? median(seen) : undefined;
    };
    const traced = (field: "blockingMs" | "parseMs" | "unexplainedMs") => {
      const seen = own.map((run) => run[field]).filter((ms): ms is number => ms !== undefined);
      return seen.length === own.length ? median(seen) : undefined;
    };
    return {
      medianReadyMs: median(own.map((run) => run.readyMs)),
      minReadyMs: Math.min(...own.map((run) => run.readyMs)),
      maxReadyMs: Math.max(...own.map((run) => run.readyMs)),
      medianRequests: median(own.map((run) => run.requests)),
      medianWireKB: Math.round(median(own.map((run) => run.wireBytes)) / 1024),
      runs: own.length,
      stagesMs: Object.fromEntries(STAGE_MARKERS.map((marker) => [marker, stage(marker)])),
      blockingMs: traced("blockingMs"),
      parseMs: traced("parseMs"),
      unexplainedMs: traced("unexplainedMs"),
    };
  };
  const identity: IDeliveryIdentity = {
    adapter: adapters.join(", "),
    commit: execFileSync("git", ["rev-parse", "--short=10", "HEAD"], { encoding: "utf8" }).trim(),
    distSha256: hashDist(dist),
    host: hostname(),
    kit: args.page === "" ? args.kit : `${args.kit}/${args.page}`,
    network: args.network === undefined ? "none" : `${args.network.kbps}:${args.network.latencyMs}`,
    viewport: "1280x720",
  };
  const samples = cycleSamples(runs, identity, args.runs);
  return {
    adapter: adapters.join(", "),
    first: summary("first"),
    identity,
    network: args.network ?? null,
    repeat: summary("repeat"),
    runs,
    samples,
  };
}

function run(command: string, commandArgs: readonly string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, commandArgs, { cwd, stdio: "inherit" });
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`${command} ${commandArgs.join(" ")} exited ${code}.`)),
    );
  });
}

async function prepare(out: string, kit: string): Promise<string> {
  const { createProject } = await import("../packages/create-threenative/src/index.js");
  const { packageLocalFramework } = await import("./visual-gate.js");
  const root = path.resolve(out);
  await mkdir(root, { recursive: true });
  const packageSources = await packageLocalFramework(root);
  const project = await createProject(
    { install: true, packageSources, target: kit, template: kit },
    root,
  );
  await run("pnpm", ["build:web"], project.target);
  return path.join(project.target, "dist");
}

async function main(): Promise<void> {
  const traceLog = process.argv.indexOf("--trace-log");
  if (traceLog !== -1) {
    const file = process.argv[traceLog + 1];
    if (file === undefined) throw new Error("TN_LOAD_BENCH_ARGS: --trace-log needs a value.");
    process.stdout.write(`${JSON.stringify(logCriticalPath(readFileSync(file, "utf8")))}\n`);
    return;
  }
  const args = parseArgs(process.argv.slice(2));
  if (args.pair !== undefined) {
    const [a, b] = args.pair.map(
      (file) => JSON.parse(readFileSync(file, "utf8")).samples as IDeliverySample[],
    ) as [IDeliverySample[], IDeliverySample[]];
    process.stdout.write(
      `${JSON.stringify(deliverySpread(a.map((sample, index) => [sample, b[index] as IDeliverySample] as const)), null, 2)}\n`,
    );
    return;
  }
  if (args.prepare !== undefined) {
    process.stdout.write(`TN_LOAD_BENCH_DIST ${await prepare(args.prepare, args.kit)}\n`);
    return;
  }
  const result = await measure({ ...args, dist: args.dist as string });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  const line = (name: string, arm: typeof result.first) =>
    `${name}: median ${arm.medianReadyMs} ms (min ${arm.minReadyMs}, max ${arm.maxReadyMs}, n=${arm.runs}), ${arm.medianRequests} requests, ${arm.medianWireKB} KB on the wire, stages ${JSON.stringify(arm.stagesMs)}${arm.blockingMs === undefined ? "" : `, critical path ${arm.blockingMs} ms blocking (parse ${arm.parseMs} ms) + ${arm.unexplainedMs} ms unexplained`}`;
  process.stdout.write(
    `TN_LOAD_BENCH adapter=${result.adapter} network=${JSON.stringify(result.network)}\n` +
      `${line("first visit", result.first)}\n${line("repeat visit", result.repeat)}\n`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
