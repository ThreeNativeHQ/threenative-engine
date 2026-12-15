import {
  PLAYTEST_BRIDGE_GLOBAL,
  PLAYTEST_ASSERTION_REGISTRY,
  PLAYTEST_ADVANCE_TICK_BUDGET_MS,
  PLAYTEST_PROTOCOL_LIMITS,
  PLAYTEST_SOFTWARE_FRAME_HEADROOM_MS,
  PLAYTEST_STARTUP_COMPILE_BUDGET_MS,
  PLAYTEST_STARTUP_READY_TIMEOUT_MS,
  PLAYTEST_PROTOCOL_VERSION,
  assertJsonSafe,
  jsonByteLength,
  missingPlaytestCapabilities,
  playtestDiagnostic,
  unknownPlaytestCapabilities,
  type IPlaytestBridgeDescription,
  type IPlaytestBridgeReady,
  type IPlaytestObservationSnapshot,
  type IPlaytestProtocolDiagnostic,
  type IPlaytestSampleRequest,
  type IPlaytestScenario,
  type IPlaytestSetupApplication,
  type IPlaytestSetupConfirmation,
  type IPlaytestSetupRequest,
  requiredPlaytestCapabilities,
} from "../index.js";
import type { Page } from "playwright";

import { laneOfScenarioTarget, PLAYTEST_LANES, type PlaytestLane } from "../lanes.js";
import { HOST_PLAYTEST_OBSERVATION_FIELDS, STANDALONE_PLAYTEST_OBSERVATION_FIELDS } from "./observationFields.js";
import { setupApplication as resolveSetupApplication } from "./setup-confirmation.js";
import { composeScenarioSetupRequest } from "./setup-request.js";
import { requestedSetupRecords } from "./shared.js";

const STANDALONE_OBSERVATION_FIELD_SET: readonly string[] = STANDALONE_PLAYTEST_OBSERVATION_FIELDS;
const HOST_OBSERVATION_FIELD_SET: readonly string[] = HOST_PLAYTEST_OBSERVATION_FIELDS;

const BROWSER_CAPABILITIES = [
  "browser.canvas",
  "browser.console",
  "browser.dom",
  "browser.input",
  "browser.network",
  "browser.screenshot",
  "browser.trace",
  "runtime.diagnostics",
  "runtime.ui",
] as const;

/** The only seam between assertion orchestration and an application bridge. */
export interface IBridgeTransport {
  readonly capabilities: readonly string[];
  call<T>(method: string, argument?: unknown, timeoutMs?: number, options?: unknown): Promise<T>;
  close(): Promise<void>;
  waitForBridge(timeoutMs: number): Promise<boolean>;
}

/**
 * The budget for one `advance` call: the round-trip allowance plus time for the ticks themselves.
 *
 * Every other bridge method is a request and a reply, so `operationTimeoutMs` fits. `advance` runs
 * the game loop N times before replying, so its honest bound grows with N. Fixed at 5 s it failed
 * `starter-game-over` — 600 ticks in one call — on a two-core runner, and reported it as
 * `TN_PLAYTEST_OPERATION_TIMEOUT`, which reads as a hung page rather than a slow one.
 */
export function advanceTimeoutMs(
  ticks: number,
  perTickMs: number = PLAYTEST_ADVANCE_TICK_BUDGET_MS,
  headroomMs = 0,
): number {
  const requested = Number.isFinite(ticks) && ticks > 0 ? ticks : 0;
  // The base covers first-use compilation, not just a round trip. `warmupFrames` advances before
  // the startup wait, so the shortest advance in a scenario is also the one most likely to be the
  // call during which the game compiles its shaders and pipelines — 10 ticks exceeded 7500ms on a
  // two-core runner, which is ~750ms a tick against the ~100ms a tick that steady state costs.
  // STARTUP_COMPILE_BUDGET_MS is the framework's own bound on that work, so an advance that can
  // overlap it has to allow for it rather than assume steady state.
  return (
    PLAYTEST_PROTOCOL_LIMITS.operationTimeoutMs +
    PLAYTEST_STARTUP_COMPILE_BUDGET_MS +
    headroomMs +
    requested * perTickMs
  );
}

