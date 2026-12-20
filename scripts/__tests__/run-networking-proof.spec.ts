import { describe, expect, it } from "vitest";

const {
  countEvaluatedAssertions,
  addBrowserProcessMarker,
  nativeHostOutput,
  parseNetworkingCpuSamples,
  parseNetworkingMetrics,
  summarizeCombinedNetworkingCpu,
  summarizeNetworkingMetrics,
  validateNetworkingProofConfig,
} = await import(
  // @ts-expect-error The executable JavaScript module is the row's runtime boundary; its behavior is tested here.
  "../run-networking-proof.mjs"
);

const hashes = {
  clientBundleHash: "a".repeat(64),
  nativeBinaryHash: null,
  serverBinaryHash: "b".repeat(64),
};

function cpuSamples(values: readonly number[]): Array<{ frame: number; ms: number }> {
  return values.map((ms, index) => ({ frame: index + 1, ms }));
}

function config(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    buildHashes: hashes,
    certificates: {
      certPath: "/tmp/networking-cert.pem",
      keyPath: "/tmp/networking-key.pem",
    },
    endpoint: "https://localhost:4433/game",
    laneId: "browser-local",
    partner: {
      args: ["--scenario", "partner.playtest.json"],
      assetDir: "/tmp/networking-partner",
      origin: "https://localhost:5174",
      playerId: "bravo",
    },
    profile: "local",
    server: {
      args: ["--listen", "127.0.0.1:4433"],
      command: "tn-network-server",
    },
    subject: {
      args: ["--scenario", "subject.playtest.json"],
      assetDir: "/tmp/networking-subject",
      origin: "https://localhost:5173",
      playerId: "alpha",
    },
    ...overrides,
  };
}

