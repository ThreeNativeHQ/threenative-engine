import { describe, expect, it } from "vitest";
import {
  type IDeliverySample,
  type IStartupTraceRecord,
  deliverySpread,
  loadSplit,
  logCriticalPath,
  parseHeadersFile,
  parseTracePayloads,
  startupCriticalPath,
} from "../load-bench.js";

const required = (id: string, startMs: number, endMs: number): IStartupTraceRecord => ({
  clock: "performance",
  endMs,
  id,
  parent: "reveal",
  stage: "asset",
  startMs,
});

describe("load-bench _headers parser", () => {
  it("applies every matching rule's headers, with * matching any run", () => {
    const rules = parseHeadersFile(
      "/*\n  Cross-Origin-Opener-Policy: same-origin\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n",
    );
    const matched = (path: string) =>
      rules.filter((rule) => rule.pattern.test(path)).flatMap((rule) => rule.headers);
    expect(matched("/assets/index-abc.js")).toEqual([
      ["Cross-Origin-Opener-Policy", "same-origin"],
      ["Cache-Control", "public, max-age=31536000, immutable"],
    ]);
    expect(matched("/index.html")).toEqual([["Cross-Origin-Opener-Policy", "same-origin"]]);
  });

  it("fails on a header line with no path line above it", () => {
    expect(() => parseHeadersFile("  Cache-Control: no-cache\n")).toThrow("TN_LOAD_BENCH_HEADERS");
  });
});

describe("load-bench TN_ASSET payload parser", () => {
  it("parses every collected line and fails closed on malformed JSON", () => {
    expect(parseTracePayloads(['{"id":1,"stage":"asset"}'])).toEqual([{ id: 1, stage: "asset" }]);
    expect(() => parseTracePayloads(['{"id":1}', "{not json"])).toThrow(
      "TN_LOAD_BENCH_TRACE_INVALID",
    );
  });
});

describe("load-bench cold-start split", () => {
  it("counts each instant once, transfer first, and adds up to the reveal", () => {
    const span = (id: string, stage: string, startMs: number, endMs: number) => ({
      ...required(id, startMs, endMs),
      stage,
    });
    const split = loadSplit(
      1000,
      [
        { endMs: 300, startMs: 0 },
        { endMs: 400, startMs: 200 },
        { endMs: 1500, startMs: 1200 },
      ],
      [
        span("model", "asset", 0, 900),
        span("p", "parse", 350, 500),
        span("c", "compile", 450, 600),
      ],
      [{ label: "spawn", ms: 500, startedMs: 300 }],
    );
    expect(split).toMatchObject({
      compileMs: 150,
      decodeMs: 50,
      holdMs: 200,
      lastByteMs: 400,
      transferMs: 400,
      unexplainedMs: 200,
    });
  });

  it("runs an unsettled hold to the reveal and fails without a reveal time", () => {
    const holds = [{ label: "spawn", ms: null, startedMs: 600 }];
    expect(loadSplit(1000, [], [], holds)).toMatchObject({ holdMs: 400, unexplainedMs: 600 });
    expect(() => loadSplit(Number.NaN, [], [], [])).toThrow("TN_LOAD_BENCH_TRACE_REVEAL");
  });
});