/** One advance/frame budget on a declared software adapter (PRD-987). */
export function softwareAdvanceTimeoutMs(ticks: number): number {
  return advanceTimeoutMs(ticks, PLAYTEST_ADVANCE_TICK_BUDGET_MS, PLAYTEST_SOFTWARE_FRAME_HEADROOM_MS);
}

export class PlaytestBridgeError extends Error {
  constructor(readonly diagnostic: IPlaytestProtocolDiagnostic) {
    super(diagnostic.message);
  }
}

export interface IPlaytestBridgeClient {
  /** `render: true` draws a world frame per tick; the default advances without drawing. Browser bridges only. */
  /** Resolves with the ticks the game reported running, which a live clock can put above `ticks`. */
  /**
   * `untilResource` ends the batch on the first tick its predicate holds; the reply says how many ran.
   * `sample` takes in-page samples during the batch and hands them to `onSamples`.
   */
  advance(
    ticks: number,
    options?: import("../protocol.js").IPlaytestAdvanceOptions & { onSamples?: (samples: IPlaytestObservationSnapshot[]) => void },
  ): Promise<number | undefined>;
  applySetup(request: IPlaytestSetupRequest): Promise<void>;
  close(): Promise<void>;
  drainEvents(limit?: number): Promise<import("../protocol.js").JsonValue[]>;
  description: IPlaytestBridgeDescription;
  /** Setup applied before the handshake released a held game, when the scenario declared setup. */
  setupApplication?: IPlaytestSetupApplication;
  /** Re-reads the bridge's readiness, including startup progress when it reports any. */
  readiness(): Promise<IPlaytestBridgeReady>;
  /** Draws the current world once without advancing it. Requires `runtime.renderOnly`. */
  renderOnly(): Promise<void>;
  /** Milliseconds the game's own fixedStep took across every advance so far; 0 from a bridge that does not report it. */
  simulationMs?(): number;
  sample(request: IPlaytestSampleRequest): Promise<IPlaytestObservationSnapshot>;
}

export class PlaywrightTransport implements IBridgeTransport {
  readonly capabilities = BROWSER_CAPABILITIES;

  constructor(
    private readonly page: Page,
    private readonly operationTimeoutMs: number = PLAYTEST_PROTOCOL_LIMITS.operationTimeoutMs,
  ) {}

  async call<T>(method: string, argument?: unknown, timeoutMs?: number, options?: unknown): Promise<T> {
    return bridgeCall<T>(this.page, method, argument, timeoutMs ?? this.operationTimeoutMs, options);
  }

  async close(): Promise<void> {}

  async waitForBridge(timeoutMs: number): Promise<boolean> {
    return this.page
      .waitForFunction((globalName) => globalName in globalThis, PLAYTEST_BRIDGE_GLOBAL, {
        timeout: timeoutMs,
      })
      .then(() => true)
      .catch(() => false);
  }
}

export async function connectPlaytestBridge(
  page: Page,
  scenario: IPlaytestScenario,
  timeoutMs: number = PLAYTEST_PROTOCOL_LIMITS.operationTimeoutMs,
  software = false,
): Promise<IPlaytestBridgeClient | undefined> {
  // The transport keeps the operation budget; the bridge wait gets the startup one. They were the
  // same value, which meant an application's whole first-use compilation had to fit inside a
  // request/response round trip.
  return connectPlaytestBridgeTransport(
    new PlaywrightTransport(page, timeoutMs),
    scenario,
    bridgeWaitTimeoutMs(timeoutMs, software),
    "browser",
    software,
  );
}

/**
 * How long to wait for the page to install its playtest bridge — and for the handshake to answer.
 *
 * The bridge appears during application startup, not during a request/response round trip, so
 * `operationTimeoutMs` is the wrong budget for it by construction — the same mistake, in the same
 * direction, as timing a bulk `advance` with it. On a software-rendered two-core runner the
 * scaffolded starter spends seconds in first-use compilation before the bridge exists, and the run
 * was reported as `TN_PLAYTEST_BRIDGE_MISSING` with `frames: 0`: not a page without a bridge, a
 * page that had not finished booting yet.
 *
 * One operation plus the startup budget, matching `advanceTimeoutMs`. A page that genuinely
 * installs no bridge still fails with the same diagnostic, just later.
 */
