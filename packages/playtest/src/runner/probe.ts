/**
 * `threenative-playtest probe --url <url>`: what a scenario author needs before writing one, read
 * from the running game in one pass — entity ids and transforms, resource dot-paths and their
 * values, the InputMap bindings, startup readiness and recent errors. No scenario, no steps.
 */
import type { IPlaytestObservationSnapshot } from "../protocol.js";
import type { IPlaytestScenario } from "../scenario.js";

const MAX_RESOURCE_PATHS = 200;
const MAX_ERRORS = 10;

export interface IPlaytestProbe {
  capabilities: readonly string[];
  entities: Array<{ id: string; position?: readonly number[]; rotation?: readonly number[] }>;
  errors: string[];
  /** `undefined` when the bridge publishes no bindings (a plain Three.js bridge). */
  inputBindings?: Record<string, unknown>;
  resources: Record<string, unknown>;
  /** Present when more resource leaves exist than the probe lists. */
  resourcePathsTruncated?: number;
  startup: { phase?: string; progress?: number; ready: boolean; reason?: string };
  /** `readMs` is the bridge readout alone; the rest is launching a browser and loading the page. */
  timings: { launchMs: number; pageMs: number; readMs: number; totalMs: number };
  url: string;
}

/** Leaf values by dot path, breadth-limited so a large resource cannot flood the answer. */
export function flattenResources(resources: Record<string, unknown>, limit = MAX_RESOURCE_PATHS): { paths: Record<string, unknown>; truncated: number } {
  const paths: Record<string, unknown> = {};
  let count = 0;
  const visit = (value: unknown, path: string, depth: number): void => {
    if (value !== null && typeof value === "object" && !Array.isArray(value) && depth < 6) {
      for (const [key, child] of Object.entries(value)) visit(child, path === "" ? key : `${path}.${key}`, depth + 1);
      return;
    }
    count += 1;
    if (count <= limit) paths[path] = Array.isArray(value) && value.length > 8 ? { length: value.length } : value;
  };
  visit(resources, "", 0);
  return { paths, truncated: Math.max(0, count - limit) };
}

export function summariseProbe(
  url: string,
  snapshot: IPlaytestObservationSnapshot,
  extra: Pick<IPlaytestProbe, "capabilities" | "inputBindings" | "startup" | "timings"> & { errors: readonly string[] },
): IPlaytestProbe {
  const { paths, truncated } = flattenResources((snapshot.resources ?? {}) as Record<string, unknown>);
  // Diagnostics are JSON the game produced; read only the fields an error line needs.
  const diagnosticErrors = (snapshot.diagnostics ?? [])
    .map((diagnostic) => (diagnostic !== null && typeof diagnostic === "object" && !Array.isArray(diagnostic) ? diagnostic : {}) as Record<string, unknown>)
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => `${String(diagnostic.code)}: ${String(diagnostic.message)}`);
  return {
    capabilities: extra.capabilities,
    entities: (snapshot.entities ?? []).map(({ id, transform }) => ({
      id,
      ...(transform?.position === undefined ? {} : { position: transform.position.map((v) => Math.round(v * 1000) / 1000) }),
      ...(transform?.rotation === undefined ? {} : { rotation: transform.rotation.map((v) => Math.round(v * 1000) / 1000) }),
    })),
    errors: [...extra.errors, ...diagnosticErrors].slice(-MAX_ERRORS),
    ...(extra.inputBindings === undefined ? {} : { inputBindings: extra.inputBindings }),
    resources: paths,
    ...(truncated === 0 ? {} : { resourcePathsTruncated: truncated }),
    startup: extra.startup,
    timings: extra.timings,
    url,
  };
}

export async function probePage(
  url: string,
  options: { browserArgs?: readonly string[]; headless?: boolean; timeoutMs?: number } = {},
): Promise<IPlaytestProbe> {
  const { chromium } = await import("playwright");
  const { connectPlaytestBridge } = await import("./bridgeClient.js");
  const { resolveBrowserArguments } = await import("./browser.js");
  const timeoutMs = options.timeoutMs ?? 30_000;
  const startedAt = Date.now();
  const errors: string[] = [];
  const browser = await chromium.launch({
    ...(options.browserArgs === undefined ? {} : { args: resolveBrowserArguments(options.browserArgs) }),
    // The probe reads the bridge and takes no pixels, so it never needs, or waits on, a display.
    headless: options.headless ?? true,
  });
  const launchedAt = Date.now();
  try {
    const page = await browser.newPage({ viewport: { height: 720, width: 1280 } });
    page.on("console", (entry) => {
      if (entry.type() === "error") errors.push(entry.text());
    });
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(url, { timeout: timeoutMs, waitUntil: "load" });
    const scenario: IPlaytestScenario = {
      name: "probe",
      schemaVersion: 1,
      steps: [],
      target: "web",
      viewport: { height: 720, width: 1280 },
      warmupFrames: 0,
    };
    const bridge = await connectPlaytestBridge(page, scenario, timeoutMs);
    if (bridge === undefined) {
      throw new Error("TN_PLAYTEST_BRIDGE_MISSING: the page at this URL installs no playtest bridge. Install playtest() in defineGame, or installThreePlaytestBridge for a plain Three.js project.");
    }
    // Entities register as the world enters, so wait for the game's own readiness, never a sleep.
    let readiness = await bridge.readiness();
    while (readiness.startup !== undefined && readiness.startup.phase !== "ready" && Date.now() - startedAt < timeoutMs) {
      await page.waitForTimeout(100);
      readiness = await bridge.readiness();
    }
    const pageReadyAt = Date.now();
    const snapshot = await bridge.sample({ include: ["diagnostics", "entities", "resources"] } as never);
    const inputBindings = await page.evaluate(() => {
      const installed = (globalThis as { __THREENATIVE_PLAYTEST_BRIDGE__?: { _inputBindings?: () => unknown } }).__THREENATIVE_PLAYTEST_BRIDGE__;
      return installed?._inputBindings?.() as Record<string, unknown> | undefined;
    });
    const readMs = Date.now() - pageReadyAt;
    await bridge.close();
    return summariseProbe(url, snapshot, {
      capabilities: bridge.description.capabilities,
      errors,
      ...(inputBindings === undefined ? {} : { inputBindings }),
      startup: {
        ...(readiness.startup?.phase === undefined ? {} : { phase: readiness.startup.phase }),
        ...(readiness.startup?.progress === undefined ? {} : { progress: readiness.startup.progress }),
        ready: readiness.ready,
        ...(readiness.reason === undefined ? {} : { reason: readiness.reason }),
      },
      timings: { launchMs: launchedAt - startedAt, pageMs: pageReadyAt - launchedAt, readMs, totalMs: Date.now() - startedAt },
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
}