describe("load-bench startup critical path", () => {
  it("counts concurrent and nested waits once on the path to reveal", () => {
    expect(
      startupCriticalPath([required("a", 100, 300), required("b", 150, 350)], 500),
    ).toMatchObject({
      blockingMs: 250,
      intervals: [{ endMs: 350, startMs: 100 }],
      unexplainedMs: 250,
    });
    expect(
      startupCriticalPath(
        [
          required("model", 100, 400),
          {
            clock: "performance",
            endMs: 300,
            id: "decode",
            parent: "model",
            stage: "decode",
            startMs: 200,
          },
        ],
        500,
      ),
    ).toMatchObject({
      blockingMs: 300,
      required: ["model", "decode"],
      unexplainedMs: 200,
    });
  });

  it("sums each required stage's own interval clipped at reveal, excluding background and late spans", () => {
    const path = startupCriticalPath(
      [
        required("model", 100, 400),
        {
          clock: "performance",
          endMs: 300,
          id: "parse",
          parent: "model",
          stage: "parse",
          startMs: 200,
        },
        { clock: "performance", endMs: 100, id: "bg", stage: "asset", startMs: 0 },
        {
          clock: "performance",
          endMs: 50,
          id: "bgParse",
          parent: "bg",
          stage: "parse",
          startMs: 10,
        },
        {
          clock: "performance",
          endMs: 520,
          id: "late",
          parent: "model",
          stage: "parse",
          startMs: 500,
        },
        {
          clock: "performance",
          endMs: 700,
          id: "cut",
          parent: "model",
          stage: "parse",
          startMs: 450,
        },
      ],
      500,
    );
    expect(path.stageMs).toEqual({ asset: 300, parse: 150 });
    expect(path.blockingMs).toBe(350);
    expect(path.unexplainedMs).toBe(150);
  });

  it("unions overlapping required spans of the same stage instead of summing them", () => {
    const path = startupCriticalPath(
      [
        required("model", 0, 300),
        {
          clock: "performance",
          endMs: 250,
          id: "parseA",
          parent: "model",
          stage: "parse",
          startMs: 100,
        },
        {
          clock: "performance",
          endMs: 300,
          id: "parseB",
          parent: "model",
          stage: "parse",
          startMs: 200,
        },
      ],
      500,
    );
    expect(path.stageMs.parse).toBe(200);
    expect(path.stageMs.parse).toBeLessThanOrEqual(path.blockingMs);
    expect(path.blockingMs).toBe(300);
  });

  it("gives an equal background wait zero on the path to reveal", () => {
    const path = startupCriticalPath(
      [
        required("required", 0, 100),
        { clock: "performance", endMs: 400, id: "prefetch", stage: "asset", startMs: 100 },
      ],
      500,
    );
    expect(path.blockingMs).toBe(100);
    expect(path.unexplainedMs).toBe(400);
    expect(path.background).toEqual(["prefetch"]);
    expect(path.required).toEqual(["required"]);
  });

  it("excludes post-reveal upgrades from the startup path", () => {
    const path = startupCriticalPath(
      [required("coarse", 0, 100), required("upgrade", 500, 700)],
      500,
    );
    expect(path.blockingMs).toBe(100);
    expect(path.postReveal).toEqual(["upgrade"]);
    expect(path.unexplainedMs).toBe(400);
    // A wait still running at the reveal is clipped there, never counted past it.
    expect(startupCriticalPath([required("running", 450, 900)], 500).blockingMs).toBe(50);
  });

  it("fails closed when the reveal or a waited-on event is missing", () => {
    expect(() => startupCriticalPath([required("a", 0, 10)], Number.NaN)).toThrow(
      /TN_LOAD_BENCH_TRACE/,
    );
    expect(() =>
      startupCriticalPath([{ clock: "performance", id: "a", parent: "reveal", startMs: 0 }], 100),
    ).toThrow(/TN_LOAD_BENCH_TRACE/);
    expect(() =>
      startupCriticalPath(
        [{ clock: "performance", endMs: 10, id: "a", parent: "missing", startMs: 0 }],
        100,
      ),
    ).toThrow(/TN_LOAD_BENCH_TRACE/);
    expect(() =>
      startupCriticalPath([{ endMs: 10, id: "a", parent: "reveal", startMs: 0 }], 100),
    ).toThrow(/TN_LOAD_BENCH_TRACE/);
    expect(() =>
      startupCriticalPath(
        [{ clock: "performance", endMs: 5, id: "a", parent: "reveal", startMs: 10 }],
        100,
      ),
    ).toThrow(/TN_LOAD_BENCH_TRACE/);
  });

  it("marks a record with an unknown clock unknown and keeps it out of the total", () => {
    const path = startupCriticalPath(
      [
        required("required", 0, 100),
        { clock: "unknown", endMs: 300, id: "native", stage: "compile", startMs: 50 },
      ],
      300,
    );
    expect(path.blockingMs).toBe(100);
    expect(path.unknown).toEqual(["native"]);
    expect(() =>
      startupCriticalPath(
        [{ clock: "unknown", endMs: 100, id: "native", parent: "reveal", startMs: 0 }],
        200,
      ),
    ).toThrow(/TN_LOAD_BENCH_TRACE/);
  });

  it("shifts blocking time by a required delay's unhidden duration and by zero for a background delay", () => {
    const base = startupCriticalPath([required("a", 100, 300), required("b", 200, 500)], 800);
    expect(base.blockingMs).toBe(400);
    expect(base.unexplainedMs).toBe(400);
    // A required 150 ms delay hidden under another required wait moves the blocking interval zero.
    const hidden = startupCriticalPath([required("a", 100, 450), required("b", 200, 500)], 800);
    expect(hidden.blockingMs).toBe(400);
    // The same delay on the request that holds the end of the interval shifts it by 150 ms, and a
    // matching readiness shift leaves the unexplained remainder unchanged.
    const unhidden = startupCriticalPath([required("a", 100, 300), required("b", 200, 650)], 950);
    expect(unhidden.blockingMs - base.blockingMs).toBe(150);
    expect(unhidden.unexplainedMs).toBe(base.unexplainedMs);
    // An equal 150 ms background delay contributes zero.
    const background = startupCriticalPath(
      [
        required("a", 100, 300),
        required("b", 200, 500),
        { clock: "performance", endMs: 650, id: "bg", stage: "asset", startMs: 500 },
      ],
      800,
    );
    expect(background.blockingMs).toBe(base.blockingMs);
    expect(background.unexplainedMs).toBe(base.unexplainedMs);
  });
});

