// PRD-770: `pnpm stress:loop fair <engine=url>...`, one fair, workload-equal engine window.
//
//   pnpm stress:loop fair threenative-wasm='http://127.0.0.1:5740/main.html?stress' \
//     threenative-wasm='http://127.0.0.1:5740/main.html?stress&plainShadow' three-vanilla='http://127.0.0.1:5736/main.html?stress'
//
// The arms run in ABBA order (the list, then the list reversed) in one clean browser: a fresh profile, 1280x720 at
// DPR 1, no profiler, no tracing. The window holds the measurement lock and the build lock, waits for the GPU slot,
// starts only after the 1-minute load stays under 12 for 60 s, and voids a run whose load rises above 18. A second
// browser repeats the arms uncapped (`--disable-frame-rate-limit --disable-gpu-vsync`), so FPS above 60 shows.
// Each arm's valid runs are pooled (mean) into one ledger row per pass.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  ENGINES,
  LOAD_VOID,
  QUIET_LOAD,
  readLedger,
  recordRun,
  writeLedger,
} from "./stress-loop.mjs";

import { checkHostSamples, hostSampler, intelHost, quietHostCheck, rc6 } from "./stress-host.mjs";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = process.env.TN_STRESS_DIR ?? join(homedir(), ".cache/tmp-tn/stress-loop");
const SLOT = process.env.TN_GPU_SLOT ?? join(homedir(), ".cache/tmp-tn/gpu-measure.owner");
const BRAVE_FLAGS = [
  "--enable-unsafe-webgpu",
  "--disable-gpu-sandbox",
  "--ignore-gpu-blocklist",
  "--enable-features=Vulkan",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-features=Translate,AcceptCHFrame,MediaRouter",
  "--force-device-scale-factor=1",
  // Under a Wayland session headed Chromium and Brave never open the DevTools port; X11 (XWayland) does.
  "--ozone-platform=x11",
];
const UNCAPPED_FLAGS = ["--disable-frame-rate-limit", "--disable-gpu-vsync"];
const PASSES = { vsync: [], uncapped: UNCAPPED_FLAGS };

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const GPU_IDLE_PERCENT = 10;
export const readLoad = () => Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]);

/** The arms, then the arms reversed: A B C C B A. A drift in the host moves both ends of every arm equally. */
export const abba = (arms) => [...arms, ...[...arms].reverse()];

/** `engine=url` to the engine key, the URL, and the URL flags beyond `?stress` as the ledger variant. */
export function parseArm(spec) {
  const split = spec.indexOf("=");
  const engine = spec.slice(0, split);
  const url = spec.slice(split + 1);
  if (split < 1 || !ENGINES.some((item) => item.key === engine))
    throw new Error(
      `arm "${spec}" must be <engine>=<url>, engine one of ${ENGINES.map((item) => item.key).join(", ")}`,
    );
  // A flag with a value keeps it (`arm=develop`): two arms of one engine are told apart by it alone.
  const flags = [...new URL(url).searchParams]
    .filter(([key]) => key !== "stress")
    .map(([key, value]) => (value === "" ? key : `${key}=${value}`));
  return { engine, url, variant: flags.length === 0 ? "stress" : flags.join("&") };
}

/**
 * Resolves once the 1-minute load stayed under `quiet` for `holdMs` in a row; throws after `timeoutMs`.
 * A holder that waits for an idle host inside the lock must time out, or it blocks every lane (PRD-770, State left).
 */
export async function waitQuiet({
  readLoad: read = readLoad,
  wait = sleep,
  now = Date.now,
  quiet = QUIET_LOAD,
  check,
  holdMs = 60_000,
  pollMs = 5000,
  timeoutMs = 20 * 60_000,
  log = () => undefined,
} = {}) {
  const start = now();
  let quietSince;
  for (;;) {
    const load = read();
    if (load < quiet) {
      try {
        check?.();
        quietSince ??= now();
      } catch (error) {
        log(error.message);
        quietSince = undefined;
      }
    } else quietSince = undefined;
    if (quietSince !== undefined && now() - quietSince >= holdMs) return load;
    if (now() - start >= timeoutMs)
      throw new Error(
        `host failed quiet check below ${quiet} (last load ${load}) for ${Math.round(timeoutMs / 60_000)} min; lock released`,
      );
    log(`load ${load}, waiting for ${holdMs / 1000} s under ${quiet}`);
    await wait(pollMs);
  }
}

// A conservative upper bound. The GPU may be awake without submitting work.
export function intelBusy(start, end, elapsed) {
  const idle = end - start;
  if (
    !Number.isFinite(idle) ||
    idle < 0 ||
    !Number.isFinite(elapsed) ||
    elapsed <= 0 ||
    idle > elapsed + 5
  )
    throw new Error("invalid Intel RC6 residency sample");
  return Math.max(0, (100 * (elapsed - idle)) / elapsed);
}

async function sampleIntelBusy() {
  const read = () => Number.parseInt(readFileSync(rc6, "utf8"), 10);
  const start = read();
  const time = performance.now();
  await sleep(1000);
  return intelBusy(start, read(), performance.now() - time);
}