export function bridgeWaitTimeoutMs(
  operationMs: number = PLAYTEST_PROTOCOL_LIMITS.operationTimeoutMs,
  software = false,
): number {
  const budget = operationMs + PLAYTEST_STARTUP_COMPILE_BUDGET_MS;
  // PRD-987: a declared software adapter (SwiftShader) may still be compiling the page long after
  // the compile bound — rain's terrain cook plus pipeline compile exceeded 20s on a hosted runner
  // and was reported as TN_PLAYTEST_BRIDGE_MISSING with frames: 0 while the page was still booting.
  // The bridge wait on that lane gets the full startup readiness window instead.
  return software ? Math.max(budget, PLAYTEST_STARTUP_READY_TIMEOUT_MS) : budget;
}

export async function connectPlaytestBridgeTransport(
  transport: IBridgeTransport,
  scenario: IPlaytestScenario,
  timeoutMs: number = bridgeWaitTimeoutMs(),
  target?: string,
  software = false,
): Promise<IPlaytestBridgeClient | undefined> {
  const required = requiredPlaytestCapabilities(scenario, target);
  const bridgeRequired = missingPlaytestCapabilities(required, transport.capabilities);
  const exists = await transport.waitForBridge(timeoutMs);
  if (!exists) {
    if (bridgeRequired.length === 0) {
      return undefined;
    }
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_BRIDGE_MISSING",
      `Scenario requires semantic capabilities but '${PLAYTEST_BRIDGE_GLOBAL}' is not installed.`,
      "Install an adapter before application startup and register the asserted entities.",
    ));
  }
  const setupApplication = scenario.setup === undefined
    ? undefined
    : await applySetupBeforeDescribe(transport, scenario);
  // The handshake answers while the page is still booting, so it gets the startup budget for the
  // same reason `waitForBridge` does. Left on the plain operation budget it equalled the
  // first-use compile bound exactly, and `tower-defense` timed out on `ready` at `frames: 0` —
  // a software-GPU shader compile that ran out of time inside a request and a reply.
  // It also waits on the start scene's `load()`, which the scenario's own throttled link sizes
  // (Midway: 139.5 MB, 30 s at 40 Mbps), so it gets the whole startup window. `waitForBridge` keeps
  // the short budget: a page with no bridge still fails fast.
  const handshakeMs = Math.max(timeoutMs, PLAYTEST_STARTUP_READY_TIMEOUT_MS);
  const description = await transport.call<IPlaytestBridgeDescription>("describe", undefined, handshakeMs);
  const unknown = unknownPlaytestCapabilities(description.capabilities);
  if (unknown.length > 0) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_BRIDGE_CAPABILITY_UNKNOWN",
      `Bridge advertises capability '${unknown[0]}' that runner protocol ${PLAYTEST_PROTOCOL_VERSION} does not define.`,
      `Remove '${unknown[0]}' from the bridge description or register it in PLAYTEST_CAPABILITY_REGISTRY before running the scenario.`,
      { capability: unknown[0] },
    ));
  }
  if (description.protocolVersion !== PLAYTEST_PROTOCOL_VERSION) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_BRIDGE_INCOMPATIBLE",
      `Bridge protocol ${description.protocolVersion} is incompatible with runner protocol ${PLAYTEST_PROTOCOL_VERSION}.`,
      "Install matching @threenative/playtest and adapter package versions.",
    ));
  }
  const ready = await transport.call<IPlaytestBridgeReady>("ready", undefined, handshakeMs);
  if (!ready.ready) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_BRIDGE_NOT_READY",
      `Playtest bridge is not ready${ready.reason === undefined ? "." : `: ${ready.reason}`}`,
      "Wait for scene, camera, renderer, and entity registration before exposing bridge readiness.",
    ));
  }
  const missing = missingPlaytestCapabilities(required, [
    ...transport.capabilities,
    ...description.capabilities,
  ]);
  if (missing.length > 0) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_CAPABILITY_MISSING",
      `Scenario requires missing capability '${missing[0]}'.`,
      `Register a provider for '${missing[0]}' or remove the assertion that requires it.`,
      { capability: missing[0] },
    ));
  }
  const unavailable = unavailableObservation(scenario, laneOfRun(scenario, target));
  if (unavailable !== undefined) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_OBSERVATION_UNAVAILABLE",
      `Assertion '${unavailable.assertion}' requires observation '${unavailable.path}', but this runner does not produce it.`,
      unavailable.reason,
      { path: unavailable.path },
    ));
  }
  let simulationMs = 0;
  return {
    advance: async (ticks, options) => {
      const { onSamples, ...wire } = options ?? {};
      // Scaled by the work requested, not fixed. See PLAYTEST_ADVANCE_TICK_BUDGET_MS.
      const result = await transport.call<{ samples?: unknown; simulationMs?: unknown; ticks?: unknown } | undefined>(
        "advance",
        ticks,
        software ? softwareAdvanceTimeoutMs(ticks) : advanceTimeoutMs(ticks),
        options === undefined ? undefined : wire,
      );
      if (wire.sample !== undefined) {
        // Asked for samples and got none is a bridge that ignored the request, not an empty path.
        if (!Array.isArray(result?.samples)) throw new Error("Bridge advance ignored its sample request; it must advertise runtime.advanceBatch only when it samples in the batch.");
        onSamples?.(result.samples as IPlaytestObservationSnapshot[]);
      }
      if (typeof result?.simulationMs === "number" && Number.isFinite(result.simulationMs)) simulationMs += result.simulationMs;
      return typeof result?.ticks === "number" ? result.ticks : undefined;
    },
    applySetup: async (request) => {
      assertBoundedPayload(request);
      await transport.call("applySetup", request);
    },
    close: () => transport.close(),
    drainEvents: async (limit) => {
      const events = await transport.call<import("../protocol.js").JsonValue[]>("drainEvents", limit);
      if (!Array.isArray(events)) throw new Error("Bridge drainEvents must return an array.");
      assertBoundedPayload(events);
      return events;
    },
    description,
    ...(setupApplication === undefined ? {} : { setupApplication }),
    readiness: () => transport.call<IPlaytestBridgeReady>("ready"),
    renderOnly: async () => {
      await transport.call("renderOnly");
    },
    simulationMs: () => simulationMs,
    sample: async (request) => {
      assertBoundedPayload(request);
      const snapshot = await transport.call<IPlaytestObservationSnapshot>("sample", request);
      assertBoundedPayload(snapshot);
      return snapshot;
    },
  };
}

