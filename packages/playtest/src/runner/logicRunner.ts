import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { collectTrivialityOptOuts } from "./steps.js";
import { buildObservations, componentObservations } from "./steps.js";
import { resourceObservations } from "./observationSampling.js";
import { failureReport, type IStandalonePlaytestReport } from "./shared.js";
import { playtestDiagnostic } from "../diagnostics.js";
import type { IPlaytestProtocolDiagnostic } from "../diagnostics.js";
import { missingPlaytestCapabilities } from "../capabilities.js";
import { requiredPlaytestCapabilities } from "../assertion-schema.js";
import { evaluateRichPlaytestAssertions } from "../assertion-evaluators.js";
import { resolveDiagnosticsPolicy } from "../assertion-report.js";
import type { ILogicHost, LogicHostFactory, LogicHostFactoryFunction } from "../logic.js";
import type { IPlaytestObservationSnapshot } from "../protocol.js";
import type { IPlaytestScenario } from "../scenario.js";
import {
  loadPlaytestScenario,
  playtestStepHoldTicks,
  playtestStepWaitTicks,
} from "../scenario.js";
import type { IStandalonePlaytestConfig } from "./config.js";

/**
 * `--mode logic`: the same scenario, assertions and tick counting, driven against a game's
 * in-process logic host instead of a browser page.
 *
 * The 40-minute failure this exists for: a three-lap race proven on a headless WebGPU page that
 * ran at 0.27 fps and crashed its SwiftShader device halfway through. Nothing about a lap counter
 * needs a GPU, a page or a WebSocket — so the host answers `advance`/`observe`/`input` directly
 * and every assertion is still evaluated by the same evaluators a browser run uses.
 *
 * What this lane can prove is simulation state. What it cannot observe is named, not skipped: a
 * scenario whose assertions need a screenshot, the console or a frame rate fails the capability
 * preflight below and says which capability and which assertion asked for it.
 */

/** How the module that answers this lane is found: named by `--logic`. */
export interface ILogicRunResult {
  readonly elapsedMs: number;
  readonly entry: string;
  readonly ticks: number;
}

/**
 * Load a project's logic host.
 *
 * The module is TypeScript with `.js` specifiers, which Node cannot resolve on its own, so the
 * project's own Vite loads it: no bundler of ours, no build step the game did not already have.
 * Vite's SSR loader also gives the host its real imports (`three`, the engine, the game's own
 * modules) in this process, which is the point — the logic under test is the shipped logic.
 * Without Vite (a plain Three.js project) a built ESM entry still loads.
 */
async function loadLogicHost(
  projectPath: string,
  entry: string,
  scenarioPath: string,
): Promise<ILogicHost> {
  const absolute = resolve(projectPath, entry);
  const loaded = await loadModule(projectPath, absolute);
  const factory = logicFactory(loaded);
  if (factory === undefined) {
    throw new Error(
      `TN_PLAYTEST_LOGIC_MODULE: '${entry}' must export createLogicHost(options) or default-export that factory; it exported ${describeExports(loaded)}.`,
    );
  }
  const host = (await factory({ projectPath, scenarioPath })) as ILogicHost | null | undefined;
  if (host == null || typeof host.advance !== "function" || typeof host.observe !== "function") {
    throw new Error(
      `TN_PLAYTEST_LOGIC_MODULE: createLogicHost() in '${entry}' must return { capabilities, advance(ticks), observe() }.`,
    );
  }
  // The preflight reads this list as the host's whole claim about what it observes, and a list
  // that is absent or not strings would answer every capability question with "no" instead of
  // naming the module's contract: a host with no `capabilities` is malformed, not blind.
  if (!Array.isArray(host.capabilities) || !host.capabilities.every((name) => typeof name === "string")) {
    throw new Error(
      `TN_PLAYTEST_LOGIC_MODULE: createLogicHost() in '${entry}' must declare capabilities as an array of strings ('runtime.fixedStep', 'entity.observe', …).`,
    );
  }
  return host;
}

/**
 * The factory a loaded module carries: the named `createLogicHost` first, then the module's
 * `default`.
 *
 * An ESM namespace is an object, so `export default function createLogicHost() {}` arrives as
 * `{ default }` and is never the namespace itself: reading only the named export rejected a
 * default-exported host with "it exported default". The named export wins when a module has both,
 * because that is the spelling the docs lead with.
 */