describe("networking proof contract", () => {
  it("does not combine a browser recipe with the mutually exclusive marker flag", () => {
    expect(addBrowserProcessMarker(["--browser-recipe", "webgpu"], "subject-marker")).toEqual([
      "--browser-recipe",
      "webgpu",
    ]);
    expect(
      addBrowserProcessMarker(["--browser-arg", "--enable-unsafe-webgpu"], "subject-marker"),
    ).toEqual([
      "--browser-arg",
      "--enable-unsafe-webgpu",
      "--browser-arg",
      "--user-agent=subject-marker",
    ]);
  });

  it("parses frame-keyed native transport samples", () => {
    const log =
      'TN_HOST_GAP:{"frames":2,"samples":[{"frame":11,"webtransportMs":0.25},{"frame":12,"webtransportMs":0.5}]}';
    expect(parseNetworkingCpuSamples(log, "subject")).toEqual([
      { frame: 11, webtransportMs: 0.25 },
      { frame: 12, webtransportMs: 0.5 },
    ]);
  });

  it("reads native transport samples from the decoded host console, not the escaped report", () => {
    const raw =
      'TN_HOST_GAP:{"frames":2,"samples":[{"frame":11,"webtransportMs":0.25},{"frame":12,"webtransportMs":0.5}]}';
    // The desktop playtest CLI prints its report on stdout, and the report quotes console lines.
    const stdout = JSON.stringify({ console: [{ text: raw }] }, null, 2);
    const output = nativeHostOutput({ stderr: "", stdout }, raw);
    expect(parseNetworkingCpuSamples(output, "subject")).toHaveLength(2);
    expect(
      parseNetworkingCpuSamples(nativeHostOutput({ stderr: "", stdout: raw }, ""), "s"),
    ).toHaveLength(2);
  });

  it("rejects missing or duplicated frame samples", () => {
    expect(() =>
      parseNetworkingCpuSamples(
        'TN_HOST_GAP:{"frames":2,"samples":[{"frame":11,"webtransportMs":0.25}]}',
        "subject",
      ),
    ).toThrow(/sample count/u);
    expect(() =>
      parseNetworkingCpuSamples(
        'TN_HOST_GAP:{"frames":2,"samples":[{"frame":11,"webtransportMs":0.25},{"frame":11,"webtransportMs":0.5}]}',
        "subject",
      ),
    ).toThrow(/duplicate frame/u);
  });

  it("rejects a missing server", () => {
    const value = config();
    value.server = undefined;
    expect(() => validateNetworkingProofConfig(value)).toThrow(/server/u);
  });

  it("rejects a missing partner client", () => {
    const value = config();
    value.partner = undefined;
    expect(() => validateNetworkingProofConfig(value)).toThrow(/partner/u);
  });

  it("rejects mismatched or duplicate client identities", () => {
    expect(() =>
      validateNetworkingProofConfig(
        config({
          partner: {
            args: ["--scenario", "partner.playtest.json"],
            assetDir: "/tmp/networking-partner",
            playerId: "alpha",
          },
        }),
      ),
    ).toThrow(/distinct/u);
  });

  it("rejects a run that evaluated zero assertions", () => {
    expect(() =>
      countEvaluatedAssertions([{ assertionResults: [] }, { assertionResults: [] }]),
    ).toThrow(/zero assertions/u);
  });

  it("accepts an expected transport and rejects an unknown one", () => {
    const value = config({
      subject: {
        args: ["--scenario", "subject.playtest.json"],
        assetDir: "/tmp/networking-subject",
        expectedTransport: "websocket",
        origin: "https://localhost:5173",
        playerId: "alpha",
      },
    });
    expect(validateNetworkingProofConfig(value).subject.expectedTransport).toBe("websocket");
    value.subject = {
      ...(value.subject as Record<string, unknown>),
      expectedTransport: "quic",
    };
    expect(() => validateNetworkingProofConfig(value)).toThrow(/expectedTransport/u);
  });

  it("accepts a forced client transport and rejects an unknown one", () => {
    const value = config({
      subject: {
        args: ["--scenario", "subject.playtest.json"],
        assetDir: "/tmp/networking-subject",
        expectedTransport: "websocket",
        playerId: "alpha",
        transport: "websocket",
      },
    });
    expect(validateNetworkingProofConfig(value).subject.transport).toBe("websocket");
    value.subject = { ...(value.subject as Record<string, unknown>), transport: "quic" };
    expect(() => validateNetworkingProofConfig(value)).toThrow(/transport must be auto/u);
  });

  it("parses real clock, age, action, drop, and frame-keyed JS CPU samples", () => {
    const log =
      'TN_NETWORK_METRICS:{"schemaVersion":4,"appliedStateAgeMs":[10,20,30],"actionAckLatencyMs":[4,8,12],"collectionDurationMs":60000,"clockProbes":[{"rttMs":4,"offsetMs":2,"uncertaintyMs":2}],"droppedDatagrams":3,"jsNetworkingCpuFrames":[11,null,12],"jsNetworkingCpuMs":[0.1,0.2,0.3],"unmatchedActionAckCount":0,"warmupMs":10000}';
    expect(parseNetworkingMetrics(log, "subject")).toEqual({
      schemaVersion: 4,
      appliedStateAgeMs: [10, 20, 30],
      actionAckLatencyMs: [4, 8, 12],
      collectionDurationMs: 60000,
      droppedDatagrams: 3,
      jsNetworkingCpuSamples: [
        { frame: 11, ms: 0.1 },
        { frame: null, ms: 0.2 },
        { frame: 12, ms: 0.3 },
      ],
      clockProbes: [{ rttMs: 4, offsetMs: 2, uncertaintyMs: 2 }],
      unmatchedActionAckCount: 0,
      warmupMs: 10000,
    });
  });

  it("rejects metrics with a missing, negative or non-integer drop count", () => {
    const base =
      '{"schemaVersion":4,"appliedStateAgeMs":[10],"actionAckLatencyMs":[4],"collectionDurationMs":60000,"clockProbes":[{"rttMs":4,"offsetMs":2,"uncertaintyMs":2}],"droppedDatagrams":0,"jsNetworkingCpuFrames":[1],"jsNetworkingCpuMs":[0.1],"unmatchedActionAckCount":0,"warmupMs":10000}';
    const withoutDrops = base.replace('"droppedDatagrams":0,', "");
    expect(() => parseNetworkingMetrics(`TN_NETWORK_METRICS:${withoutDrops}`)).toThrow(
      /unexpected keys/u,
    );
    const negative = base.replace('"droppedDatagrams":0', '"droppedDatagrams":-1');
    expect(() => parseNetworkingMetrics(`TN_NETWORK_METRICS:${negative}`)).toThrow(/dropped/u);
    const fractional = base.replace('"droppedDatagrams":0', '"droppedDatagrams":0.5');
    expect(() => parseNetworkingMetrics(`TN_NETWORK_METRICS:${fractional}`)).toThrow(/dropped/u);
  });

  it("rejects JS CPU samples without a valid host frame identity", () => {
    const base =
      'TN_NETWORK_METRICS:{"schemaVersion":4,"appliedStateAgeMs":[10],"actionAckLatencyMs":[4],"collectionDurationMs":60000,"clockProbes":[{"rttMs":4,"offsetMs":2,"uncertaintyMs":2}],"droppedDatagrams":0,"jsNetworkingCpuFrames":FRAMES,"jsNetworkingCpuMs":MS,"unmatchedActionAckCount":0,"warmupMs":10000}';
    for (const [frames, ms] of [
      [[0], [0.1]],
      [[-1], [0.1]],
      [[1.5], [0.1]],
      [["1"], [0.1]],
      [[1], [-0.1]],
      [[1, 2], [0.1]],
      [[1], [0.1, 0.2]],
      ["1", [0.1]],
    ])
      expect(() =>
        parseNetworkingMetrics(
          base.replace("FRAMES", JSON.stringify(frames)).replace("MS", JSON.stringify(ms)),
        ),
      ).toThrow(/jsNetworkingCpu(?:Frames|Ms)/u);
  });

  it("summarizes samples with nearest-rank percentiles and rejects missing clocks", () => {
    const summary = summarizeNetworkingMetrics(
      {
        schemaVersion: 4,
        appliedStateAgeMs: Array.from({ length: 100 }, () => 10),
        actionAckLatencyMs: Array.from({ length: 100 }, () => 4),
        collectionDurationMs: 60000,
        droppedDatagrams: 0,
        jsNetworkingCpuSamples: cpuSamples(Array.from({ length: 100 }, () => 0.1)),
        clockProbes: [{ rttMs: 4, offsetMs: 2, uncertaintyMs: 2 }],
        unmatchedActionAckCount: 0,
        warmupMs: 10000,
      },
      "clean-lan",
    );
    expect(summary.appliedStateAgeMs.p95Ms).toBe(10);
    expect(summary.actionAckLatencyMs.p99Ms).toBe(4);
    expect(summary.droppedDatagrams).toBe(0);
    expect(summary.jsNetworkingCpuMs.p95Ms).toBe(0.1);
    expect(summary.clock.maxUncertaintyMs).toBe(2);
    expect(() =>
      summarizeNetworkingMetrics(
        {
          schemaVersion: 4,
          appliedStateAgeMs: [],
          actionAckLatencyMs: [1],
          jsNetworkingCpuSamples: cpuSamples([0.1]),
          droppedDatagrams: 0,
          clockProbes: [],
          collectionDurationMs: 60000,
          unmatchedActionAckCount: 0,
          warmupMs: 10000,
        },
        "clean-lan",
      ),
    ).toThrow(/missing applied-state or clock samples/u);
  });

  it("rejects injected 500ms snapshot age and 5ms polling CPU", () => {
    const base = {
      schemaVersion: 4,
      appliedStateAgeMs: Array.from({ length: 100 }, () => 500),
      actionAckLatencyMs: Array.from({ length: 100 }, () => 10),
      collectionDurationMs: 60000,
      droppedDatagrams: 0,
      jsNetworkingCpuSamples: cpuSamples([0.5]),
      clockProbes: [{ rttMs: 4, offsetMs: 2, uncertaintyMs: 2 }],
      unmatchedActionAckCount: 0,
      warmupMs: 10000,
    };
    expect(() => summarizeNetworkingMetrics(base, "clean-lan")).toThrow(/age p95/u);
    expect(() =>
      summarizeNetworkingMetrics(
        {
          ...base,
          appliedStateAgeMs: Array.from({ length: 100 }, () => 10),
          jsNetworkingCpuSamples: cpuSamples([5]),
        },
        "clean-lan",
      ),
    ).toThrow(/CPU p95/u);
    expect(() =>
      summarizeNetworkingMetrics(
        { ...base, appliedStateAgeMs: Array.from({ length: 100 }, () => 400) },
        "impaired",
      ),
    ).toThrow(/age p95/u);
  });

  it("rejects incomplete workload windows and unmatched acknowledgements", () => {
    const base = {
      schemaVersion: 4,
      appliedStateAgeMs: Array.from({ length: 100 }, () => 10),
      actionAckLatencyMs: Array.from({ length: 100 }, () => 10),
      collectionDurationMs: 60000,
      droppedDatagrams: 0,
      jsNetworkingCpuSamples: cpuSamples(Array.from({ length: 100 }, () => 0.1)),
      clockProbes: [{ rttMs: 4, offsetMs: 2, uncertaintyMs: 2 }],
      unmatchedActionAckCount: 0,
      warmupMs: 10000,
    };
    expect(() =>
      summarizeNetworkingMetrics({ ...base, actionAckLatencyMs: [10] }, "local"),
    ).toThrow(/at least 100 action/u);
    expect(() => summarizeNetworkingMetrics({ ...base, warmupMs: 9999 }, "clean-lan")).toThrow(
      /warmup/u,
    );
    expect(() =>
      summarizeNetworkingMetrics({ ...base, collectionDurationMs: 59999 }, "clean-lan"),
    ).toThrow(/collection/u);
    expect(() =>
      summarizeNetworkingMetrics({ ...base, unmatchedActionAckCount: 1 }, "clean-lan"),
    ).toThrow(/unmatched/u);
  });

  it("joins JS and native CPU samples by host frame id, never padding with a native maximum", () => {
    const combined = summarizeCombinedNetworkingCpu(
      [
        { frame: 11, ms: 0.2 },
        { frame: 12, ms: 0.8 },
      ],
      [
        { frame: 10, webtransportMs: 100 },
        { frame: 11, webtransportMs: 0.2 },
        { frame: 12, webtransportMs: 0.8 },
        { frame: 13, webtransportMs: 0.1 },
      ],
      "subject",
    );
    expect(combined.p95Ms).toBe(1.6);
    expect(combined.sampleCount).toBe(2);
    expect(combined.unmatchedNativeSamples).toBe(2);
    expect(combined.unmatchedJsTailSamples).toBe(0);
  });

  it("sums every JS update in one host frame and adds that frame's native cost once", () => {
    const combined = summarizeCombinedNetworkingCpu(
      [
        { frame: 7, ms: 0.2 },
        { frame: 7, ms: 0.3 },
        { frame: 8, ms: 0.4 },
      ],
      [
        { frame: 7, webtransportMs: 0.5 },
        { frame: 8, webtransportMs: 0.1 },
      ],
      "subject",
    );
    expect(combined.maxMs).toBe(1);
    expect(combined.sampleCount).toBe(2);
  });

  it("fails closed on a measured JS frame without a native sample or host frame identity", () => {
    expect(() =>
      summarizeCombinedNetworkingCpu(
        [
          { frame: 11, ms: 0.1 },
          { frame: 12, ms: 0.1 },
        ],
        [
          { frame: 11, webtransportMs: 0.1 },
          { frame: 13, webtransportMs: 0.1 },
        ],
        "subject",
      ),
    ).toThrow(/no native host sample/u);
    expect(() =>
      summarizeCombinedNetworkingCpu(
        [{ frame: null, ms: 0.1 }],
        [{ frame: 1, webtransportMs: 0.1 }],
        "subject",
      ),
    ).toThrow(/no host frame identity/u);
  });

  it("reports an unmatched JS tail beyond the last emitted host sample and refuses more than one window", () => {
    const combined = summarizeCombinedNetworkingCpu(
      [
        { frame: 1, ms: 0.1 },
        { frame: 2, ms: 0.2 },
        { frame: 3, ms: 5 },
      ],
      [
        { frame: 1, webtransportMs: 0.1 },
        { frame: 2, webtransportMs: 0.1 },
      ],
      "subject",
    );
    expect(combined.p95Ms).toBeCloseTo(0.3, 10);
    expect(combined.unmatchedJsTailSamples).toBe(1);
    const tail = Array.from({ length: 300 }, (_, index) => ({ frame: index + 2, ms: 0.1 }));
    expect(() =>
      summarizeCombinedNetworkingCpu(
        [{ frame: 1, ms: 0.1 }, ...tail],
        [{ frame: 1, webtransportMs: 0.1 }],
        "subject",
      ),
    ).toThrow(/unmatched JS tail/u);
  });
});