describe("load-bench delivery budgets (PRD-1001)", () => {
  const identity = {
    adapter: "nvidia/turing",
    commit: "246dc4b72d",
    distSha256: "aaaaaaaaaaaa",
    host: "desktop",
    kit: "starter",
    network: "20000:40",
    viewport: "1280x720",
  };
  const visit = (bodyBytes: number) => ({
    bodyBytes,
    pendingBytes: 0,
    pendingRequests: 0,
    requests: 12,
    serverBytes: bodyBytes,
  });
  const sample = (first: number, repeat: number, over: Partial<typeof identity> = {}) =>
    ({
      first: visit(first),
      identity: { ...identity, ...over },
      repeat: visit(repeat),
    }) satisfies IDeliverySample;
  const pairs = (): [IDeliverySample, IDeliverySample][] =>
    [0, 1, 2, 3, 4].map((n) => [sample(1000 + n, 40), sample(1000 + n + (n % 2), 40 + n)]);

  it("pins the median and the largest same-build difference per metric", () => {
    const spread = deliverySpread(pairs());
    expect(spread.first.bodyBytes).toEqual({ median: 1002, spread: 1 });
    expect(spread.repeat.bodyBytes).toEqual({ median: 40, spread: 4 });
  });

  it("refuses fewer than five pairs and a pair with a missing sample", () => {
    expect(() => deliverySpread(pairs().slice(0, 4))).toThrow(/TN_LOAD_BENCH_PAIRS/u);
    const truncated = pairs();
    truncated[2] = [truncated[2]?.[0] as IDeliverySample, {} as IDeliverySample];
    expect(() => deliverySpread(truncated)).toThrow(/TN_LOAD_BENCH_SAMPLE/u);
    const noRepeat = pairs();
    (noRepeat[1]?.[1] as { repeat?: unknown }).repeat = undefined;
    expect(() => deliverySpread(noRepeat)).toThrow(/TN_LOAD_BENCH_SAMPLE/u);
  });

  it("refuses a non-finite byte count instead of reading it as zero", () => {
    const bad = pairs();
    (bad[0]?.[0] as { first: { bodyBytes: number } }).first.bodyBytes = Number.NaN;
    expect(() => deliverySpread(bad)).toThrow(/TN_LOAD_BENCH_SAMPLE/u);
  });

  it("refuses a control pair whose build or conditions differ", () => {
    for (const field of ["distSha256", "commit", "adapter", "network", "kit", "host"] as const) {
      const mismatched = pairs();
      mismatched[3] = [sample(1000, 40), sample(1000, 40, { [field]: "other" })];
      expect(() => deliverySpread(mismatched), field).toThrow(/TN_LOAD_BENCH_IDENTITY/u);
    }
  });

  it("refuses pairs measured on different builds", () => {
    const drift = pairs();
    drift[4] = [
      sample(1000, 40, { distSha256: "bbbbbbbbbbbb" }),
      sample(1000, 40, { distSha256: "bbbbbbbbbbbb" }),
    ];
    expect(() => deliverySpread(drift)).toThrow(/TN_LOAD_BENCH_IDENTITY/u);
  });

  it("refuses a visit whose client bytes disagree with the server request log", () => {
    const off = pairs();
    (off[0]?.[0] as { first: { serverBytes: number } }).first.serverBytes = 5;
    expect(() => deliverySpread(off)).toThrow(/TN_LOAD_BENCH_RECONCILE/u);
  });
});

describe("load-bench native player log", () => {
  const line = (record: Record<string, unknown>) =>
    `TN_ASSET:${JSON.stringify({ clock: "performance", ...record })}`;

  it("reads TN_ASSET records and the TN_ASSET_REVEAL marker from one player log", () => {
    const log = [
      "TN_PLAYER boot",
      line({ endMs: 300, id: 1, parent: "reveal", stage: "asset", startMs: 100 }),
      line({ endMs: 250, id: 2, parent: 1, stage: "parse", startMs: 200 }),
      line({ endMs: 700, id: 3, parent: "reveal", stage: "compile", startMs: 500 }),
      line({ endMs: 2000, id: 4, stage: "asset", startMs: 1500 }),
      `TN_ASSET_REVEAL:${JSON.stringify({ clock: "performance", readyMs: 1000 })}`,
    ].join("\n");
    expect(logCriticalPath(log)).toMatchObject({
      blockingMs: 400,
      revealMs: 1000,
      stageMs: { asset: 200, compile: 200, parse: 50 },
      unexplainedMs: 600,
    });
  });

  it("fails closed on a log without a reveal or without trace records", () => {
    expect(() => logCriticalPath(line({ endMs: 2, id: 1, startMs: 1 }))).toThrow(
      /TN_LOAD_BENCH_TRACE_REVEAL/,
    );
    expect(() => logCriticalPath('TN_ASSET_REVEAL:{"clock":"performance","readyMs":5}')).toThrow(
      /TN_LOAD_BENCH_TRACE_MISSING/,
    );
  });
});