async function applySetupBeforeDescribe(
  transport: IBridgeTransport,
  scenario: IPlaytestScenario,
): Promise<IPlaytestSetupApplication> {
  const requested = requestedSetupRecords(scenario);
  try {
    const request = await composeScenarioSetupRequest({
      sample: async (sampleRequest) => {
        assertBoundedPayload(sampleRequest);
        const snapshot = await transport.call<IPlaytestObservationSnapshot>("sample", sampleRequest);
        assertBoundedPayload(snapshot);
        return snapshot;
      },
    }, scenario);
    assertBoundedPayload(request);
    const confirmation = await transport.call<IPlaytestSetupConfirmation | undefined>(
      "applySetup",
      request,
    );
    return resolveSetupApplication(requested, confirmation);
  } catch (error) {
    if (error instanceof PlaytestBridgeError) throw error;
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_SETUP_UNAPPLIED",
      `Scenario setup could not apply: ${error instanceof Error ? error.message : String(error)}`,
      "Register every placed entity with the playtest bridge before the run, or correct the placement.",
    ));
  }
}

function unavailableObservation(
  scenario: IPlaytestScenario,
  lane: PlaytestLane,
): { assertion: string; path: string; reason: string } | undefined {
  for (const entry of PLAYTEST_ASSERTION_REGISTRY) {
    if (scenario.assert?.[entry.kind] === undefined) continue;
    if (!entry.supportedOn.includes(lane)) {
      return {
        assertion: entry.kind,
        path: entry.observationPath,
        reason: `Assertion '${entry.kind}' is not supported on the ${lane} lane; it runs on: ${entry.supportedOn.join(", ")}.`,
      };
    }
    for (const path of requiredObservationPaths(scenario, entry.kind, entry.observationPath)) {
      if (HOST_OBSERVATION_FIELD_SET.includes(path)) continue;
      if (!STANDALONE_OBSERVATION_FIELD_SET.includes(path)) {
        return {
          assertion: entry.kind,
          path,
          reason: `The standalone runner does not produce an ${path} observation required by this assertion.`,
        };
      }
    }
  }
  const movement = scenario.assert?.movement;
  if (movement !== undefined) {
    const effectLogAssertion = movement.notFacing !== undefined
      ? "movement.notFacing"
      : movement.notFacingPosition !== undefined
        ? "movement.notFacingPosition"
        : movement.facesMovementWithinDegrees !== undefined
          ? "movement.facesMovementWithinDegrees"
          : movement.minResolvedAxisDelta !== undefined
            ? "movement.minResolvedAxisDelta"
            : undefined;
    if (effectLogAssertion !== undefined) {
      return {
        assertion: effectLogAssertion,
        path: "effectLog",
        reason: "The standalone runner does not produce an effect log.",
      };
    }
  }
  return undefined;
}

