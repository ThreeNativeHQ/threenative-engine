import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { makeTempDirSync } from "../../test-support/temp-dir.js";

const {
  abba,
  validateBlock,
  recordBudgetWindows,
  compareBlocks,
  closeStrayPages,
  fileName,
  parseArm,
  poolRuns,
  identifyBuild,
  holdoutOf,
  holdoutReport,
  presentedFromStarts,
  saveRun,
  waitGpuIdle,
  waitQuiet,
} = await import(new URL("../stress-fair.mjs", import.meta.url).href);

/** A clock and a /proc/loadavg stub: one reading per `pollMs` step. */
const clock = (loads: number[]) => {
  let at = 0;
  let index = 0;
  return {
    now: () => at,
    readLoad: () => loads[Math.min(index++, loads.length - 1)],
    wait: async (ms: number) => {
      at += ms;
    },
  };
};

describe("stress-fair (PRD-770)", () => {
  it("fingerprints the renderer even when the physics Wasm arrives last", () => {
    const renderer = ["tn-native-engine-web-threads.wasm", Buffer.from("before")];
    const physics = ["threenative_native_physics.wasm", Buffer.from("physics")];
    const scripts = [["game.js", Buffer.from("game")]];
    const before = identifyBuild([renderer, physics], scripts, "base");
    const after = identifyBuild([[renderer[0], Buffer.from("after")], physics], scripts, "base");
    expect(after.sha256).not.toBe(before.sha256);
    expect(identifyBuild([physics, renderer], scripts, "base")).toEqual(before);
    expect(identifyBuild([], scripts, "base").kind).toBe("js");
    // Each pthread fetches the threads worker script again; the pool size varies per page.
    const worker = ["tn-native-engine-web-threads.js", Buffer.from("worker")];
    expect(
      identifyBuild([renderer, physics], [...scripts, worker, worker, worker], "base"),
    ).toEqual(identifyBuild([renderer, physics], [...scripts, worker], "base"));
  });

  it("orders the arms ABBA", () => {
    expect(abba(["a", "b"])).toEqual(["a", "b", "b", "a"]);
    expect(abba(["a", "b", "c"])).toEqual(["a", "b", "c", "c", "b", "a"]);
  });

  it("reads engine=url and takes the URL flags as the variant", () => {
    expect(parseArm("threenative-wasm=http://x:5740/main.html?stress&plainShadow")).toMatchObject({
      engine: "threenative-wasm",
      variant: "plainShadow",
    });
    expect(parseArm("three-vanilla=http://x:5736/main.html?stress").variant).toBe("stress");
    expect(() => parseArm("bevy=http://x/")).toThrow(/engine/u);
    expect(() => parseArm("http://x/")).toThrow(/engine/u);
  });

  it("starts only after the load stays under 12 for 60 s", async () => {
    // 5 s polls: loud, then quiet readings for 60+ s
    const stub = clock([19, 15, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    const load = await waitQuiet({ ...stub, pollMs: 5000 });
    expect(load).toBe(3);
    expect(stub.now()).toBe(10_000 + 60_000 + 0);
  });

  it("restarts the quiet hold for an external benchmark even at low load", async () => {
    const stub = clock([2]);
    const load = await waitQuiet({
      ...stub,
      holdMs: 10000,
      check: () => {
        if (stub.now() === 5000) throw new Error("oha running");
      },
    });
    expect(load).toBe(2);
    expect(stub.now()).toBe(20000);
  });

  it("restarts the 60 s hold when the load spikes, and times out inside the lock", async () => {
    const spike = clock([3, 3, 3, 3, 3, 3, 13, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    await waitQuiet({ ...spike, pollMs: 5000 });
    expect(spike.now()).toBeGreaterThanOrEqual(30_000 + 5000 + 60_000);
    const busy = clock([19]);
    await expect(waitQuiet({ ...busy, pollMs: 5000, timeoutMs: 20 * 60_000 })).rejects.toThrow(
      /lock released/u,
    );
  });

  it("pools the valid runs and drops a run whose load rose above 18", () => {
    const run = (fps: number, load: number[], sha = "aaaaaaaaaaaa") => ({
      url: "u",
      load,
      build: { kind: "wasm", sha256: sha, commit: "c" },
      report: { metrics: { fps, gpuP95Ms: null }, counts: {} },
    });
    const pooled = poolRuns([run(40, [3, 4]), run(50, [3, 18.5]), run(60, [2, 3])]);
    expect(pooled).toMatchObject({ runs: 2, voidRuns: 1 });
    expect(pooled.report.metrics).toEqual({ fps: 50, gpuP95Ms: null });
    expect(poolRuns([run(40, [19])])).toBeUndefined();
    expect(() => poolRuns([run(40, [3]), run(50, [3], "bbbbbbbbbbbb")])).toThrow(
      /different builds/u,
    );
  });

  it("counts the actual adaptive tiers across valid runs regardless of run order", () => {
    const run = (preset: string, windows: number, presetWindows?: Record<string, number>) => ({
      load: [3],
      build: { sha256: "a", commit: "c" },
      report: { preset, windows, seconds: windows * 5, presetWindows, metrics: { fps: 40 } },
    });
    const high = run("real-adaptive-high", 4);
    const mixed = run("real-adaptive-mixed", 10, {
      "real-adaptive-high": 7,
      "real-adaptive-medium": 3,
    });
    for (const pair of [
      [high, mixed],
      [mixed, high],
    ]) {
      expect(poolRuns([...pair, { ...high, load: [19] }]).report).toMatchObject({
        preset: "real-adaptive-mixed",
        windows: 14,
        seconds: 70,
        presetWindows: { "real-adaptive-high": 11, "real-adaptive-medium": 3 },
      });
    }
    expect(() => poolRuns([high, run("real-adaptive-mixed", 3)])).toThrow(/invalid adaptive/u);
    expect(() => poolRuns([run("real-adaptive-mixed", 3, { "real-adaptive-high": 2 })])).toThrow(
      /inconsistent adaptive/u,
    );
    expect(poolRuns([high, high]).report.preset).toBe("real-adaptive-high");
  });

  // PRD-828 AC-1 measures the JS frame stages, and a window measures an arm twice: the pooled report has
  // to carry one number per stage, or the bar is decided by which run happened to be first.
  it("pools the frame stages across the valid runs", () => {
    const run = (update: number, stages: Record<string, number> | undefined) => ({
      url: "u",
      load: [3],
      build: { kind: "wasm", sha256: "aaaaaaaaaaaa", commit: "c" },
      report: { metrics: { fps: 60 }, counts: {}, stages },
    });
    const all = { jsBefore: 2.06, update: 2.34, engineJs: 0.78, residual: 0.39 };
    const pooled = poolRuns([run(2.34, all), run(2.46, { ...all, update: 2.46 })]);
    expect(pooled?.report.stages).toEqual({
      jsBefore: 2.06,
      update: 2.4,
      engineJs: 0.78,
      residual: 0.39,
    });
    // A stage only one run measured is that run's value, never null and never zero.
    const partial = poolRuns([run(2, { update: 2 }), run(4, { update: 4, residual: 0.5 })]);
    expect(partial?.report.stages).toEqual({ update: 3, residual: 0.5 });
    // An arm whose report carries no stages keeps none: absent, never zero.
    expect(poolRuns([run(2, undefined), run(3, undefined)])?.report.stages).toBeUndefined();
  });
  it("starts a run only after the GPU stays under 10% for 5 s, and refuses after the timeout", async () => {
    let at = 0;
    const clockOf = {
      now: () => at,
      wait: async (ms: number) => {
        at += ms;
      },
    };
    // A stray page keeps the GPU at 30%, then it closes: 3 s under the limit is not enough, 5 s is.
    const readings = [30, 30, 3, 3, 3, 12, 3, 3, 3, 3, 3, 3];
    let index = 0;
    await waitGpuIdle({ ...clockOf, read: () => readings[Math.min(index++, readings.length - 1)] });
    expect(at).toBe(11_000); // the 12% spike restarts the 5 s hold at t=6 s
    at = 0;
    await expect(waitGpuIdle({ ...clockOf, read: () => 30, timeoutMs: 60_000 })).rejects.toThrow(
      /GPU stayed at or above 10%.*run refused/u,
    );
    await expect(() =>
      waitGpuIdle({
        ...clockOf,
        read: () => {
          throw new Error("cannot read GPU utilization");
        },
      }),
    ).rejects.toThrow(/cannot read/u);
  });

  it("closes every page that is not about:blank before a run", async () => {
    const pages = [
      { id: "a", url: "about:blank" },
      { id: "b", url: "http://127.0.0.1:5738/main.html?stress" },
    ];
    const closed: string[] = [];
    const urls = await closeStrayPages({
      pages: async () => pages,
      close: async (page: { id: string }) => void closed.push(page.id),
    });
    expect(urls).toEqual(["http://127.0.0.1:5738/main.html?stress"]);
    expect(closed).toEqual(["b"]);
  });
  it("tells two arms of one engine apart by the value of a URL flag", () => {
    const develop = parseArm("threenative-wasm=http://127.0.0.1:5740/main.html?stress&arm=develop");
    const fb1 = parseArm("threenative-wasm=http://127.0.0.1:5742/main.html?stress&arm=fb1");
    expect(develop.variant).toBe("arm=develop");
    expect(fb1.variant).toBe("arm=fb1");
    expect(parseArm("threenative-wasm=http://x:1/main.html?stress&arm=a&plainShadow").variant).toBe(
      "arm=a&plainShadow",
    );
    // Same engine and same flag keys, other port: still another file.
    expect(fileName("t", "vsync", `${develop.engine} ${develop.url}`)).not.toBe(
      fileName("t", "vsync", `${fb1.engine} ${fb1.url}`),
    );
  });

  it("writes every run to the out dir before pooling can refuse the window", () => {
    const outDir = makeTempDirSync("tn-fair-spec-");
    const run = (sha: string, index: number) => ({
      engine: "threenative-wasm",
      url: "http://127.0.0.1:5740/main.html?stress",
      load: [3],
      build: { kind: "wasm", sha256: sha, commit: "c" },
      report: { metrics: { fps: 60 }, counts: {} },
      index,
    });
    const firstRun = run("aaaaaaaaaaaa", 0);
    const runs = [firstRun, run("bbbbbbbbbbbb", 1)];
    const options = { outDir, tag: "t" };
    for (const entry of runs) saveRun(options, "vsync", entry);
    // The pool refuses (two builds under one URL) after the evidence is on disk.
    expect(() => poolRuns(runs)).toThrow(/different builds/u);
    for (const index of [0, 1])
      expect(
        existsSync(
          join(outDir, fileName("t", "vsync", `${firstRun.engine} ${firstRun.url}`, index)),
        ),
      ).toBe(true);
  });

  it("writes 4 files for 4 runs of 2 arms: an arm's second run does not overwrite its first", () => {
    const outDir = makeTempDirSync("tn-fair-spec-");
    const arms = ["5740", "5742"].map((port) =>
      parseArm(`threenative-wasm=http://127.0.0.1:${port}/main.html?stress&arm=${port}`),
    );
    const order = abba(arms);
    const options = { outDir, tag: "t" };
    for (const arm of order)
      saveRun(options, "uncapped", {
        engine: arm.engine,
        url: arm.url,
        load: [3],
        build: { kind: "wasm", sha256: "aaaaaaaaaaaa", commit: "c" },
        report: { metrics: { fps: 60 }, counts: {} },
      });
    expect(readdirSync(outDir)).toHaveLength(4);
  });

  describe("holdoutReport", () => {
    const window = (frameP50: number) => ({
      fps: 60,
      frames: 300,
      hitches: 0,
      presented: { mean: 16.7, p50: 16.7, p95: 17 },
      frame: { p50: frameP50, p95: frameP50 + 2, p99: frameP50 + 4 },
      substeps: { p50: 1, mean: 1.25 },
      phases: { render: { p50: 3 }, update: { p50: 1 } },
      passes: { main: { draws: { p50: 40 }, triangles: { p50: 500_000 } } },
    });

    it("pools a real game's frame-budget windows after warm-up, so a kit can prove a keep", () => {
      // Three warm-up windows (shader compiles) would read 90 ms; the steady ones read 5, 6 and 7.
      const windows = [90, 90, 90, 5, 7, 6].map(window);
      const report = holdoutReport(windows, { name: "shooter", viewport: "1280x720" });
      expect(report).toMatchObject({ preset: "holdout:shooter", windows: 3 });
      expect(report.metrics).toMatchObject({ fps: 60, renderSkipPct: 0 });
      // A GPU-bound host: the engine declined half the loop frames, so the player saw 30 a second, not 60.
      const declined = holdoutReport(
        windows.map((entry) => ({ ...entry, renderSkips: 150 })),
        { name: "shooter", viewport: "1280x720" },
      );
      expect(declined.metrics).toMatchObject({ fps: 30, renderSkipPct: 50 });
      expect(report.metrics).toMatchObject({
        frameP50Ms: 6,
        frameP95Ms: 8,
        frameWorstP95Ms: 9,
        substepsMean: 1.25,
        substepsP50: 1,
        mainDraws: 40,
        mainTrianglesM: 0.5,
        gpuP95Ms: null,
      });
    });

    it("refuses a game that measured nothing: a holdout with no windows is no holdout", () => {
      expect(() =>
        holdoutReport([90, 90, 90, 5].map(window), { name: "shooter", viewport: "1280x720" }),
      ).toThrow(/need 3 or more/u);
      expect(holdoutOf("holdout=shooter&arm=base")).toBe("shooter");
      expect(holdoutOf("play&arm=base")).toBeUndefined();
    });
  });

  describe("presentedFromStarts", () => {
    const seriesOf = (gaps: number[]) => {
      const starts = [0];
      for (const gap of gaps) starts.push((starts.at(-1) ?? 0) + gap);
      return starts;
    };

    it("reads the real frame interval, with the p95 tail from the frame starts", () => {
      const gaps = Array.from({ length: 100 }, (_, index) => (index % 10 === 0 ? 20 : 15));
      expect(presentedFromStarts(seriesOf(gaps), 60)).toEqual({
        presentedP50Ms: 15,
        presentedP95Ms: 20,
        presentedP99Ms: 20,
      });
      // One 80 ms stutter in 200 frames is invisible to p95 and is the p99.
      const stutter = Array.from({ length: 200 }, (_, index) => (index % 67 === 0 ? 80 : 10));
      expect(presentedFromStarts(seriesOf(stutter), 60)).toMatchObject({
        presentedP95Ms: 10,
        presentedP99Ms: 80,
      });
    });

    it("counts only the report's own last seconds, so load and warm-up frames stay out", () => {
      const starts = seriesOf([...Array(10).fill(500), ...Array(100).fill(10)]);
      expect(presentedFromStarts(starts, 1).presentedP95Ms).toBe(10);
    });

    it("fails closed when the window holds no intervals", () => {
      expect(() => presentedFromStarts([5], 60)).toThrow(/frame intervals/u);
    });
  });
});

describe("StressLab Extended matched blocks", () => {
  const arms = [4173, 4174].map((port) =>
    parseArm(
      `threenative-wasm=http://127.0.0.1:${port}/main.html?stress&systems&extended&uncapped`,
    ),
  );
  const runs = () =>
    abba(arms).map((arm: (typeof arms)[number]) => ({
      ...arm,
      pass: "uncapped",
      dpr: 1,
      adapterInfo: "nvidia / turing",
      load: [3, 4],
      build: {
        kind: "wasm",
        sha256: "cf9757043d71",
        wasmSha256: "aaaa1111bbbb",
        jsSha256: "cccc3333dddd",
        commit: "2916fd93bc",
      },
      host: Array.from({ length: 2 }, () => ({
        cpuC: 70,
        cpuCores: 0.2,
        gpuPercent: 1,
        gpuThrottled: false,
        thermalEvents: 2,
        competitors: [],
      })),
      surfaces: Array.from({ length: 12 }, () => ({
        resolutionScale: 1,
        scaleSource: "pinned",
        drawingBufferWidth: 1280,
        drawingBufferHeight: 720,
        targetFps: 60,
        targetSource: "display",
      })),
      report: { ...baseline, windows: 10, seconds: 50 },
    }));
  const baseline = JSON.parse(readFileSync("docs/stress-loop/ledger.json", "utf8")).iterations.find(
    (row: { id: number }) => row.id === 415,
  );
  it("accepts a complete A/A and requires different A/B payloads", () => {
    const block = runs();
    expect(() => validateBlock(arms, block, "aa", baseline)).not.toThrow();
    expect(() => validateBlock(arms, block, "ab", baseline)).toThrow(/fingerprint/u);
    for (const run of block.slice(1, 3)) run.build.sha256 = "abcdef012345";
    expect(() => validateBlock(arms, block, "ab", baseline)).not.toThrow();
    expect(() => validateBlock(arms, block, "aa", baseline)).toThrow(/fingerprint/u);
  });
  it("rejects the whole block for one noisy or missing middle run before pooling", () => {
    const block = runs();
    block[1].load = [3, 19, 2];
    expect(() => validateBlock(arms, block, "aa", baseline)).toThrow(/load/u);
    block.splice(1, 1);
    expect(() => validateBlock(arms, block, "aa", baseline)).toThrow(/incomplete/u);
  });
  it("uses both orders, the largest A/A deviation and every candidate budget", () => {
    const aa = runs();
    const baab = () => {
      const [a, b, c, d] = runs();
      return [b, a, d, c];
    };
    const blocks = [aa, baab(), runs(), baab()];
    let tick = 0;
    for (const [i, block] of blocks.entries()) {
      for (const run of block) {
        run.at = new Date(++tick * 80000).toISOString();
        run.report.metrics = { ...baseline.metrics, fps: 50 };
        if (i >= 2 && run.url === arms[1].url) {
          run.build.sha256 = "aaaabbbbcccc";
          run.report.metrics.fps = 65;
        }
      }
    }
    aa[1].report.metrics.fps = 52;
    const result = () => compareBlocks(arms, blocks, baseline).fps;
    expect(result().noisePct).toBeCloseTo(8);
    expect(result().medianGainPct).toBeCloseTo(30);
    expect(result().withinBudget).toBe(true);
    blocks[3][0].report.metrics.fps = 59;
    expect(result().withinBudget).toBe(false);
    blocks[3][0].report.metrics.fps = 30;
    expect(result().bothOrdersImprove).toBe(false);
    expect(() => compareBlocks(arms, [aa, aa], baseline)).toThrow();
    expect(() => compareBlocks(arms, blocks.slice(0, 3), baseline)).toThrow();
  });
  it("isolates memory comparisons and refuses a partial series", () => {
    const aa = runs();
    const [a, b, c, d] = runs();
    const blocks = [aa, [b, a, d, c]];
    const peak = { jsHeapBytes: 100, wasmHeapBytes: 256, bufferBytes: 16, textureSamples: 256 };
    const memory = { peak, samples: Array.from({ length: 50 }, () => peak) };
    const compare = () => compareBlocks(arms, blocks, baseline);
    for (const [index, run] of blocks.flat().entries())
      Object.assign(run, { at: new Date(1000 * index).toISOString(), memory });
    expect(compare().jsHeapBytes.noisePct).toBe(3);
    expect(compare().fps).toBeUndefined();
    Object.assign(a, { memory: undefined });
    expect(compare).toThrow(/memory/u);
    Object.assign(a, { memory: { peak, samples: [] } });
    expect(compare).toThrow(/short memory/u);
  });
  it("collects production console.log windows as well as debug markers", () => {
    const page = { console: { debug: () => {}, log: () => {} } };
    const windows = runInNewContext(
      `(${recordBudgetWindows.toString()})(); console.log('TN_FRAME_BUDGET:{"targetFps":0}');console.debug('TN_FRAME_BUDGET:{"targetFps":1}');globalThis.__TN_BUDGET__`,
      page,
    );
    expect(windows).toHaveLength(2);
  });
  it("rejects scaling in a middle window", () => {
    const block = runs();
    block[1].surfaces[7].resolutionScale = 0.75;
    expect(() => validateBlock(arms, block, "aa", baseline)).toThrow(/surface/u);
  });
  it("rejects drift and missing observations", () => {
    for (const change of [
      { load: [] },
      { adapterInfo: "intel" },
      { dpr: 2 },
      { pass: "vsync" },
      { build: {} },
    ]) {
      const block = runs();
      Object.assign(block[2], change);
      expect(() => validateBlock(arms, block, "aa", baseline)).toThrow();
    }
    for (const change of [
      { layers: [] },
      { counts: {} },
      { windows: 9 },
      { seconds: 41 },
      { preset: "adaptive" },
      { metrics: {} },
    ]) {
      const block = runs();
      Object.assign(block[1].report, change);
      expect(() => validateBlock(arms, block, "aa", baseline)).toThrow();
    }
  });
});

describe("Intel GPU quiet window", () => {
  it("measures busy time outside RC6 and rejects a reset counter", async () => {
    const { intelBusy } = await import(new URL("../stress-fair.mjs", import.meta.url).href);
    expect(intelBusy(1000, 1900, 1000)).toBe(10);
    expect(() => intelBusy(1000, 0, 1000)).toThrow();
    expect(() => intelBusy(1000, Number.NaN, 1000)).toThrow();
  });
});

describe("Extended host samples", () => {
  it("rejects competition and throttling even under the load ceiling", async () => {
    const { checkHostSamples } = await import(new URL("../stress-host.mjs", import.meta.url).href);
    const sample = {
      cpuCores: 0.5,
      gpuPercent: 1,
      cpuC: 70,
      thermalEvents: 10,
      gpuThrottled: false,
      competitors: [],
    };
    expect(() => checkHostSamples([sample, sample])).not.toThrow();
    for (const change of [
      { cpuCores: Number.NaN },
      { gpuPercent: 15 },
      { thermalEvents: 11 },
      { gpuThrottled: true },
      { competitors: ["oha"] },
      { cpuC: 100 },
    ]) {
      expect(() => checkHostSamples([sample, { ...sample, ...change }])).toThrow();
    }
    expect(() => checkHostSamples([])).toThrow();
  });
});

it("splits measured sun, lamp, main and remaining GPU passes without filling missing timestamps", async () => {
  const { gpuSegments } = await import(new URL("../stress-fair.mjs", import.meta.url).href);
  const sample = [45, 14, 11, 9, 2, 1, 8];
  expect(gpuSegments([sample, [55, 16, 13, 11, 3, 2, 10], sample])).toEqual({
    sunMs: 14,
    lampMs: 8,
    mainMs: 11,
    otherMs: 12,
    samples: 3,
  });
  expect(() => gpuSegments([sample.slice(0, 6)])).toThrow();
  expect(() => gpuSegments([])).toThrow();
});

it("requires heat conditioning to finish on a fresh, closed page and checks idle again", async () => {
  const { conditionArm } = await import(new URL("../stress-fair.mjs", import.meta.url).href);
  const events: string[] = [];
  const page = {
    goto: async (url: string) => events.push(url),
    setViewportSize: async () => {},
    waitForTimeout: async (ms: number) => events.push(String(ms)),
    evaluate: async () => true,
    close: async () => events.push("close"),
  };
  await conditionArm({ newPage: async () => page }, "game", 45, async () => events.push("idle"));
  expect(events).toEqual(["game", "45000", "close", "idle"]);
  page.evaluate = async () => false;
  await expect(
    conditionArm({ newPage: async () => page }, "game", 45, async () => {}),
  ).rejects.toThrow();
  expect(events.at(-1)).toBe("close");
});

it("releases only the GPU reservation it acquired", async () => {
  const { takeSlot } = await import(new URL("../stress-fair.mjs", import.meta.url).href);
  const slot = join(makeTempDirSync("tn-fair-spec-"), "slot");
  const release = await takeSlot(40, () => {}, slot);
  expect(readFileSync(slot, "utf8").trim()).toMatch(/ 40$/u);
  writeFileSync(slot, "fair successor 20\n");
  release();
  expect(readFileSync(slot, "utf8")).toBe("fair successor 20\n");
});

describe("Extended memory guard", () => {
  it("tracks buffer peaks, multisampled texture storage and explicit destruction once", async () => {
    const { recordMemory } = await import(new URL("../stress-fair.mjs", import.meta.url).href);
    const result = runInNewContext(`
    class GPUBuffer { size=16; destroy(){} }
    class GPUTexture { width=4;height=4;depthOrArrayLayers=2;sampleCount=4;mipLevelCount=1;destroy(){} }
    class GPUDevice { createBuffer(){return new GPUBuffer()} createTexture(){return new GPUTexture()} }
    let sample;
    const performance={memory:{usedJSHeapSize:123}};
    globalThis.__tnWasmMemoryBytes=()=>456;
    const setInterval=fn=>{sample=fn};
    (${recordMemory.toString()})();
    const device=new GPUDevice();
    const a=device.createBuffer(), b=device.createBuffer();
    const t=device.createTexture();
    a.destroy();a.destroy();sample(); t.destroy();sample();
    __TN_MEMORY__;`);
    expect(result.peak).toMatchObject({
      bufferBytes: 32,
      textureSamples: 128,
      jsHeapBytes: 123,
      wasmHeapBytes: 456,
    });
    expect(result.samples[0]).toMatchObject({ bufferBytes: 16, textureSamples: 128 });
    expect(result.samples[1].textureSamples).toBe(0);
  });
});