function logicFactory(loaded: unknown): LogicHostFactoryFunction | undefined {
  if (typeof loaded !== "object" || loaded === null) return undefined;
  const module = loaded as LogicHostFactory;
  if (typeof module.createLogicHost === "function") return module.createLogicHost;
  if (typeof module.default === "function") return module.default;
  return undefined;
}

function describeExports(loaded: unknown): string {
  const keys = typeof loaded === "object" && loaded !== null ? Object.keys(loaded) : [];
  return keys.length === 0 ? "nothing" : keys.join(", ");
}

async function loadModule(projectPath: string, absolute: string): Promise<unknown> {
  const vite = await importVite(projectPath);
  if (vite !== undefined) {
    // `middlewareMode` so no dev server listens: this is a module loader, not a server.
    const server = await vite.createServer({
      appType: "custom",
      configFile: false,
      logLevel: "error",
      root: projectPath,
      // `middlewareMode` so no dev server listens: this is a module loader, not a server. No HMR
      // either — this process loads the module once and exits, so an HMR update loop and the
      // WebSocket it listens on (Vite 8 binds :24678 even with `hmr: false`; `server.ws` is the
      // switch that closes it) would be a port this run opens and never needs.
      server: { hmr: false, middlewareMode: true, ws: false },
    });
    try {
      return await server.ssrLoadModule(absolute);
    } finally {
      await server.close();
    }
  }
  try {
    return await import(pathToFileURL(absolute).href);
  } catch (error) {
    throw new Error(
      `TN_PLAYTEST_LOGIC_MODULE: '${absolute}' could not be loaded, and this project has no Vite to compile it: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

interface IViteLike {
  readonly createServer: (options: Record<string, unknown>) => Promise<IResolvedViteServer>;
}

interface IResolvedViteServer {
  close(): Promise<void> | void;
  ssrLoadModule(url: string): Promise<unknown>;
}

async function importVite(projectPath: string): Promise<IViteLike | undefined> {
  try {
    const require = createRequire(resolve(projectPath, "package.json"));
    const resolved = require.resolve("vite");
    return (await import(pathToFileURL(resolved).href)) as IViteLike;
  } catch {
    return undefined;
  }
}

/** One step the lane understands, or the sentence saying why it does not. */
function unsupportedStep(scenario: IPlaytestScenario, index: number): string | undefined {
  const step = scenario.steps[index];
  if (step === undefined) return `step ${index} is missing`;
  const label = step.label ?? step.kind ?? "wait";
  if (step.kind !== undefined && step.kind !== "wait" && step.kind !== "input") {
    return `step ${index} ('${label}') is a '${step.kind}' step, and logic mode drives ticks and keys only`;
  }
  const browserFields = [
    "at",
    "gamepad",
    "lifecycle",
    "media",
    "overlayMessage",
    "pointerPosition",
    "pointers",
    "screenshot",
    "target",
    "waitForResource",
    "wheel",
    "window",
  ] as const;
  const pixelOrPointer = browserFields.find((key) => step[key] !== undefined);
  if (pixelOrPointer !== undefined) {
    return `step ${index} ('${label}') uses '${pixelOrPointer}', which needs a browser or a device`;
  }
  if (step.holdFrames !== undefined || step.waitFrames !== undefined) {
    return `step ${index} ('${label}') counts display frames; logic mode counts fixed-step ticks (holdTicks/waitTicks)`;
  }
  if (step.kind !== "wait" && step.press === undefined) {
    return `step ${index} ('${label}') is an input step with no press`;
  }
  return undefined;
}

/** The world at a step boundary, as a report sample. */
function sampleOf(
  observation: IPlaytestObservationSnapshot,
  entity: string,
): { position: [number, number, number]; rotation?: [number, number, number, number]; tick: number } | undefined {
  const found = observation.entities?.find((candidate) => candidate.id === entity);
  const position = found?.transform?.position;
  if (position === undefined) return undefined;
  return {
    ...(found?.transform?.rotation === undefined ? {} : { rotation: found.transform.rotation }),
    position,
    tick: observation.clock.tick ?? 0,
  };
}

/** What driving the scenario produced, before anything is asserted. */
interface IDriveOutcome {
  readonly advanced: number;
  readonly after: IPlaytestObservationSnapshot;
  readonly before: IPlaytestObservationSnapshot;
  readonly pathLength: number;
}

/** Refuse a scenario this lane cannot answer, before it advances a single tick. */
function preflight(
  config: IStandalonePlaytestConfig,
  scenario: IPlaytestScenario,
  host: ILogicHost,
): IPlaytestProtocolDiagnostic | undefined {
  const required = requiredPlaytestCapabilities(scenario, "logic");
  if (required.includes("browser.input") && typeof host.input !== "function") {
    return playtestDiagnostic(
      "TN_PLAYTEST_CAPABILITY_MISSING",
      "The logic scenario sends keys, and the host has no input() method.",
      "Implement input() on the logic host to handle keyboard presses and releases.",
      { capability: "browser.input" },
    );
  }
  const missing = missingPlaytestCapabilities(required, host.capabilities);
  if (missing.length > 0) {
    return playtestDiagnostic(
      "TN_PLAYTEST_CAPABILITY_MISSING",
      `Scenario requires capability '${missing[0]}', which the logic host does not observe (missing: ${missing.join(", ")}).`,
      `Advertise '${missing[0]}' from the host's capabilities, or move the assertion that requires it to a browser scenario.`,
      { capability: missing[0] },
    );
  }
  for (let index = 0; index < scenario.steps.length; index += 1) {
    const unsupported = unsupportedStep(scenario, index);
    if (unsupported !== undefined) {
      return playtestDiagnostic("TN_PLAYTEST_UNSUPPORTED_ON_TARGET", `${unsupported}.`, UNSUPPORTED_FIX);
    }
  }
  void config;
  return undefined;
}