/** The lane this run executes on: the runner's own name for it, else the scenario file's `target`. */
function laneOfRun(scenario: IPlaytestScenario, target: string | undefined): PlaytestLane {
  const named = PLAYTEST_LANES.find((lane) => lane === target);
  return named ?? laneOfScenarioTarget(scenario.target);
}

function requiredObservationPaths(
  scenario: IPlaytestScenario,
  kind: string,
  defaultPath: string,
): readonly string[] {
  const movementStep = scenario.assert?.movement?.reachesPositionWithin?.atStep;
  if (kind === "movement" && movementStep !== undefined && scenario.steps.at(-1)?.label !== movementStep) {
    return ["effectLogSeries"];
  }
  if (kind === "contacts" && scenario.assert?.contacts?.some(({ atStep }) => atStep !== undefined) === true) {
    return ["physicsDebugSeries"];
  }
  return [defaultPath];
}

function assertBoundedPayload(value: unknown): void {
  assertJsonSafe(value);
  if (jsonByteLength(value) > PLAYTEST_PROTOCOL_LIMITS.maxPayloadBytes) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_PAYLOAD_TOO_LARGE",
      `Bridge payload exceeds ${PLAYTEST_PROTOCOL_LIMITS.maxPayloadBytes} bytes.`,
      "Request fewer entities or return smaller provider observations.",
    ));
  }
}

/**
 * The page global that keeps a pending bridge promise reachable while Chromium awaits it.
 *
 * `Runtime.awaitPromise` holds the awaited promise weakly. A major GC while a call waits on
 * engine work — the start scene's `load()` before setup can name its entities, a long `advance` —
 * collected it and the run failed with Playwright's "Resulting promise was garbage collected."
 * Rooting the promise in the page until it settles makes the collector leave it alone.
 */
export const PENDING_BRIDGE_OPERATIONS_GLOBAL = "__THREENATIVE_PLAYTEST_PENDING_OPERATIONS__";

async function bridgeCall<T = void>(
  page: Page,
  method: string,
  argument?: unknown,
  timeoutMs: number = PLAYTEST_PROTOCOL_LIMITS.operationTimeoutMs,
  options?: unknown,
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      page.evaluate(
        ({ argument, globalName, method, options, pendingOperationsGlobal }) => {
          const bridge = (globalThis as Record<string, unknown>)[globalName] as Record<string, unknown> | undefined;
          const operation = bridge?.[method];
          if (typeof operation !== "function") {
            throw new Error(`Bridge operation '${method}' is unavailable.`);
          }
          const result: unknown = operation.call(bridge, argument, options);
          if (result === null || (typeof result !== "object" && typeof result !== "function")) return result;
          if (typeof (result as { then?: unknown }).then !== "function") return result;
          const host = globalThis as Record<string, unknown>;
          const pending = (host[pendingOperationsGlobal] as Set<unknown> | undefined) ?? new Set<unknown>();
          host[pendingOperationsGlobal] = pending;
          pending.add(result);
          const forget = (): boolean => pending.delete(result);
          void (result as Promise<unknown>).then(forget, forget);
          return result;
        },
        {
          argument,
          globalName: PLAYTEST_BRIDGE_GLOBAL,
          method,
          options,
          pendingOperationsGlobal: PENDING_BRIDGE_OPERATIONS_GLOBAL,
        },
      ) as Promise<T>,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new PlaytestBridgeError(playtestDiagnostic(
          "TN_PLAYTEST_OPERATION_TIMEOUT",
          `Bridge operation '${method}' exceeded ${timeoutMs}ms.`,
          "Bound the provider work or return a smaller observation payload.",
        ))), timeoutMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}