/** The busiest GPU's utilization in percent, from nvidia-smi. Throws when it cannot be read: no reading is no idle GPU. */
export function readGpuUtilization() {
  const run = spawnSync(
    "nvidia-smi",
    ["--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
    { encoding: "utf8" },
  );
  const values = run.stdout?.split("\n").filter(Boolean).map(Number) ?? [];
  if (run.status !== 0 || values.length === 0 || values.some((value) => !Number.isFinite(value)))
    throw new Error(
      `cannot read GPU utilization from nvidia-smi: ${run.stderr || run.error || "no output"}`,
    );
  return Math.max(...values);
}

/** Resolves once the GPU stayed under `limit` percent for `holdMs`; throws after `timeoutMs`. Fail closed before a run. */
export async function waitGpuIdle({
  read = intelHost ? sampleIntelBusy : readGpuUtilization,
  wait = sleep,
  now = Date.now,
  limit = GPU_IDLE_PERCENT,
  holdMs = 5000,
  pollMs = 1000,
  timeoutMs = 10 * 60_000,
  log = () => undefined,
} = {}) {
  const start = now();
  let idleSince;
  for (;;) {
    const busy = await read();
    if (busy < limit) idleSince ??= now();
    else idleSince = undefined;
    if (idleSince !== undefined && now() - idleSince >= holdMs) return busy;
    if (now() - start >= timeoutMs)
      throw new Error(
        `GPU stayed at or above ${limit}% (last ${busy}%) for ${Math.round(timeoutMs / 60_000)} min: another page or job shares it; run refused`,
      );
    log(`GPU ${busy}%, waiting for ${holdMs / 1000} s under ${limit}%`);
    await wait(pollMs);
  }
}

/**
 * Closes every page that is not about:blank and returns their URLs. A stray stress page left in a browser renders on
 * the same GPU and voids every run beside it (2026-10-30 07:30-09:20Z). `pages` lists { id, url }.
 */
export async function closeStrayPages({ pages, close }) {
  const strays = (await pages()).filter((page) => page.url !== "about:blank");
  for (const page of strays) await close(page);
  return strays.map((page) => page.url);
}

/** The page lists of a CDP browser over HTTP, without attaching a DevTools session. */
const cdpPages = (endpoint) => ({
  pages: async () =>
    (await (await fetch(`${endpoint}/json/list`)).json()).filter(
      (target) => target.type === "page",
    ),
  close: (page) => fetch(`${endpoint}/json/close/${page.id}`),
});

/** Before a run: the measurement browser and the shared hunt browser hold no stray page and the GPU is idle. */
async function clearForRun(browser, options, log) {
  const closed = [];
  for (const context of browser.contexts())
    for (const page of context.pages())
      if (page.url() !== "about:blank") {
        closed.push(page.url());
        await page.close();
      }
  if (!options.qualify)
    try {
      closed.push(...(await closeStrayPages(cdpPages(options.huntCdp))));
    } catch {
      // no hunt browser on this machine: nothing there to clear
    }
  if (closed.length > 0) log(`closed stray pages: ${closed.join(", ")}`);
  await waitGpuIdle({ timeoutMs: options.gpuTimeoutMin * 60_000, log });
}

/** Runs `task` while sampling the 1-minute load every `everyMs`. Returns the task's result and every sample. */
export async function withLoadSamples(task, { read = readLoad, everyMs = 10_000 } = {}) {
  const samples = [read()];
  const timer = setInterval(() => samples.push(read()), everyMs);
  try {
    return { value: await task(), load: [...samples, read()] };
  } finally {
    clearInterval(timer);
  }
}

const mean = (values) =>
  values.some((value) => typeof value !== "number")
    ? null
    : Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000;

/** The mean of an object's numeric fields across runs; a field null in any run stays null (never defaulted). */
const meanFields = (objects) =>
  Object.fromEntries(
    Object.keys(objects[0]).map((key) => [key, mean(objects.map((object) => object[key]))]),
  );

// An adaptive run can change tiers within a window or between repetitions.
function poolAdaptiveWindows(report, valid) {
  const adaptive = report.preset?.match(/^(.+-adaptive-)(high|medium|low|mixed)$/u);
  if (!adaptive) return;
  const totals = new Map();
  for (const { report: run } of valid) {
    const counts = run.presetWindows ?? { [run.preset]: run.windows };
    let windows = 0;
    for (const [preset, count] of Object.entries(counts)) {
      if (
        !["high", "medium", "low"].some((tier) => preset === adaptive[1] + tier) ||
        !Number.isInteger(count) ||
        count <= 0
      )
        throw new Error(`invalid adaptive window count for ${preset}`);
      totals.set(preset, (totals.get(preset) ?? 0) + count);
      windows += count;
    }
    if (!windows || windows !== run.windows) throw new Error("inconsistent adaptive windows");
  }
  report.windows = valid.reduce((sum, run) => sum + run.report.windows, 0);
  report.seconds = valid.reduce((sum, run) => sum + run.report.seconds, 0);
  if (totals.size > 1) {
    report.preset = `${adaptive[1]}mixed`;
    report.presetWindows = Object.fromEntries(totals);
  }
}

/**
 * One wrapper from an arm's runs: void runs (load above LOAD_VOID) leave out, the rest are averaged field by field.
 * Every valid run must carry the same build, or the arm changed mid-window. Returns undefined with no valid run.
 */
export function poolRuns(runs) {
  const valid = runs.filter((run) => Math.max(...run.load) <= LOAD_VOID);
  if (valid.length === 0) return undefined;
  const [first] = valid;
  if (
    valid.some(
      (run) => run.build.sha256 !== first.build.sha256 || run.build.commit !== first.build.commit,
    )
  )
    throw new Error(`arm ${first.url} served different builds within one window`);
  const report = { ...first.report, metrics: meanFields(valid.map((run) => run.report.metrics)) };
  poolAdaptiveWindows(report, valid);
  if (first.report.extra !== undefined)
    report.extra = meanFields(valid.map((run) => run.report.extra));
  // A report may carry a record of per-stage numbers (the PRD-771 frame stages, PRD-828 AC-1). Pooling
  // `metrics` alone would leave it reading the first run, so a bar would be decided by run order. A stage
  // one run never measured is the mean of the runs that did; a stage no run measured stays absent.
  const stages = (() => {
    const names = new Set(valid.flatMap((run) => Object.keys(run.report.stages ?? {})));
    if (names.size === 0) return undefined;
    return Object.fromEntries(
      [...names]
        .map((name) => [
          name,
          mean(valid.map((run) => run.report.stages?.[name] ?? null).filter((v) => v !== null)),
        ])
        .filter(([, value]) => typeof value === "number"),
    );
  })();
  if (stages !== undefined) report.stages = stages;
  return {
    ...first,
    runs: valid.length,
    voidRuns: runs.length - valid.length,
    load: valid.flatMap((run) => run.load),
    report,
  };
}

const sha12 = (...bodies) => {
  const hash = createHash("sha256");
  for (const body of bodies) hash.update(body);
  return hash.digest("hex").slice(0, 12);
};

export function identifyBuild(modules, scripts, commit) {
  // Extended loads physics after the renderer. Include both, independent of response order.
  // Each pthread refetches the threads worker script, so hash each URL once.
  const bodies = (entries) =>
    [...new Map(entries)].toSorted(([a], [b]) => a.localeCompare(b)).map(([, body]) => body);
  return {
    kind: modules.length ? "wasm" : "js",
    sha256: sha12(...bodies(modules), ...bodies(scripts)),
    wasmSha256: modules.length ? sha12(...bodies(modules)) : null,
    jsSha256: scripts.length ? sha12(...bodies(scripts)) : null,
    commit,
  };
}

function playwright() {
  const fromTest = createRequire(
    realpathSync(join(ROOT, "node_modules/@playwright/test/package.json")),
  );
  return fromTest("playwright-core");
}

async function launchBrowser({ pass, browser: executable, memory }) {
  const profile = mkdtempSync(join(tmpdir(), "tn-fair-"));
  const child = spawn(
    executable,
    [
      ...BRAVE_FLAGS,
      ...PASSES[pass],
      ...(memory ? ["--enable-precise-memory-info"] : []),
      `--user-data-dir=${profile}`,
      "--remote-debugging-port=0",
      "about:blank",
    ],
    { stdio: "ignore", detached: true },
  );
  // A wrapper script can fork the browser, so signal the whole group or the browser outlives this run.
  const signal = (name) => {
    try {
      process.kill(-child.pid, name);
    } catch {
      // the group already exited
    }
  };
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 60 && !existsSync(portFile); i += 1) await sleep(500);
  if (!existsSync(portFile)) {
    signal("SIGKILL");
    throw new Error(`${executable} did not open a DevTools port in 30 s`);
  }
  const port = readFileSync(portFile, "utf8").split("\n")[0];
  const connected = await playwright().chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  return {
    browser: connected,
    group: child.pid,
    async close() {
      await connected.close().catch(() => undefined);
      signal("SIGTERM");
      await sleep(1000);
      signal("SIGKILL");
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

/** Page script: the start time of each frame's first rAF callback, in `globalThis.__TN_FRAME_STARTS__`. */
export function recordFrameStarts() {
  const raf = globalThis.requestAnimationFrame.bind(globalThis);
  const starts = [];
  let lastStamp;
  globalThis.__TN_FRAME_STARTS__ = starts;
  globalThis.requestAnimationFrame = (callback) =>
    raf((stamp) => {
      if (stamp !== lastStamp) starts.push(performance.now());
      lastStamp = stamp;
      callback(stamp);
    });
}

/**
 * Page script: every `TN_FRAME_BUDGET` window the engine logs, kept in `globalThis.__TN_BUDGET__`. A real game has no
 * stress report, and this is the same meter the stress report pools, so a kit game can run as a holdout arm.
 */
export function recordBudgetWindows() {
  const windows = [];
  globalThis.__TN_BUDGET__ = windows;
  for (const level of ["debug", "log"]) {
    const write = console[level].bind(console);
    console[level] = (...args) => {
      if (typeof args[0] === "string" && args[0].startsWith("TN_FRAME_BUDGET:"))
        windows.push(JSON.parse(args[0].slice("TN_FRAME_BUDGET:".length)));
      write(...args);
    };
  }
}

/** Windows a holdout report skips after load: shader compiles, first uploads, the scene's entry. */
const HOLDOUT_WARMUP_WINDOWS = 3;

/**
 * A stress-lab report from a game's own frame-budget windows, pooled as the lab pools them: the median window per
 * metric, hitches summed. Throws on too few windows or a missing meter: a holdout that measured nothing is no holdout.
 */
export function holdoutReport(windows, { name, viewport }) {
  const steady = windows.slice(HOLDOUT_WARMUP_WINDOWS);
  if (steady.length < 3)
    throw new Error(
      `holdout ${name}: ${steady.length} frame-budget windows after warm-up, need 3 or more (did the game start?)`,
    );
  const median = (read, field) => {
    const values = steady.map(read).filter((value) => Number.isFinite(value));
    if (values.length === 0) {
      if (field === undefined) return null;
      throw new Error(`holdout ${name}: no window measured ${field}`);
    }
    return Math.round(values.sort((a, b) => a - b)[Math.floor(values.length / 2)] * 100) / 100;
  };
  const seconds = steady.reduce((sum, w) => sum + (w.frames * w.presented.mean) / 1000, 0);
  return {
    schema: "stress-lab-report/1",
    commit: "holdout",
    preset: `holdout:${name}`,
    layers: [],
    adapter: "",
    viewport,
    seconds: Math.round(seconds * 100) / 100,
    windows: steady.length,
    counts: {},
    metrics: {
      presentedP50Ms: median((w) => w.presented.p50, "presented.p50"),
      presentedP95Ms: median((w) => w.presented.p95, "presented.p95"),
      fps: median((w) => (w.fps * (w.frames - (w.renderSkips ?? 0))) / w.frames, "fps"),
      renderSkipPct:
        Math.round(
          (10000 * steady.reduce((sum, w) => sum + (w.renderSkips ?? 0), 0)) /
            Math.max(
              1,
              steady.reduce((sum, w) => sum + w.frames, 0),
            ),
        ) / 100,
      gpuP50Ms: median((w) => w.gpu?.p50),
      gpuP95Ms: median((w) => w.gpu?.p95),
      renderP50Ms: median((w) => w.phases.render.p50, "phases.render.p50"),
      updateP50Ms: median((w) => w.phases.update.p50, "phases.update.p50"),
      substepsP50: median((w) => w.substeps?.p50),
      substepsMean: median((w) => w.substeps?.mean),
      frameP50Ms: median((w) => w.frame.p50, "frame.p50"),
      frameP95Ms: median((w) => w.frame.p95, "frame.p95"),
      frameP99Ms: median((w) => w.frame.p99, "frame.p99"),
      frameWorstP95Ms: Math.max(...steady.map((w) => w.frame.p95)),
      mainDraws: median((w) => w.passes?.main?.draws.p50, "passes.main.draws.p50"),
      shadowDraws: median((w) => w.passes?.shadow?.draws.p50),
      mainTrianglesM: median(
        (w) => w.passes?.main?.triangles.p50 / 1e6,
        "passes.main.triangles.p50",
      ),
      hitchesPerMin:
        seconds > 0
          ? Math.round((steady.reduce((sum, w) => sum + w.hitches, 0) / seconds) * 6000) / 100
          : 0,
      longTasks: null,
      loadMs: null,
      bridgeCrossingsP50: median((w) => w.counters?.bridgeCrossings?.p50),
      hostCallsP50: median((w) => w.counters?.hostCalls?.p50),
      gpuUploadKbP50: median((w) => w.counters?.gpuBytes?.p50 / 1024),
      jsAllocKbP50: median((w) => w.counters?.jsAllocBytes?.p50 / 1024),
    },
  };
}

/** The holdout name of an arm: `holdout=<name>` in its URL makes it a real game, measured from its frame-budget windows. */
export const holdoutOf = (variant) =>
  variant
    .split("&")
    .find((flag) => flag.startsWith("holdout="))
    ?.slice("holdout=".length);

/**
 * Presented p50, p95 and p99 of an uncapped run, from the frame starts in the report's own last `seconds`.
 * With vsync off the rAF timestamp misreads a saturated main thread: stamps read 33.6, 18.5, 1.2 ms where the frames
 * start 18.4, 18.5, 16.0 ms apart (`tail-probe`, 2026-11-02). Unreal already reports its real frame interval.
 */
export function presentedFromStarts(starts, seconds) {
  const window = starts.filter((start) => start >= starts.at(-1) - seconds * 1000);
  const gaps = window.slice(1).map((start, index) => start - window[index]);
  if (gaps.length < 2) throw new Error(`stress-fair: ${gaps.length} frame intervals in the window`);
  const sorted = gaps.sort((a, b) => a - b);
  const at = (share) => sorted[Math.floor((sorted.length - 1) * share)];
  // p99 is the tail a player feels as a stutter; the p95 of a 60 fps run ignores three frames in every second.
  return { presentedP50Ms: at(0.5), presentedP95Ms: at(0.95), presentedP99Ms: at(0.99) };
}

// Separate diagnostic pages only. Count allocated buffer bytes and texture
// samples, including array layers and mips. Texture samples are not VRAM bytes.
export function recordMemory() {
  const live = { bufferBytes: 0, textureSamples: 0 };
  const peak = { ...live, jsHeapBytes: 0, wasmHeapBytes: 0 };
  const samples = [];
  globalThis.__TN_MEMORY__ = { peak, samples };
  const allocations = new WeakMap();
  const free = ({ key, size }) => {
    live[key] -= size;
  };
  const released = new FinalizationRegistry(free);
  function track(method, prototype, key, measure) {
    const create = GPUDevice.prototype[method];
    const destroy = prototype.destroy;
    GPUDevice.prototype[method] = function (...args) {
      const resource = create.apply(this, args);
      const size = measure(resource);
      const record = { key, size };
      allocations.set(resource, record);
      released.register(resource, record, resource);
      live[key] += size;
      peak[key] = Math.max(peak[key], live[key]);
      return resource;
    };
    prototype.destroy = function (...args) {
      const result = destroy.apply(this, args);
      const record = allocations.get(this);
      if (record) {
        released.unregister(this);
        allocations.delete(this);
        free(record);
      }
      return result;
    };
  }
  track("createBuffer", GPUBuffer.prototype, "bufferBytes", (b) => b.size);
  track("createTexture", GPUTexture.prototype, "textureSamples", (t) => {
    let size = 0;
    for (let level = 0; level < t.mipLevelCount; level++) {
      const mip = (n) => Math.max(1, n >> level);
      const layers = t.dimension === "3d" ? mip(t.depthOrArrayLayers) : t.depthOrArrayLayers;
      size += mip(t.width) * mip(t.height) * layers * t.sampleCount;
    }
    return size;
  });
  setInterval(() => {
    const jsHeapBytes = performance.memory?.usedJSHeapSize;
    const wasmHeapBytes = globalThis.__tnWasmMemoryBytes?.();
    if (!wasmHeapBytes) return;
    peak.jsHeapBytes = Math.max(peak.jsHeapBytes, jsHeapBytes);
    peak.wasmHeapBytes = Math.max(peak.wasmHeapBytes, wasmHeapBytes);
    samples.push({ ...live, jsHeapBytes, wasmHeapBytes });
  }, 1000);
}

const memoryKeys = ["jsHeapBytes", "wasmHeapBytes", "bufferBytes", "textureSamples"];
function checkMemory(memory) {
  if (!(memory?.samples?.length >= 50)) throw new Error("short memory sample series");
  for (const key of memoryKeys) {
    const peak = memory.peak[key];
    if (
      !Number.isFinite(peak) ||
      peak <= 0 ||
      memory.samples.some((row) => !Number.isFinite(row[key]) || row[key] < 0 || row[key] > peak)
    )
      throw new Error(`invalid memory observation: ${key}`);
  }
}

/** One timing run: a fresh page at 1280x720, nothing attached but the page's own report. */
async function measureArm(
  browser,
  arm,
  { pass, settle, commit, qualify, group, condition, hostWarmup = 0, memory },
) {
  const context = browser.contexts()[0] ?? (await browser.newContext());
  const page = await context.newPage();
  if (memory) await page.addInitScript(recordMemory);
  if (pass === "uncapped") await page.addInitScript(recordFrameStarts);
  const holdout = holdoutOf(arm.variant);
  if (holdout !== undefined || qualify) await page.addInitScript(recordBudgetWindows);
  const scripts = [];
  const modules = [];
  // An isolation reload can invalidate a CDP request before the settle timer ends.
  // Handle it immediately and reject the run through normal browser/lock cleanup.
  let responseError;
  const bodyOf = (response) =>
    response.body().then(
      (body) => [response.url(), body],
      (error) => {
        responseError = error;
      },
    );
  page.on("response", (response) => {
    const url = response.url();
    if (new URL(url).pathname.endsWith(".wasm")) modules.push(bodyOf(response));
    else if (
      response.request().resourceType() === "script" &&
      url.startsWith(new URL(arm.url).origin)
    )
      scripts.push(bodyOf(response));
  });
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    const t0 = Date.now();
    const sample = qualify ? hostSampler(group) : undefined;
    // The laptop trips package_throttle_count during the cold-start compile even at `balanced`.
    // Host telemetry therefore starts after the warmup (--host-warmup), like the report's own windows.
    const hostStart = t0 + hostWarmup * 1000;
    const host = [];
    const read = () => {
      if (sample && Date.now() >= hostStart) {
        try {
          host.push(sample());
        } catch (error) {
          host.push({ error: error.message });
        }
      }
      return readLoad();
    };
    const { load } = await withLoadSamples(
      async () => {
        await page.goto(arm.url, { waitUntil: "load", timeout: 120_000 });
        await page.waitForTimeout(settle * 1000);
      },
      { read, everyMs: qualify ? 5000 : 10000 },
    );
    const report =
      holdout === undefined
        ? await page.evaluate(() => globalThis.__TN_STRESS__ ?? null)
        : holdoutReport(await page.evaluate(() => globalThis.__TN_BUDGET__ ?? []), {
            name: holdout,
            viewport: "1280x720",
          });
    if (!report?.metrics) {
      const detail = await page.evaluate(() => document.body.innerText.slice(0, 300));
      throw new Error(`no __TN_STRESS__ report on ${arm.url}: ${detail}`);
    }
    if (pass === "uncapped") {
      const starts = await page.evaluate(() => globalThis.__TN_FRAME_STARTS__);
      report.metrics = {
        ...report.metrics,
        rafStampP95Ms: report.metrics.presentedP95Ms,
        ...presentedFromStarts(starts, report.seconds),
      };
    }
    const usage = memory ? await page.evaluate(() => globalThis.__TN_MEMORY__) : undefined;
    if (memory) checkMemory(usage);
    const dpr = await page.evaluate(() => devicePixelRatio);
    const adapterInfo = await page.evaluate(async () => {
      const info = (await navigator.gpu?.requestAdapter())?.info;
      return info
        ? [info.vendor, info.architecture, info.description].filter(Boolean).join(" / ")
        : "";
    });
    const [wasm, js] = await Promise.all([Promise.all(modules), Promise.all(scripts)]);
    if (responseError) throw responseError;
    const build = identifyBuild(wasm, js, commit);
    return {
      ...arm,
      at: new Date().toISOString(),
      wallSeconds: (Date.now() - t0) / 1000,
      pass,
      dpr,
      adapterInfo,
      memory: usage,

      ...(qualify
        ? {
            host,
            condition,
            hostWarmup,
            gpuPasses: gpuSegments(await page.evaluate(() => globalThis.__tnGpuSegments)),
            surfaces: await page.evaluate(() =>
              globalThis.__TN_BUDGET__.map(({ surface, targetFps, targetSource }) => ({
                ...surface,
                targetFps,
                targetSource,
              })),
            ),
          }
        : {}),
      build,
      load,
      report,
    };
  } finally {
    await page.goto("about:blank").catch(() => undefined);
    await page.close().catch(() => undefined);
  }
}

/** Waits for the GPU slot other sessions share (as measure.sh does), then takes it. Returns the release function. */
export async function takeSlot(minutes, log, slot = SLOT) {
  while (existsSync(slot)) {
    const [owner, start, held] = readFileSync(slot, "utf8").trim().split(" ");
    if (Date.now() > Date.parse(start) + Number(held) * 60_000) break;
    log(`GPU slot held by ${owner}, waiting`);
    await sleep(15_000);
  }
  const mine = `fair ${new Date().toISOString()} ${minutes}`;
  writeFileSync(slot, `${mine}\n`);
  return () => {
    if (existsSync(slot) && readFileSync(slot, "utf8").trim() === mine)
      rmSync(slot, { force: true });
  };
}

function checkArms(arms, mode) {
  const [a, b] = arms;
  if (
    !["aa", "ab"].includes(mode) ||
    arms.length !== 2 ||
    a.url === b.url ||
    arms.some(
      (arm) =>
        arm.engine !== "threenative-wasm" ||
        arm.variant !== a.variant ||
        !/^systems&extended&uncapped(?:&load=0\.1|&max)?$/u.test(arm.variant) ||
        new URL(arm.url).search !== `?stress&${arm.variant}`,
    )
  )
    throw new Error("--qualify aa|ab requires two distinct matching Extended URLs");
}

function extendedWorkload(variant, baseline) {
  const light = variant.endsWith("&load=0.1");
  const max = variant.endsWith("&max");
  const counts = { ...baseline.counts };
  if (light)
    for (const key of [
      "trees",
      "rocks",
      "houses",
      "props",
      "crowd",
      "bodies",
      "frozen",
      "lodProps",
      "grounded",
      "rays",
      "billboards",
      "characters",
      "transparent",
      "dynamicBatch",
    ])
      counts[key] = Math.round(counts[key] / 10);
  if (max)
    Object.assign(counts, {
      trees: 12000,
      rocks: 18000,
      houses: 300,
      props: 1500,
      crowd: 300,
      bodies: 800,
      frozen: 1800,
      lodProps: 1500,
      grounded: 300,
      rays: 300,
      billboards: 300,
      particles: 96000,
      lights: 32,
    });
  return { counts, layers: baseline.layers, preset: max ? "max" : light ? "realx0.1" : "real" };
}

function fixedSurface(surface) {
  return (
    surface?.resolutionScale === 1 &&
    surface.scaleSource === "pinned" &&
    surface.drawingBufferWidth === 1280 &&
    surface.drawingBufferHeight === 720 &&
    (surface.targetFps === 0 ||
      (["display", "fallback"].includes(surface.targetSource) && surface.targetFps > 0))
  );
}

function checkReport(run, first, expected, fail) {
  const { report } = run;
  if (Boolean(run.memory) !== Boolean(first.memory)) fail("mixed memory and timing runs");
  if (run.memory) checkMemory(run.memory);
  if (!(run.surfaces?.length >= report.windows + 2) || !run.surfaces.every(fixedSurface))
    fail("missing or changed surface or frame cap");
  if (
    !run.adapterInfo?.trim() ||
    run.adapterInfo !== first.adapterInfo ||
    report.adapter !== first.report.adapter ||
    !report.adapter ||
    report.adapter === "unknown" ||
    run.dpr !== 1 ||
    report.viewport !== "1280x720"
  )
    fail("adapter or viewport mismatch");
  if (
    report.preset !== expected.preset ||
    !isDeepStrictEqual(report.layers, expected.layers) ||
    !isDeepStrictEqual(report.counts, expected.counts)
  )
    fail("workload differs from Extended");
  if (
    !Number.isInteger(report.windows) ||
    report.windows < 10 ||
    !Number.isFinite(report.seconds) ||
    report.seconds < 49.9
  )
    fail("short measurement");
}
const timingKeys = [
  "fps",
  "frameP50Ms",
  "frameP95Ms",
  "frameP99Ms",
  "renderP50Ms",
  "gpuP50Ms",
  "gpuP95Ms",
  "presentedP95Ms",
  "presentedP99Ms",
];

function checkMetrics(report, fail) {
  for (const key of timingKeys)
    if (!Number.isFinite(report.metrics?.[key]) || report.metrics[key] <= 0) fail(`missing ${key}`);
}

// Check the original sequence before poolRuns can discard a void or average away a mismatch.
export function validateBlock(arms, runs, mode, baseline) {
  checkArms(arms, mode);
  const order = abba(arms);
  if (runs.length !== order.length) throw new Error("incomplete ABBA block");
  const expected = extendedWorkload(arms[0].variant, baseline);
  const builds = new Map();
  for (const [index, run] of runs.entries()) {
    const { report, load, build } = run;
    const fail = (reason) => {
      throw new Error(`ABBA run ${index + 1}: ${reason}`);
    };
    if (
      run.url !== order[index].url ||
      run.pass !== "uncapped" ||
      run.engine !== order[index].engine
    )
      fail("wrong arm or pass");
    if (
      !load?.length ||
      load.some((value) => !Number.isFinite(value) || value < 0 || value > LOAD_VOID)
    )
      fail("missing or excessive load");
    checkHostSamples(run.host);
    checkReport(run, runs[0], expected, fail);
    checkMetrics(report, fail);
    if (
      build?.kind !== "wasm" ||
      !build.commit ||
      ![build.sha256, build.wasmSha256, build.jsSha256].every((hash) =>
        /^[a-f0-9]{12}$/u.test(hash),
      ) ||
      (builds.has(run.url) && !isDeepStrictEqual(build, builds.get(run.url)))
    )
      fail("missing or changed build");
    builds.set(run.url, build);
  }
  if ((runs[0].build.sha256 === runs[1].build.sha256) !== (mode === "aa"))
    throw new Error(`wrong fingerprints for ${mode}`);
}

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// Read the lab's existing GPU timestamp ring only after the timing window closes.
// The other passes, output and gather belong to the same frame, so sum before taking p50.
export function gpuSegments(samples) {
  if (
    !samples?.length ||
    samples.some(
      (frame) => frame.length !== 7 || frame.some((value) => !Number.isFinite(value) || value < 0),
    )
  )
    throw new Error("incomplete GPU pass timestamps");
  return {
    samples: samples.length,
    sunMs: median(samples.map((row) => row[1])),
    lampMs: median(samples.map((row) => row[6])),
    mainMs: median(samples.map((row) => row[2])),
    otherMs: median(samples.map((row) => row[3] + row[4] + row[5])),
  };
}

function pairedMetric(key, values, budget) {
  const aa = values.slice(0, 8);
  const center = median(aa);
  const noisePct = Math.max(3, ...aa.map((value) => (200 * Math.abs(value - center)) / center));
  if (values.length === 8) return { aa, center, noisePct };
  const rest = values.slice(8);
  // Adjacent pairs from A B B A | B A A B, expressed as [baseline, candidate].
  const pairs = [
    [0, 1],
    [3, 2],
    [5, 4],
    [6, 7],
  ].map(([i, j]) => [rest[i], rest[j]]);
  const direction = key === "fps" ? 1 : -1;
  const gains = pairs.map(([a, b]) => (direction * 100 * (b - a)) / a);
  const medianGainPct = median(gains);
  const bothOrdersImprove = median(gains.slice(0, 2)) > 0 && median(gains.slice(2)) > 0;
  return {
    aa,
    center,
    noisePct,
    pairs,
    gains,
    medianGainPct,
    bothOrdersImprove,
    aboveNoise: bothOrdersImprove && medianGainPct > noisePct,
    regression: medianGainPct < -noisePct,
    ...(budget === undefined
      ? {}
      : { budget, withinBudget: pairs.every(([, b]) => direction * (b - budget) >= 0) }),
  };
}

// Report only timing budgets. Memory, gameplay and visual checks are independent gates.
export function compareBlocks(arms, blocks, baseline) {
  if (![2, 4].includes(blocks.length))
    throw new Error("need A/A in both orders, optionally followed by A/B in both orders");
  for (const [i, block] of blocks.entries())
    validateBlock(i % 2 ? arms.toReversed() : arms, block, i < 2 ? "aa" : "ab", baseline);
  const runs = blocks.flat();
  const first = runs[0];
  checkRunOrder(arms, runs, first);
  if (first.memory)
    return Object.fromEntries(
      memoryKeys.map((key) => [
        key,
        pairedMetric(
          key,
          runs.map((run) => run.memory.peak[key]),
        ),
      ]),
    );
  const budgets =
    first.report.preset !== "real"
      ? {}
      : first.adapterInfo.startsWith("nvidia")
        ? { fps: 60, frameP50Ms: 12, renderP50Ms: 8, presentedP95Ms: 20 }
        : { fps: 30 };
  return Object.fromEntries(
    timingKeys.map((key) => [
      key,
      pairedMetric(
        key,
        runs.map((run) => run.report.metrics[key]),
        budgets[key],
      ),
    ]),
  );
}

function checkRunOrder(arms, runs, first) {
  for (const [i, run] of runs.entries()) {
    const reference = i >= 8 && run.url === arms[1].url ? runs[9] : first;
    if (
      !isDeepStrictEqual(run.build, reference.build) ||
      Boolean(run.memory) !== Boolean(first.memory) ||
      run.condition !== first.condition ||
      run.hostWarmup !== first.hostWarmup ||
      run.adapterInfo !== first.adapterInfo ||
      run.report.adapter !== first.report.adapter
    )
      throw new Error("build or adapter drift between blocks");
    if (
      !Number.isFinite(Date.parse(run.at)) ||
      (i && Date.parse(run.at) <= Date.parse(runs[i - 1].at))
    )
      throw new Error("missing, repeated or out-of-order run");
  }
}

function readBlock(options, tag) {
  const runs = options.arms.flatMap((arm) => {
    const file = (i) =>
      join(options.outDir, fileName(tag, "uncapped", `${arm.engine} ${arm.url}`, i));
    if (existsSync(file(2))) throw new Error("reused tag, supply one unique tag per block");
    return [0, 1].map((i) => JSON.parse(readFileSync(file(i), "utf8")));
  });
  return runs.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function parseArgs(argv) {
  const flags = {};
  const specs = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (["--no-record", "--memory"].includes(argv[i])) flags[argv[i].slice(2)] = "1";
    else if (argv[i].startsWith("--")) flags[argv[i].slice(2)] = argv[++i];
    else specs.push(argv[i]);
  }
  return parseOptions(flags, specs);
}

function parseOptions(flags, specs) {
  const passes = (flags.passes ?? "vsync,uncapped").split(",");
  if (passes.some((pass) => !(pass in PASSES)))
    throw new Error(`--passes must list ${Object.keys(PASSES).join(", ")}`);
  if (specs.length === 0) throw new Error("fair needs at least one <engine>=<url> arm");
  const arms = specs.map(parseArm);
  if (Object.hasOwn(flags, "qualify")) {
    checkArms(arms, flags.qualify);
    if (flags.qualify === "ab" && (!flags.commit || !flags["second-commit"]))
      throw new Error("A/B requires --commit and --second-commit in URL order");
    if (flags.passes !== "uncapped" || !flags["no-record"])
      throw new Error("--qualify requires --passes uncapped --no-record");
  }
  if (flags["second-commit"] && arms[1]) arms[1].commit = flags["second-commit"];
  return fairOptions(arms, passes, flags);
}

function fairOptions(arms, passes, flags) {
  return {
    arms,
    qualify: flags.qualify,
    compare: flags.compare,
    memory: Boolean(flags.memory),

    passes,
    tag: flags.tag ?? new Date().toISOString().slice(0, 16).replace(/\D/gu, ""),
    settle: Number(flags.settle ?? 80),
    condition: Number(flags.condition ?? 0),
    hostWarmup: Number(flags["host-warmup"] ?? 0),
    lockWait: Number(flags["lock-wait"] ?? 3600),
    locked: flags.locked !== undefined,
    huntCdp: flags["hunt-cdp"] ?? "http://127.0.0.1:9333",
    gpuTimeoutMin: Number(flags["gpu-timeout"] ?? 10),
    quietTimeoutMin: Number(flags["quiet-timeout"] ?? 20),
    maxMinutes: Number(flags["max-minutes"] ?? 90),
    outDir: flags.out ?? join(DIR, "hunt"),
    browser: flags.browser ?? join(homedir(), ".local/bin/brave"),
    commit:
      flags.commit ??
      spawnSync("git", ["-C", ROOT, "rev-parse", "--short", "HEAD"], {
        encoding: "utf8",
      }).stdout.trim(),
    record: flags["no-record"] === undefined,
  };
}

// flock -o keeps each exclusive lock in a wrapper process. A command-line
// flag alone does not prove that this process is running under either lock.
export function verifyLocks() {
  let pid = process.ppid;
  for (const file of ["build.lock", "measure.lock"]) {
    const proc = `/proc/${pid}`;
    const path = join(DIR, file);
    const held =
      existsSync(path) &&
      readdirSync(join(proc, "fd")).some((fd) => {
        try {
          if (realpathSync(join(proc, "fd", fd)) !== realpathSync(path)) return false;
          const info = readFileSync(join(proc, "fdinfo", fd), "utf8");
          return /^lock:\s+\d+: FLOCK\s+ADVISORY\s+WRITE (\d+) /mu.exec(info)?.[1] === String(pid);
        } catch {
          return false;
        }
      });
    if (!held) throw new Error(`TN_TIMING_LOCK ${file}`);
    pid = Number(/^PPid:\s+(\d+)$/mu.exec(readFileSync(join(proc, "status"), "utf8"))?.[1]);
  }
}

/** Re-runs the command under both locks. `-o` keeps the lock fd out of the browser, `-w` ends a too-long queue. */
export function runLocked(
  argv,
  { lockWait },
  command = [join(ROOT, "scripts/stress-loop.mjs"), "fair"],
) {
  mkdirSync(DIR, { recursive: true });
  const wait = String(lockWait);
  const run = spawnSync(
    "flock",
    [
      "-o",
      "-w",
      wait,
      join(DIR, "measure.lock"),
      "flock",
      "-o",
      "-w",
      wait,
      join(DIR, "build.lock"),
    ].concat([process.execPath, ...command, ...argv, "--locked", "1"]),
    { stdio: "inherit" },
  );
  process.exit(run.status ?? 1);
}

/** A file-safe name from the tag, the pass and the arm's URL (host, port and flags). */
export const fileName = (tag, pass, key, index) =>
  `fair-${tag}-${pass}-${index === undefined ? "" : `run${index}-`}${key.replace(/^(\S+) https?:\/\//u, "$1 ").replace(/\W+/gu, "-")}.json`;

/** Writes one run as soon as it ends, before any pooling check can throw: a refused window still leaves its evidence. */
export function saveRun(options, pass, run) {
  // The arm's next free run number: ABBA measures an arm twice, and a second run must not overwrite the first.
  let index = 0;
  const key = `${run.engine} ${run.url}`;
  while (existsSync(join(options.outDir, fileName(options.tag, pass, key, index)))) index += 1;
  writeFileSync(join(options.outDir, fileName(options.tag, pass, key, index)), JSON.stringify(run));
}

// A separate page lets the laptop settle from cold-start boost. All measured
// pages still start fresh, including their warmup, idle and thermal checks.
export async function conditionArm(context, url, seconds, waitIdle) {
  if (!seconds) return;
  const page = await context.newPage();
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(url, { waitUntil: "load", timeout: 120000 });
    await page.waitForTimeout(seconds * 1000);
    if (!(await page.evaluate(() => globalThis.__TN_STRESS__?.windows > 0)))
      throw new Error("conditioning page did not produce a report");
  } finally {
    await page.close();
  }
  await waitIdle();
}

/** One pass in one fresh browser: every arm in ABBA order, pooled per arm into a wrapper file. */
async function measurePass(pass, options, order, { open, log }) {
  const { browser, close, group } = await launchBrowser({
    pass,
    browser: options.browser,
    memory: options.memory,
  });
  open.push(close);
  const runs = new Map();
  const sequence = [];
  try {
    for (const arm of order) {
      // One bad arm must not throw away the minutes the other arms already measured (and the queue wait before them).
      const idle = () => clearForRun(browser, options, log);
      await idle();
      await conditionArm(browser.contexts()[0], arm.url, options.condition, idle);
      const run = await measureArm(browser, arm, {
        pass,
        settle: options.settle,
        qualify: options.qualify,
        condition: options.condition,
        hostWarmup: options.hostWarmup,
        memory: options.memory,
        group,
        commit: arm.commit ?? options.commit,
      }).catch((error) => {
        if (options.qualify) throw error;
        log(`${pass} ${arm.engine} ${arm.variant}: run failed, left out: ${error.message}`);
      });
      if (run === undefined) continue;
      const peak = Math.max(...run.load);
      const { fps, frameP50Ms, gpuP95Ms } = run.report.metrics;
      log(
        `${pass} ${arm.engine} ${arm.variant}: fps ${fps} frame p50 ${frameP50Ms} gpu p95 ${gpuP95Ms} load peak ${peak}${peak > LOAD_VOID ? " VOID" : ""}`,
      );
      saveRun(options, pass, run);
      if (run.host) checkHostSamples(run.host);
      sequence.push(run);

      // By URL: two arms of one engine and the same flag keys are still two arms.
      runs.set(arm.url, [...(runs.get(arm.url) ?? []), run]);
    }
  } finally {
    open.pop();
    await close();
  }
  if (options.qualify) validateBlock(options.arms, sequence, options.qualify, options.baseline);
  const rows = [];
  for (const [url, list] of runs) {
    const pooled = poolRuns(list);
    if (pooled === undefined) {
      log(`${pass} ${url}: every run void, no row`);
      continue;
    }
    const file = join(options.outDir, fileName(options.tag, pass, `${list[0].engine} ${url}`));
    writeFileSync(file, JSON.stringify(pooled));
    rows.push({ pass, pooled, file });
  }
  return rows;
}

function recordRows(rows, options, ledgerPath, log) {
  let ledger = readLedger(ledgerPath);
  for (const { pass, pooled, file } of rows) {
    const variant = pass === "vsync" ? pooled.variant : `${pooled.variant}&${pass}`;
    ledger = recordRun(
      ledger,
      { ...pooled, pass },
      {
        engine: pooled.engine,
        variant,
        label: `FAIR window ${options.tag} (${variant})`,
        decision: "measure",
        notes: `fair window ${options.tag}: clean browser, 1280x720 DPR ${pooled.dpr}, ${options.settle} s, ABBA, ${pass} pass, mean of ${pooled.runs} run(s) (${pooled.voidRuns} void), load peak ${Math.max(...pooled.load)}, runs ${file}`,
      },
    );
    log(`row #${ledger.iterations.at(-1).id} ${pooled.engine} ${variant}`);
  }
  writeLedger(ledgerPath, ledger);
}

export async function runFair(argv, { ledgerPath }) {
  const options = parseArgs(argv);
  if (options.memory && !options.qualify) throw new Error("--memory requires --qualify");
  if (!Number.isFinite(options.condition) || options.condition < 0)
    throw new Error("invalid --condition seconds");
  if (!Number.isFinite(options.hostWarmup) || options.hostWarmup < 0)
    throw new Error("invalid --host-warmup seconds");
  if (options.qualify || options.compare)
    options.baseline = readLedger(ledgerPath).iterations.find((row) => row.id === 415);
  if (options.compare) {
    checkArms(options.arms, "aa");
    const blocks = options.compare.split(",").map((tag) => readBlock(options, tag));
    console.log(JSON.stringify(compareBlocks(options.arms, blocks, options.baseline), null, 2));
    return;
  }
  mkdirSync(DIR, { recursive: true });
  if (!options.locked) runLocked(argv, options);
  const log = (message) => console.log(`fair: ${message}`);
  const order = abba(options.arms);
  // A quiet hold may outlast the measured runs. Cover the watchdog's full lifetime.
  const releaseSlot = await takeSlot(options.maxMinutes, log);
  const open = [];
  const cleanup = async () => {
    releaseSlot();
    await Promise.all(open.map((close) => close()));
  };
  const watchdog = setTimeout(() => {
    log(`window passed ${options.maxMinutes} min, aborting and releasing the locks`);
    cleanup().finally(() => process.exit(3));
  }, options.maxMinutes * 60_000);
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, () => cleanup().finally(() => process.exit(130)));
  try {
    log(`waiting for load < ${QUIET_LOAD} for 60 s`);
    await waitQuiet({
      timeoutMs: options.quietTimeoutMin * 60_000,
      log,
      check: options.qualify ? quietHostCheck() : undefined,
    });
    mkdirSync(options.outDir, { recursive: true });
    const rows = [];
    for (const pass of options.passes)
      rows.push(...(await measurePass(pass, options, order, { open, log })));
    if (options.record) recordRows(rows, options, ledgerPath, log);
  } finally {
    clearTimeout(watchdog);
    await cleanup();
  }
}