const UNSUPPORTED_FIX =
  "Move it to a browser scenario, or assert simulation state that the logic host reports.";

/** Press, advance, release — once per scenario step, counting what actually ran. */
function driveSteps(host: ILogicHost, scenario: IPlaytestScenario, entity: string): IDriveOutcome {
  const before = host.observe();
  let previousPosition = sampleOf(before, entity)?.position;
  let advanced = 0;
  let pathLength = 0;
  const held = new Set<string>();
  for (const step of scenario.steps) {
    const keys = pressValues(step.press);
    if (Array.isArray(step.press)) {
      for (const value of held) {
        if (keys.includes(value)) continue;
        host.input?.({ type: "release", value });
        held.delete(value);
      }
    }
    for (const value of keys) {
      if (typeof step.press === "string" || !held.has(value)) host.input?.({ type: "press", value });
      held.add(value);
    }
    const batch = tickBudget(step);
    const ran = host.advance(batch);
    // A host that ran fewer ticks than the scenario counted has not measured the step, and the
    // assertions that follow would read a world the scenario never asked for.
    if (ran !== batch) {
      throw new Error(
        `TN_PLAYTEST_LOGIC_ADVANCE_SHORT: step '${step.label ?? step.kind ?? "wait"}' asked for ${String(batch)} fixed step(s) and the host ran ${String(ran)}.`,
      );
    }
    advanced += ran;
    if (step.release) {
      for (const value of keys) {
        host.input?.({ type: "release", value });
        held.delete(value);
      }
    }
    const position = sampleOf(host.observe(), entity)?.position;
    if (position !== undefined && previousPosition !== undefined) {
      pathLength += Math.hypot(
        position[0] - previousPosition[0],
        position[1] - previousPosition[1],
        position[2] - previousPosition[2],
      );
    }
    previousPosition = position ?? previousPosition;
  }
  return { advanced, after: host.observe(), before, pathLength };
}

function reportOf(
  config: IStandalonePlaytestConfig,
  scenario: IPlaytestScenario,
  entity: string,
  outcome: IDriveOutcome,
): IStandalonePlaytestReport {
  const beforeSample = sampleOf(outcome.before, entity);
  const afterSample = sampleOf(outcome.after, entity);
  const delta =
    beforeSample === undefined || afterSample === undefined
      ? undefined
      : subtract(afterSample.position, beforeSample.position);
  const components = componentObservations(outcome.before, outcome.after);
  const resources = resourceObservations(outcome.before, outcome.after);
  return {
    artifactDirectory: config.artifactDirectory,
    clock: "fixed-step",
    debugColliders: false,
    diagnostics: [],
    diagnosticsPolicy: resolveDiagnosticsPolicy(scenario.assert?.diagnostics, "logic"),
    distance: delta === undefined ? 0 : Math.hypot(delta[0], delta[1], delta[2]),
    entity,
    expectMoved: scenario.assert?.movement?.minDistance !== undefined,
    frames: outcome.advanced,
    input: "",
    ...(beforeSample === undefined ? {} : { before: { frame: 0, ...beforeSample } }),
    ...(afterSample === undefined ? {} : { after: { frame: outcome.advanced, ...afterSample } }),
    ...(delta === undefined ? {} : { movementDelta: delta }),
    // What the scenario asked to move, not a zero: a reader comparing the distance against this
    // bound must see the bound the run was held to.
    movementThreshold: scenario.assert?.movement?.minDistance ?? 0,
    observations: buildObservations({
      // An empty channel, not a hidden one: the capability preflight refuses any scenario that
      // still checks the console, so only a policy that opted out with a reason ever reads this.
      console: [],
      // Same rule for the network channel: no requests left this process.
      network: [],
      ...(components === undefined ? {} : { components }),
      ...(resources === undefined ? {} : { resources }),
    }),
    pass: false,
    pathLength: outcome.pathLength,
    runtime: "web",
    scenario: scenario.name,
    target: "logic",
    trivialityOptOutCount: 0,
    trivialityOptOuts: [],
    url: "",
  };
}

export async function runLogicPlaytest(
  config: IStandalonePlaytestConfig,
): Promise<IStandalonePlaytestReport> {
  const entry = config.logicPath;
  if (entry === undefined) {
    throw new Error("TN_PLAYTEST_LOGIC_MODULE: --mode logic also needs --logic <module>, the file that exports createLogicHost().");
  }
  const startedAt = Date.now();
  const scenario = await loadPlaytestScenario(config.projectPath, config.scenarioPath);
  const host = await loadLogicHost(config.projectPath, entry, config.scenarioPath);
  const refused = preflight(config, scenario, host);
  if (refused !== undefined) {
    return {
      ...failureReport(config, scenario, refused, "logic"),
      logic: { elapsedMs: Date.now() - startedAt, entry, ticks: 0 },
    };
  }
  const entity = scenario.subject ?? "";
  const outcome = driveSteps(host, scenario, entity);
  const base = reportOf(config, scenario, entity, outcome);
  const evaluated = evaluateRichPlaytestAssertions({ report: base, scenario });
  const trivialityOptOuts = collectTrivialityOptOuts(evaluated.assertions);
  const diagnostics = [...base.diagnostics, ...evaluated.diagnostics];
  return {
    ...base,
    assertionResults: evaluated.assertions,
    diagnostics,
    logic: { elapsedMs: Date.now() - startedAt, entry, ticks: outcome.advanced },
    pass:
      evaluated.assertions.length > 0 &&
      evaluated.assertions.every(({ pass }) => pass) &&
      diagnostics.every(({ severity }) => severity !== "error"),
    trivialityOptOutCount: trivialityOptOuts.length,
    trivialityOptOuts,
  };
}

export async function runLogicPlaytests(
  config: IStandalonePlaytestConfig,
): Promise<readonly IStandalonePlaytestReport[]> {
  const scenarioPaths = config.scenarioPaths ?? [config.scenarioPath];
  const reports: IStandalonePlaytestReport[] = [];
  for (const scenarioPath of scenarioPaths) {
    reports.push(await runLogicPlaytest({ ...config, scenarioPath, scenarioPaths: undefined }));
  }
  return reports;
}

/** Ticks a step costs, without running it — the report's honest budget before anything advances. */
function tickBudget(step: IPlaytestScenario["steps"][number]): number {
  return playtestStepHoldTicks(step) + playtestStepWaitTicks(step);
}

function pressValues(press: string | readonly string[] | undefined): readonly string[] {
  if (press === undefined) return [];
  return typeof press === "string" ? [press] : press;
}

function subtract(
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): [number, number, number] {
  return [left[0] - right[0], left[1] - right[1], left[2] - right[2]];
}
