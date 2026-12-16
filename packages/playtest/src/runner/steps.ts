import { entityPosition, SCREENSHOT_TIMEOUT_MS } from "./shared.js";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PNG } from "pngjs";
import {
  evaluateRichPlaytestAssertions,
  loadPlaytestScenario,
  PLAYTEST_SOFTWARE_FRAME_HEADROOM_MS,
  playtestDiagnostic,
  playtestStepHoldTicks,
  playtestStepWaitTicks,
  type IPlaytestAssertionResult,
  type IPlaytestFootSlipObservation,
  type IPlaytestGamepad,
  type IPlaytestSightLineObservation,
  type IPlaytestObservationSnapshot,
  type IPlaytestObservations,
  type IPlaytestSampleRequest,
  type IPlaytestScenario,
  type IPlaytestTrivialityOptOut,
  type IPlaytestVisualElementRegionObservation,
  type IPlaytestVisualAssertion,
  type IPlaytestVisualRegionBounds,
  type PlaytestVec3,
} from "../index.js";
import {
  assertCaptureNotBlank,
  assertDesktopCaptureNotBlank,
  CaptureGuardError,
  type ICaptureFrameStats,
  inspectFrame,
} from "../capture.js";
import { chromium, type Browser, type CDPSession, type Page } from "playwright";

import { advanceTimeoutMs, connectPlaytestBridge, PlaytestBridgeError, softwareAdvanceTimeoutMs, type IPlaytestBridgeClient } from "./bridgeClient.js";
import { sampleElementVisibility } from "./sampling.js";
import {
  PERFORMANCE_BROWSER_ARGS,
  reconcileBrowserPointers,
  resolveBrowserArguments,
  softwareAdapterName,
} from "./browser.js";
import {
  provideDisplay,
  type IProvidedDisplay,
} from "./captureEnvironment.js";
import {
  acquireCaptureLock,
  decideLockPolicy,
  defaultCaptureLockRoot,
  detectCaptureConcurrency,
  isProcessAlive,
  type ICaptureLease,
} from "./captureLock.js";
import {
  finishFramebufferCoverageProbe,
  startFramebufferCoverageProbe,
} from "./framebufferCoverage.js";
import { HOST_PLAYTEST_OBSERVATION_FIELDS, STANDALONE_PLAYTEST_OBSERVATION_FIELDS } from "./observationFields.js";
import { aimAngles, yawPitchToQuaternion } from "../scenario/orientation.js";
import { MAX_FIXED_STEP_STARTUP_RETRIES, STOPPED_LOOP_ERROR } from "./shared.js";
import type { IRunStepSamples } from "./shared.js";
import { waitForResource } from "./wait-for-resource.js";
import { readPath } from "../assertion-report.js";
import { pathValuePass } from "../evaluators/measures.js";
import type { IPlaytestAdvanceUntilResource } from "../protocol.js";
import type { IPlaytestPathAssertion, IPlaytestResourceWait } from "../scenario.js";
export function collectTrivialityOptOuts(assertions: readonly IPlaytestAssertionResult[]): IPlaytestTrivialityOptOut[] {
  return assertions.flatMap(({ details, id }) => {
    if (details?.trivialityOptOut !== true) return [];
    const expected = details.expected;
    if (typeof expected !== "object" || expected === null || Array.isArray(expected)) return [];
    const reason = (expected as { allowTrivial?: unknown }).allowTrivial;
    return typeof reason === "string" ? [{ id, reason }] : [];
  });
}

/** Capture the largest rendered canvas bounds without waiting for locator screenshot stability. */
export async function captureVisualSurface(
  page: Page,
  artifactPath?: string,
): Promise<Buffer | undefined> {
  const canvases = page.locator("canvas");
  const sourceIndex = await canvases.evaluateAll((elements) => {
    let largestArea = 0;
    let largestIndex = -1;
    for (const [index, canvas] of (elements as HTMLCanvasElement[]).entries()) {
      const area = canvas.width * canvas.height;
      if (area > largestArea) {
        largestArea = area;
        largestIndex = index;
      }
    }
    return largestIndex;
  });
  if (sourceIndex < 0) return undefined;
  const canvas = canvases.nth(sourceIndex);
  const bounds = await canvas.boundingBox();
  if (
    bounds === null
    || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    || bounds.width <= 0
    || bounds.height <= 0
  ) return undefined;
  const content = await page.screenshot({ clip: bounds, timeout: SCREENSHOT_TIMEOUT_MS });
  if (artifactPath !== undefined) await writeFile(artifactPath, content);
  return content;
}

/** Hides every HTML overlay for one screenshot and leaves the canvases drawn. */
const CANVAS_ONLY_STYLE =
  "*:not(canvas) { visibility: hidden !important; } canvas { visibility: visible !important; }";

/**
 * The browser non-blank guard for a page screenshot. HTML labels count in the bright-pixel floor,
 * so a dark scene with a few glowing effects and bright labels fails it. On that failure alone,
 * the canvas is captured again with the DOM hidden and must pass the desktop rule (not uniform,
 * some content): a blank canvas under bright labels still fails.
 */
export async function assertBrowserCaptureNotBlank(
  page: Page,
  png: Buffer,
  label: string,
): Promise<ICaptureFrameStats> {
  try {
    return assertCaptureNotBlank(png, label);
  } catch (error) {
    if (!(error instanceof CaptureGuardError) || !error.reason.startsWith("bright pixel ratio"))
      throw error;
    const canvasOnly = await page.screenshot({
      style: CANVAS_ONLY_STYLE,
      timeout: SCREENSHOT_TIMEOUT_MS,
    });
    assertDesktopCaptureNotBlank(canvasOnly, `${label} (canvas only)`);
    return error.stats ?? inspectFrame(png);
  }
}

export async function sampleVisualElementBounds(
  page: Page,
  assertions: readonly IPlaytestVisualAssertion[],
): Promise<IPlaytestVisualElementRegionObservation[]> {
  const requested = assertions.flatMap((assertion, assertionIndex) => {
    const region = assertion.region;
    return region !== undefined && "element" in region
      ? [{ assertionIndex, element: region.element }]
      : [];
  });
  if (requested.length === 0) return [];
  const observations: IPlaytestVisualElementRegionObservation[] = [];
  for (const { assertionIndex, element } of requested) {
    const visibility = await sampleElementVisibility(page, element);
    observations.push({
      assertionIndex,
      ...(visibility.bounds === undefined ? {} : { bounds: visibility.bounds }),
      element,
      rendered: visibility.rendered,
    });
  }
  return observations;
}

export function buildObservations(candidate: Partial<IPlaytestObservations>): IPlaytestObservations {
  const observations = {} as IPlaytestObservations;
  for (const field of [...STANDALONE_PLAYTEST_OBSERVATION_FIELDS, ...HOST_PLAYTEST_OBSERVATION_FIELDS]) {
    const value = candidate[field as keyof IPlaytestObservations];
    if (value !== undefined) Object.assign(observations, { [field]: value });
  }
  return observations;
}

export function componentObservations(
  before: IPlaytestObservationSnapshot | undefined,
  after: IPlaytestObservationSnapshot | undefined,
): IPlaytestObservations["components"] {
  if (before?.components === undefined && after?.components === undefined) return undefined;
  const entities = new Set([...Object.keys(before?.components ?? {}), ...Object.keys(after?.components ?? {})]);
  return Object.fromEntries([...entities].map((entity) => {
    const beforeFields = before?.components?.[entity] ?? {};
    const afterFields = after?.components?.[entity] ?? {};
    const fields = new Set([...Object.keys(beforeFields), ...Object.keys(afterFields)]);
    return [entity, Object.fromEntries([...fields].map((field) => [field, {
      ...(beforeFields[field] === undefined ? {} : { before: beforeFields[field] }),
      ...(afterFields[field] === undefined ? {} : { after: afterFields[field] }),
    }]))];
  }));
}

export function screenshotObservations(
  before: Buffer | undefined,
  after: Buffer | undefined,
  scenario: IPlaytestScenario,
  captureFailure: { code: "TN_CAPTURE_BLANK"; label: string; reason: string } | undefined = undefined,
  elementRegions: readonly IPlaytestVisualElementRegionObservation[] = [],
): IPlaytestObservations["visual"] | undefined {
  if (after === undefined) return captureFailure === undefined ? undefined : { captureFailure };
  const afterPng = PNG.sync.read(after);
  const beforePng = before === undefined ? undefined : PNG.sync.read(before);
  const sameSize = beforePng !== undefined && beforePng.width === afterPng.width && beforePng.height === afterPng.height;
  let changedPixelRatio: number | undefined;
  if (sameSize && beforePng !== undefined) {
    let changed = 0;
    const pixels = afterPng.width * afterPng.height;
    for (let offset = 0; offset < afterPng.data.length; offset += 4) {
      const difference = Math.max(
        Math.abs(afterPng.data[offset]! - beforePng.data[offset]!),
        Math.abs(afterPng.data[offset + 1]! - beforePng.data[offset + 1]!),
        Math.abs(afterPng.data[offset + 2]! - beforePng.data[offset + 2]!),
      );
      if (difference > 8) changed += 1;
    }
    changedPixelRatio = changed / pixels;
  }
  const regions = (scenario.assert?.visual ?? [])
    .flatMap(({ region }) => region === undefined || "element" in region ? [] : [region])
    .map((region) => ({ ...region, ...regionMetrics(afterPng, region) }));
  const capturedElementRegions = elementRegions.map((captured) => {
    const region = scenario.assert?.visual?.[captured.assertionIndex]?.region;
    const metrics = captured.bounds === undefined || region === undefined
      ? {}
      : regionMetrics(afterPng, { ...captured.bounds, maxLuminance: region.maxLuminance });
    return { ...captured, ...metrics };
  });
  return {
    ...(changedPixelRatio === undefined ? {} : { changedPixelRatio }),
    ...(sameSize ? { comparisonSource: "before-after" } : {}),
    ...(capturedElementRegions.length === 0 ? {} : { elementRegions: capturedElementRegions }),
    ...(regions.length === 0 ? {} : { nonblankRegions: regions }),
    ...(captureFailure === undefined ? {} : { captureFailure }),
  };
}

export function regionMetrics(
  png: PNG,
  region: IPlaytestVisualRegionBounds & { maxLuminance?: number; minSharpness?: number },
): { darkPixelRatio: number; nonblankPixelRatio: number; sharpness?: number } {
  const x0 = Math.max(0, Math.floor(region.x));
  const y0 = Math.max(0, Math.floor(region.y));
  const x1 = Math.min(png.width, Math.ceil(region.x + region.width));
  const y1 = Math.min(png.height, Math.ceil(region.y + region.height));
  const pixels = Math.max(1, (x1 - x0) * (y1 - y0));
  let dark = 0;
  let nonblank = 0;
  const maximumLuminance = region.maxLuminance ?? 0.25;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const offset = (y * png.width + x) * 4;
      const alpha = png.data[offset + 3]! / 255;
      const luminance = (0.2126 * png.data[offset]! + 0.7152 * png.data[offset + 1]! + 0.0722 * png.data[offset + 2]!) / 255;
      if (alpha > 0 && luminance > 0.01) nonblank += 1;
      if (luminance <= maximumLuminance) dark += 1;
    }
  }
  return {
    darkPixelRatio: dark / pixels,
    nonblankPixelRatio: nonblank / pixels,
    ...(region.minSharpness === undefined ? {} : { sharpness: regionSharpness(png, x0, y0, x1, y1) }),
  };
}

/**
 * How much of the region's detail survives at full resolution: the variance of the 4-neighbour
 * luminance Laplacian at full size over the same at half size (2x2 box). In-focus 3D frames read
 * 0.39-0.61; a frame smeared by a post stage (motion blur at rest, a blur pass, a soft upscale) or
 * a surface with no detail reads 0.21-0.24, measured on the starter kits on 2026-10-24. A ratio,
 * so a dark or low-contrast scene is not called blurred for its contrast; a flat region reads 0.
 */
export function regionSharpness(png: PNG, x0: number, y0: number, x1: number, y1: number): number {
  const width = x1 - x0;
  const height = y1 - y0;
  const luma = new Float64Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = ((y0 + y) * png.width + x0 + x) * 4;
      luma[y * width + x] = 0.2126 * png.data[offset]! + 0.7152 * png.data[offset + 1]! + 0.0722 * png.data[offset + 2]!;
    }
  }
  const halfWidth = Math.floor(width / 2);
  const halfHeight = Math.floor(height / 2);
  const half = new Float64Array(halfWidth * halfHeight);
  for (let y = 0; y < halfHeight; y += 1) {
    for (let x = 0; x < halfWidth; x += 1) {
      const at = 2 * y * width + 2 * x;
      half[y * halfWidth + x] = (luma[at]! + luma[at + 1]! + luma[at + width]! + luma[at + width + 1]!) / 4;
    }
  }
  const coarse = laplacianVariance(half, halfWidth, halfHeight);
  return coarse === 0 ? 0 : laplacianVariance(luma, width, height) / coarse;
}

function laplacianVariance(luma: Float64Array, width: number, height: number): number {
  let sum = 0;
  let squares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const at = y * width + x;
      const value = luma[at - 1]! + luma[at + 1]! + luma[at - width]! + luma[at + width]! - 4 * luma[at]!;
      sum += value;
      squares += value * value;
      count += 1;
    }
  }
  return count === 0 ? 0 : squares / count - (sum / count) ** 2;
}

export async function runStep(
  page: Page,
  bridge: IPlaytestBridgeClient | undefined,
  step: IPlaytestScenario["steps"][number],
  viewport: IPlaytestScenario["viewport"],
  pathEntity: string | undefined,
  pathPositions: PlaytestVec3[],
  inputState: StepInputState,
  movementSampleRequest: IPlaytestSampleRequest | undefined,
  finalStep: boolean,
  subject?: string,
  liveClock = false,
  cpuWindow?: (advance: () => Promise<void>) => Promise<void>,
  /** Advances the step's ticks itself, in place of the batched advance below. */
  stepWindow?: (ticks: number) => Promise<void>,
  /** Sight-line samples collected at the same cadence as path positions, when the scenario asserts one. */
  sightLine?: { entity: string; samples: IPlaytestSightLineObservation[] },
  /** Scenario-level drawn-frame cadence: one rendered frame every this many of the step's ticks. */
  drawEvery?: number,
  /** PRD-987: widen frame/advance hang detection on a declared software adapter (SwiftShader). */
  software = false,
): Promise<IRunStepSamples> {
  // A step's own cadence: the count starts at zero here, so every step draws its first tick and
  // then every `drawEvery`th, whatever the step's length. Absent, ticks advance undrawn.
  const draw = drawEvery === undefined ? undefined : { every: drawEvery, ticks: 0 };
  const wait = (frames: number) =>
    waitFrames(page, frames, software ? softwareAdvanceTimeoutMs(frames) : undefined);
  if (step.waitForResource !== undefined) {
    if (bridge === undefined || movementSampleRequest === undefined) {
      throw new PlaytestBridgeError(playtestDiagnostic(
        "TN_PLAYTEST_OBSERVATION_UNAVAILABLE",
        `Resource wait for '${step.waitForResource.id}.${step.waitForResource.path}' has no resource observer.`,
        "Expose runtime.resources from the playtest bridge before waiting on a resource.",
        { capability: "runtime.resources", path: `resources.${step.waitForResource.id}.${step.waitForResource.path}` },
      ));
    }
    const wait = step.waitForResource;
    // A declared software adapter has a frame budget far slower than a hardware GPU; a state
    // transition that is only slower under SwiftShader must not fail the scenario's own wait.
    const timeoutMs =
      step.timeoutMs === undefined || !software
        ? step.timeoutMs
        : step.timeoutMs + PLAYTEST_SOFTWARE_FRAME_HEADROOM_MS;
    if (timeoutMs === undefined) {
      throw new PlaytestBridgeError(playtestDiagnostic(
        "TN_PLAYTEST_OBSERVATION_UNAVAILABLE",
        `Resource wait for '${wait.id}.${wait.path}' has no timeout.`,
        "Validate the scenario with timeoutMs as a positive integer no greater than 300000.",
      ));
    }
    const after = await waitForResource({
      advance: !liveClock && bridge.description.capabilities.includes("runtime.fixedStep")
        ? async () => { await advanceFixedStep(page, bridge, 1, false, draw, undefined, undefined, software); }
        : undefined,
      id: wait.id,
      path: wait.path,
      predicate: wait,
      poll: () => bridge.sample({ entities: [], include: ["resources"], resources: [wait.id] }),
      sample: () => bridge.sample(movementSampleRequest),
      timeoutMs,
    });
    return { afterInput: after, afterStep: after, inputDriven: false };
  }
  if (step.kind === "click") {
    await executeClickStep(page, bridge, step, viewport);
    await waitForPointerLockSettle(page);
    const frames = Math.max(step.waitFrames ?? 0, step.waitTicks ?? 0, 1);
    if (bridge?.description.capabilities.includes("runtime.fixedStep") === true && step.waitTicks !== undefined) {
      await advanceFixedStep(page, bridge, step.waitTicks, false, draw, undefined, undefined, software);
    } else {
      await wait(frames);
    }
    return { afterInput: undefined, afterStep: undefined, inputDriven: false };
  }
  if (step.kind === "aimAt") {
    await executeAimAtStep(bridge, step, subject);
  }
  if (step.pointerPosition !== undefined) {
    await page.mouse.move(
      step.pointerPosition.x * viewport.width,
      step.pointerPosition.y * viewport.height,
    );
    if (step.pointerPosition.buttons !== undefined) {
      await setPointerButtons(page, inputState, step.pointerPosition.buttons);
    }
  }
  if (step.pointers !== undefined) {
    await setBrowserPointers(page, inputState, step.pointers, viewport);
  }
  if (step.media !== undefined) {
    await page.emulateMedia({
      ...(step.media.colorScheme === undefined ? {} : { colorScheme: step.media.colorScheme }),
      ...(step.media.reducedMotion === undefined ? {} : { reducedMotion: step.media.reducedMotion }),
    });
  }
  if (step.wheel !== undefined) {
    await page.mouse.move((step.wheel.x ?? 0.5) * viewport.width, (step.wheel.y ?? 0.5) * viewport.height);
    await page.mouse.wheel(step.wheel.deltaX ?? 0, step.wheel.deltaY);
    // Chromium schedules the wheel DOM event for the next frame. Let that one Playwright
    // transport event reach the game's listener before deterministic ticks sample input.
    await wait(1);
  }
  if (step.gamepad !== undefined) {
    await setPlaytestGamepad(page, step.gamepad);
  }
  const press = step.press;
  if (typeof press === "string") {
    await page.keyboard.down(press);
    inputState.heldKeys.add(press);
  } else if (press !== undefined) {
    for (const key of inputState.heldKeys) {
      if (!press.includes(key)) {
        await page.keyboard.up(key);
        inputState.heldKeys.delete(key);
      }
    }
    for (const key of press) {
      if (!inputState.heldKeys.has(key)) {
        await page.keyboard.down(key);
        inputState.heldKeys.add(key);
      }
    }
  }
  const inputDriven = playtestStepDrivesMovement(step, inputActive(inputState));
  const frames = (step.holdFrames ?? 0) + (step.waitFrames ?? 0);
  const fixedStep = bridge?.description.capabilities.includes("runtime.fixedStep") === true;
  const ticks = playtestStepHoldTicks(step, 0) + playtestStepWaitTicks(step) + (fixedStep ? frames : 0);
  const authoredTicks = playtestStepHoldTicks(step, 0) + playtestStepWaitTicks(step);
  if (authoredTicks > 0 && !fixedStep) {
    // A tick step counts fixed-step ticks, never wall clock. Falling back to `waitFrames` here
    // makes it count display refresh instead — a different unit, silently substituted, with the
    // scenario still reporting the tick count it asked for. The harness's rule is that a lane it
    // cannot observe is named rather than approximated.
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_UNSUPPORTED_ON_TARGET",
      `Step '${step.label ?? step.kind}' counts ${authoredTicks} fixed-step tick(s), and this bridge does not advertise 'runtime.fixedStep'.`,
      "Advertise runtime.fixedStep from the bridge so ticks are deterministic, or author the step in waitFrames/holdFrames, which are display frames and say so.",
    ));
  }
  if (stepWindow !== undefined) {
    await stepWindow(ticks);
  } else if (cpuWindow !== undefined) {
    if (step.kind !== "wait" || step.waitTicks !== 1000 || ticks < 1000 || !fixedStep || bridge === undefined || liveClock) {
      throw new Error("TN_PLAYTEST_CPU_WINDOW_FAILED: measurement requires a fixed-step 1000-tick WAIT");
    }
    // Input-release ticks precede the WAIT window; its samples and release settling follow it.
    if (ticks > 1000)
      await advanceFixedStep(page, bridge, ticks - 1000, false, undefined, undefined, undefined, software);
    await cpuWindow(async () => {
      await advanceFixedStep(page, bridge, 1000, true, undefined, undefined, undefined, software);
    });
    await wait(1);
    await samplePathPosition(bridge, pathEntity, pathPositions);
    await sampleSightLine(bridge, sightLine);
  } else if (ticks > 0 && fixedStep) {
    await advanceStepTicks(page, bridge!, step, ticks, draw, pathEntity, pathPositions, sightLine, software);
  } else {
    await wait(Math.max(frames, ticks, 1));
    await samplePathPosition(bridge, pathEntity, pathPositions);
    await sampleSightLine(bridge, sightLine);
  }
  const afterInput = bridge === undefined || movementSampleRequest === undefined
    ? undefined
    : await bridge.sample(movementSampleRequest);
  let afterStep = afterInput;
  if (press !== undefined && step.release) {
    const released = typeof press === "string" ? [press] : [...inputState.heldKeys];
    for (const key of released) {
      await page.keyboard.up(key);
      inputState.heldKeys.delete(key);
    }
    // Let the game loop observe the release before a following step presses the
    // same key again. Without this frame, adjacent steps are indistinguishable
    // from one continuous hold to input latches.
    if (!finalStep) {
      if (bridge?.description.capabilities.includes("runtime.fixedStep") === true) {
        await advanceFixedStep(page, bridge, 1, false, draw, undefined, undefined, software);
      } else {
        await wait(1);
      }
      if (bridge !== undefined && movementSampleRequest !== undefined) {
        afterStep = await bridge.sample(movementSampleRequest);
      }
    }
  }
  if (step.pointerPosition?.buttons !== undefined && step.release) {
    await setPointerButtons(page, inputState, 0);
  }
  if (step.pointers !== undefined && step.release) {
    await setBrowserPointers(page, inputState, [], viewport);
    if (bridge?.description.capabilities.includes("runtime.fixedStep") === true) {
      await advanceFixedStep(page, bridge, 1, false, draw, undefined, undefined, software);
    } else {
      await wait(1);
    }
    if (bridge !== undefined && movementSampleRequest !== undefined) {
      afterStep = await bridge.sample(movementSampleRequest);
    }
  }
  if (step.gamepad !== undefined && step.release) {
    // A released pad is still connected and centred: a game reading `navigator.getGamepads` sees the
    // same device with nothing held, so a released button latches as `justReleased`, not as unplugged.
    await setPlaytestGamepad(page, { buttons: [], axes: [] });
    if (bridge?.description.capabilities.includes("runtime.fixedStep") === true) {
      await advanceFixedStep(page, bridge, 1, false, draw, undefined, undefined, software);
    } else {
      await wait(1);
    }
    if (bridge !== undefined && movementSampleRequest !== undefined) {
      afterStep = await bridge.sample(movementSampleRequest);
    }
  }
  return { afterInput, afterStep, inputDriven };
}

/**
 * Pointer lock is granted asynchronously after the click that requests it. Fixed-step ticking can
 * finish the step's `waitTicks` before the browser delivers `pointerlockchange`, so a following
 * relative-mouse step arrives while `pointer.captured` is still false and the camera never turns.
 * Let the browser settle the lock first; a click that requests no lock pays the bounded wait once.
 */
const POINTER_LOCK_SETTLE_MS = 250;

async function waitForPointerLockSettle(page: Page): Promise<void> {
  if (typeof page.evaluate !== "function") return;
  await page
    .evaluate(
      (timeoutMs) =>
        new Promise<void>((resolve) => {
          if (document.pointerLockElement !== null) return resolve();
          let settled = false;
          const finish = (): void => {
            if (settled) return;
            settled = true;
            document.removeEventListener("pointerlockchange", finish);
            resolve();
          };
          document.addEventListener("pointerlockchange", finish);
          setTimeout(finish, timeoutMs);
        }),
      POINTER_LOCK_SETTLE_MS,
    )
    .catch(() => undefined);
}

async function executeClickStep(
  page: Page,
  bridge: IPlaytestBridgeClient | undefined,
  step: IPlaytestScenario["steps"][number],
  viewport: IPlaytestScenario["viewport"],
): Promise<void> {
  const target = step.at;
  if (target === undefined) {
    throw clickError(
      "Click step has no target.",
      "Declare at as viewport pixels ({ x, y }) or a registered entity ({ entity }).",
    );
  }
  const point = "entity" in target
    ? await entityClickPoint(bridge, target.entity)
    : "element" in target
      ? await elementClickPoint(page, target.element)
      : { x: target.x, y: target.y };
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y) || point.x < 0 || point.y < 0
    || point.x > viewport.width || point.y > viewport.height) {
    throw clickError(
      `Click target resolves outside the ${viewport.width}x${viewport.height} viewport at (${point.x}, ${point.y}).`,
      "Use viewport pixel coordinates inside the scenario viewport, or register an entity visible to the bridge.",
    );
  }
  if (typeof page.mouse?.move !== "function" || typeof page.mouse?.down !== "function" || typeof page.mouse?.up !== "function") {
    throw clickError(
      "The selected playtest target has no browser pointer transport for a click step.",
      "Run the scenario on a target with pointer input, or replace click with a supported input step.",
    );
  }
  await page.mouse.move(point.x, point.y);
  await page.mouse.down({ button: "left" });
  await page.mouse.up({ button: "left" });
}

/** The centre of a visible DOM element, read off the live page rather than a layout guess. */
async function elementClickPoint(
  page: Page,
  element: { id?: string; selector?: string },
): Promise<{ x: number; y: number }> {
  const selector = element.id === undefined ? (element.selector ?? "") : `#${cssEscapeId(element.id)}`;
  const box = await page.locator(selector).first().boundingBox().catch(() => null);
  if (box === null || box.width <= 0 || box.height <= 0) {
    throw clickError(
      `Click target element '${selector}' is not on the page or has no visible box.`,
      "Name an element the page renders at this step, by id or CSS selector.",
    );
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** `CSS.escape` for an id, so an id with punctuation still selects exactly that element. */
function cssEscapeId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/gu, (character) => `\\${character}`);
}

async function entityClickPoint(
  bridge: IPlaytestBridgeClient | undefined,
  entity: string,
): Promise<{ x: number; y: number }> {
  if (bridge === undefined) {
    throw clickError(
      `Click target entity '${entity}' cannot be resolved without a playtest bridge.`,
      "Install the playtest bridge and register the clickable entity, or use explicit viewport pixels.",
    );
  }
  const snapshot = await bridge.sample({ entities: [entity] });
  const bounds = snapshot.entities?.find((candidate) => candidate.id === entity)?.bounds;
  if (bounds === undefined) {
    throw clickError(
      `Click target entity '${entity}' has no observed screen bounds.`,
      "Register a visible entity with the playtest bridge, or use explicit viewport pixels.",
    );
  }
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

function clickError(message: string, instruction: string): PlaytestBridgeError {
  return new PlaytestBridgeError(playtestDiagnostic(
    "TN_PLAYTEST_UNSUPPORTED_ON_TARGET",
    message,
    instruction,
  ));
}

/**
 * The runner-native aim: yaw/pitch are computed from the subject's CURRENT sampled
 * position toward the target and applied through the setup channel as quaternion data.
 * No CDP mouse events, no OS-focus dependency, and one scenario file can hold several
 * labelled aims — that is why zone contrast no longer needs two files.
 */
async function executeAimAtStep(
  bridge: IPlaytestBridgeClient | undefined,
  step: IPlaytestScenario["steps"][number],
  subject?: string,
): Promise<void> {
  const fail = (message: string, instruction: string): PlaytestBridgeError =>
    new PlaytestBridgeError(playtestDiagnostic("TN_PLAYTEST_SETUP_UNAPPLIED", message, instruction));
  if (bridge === undefined) {
    throw fail(
      "Step kind 'aimAt' samples and steers the subject through the playtest bridge, but none is installed.",
      "Install the playtest bridge, or replace the aimAt step with an explicit setup rotation.",
    );
  }
  if (subject === undefined) {
    throw fail(
      "Step kind 'aimAt' has no subject to aim; the scenario must declare one.",
      "Declare scenario.subject so aimAt knows which player start to steer.",
    );
  }
  try {
    const snapshot = await bridge.sample({ entities: [subject] });
    const from = entityPosition(snapshot, subject);
    if (from === undefined) {
      throw new Error(`the subject '${subject}' was not observed, so no aim direction can be computed`);
    }
    const target = step.target;
    if (target === undefined) {
      // Unreachable through the validator, which requires an aimAt target at load.
      throw new Error("the aimAt step declared no target");
    }
    let targetPoint: PlaytestVec3;
    if ("entity" in target) {
      const targetSnapshot = await bridge.sample({ entities: [target.entity] });
      const resolved = entityPosition(targetSnapshot, target.entity);
      if (resolved === undefined) {
        throw new Error(`the aim target entity '${target.entity}' was not observed`);
      }
      targetPoint = resolved;
    } else {
      // An xz target names a horizontal direction at the subject's own height unless an
      // explicit pitch overrides it.
      targetPoint = [target.x, from[1], target.z];
    }
    const derived = aimAngles(from, targetPoint);
    const rotation = yawPitchToQuaternion(derived.yaw, step.pitch ?? derived.pitch);
    await bridge.applySetup({ entities: [{ entity: subject, transform: { rotation } }] });
  } catch (error) {
    if ((error as object) instanceof PlaytestBridgeError) throw error;
    throw fail(
      `The aimAt step could not apply: ${error instanceof Error ? error.message : String(error)}`,
      "Register the subject and any aim-target entity with the bridge, and keep the target off the subject's own position.",
    );
  }
}

/**
 * A step's draw cadence: one rendered frame every `every` ticks. `ticks` counts what the step has
 * already advanced, so a later call (the 10-tick path cadence) continues the same phase.
 */
export interface IFixedStepDraw {
  every: number;
  ticks: number;
}

/** Path and sight-line samples land every this many ticks of a step, and after its last tick. */
export const PATH_SAMPLE_TICKS = 10;
/** The most ticks one bridge request runs: about ten seconds of a 60 Hz game, well inside its timeout. */
export const MAX_ADVANCE_BATCH_TICKS = 600;

/** In-page sampling for one `advanceFixedStep`: `offset` is the step's ticks already run. */
export interface IFixedStepSample {
  every: number;
  offset: number;
  onSamples: (samples: IPlaytestObservationSnapshot[]) => void;
  request: IPlaytestSampleRequest;
}

/**
 * A step's ticks. A bridge advertising `runtime.advanceBatch` runs them in as few requests as the
 * draw cadence allows and takes path and sight-line samples in the page; one without it keeps the
 * host-side 10-tick sample loop. `untilResource` ends the step on the tick its predicate holds.
 */
async function advanceStepTicks(
  page: Page,
  bridge: IPlaytestBridgeClient,
  step: IPlaytestScenario["steps"][number],
  ticks: number,
  draw: IFixedStepDraw | undefined,
  pathEntity: string | undefined,
  pathPositions: PlaytestVec3[],
  sightLine: { entity: string; samples: IPlaytestSightLineObservation[] } | undefined,
  software = false,
): Promise<void> {
  const batched = bridge.description.capabilities.includes("runtime.advanceBatch");
  const until = step.untilResource;
  if (until !== undefined && !batched) {
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_UNSUPPORTED_ON_TARGET",
      `Step '${step.label ?? step.kind}' stops on resource '${until.id}.${until.path}', and this bridge does not advertise 'runtime.advanceBatch'.`,
      "Run the step on a bridge that advances batches (the @threenative/playtest Three.js bridge does), or drop untilResource and count the ticks.",
    ));
  }
  const sampled = pathEntity !== undefined || sightLine !== undefined;
  if (!batched) {
    // A loaded visual scene can compile or stream enough work during one tick to exceed a request's
    // bounded budget, so a bridge that cannot batch keeps a short request per sample point.
    for (let index = 0; index < ticks; index += PATH_SAMPLE_TICKS) {
      await advanceFixedStep(
        page,
        bridge,
        Math.min(PATH_SAMPLE_TICKS, ticks - index),
        false,
        draw,
        undefined,
        undefined,
        software,
      );
      await samplePathPosition(bridge, pathEntity, pathPositions);
      await sampleSightLine(bridge, sightLine);
    }
    return;
  }
  const sample: IFixedStepSample | undefined = !sampled
    ? undefined
    : {
        every: PATH_SAMPLE_TICKS,
        offset: 0,
        onSamples: (samples) => {
          for (const snapshot of samples) {
            if (pathEntity !== undefined) {
              const position = entityPosition(snapshot, pathEntity);
              if (position !== undefined) pathPositions.push(position);
            }
            if (sightLine !== undefined && snapshot.sightLine !== undefined) sightLine.samples.push(snapshot.sightLine);
          }
        },
        request: {
          ...(pathEntity === undefined ? { entities: [] } : { entities: [pathEntity] }),
          ...(sightLine === undefined ? {} : { sightLine: { entity: sightLine.entity } }),
        },
      };
  const ran = await advanceFixedStep(page, bridge, ticks, false, draw, sample, until, software);
  // The host-side loop sampled after its last, partial group too; a multiple of ten was sampled in the page.
  if (sampled && ran % PATH_SAMPLE_TICKS !== 0) {
    await samplePathPosition(bridge, pathEntity, pathPositions);
    await sampleSightLine(bridge, sightLine);
  }
  if (until !== undefined && ran >= ticks) {
    const snapshot = await bridge.sample({ entities: [], include: ["resources"], resources: [until.id] });
    const value = readPath(snapshot.resources?.[until.id], until.path);
    if (!pathValuePass(until as IPlaytestPathAssertion, value)) {
      throw new PlaytestBridgeError(playtestDiagnostic(
        "TN_PLAYTEST_UNTIL_UNREACHED",
        `Step '${step.label ?? step.kind}' ran all ${ticks} tick(s) and resource '${until.id}.${until.path}' never met ${JSON.stringify(until)}; last value ${JSON.stringify(value) ?? "undefined"}.`,
        "Give the step enough ticks for the change, or fix the producer of that resource.",
        { path: `resources.${until.id}.${until.path}` },
      ));
    }
  }
}

/**
 * The core bridge is installed before an async scene load completes, so its describe/ready
 * handshake can finish one browser frame before the fixed-step loop starts. Retry only that
 * exact startup race; a stopped loop that does not recover remains a runner failure.
 */
export async function advanceFixedStep(
  page: Page,
  bridge: { advance(ticks: number, options?: Parameters<IPlaytestBridgeClient["advance"]>[1]): Promise<number | undefined | void> },
  ticks: number,
  render = false,
  draw?: IFixedStepDraw,
  sample?: IFixedStepSample,
  untilResource?: IPlaytestResourceWait,
  software = false,
): Promise<number> {
  const frameBudget = software ? softwareAdvanceTimeoutMs(1) : undefined;
  if (!Number.isInteger(ticks) || ticks <= 0)
    throw new Error("advance ticks must be a positive integer.");
  // A measurement that couples updates to world draws asks for a drawn frame per tick and lets the
  // HUD paint between ticks. Every other run of undrawn ticks goes in one request, up to the next
  // drawn tick of the scenario's cadence and at most MAX_ADVANCE_BATCH_TICKS (the request's timeout
  // scales with its ticks): a 12 000-tick step used to cost 12 000 round trips. A component that
  // samples a GPU readback lands one sample per drawn frame, so a cadence still splits the batch.
  // A live clock answers a request with the ticks its own pump ran: two per frame at 30 fps on a
  // 60 Hz step. Count those, or a held key stays down for twice its ticks (PRD-752). A pump that
  // reports nothing counts as the request, so the loop always ends.
  for (let tick = 0; tick < ticks; ) {
    // `render` is the same mechanism at every tick; a cadence draws the first tick of each group.
    const drawn = render || (draw !== undefined && draw.ticks % draw.every === 0);
    const request = drawn
      ? 1
      : Math.min(ticks - tick, MAX_ADVANCE_BATCH_TICKS, draw === undefined ? MAX_ADVANCE_BATCH_TICKS : draw.every - (draw.ticks % draw.every));
    const options = {
      ...(drawn ? { render: true } : {}),
      ...(sample === undefined
        ? {}
        : { onSamples: sample.onSamples, sample: { every: sample.every, offset: sample.offset + tick, request: sample.request } }),
      ...(untilResource === undefined ? {} : { untilResource: untilResource as IPlaytestAdvanceUntilResource }),
    };
    let ran = request;
    for (let attempt = 0; ; attempt += 1) {
      try {
        const advanced = Object.keys(options).length === 0 ? await bridge.advance(request) : await bridge.advance(request, options);
        ran = typeof advanced === "number" && advanced >= 1 ? advanced : request;
        break;
      } catch (error) {
        if (
          !(error instanceof Error)
          || !error.message.includes(STOPPED_LOOP_ERROR)
          || attempt >= MAX_FIXED_STEP_STARTUP_RETRIES
        )
          throw error;
        await waitFrames(page, 1, frameBudget);
      }
    }
    tick += ran;
    if (draw !== undefined) draw.ticks += ran;
    // A short count under a resource stop is the predicate's tick: the step ends there.
    if (untilResource !== undefined && ran < request) return tick;
    if (drawn && tick < ticks) await waitFrames(page, 1, frameBudget);
  }
  return ticks;
}

export type StepInputState = {
  heldKeys: Set<string>;
  pointerButtons: number;
  pointers: Map<number, { buttons: number; id: number; x: number; y: number }>;
  touchSession?: CDPSession;
};

export function playtestStepDrivesMovement(
  step: IPlaytestScenario["steps"][number],
  hasHeldInput: boolean,
): boolean {
  if (step.kind === "click") return false;
  const hasNewInput = typeof step.press === "string"
    ? step.press.length > 0
    : (step.press?.length ?? 0) > 0
      || step.gamepad !== undefined
      || step.pointerPosition !== undefined
      || (step.pointers?.length ?? 0) > 0;
  return hasNewInput || (step.press === undefined && step.gamepad === undefined && step.pointers === undefined && step.pointerPosition === undefined && hasHeldInput);
}

/**
 * Points the page's scripted pad at `state`. The override that reads it is installed before
 * navigation (`browserSession.ts`), because a game samples `navigator.getGamepads` from its first
 * frame; a scenario without a `gamepad` step never calls this and keeps the browser's own pads.
 */
export async function setPlaytestGamepad(
  page: Pick<Page, "evaluate">,
  state: IPlaytestGamepad,
): Promise<void> {
  await page.evaluate((next) => {
    // A startup retry reloads the page, which wipes a global; session storage survives it.
    globalThis.sessionStorage?.setItem("tn-playtest-gamepad", JSON.stringify(next));
    (globalThis as { __tnPlaytestGamepad?: unknown }).__tnPlaytestGamepad = next;
    // A game that forwards pads to a worker starts polling on `gamepadconnected`, exactly as the
    // browser announces a real pad; without this the worker's map never samples one.
    globalThis.dispatchEvent(new Event("gamepadconnected"));
  }, state);
}

export function inputActive(inputState: StepInputState): boolean {
  return inputState.heldKeys.size > 0 || inputState.pointerButtons !== 0 || inputState.pointers.size > 0;
}

export async function setBrowserPointers(
  page: Page,
  inputState: StepInputState,
  next: NonNullable<IPlaytestScenario["steps"][number]["pointers"]>,
  viewport: IPlaytestScenario["viewport"],
): Promise<void> {
  const changes = reconcileBrowserPointers(inputState.pointers, next);
  if (next.some(({ buttons }) => buttons !== undefined && buttons !== 1)) {
    throw new Error("Browser touch injection supports buttons=1 only.");
  }
  inputState.touchSession ??= await page.context().newCDPSession(page);
  const session = inputState.touchSession;
  const points = (pointers: typeof next) => pointers.map((pointer) => ({
    force: 1,
    id: pointer.id,
    radiusX: 1,
    radiusY: 1,
    x: pointer.x * viewport.width,
    y: pointer.y * viewport.height,
  }));
  const removed = changes.filter(({ type }) => type === "pointerup").map(({ pointer }) => pointer);
  const added = changes.filter(({ type }) => type === "pointerdown").map(({ pointer }) => pointer);
  const moved = changes.filter(({ type }) => type === "pointermove").map(({ pointer }) => pointer);
  if (removed.length > 0) {
    await session.send("Input.dispatchTouchEvent", {
      touchPoints: points(removed),
      type: "touchEnd",
    });
  }
  if (added.length > 0) {
    await session.send("Input.dispatchTouchEvent", { touchPoints: points(added), type: "touchStart" });
  }
  if (moved.length > 0) {
    await session.send("Input.dispatchTouchEvent", { touchPoints: points(moved), type: "touchMove" });
  }
  inputState.pointers = new Map(next.map((pointer) => [pointer.id, {
    buttons: pointer.buttons ?? 1,
    id: pointer.id,
    x: pointer.x,
    y: pointer.y,
  }]));
}

export const POINTER_BUTTONS = [
  { button: "left", mask: 1 },
  { button: "right", mask: 2 },
  { button: "middle", mask: 4 },
] as const;

export async function setPointerButtons(
  page: Page,
  inputState: StepInputState,
  buttons: number,
): Promise<void> {
  const supportedMask = POINTER_BUTTONS.reduce((mask, entry) => mask | entry.mask, 0);
  if ((buttons & ~supportedMask) !== 0) {
    throw new Error(`Playtest pointer button mask ${buttons} is not supported by Playwright.`);
  }
  for (const entry of POINTER_BUTTONS) {
    if ((inputState.pointerButtons & entry.mask) !== 0 && (buttons & entry.mask) === 0) {
      await page.mouse.up({ button: entry.button });
    }
  }
  for (const entry of POINTER_BUTTONS) {
    if ((inputState.pointerButtons & entry.mask) === 0 && (buttons & entry.mask) !== 0) {
      await page.mouse.down({ button: entry.button });
    }
  }
  inputState.pointerButtons = buttons;
}

/**
 * Advances one tick at a time and records where the subject and each named foot are after every
 * tick. The 10-tick path cadence cannot see a stride, so a footSlip step pays one round trip per tick.
 */
export async function sampleFootSlip(
  page: Page,
  bridge: IPlaytestBridgeClient,
  ticks: number,
  label: string,
  entity: string,
  feet: string[],
): Promise<IPlaytestFootSlipObservation> {
  const samples: IPlaytestFootSlipObservation["samples"] = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    await advanceFixedStep(page, bridge, 1);
    const snapshot = await bridge.sample({ entities: [entity], include: ["entities"], sceneNodes: feet.map((name) => ({ limit: 1, name })) });
    samples.push({
      body: entityPosition(snapshot, entity) ?? null,
      feet: feet.map((_name, index) => snapshot.sceneNodes?.[index]?.nodes[0]?.position ?? null),
    });
  }
  return { entity, feet, label, samples };
}

/** Asks the bridge where the camera's line to the entity goes; a bridge that cannot answer leaves no sample. */
export async function sampleSightLine(
  bridge: IPlaytestBridgeClient | undefined,
  sightLine: { entity: string; samples: IPlaytestSightLineObservation[] } | undefined,
): Promise<void> {
  if (bridge === undefined || sightLine === undefined) return;
  const snapshot = await bridge.sample({ sightLine: { entity: sightLine.entity } });
  if (snapshot.sightLine !== undefined) sightLine.samples.push(snapshot.sightLine);
}

export async function samplePathPosition(
  bridge: IPlaytestBridgeClient | undefined,
  entity: string | undefined,
  positions: PlaytestVec3[],
): Promise<void> {
  if (bridge === undefined || entity === undefined) return;
  const snapshot = await bridge.sample({ entities: [entity] });
  const position = entityPosition(snapshot, entity);
  if (position !== undefined) positions.push(position);
}

export async function sampleAfterTransition(
  page: Page,
  bridge: IPlaytestBridgeClient | undefined,
  request: IPlaytestSampleRequest,
  software = false,
): Promise<IPlaytestObservationSnapshot | undefined> {
  if (bridge === undefined) return undefined;
  // UI intents cross a message boundary before the game performs its scene goto. Give that
  // boundary one rendered frame to settle before recording the terminal resources snapshot.
  // PRD-987: on a declared software adapter one rendered frame can take well over 20 s.
  await waitFrames(page, 1, software ? softwareAdvanceTimeoutMs(1) : undefined);
  return bridge.sample(request);
}

export async function waitFrames(page: Page, frames: number, timeoutMs?: number): Promise<void> {
  if (frames <= 0) return;
  let budgetMs: number;
  if (timeoutMs === undefined) {
    budgetMs = advanceTimeoutMs(frames);
  } else if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    // An expired or malformed budget must not start a fresh deadline.
    throw new PlaytestBridgeError(playtestDiagnostic(
      "TN_PLAYTEST_OPERATION_TIMEOUT",
      `waitFrames requested ${frames} frame(s) but the supplied remaining budget of ${String(timeoutMs)}ms is not a positive, finite value.`,
      "Check that the page is producing requestAnimationFrame callbacks; the wait cannot complete while rendering is stalled.",
    ));
  } else {
    budgetMs = timeoutMs;
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      page.evaluate((count) => new Promise<void>((resolveFrame) => {
        const schedule = (globalThis as unknown as {
          requestAnimationFrame(callback: () => void): number;
        }).requestAnimationFrame;
        let remaining = count;
        const next = () => {
          remaining -= 1;
          if (remaining <= 0) resolveFrame();
          else schedule(next);
        };
        schedule(next);
      }), frames),
      new Promise<void>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new PlaytestBridgeError(playtestDiagnostic(
          "TN_PLAYTEST_OPERATION_TIMEOUT",
          `waitFrames requested ${frames} frame(s) exceeded ${budgetMs}ms.`,
          "Check that the page is producing requestAnimationFrame callbacks; the wait cannot complete while rendering is stalled.",
        ))), budgetMs);
      }),
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/** Private opt-in, like CPU windows: one pose per fresh runner/process, deterministic prefix. */

/**
 * Warmup is one wait, as it was before, with a budget that grows with its frames. A software
 * rasteriser can take over ten seconds a frame, so a fixed allowance cut the warmup short, while a
 * frame that never arrives still fails within the budget instead of hanging the run.
 */
const WARMUP_FIRST_FRAME_BUDGET_MS = 15_000;
const WARMUP_FRAME_BUDGET_MS = 20_000;
export async function waitWarmupFrames(page: Page, frames: number): Promise<void> {
  await waitFrames(page, frames, WARMUP_FIRST_FRAME_BUDGET_MS + frames * WARMUP_FRAME_BUDGET_MS);
}

export function completionWindowLabel(scenario: Pick<IPlaytestScenario, "steps">, target: string, live: boolean,
  raw = process.env.TN_PLAYTEST_COMPLETION_WINDOW_LABEL): string | undefined {
  if (raw === undefined) return undefined;
  const step = scenario.steps.at(-1);
  if (!raw || !["browser", "desktop"].includes(target) || live || process.env.TN_PLAYTEST_CPU_WINDOW_LABELS !== undefined
    || scenario.steps.filter((entry) => entry.label === raw).length !== 1 || step?.label !== raw || step.kind !== "wait"
    || step.waitForResource !== undefined || step.lifecycle !== undefined || step.press !== undefined
    || step.pointerPosition !== undefined || step.pointers !== undefined || step.wheel !== undefined || step.media !== undefined)
    throw new Error("TN_PLAYTEST_COMPLETION_WINDOW_FAILED: requires a unique final plain WAIT, deterministic browser/desktop prefix, and no CPU windows");
  return raw;
}

/** Admission settings only; physical display identity remains an external acceptance gate. */
export function completionWindowEnvironment(target: "browser" | "desktop", headless: boolean): string {
  if ((target === "browser" && headless) || (target === "desktop" && process.env.TN_PLAYER_VSYNC !== "0")
    || (process.platform === "linux" && (process.env.TN_PLAYTEST_HOST_DISPLAY !== "1" || !process.env.DISPLAY?.trim())))
    throw new Error("TN_PLAYTEST_COMPLETION_WINDOW_FAILED: requires headed browser/VSYNC=0 native and explicit session display");
  return process.env.DISPLAY ?? "platform-default";
}

export interface ICompletionWindow {
  label: string;
  setupSnapshot?: IPlaytestObservationSnapshot;
  provenance?: { requestedDisplay: string; qualified: false; browserArgs?: readonly string[]; nativeVsync?: string };
  metric: "application-completion-interval";
  clock: "wall-clock";
  source: string;
  timebase: string;
  epoch: number;
  startTick: number;
  startMs: number;
  endMs: number;
  durationMs: number;
  intervalCount: number;
  dropped: { min: number; max: number };
  completionIntervalP50Ms: number;
  samples: { sequence: number; completedAtMs: number }[];
}

/** Poll raw producer timestamps; never drive ticks, clamp intervals, or substitute physics delta. */
export async function measureCompletionWindow(label: string,
  mode: (value: "fixed-step" | "wall-clock") => Promise<unknown>,
  poll: () => Promise<unknown>, release: () => Promise<void>): Promise<ICompletionWindow> {
  const fail = (reason: string): never => { throw new Error(`TN_PLAYTEST_COMPLETION_WINDOW_FAILED: ${reason}`); };
  const bounded = async <T>(operation: () => Promise<T>, timeoutMs = 5000): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try { return await Promise.race([operation(), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("TN_PLAYTEST_COMPLETION_WINDOW_FAILED: operation timeout")), timeoutMs);
    })]); } finally { clearTimeout(timer); }
  };
  const minimumFrames = Number(process.env.TN_PLAYTEST_COMPLETION_WINDOW_MIN_FRAMES ?? 101);
  const timeoutMs = Number(process.env.TN_PLAYTEST_COMPLETION_WINDOW_TIMEOUT_MS ?? 10000);
  if (!Number.isSafeInteger(minimumFrames) || minimumFrames < 1 || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1)
    fail("invalid completion frame count or timeout");
  const samples: ICompletionWindow["samples"] = [];
  let previous: { sequence: number; completedAtMs: number } | undefined;
  let failure: unknown;
  let failed = false;
  let result: ICompletionWindow | undefined;
  let firstMs: number | undefined;
  let epoch: number | undefined;
  let source: string | undefined;
  let timebase: string | undefined;
  let minimumDropped: number | undefined;
  let maximumDropped = 0;
  try {
    const negotiated = await bounded(() => mode("wall-clock")) as { mode?: string; tick?: number; epoch?: number };
    if (negotiated?.mode !== "wall-clock" || !Number.isSafeInteger(negotiated.tick)
      || !Number.isSafeInteger(negotiated.epoch) || negotiated.epoch! < 0) fail("clock negotiation unavailable");
    epoch = negotiated.epoch;
    const deadline = Date.now() + timeoutMs;
    measurement: while (Date.now() <= deadline) {
      const value = await bounded(poll, Math.max(1, deadline - Date.now())) as { clock?: { mode?: string }; epoch?: number; valid?: boolean; dropped?: number;
        source?: string; timebase?: string; samples?: ICompletionWindow["samples"] };
      if (!value || value.clock?.mode !== "wall-clock" || value.valid !== true || !Number.isSafeInteger(value.dropped) || value.dropped! < 0
        || !Number.isSafeInteger(value.epoch) || value.epoch! < 0 || !Array.isArray(value.samples)
        || !["present-return", "render-callback-return"].includes(value.source ?? "")
        || value.timebase !== (value.source === "present-return" ? "steady-clock-ms" : "performance-now-ms"))
        fail("missing, invalid or truncated completion observation");
      if ((previous === undefined && value.dropped !== 0) || value.dropped! < maximumDropped) fail("missing initial completions or decreasing eviction count");
      minimumDropped ??= value.dropped;
      maximumDropped = value.dropped!;
      if (value.epoch !== epoch || (source !== undefined && (value.source !== source || value.timebase !== timebase))) fail("observation epoch/source changed");
      epoch = value.epoch; source = value.source; timebase = value.timebase;
      let inSnapshot: number | undefined;
      let snapshotTime: number | undefined;
      for (const sample of value.samples!) {
        if (!sample || !Number.isSafeInteger(sample.sequence) || sample.sequence <= 0 || !Number.isFinite(sample.completedAtMs) || sample.completedAtMs < 0
          || (inSnapshot !== undefined && (sample.sequence !== inSnapshot + 1 || sample.completedAtMs <= snapshotTime!))) fail("invalid completion sequence/timestamp");
        inSnapshot = sample.sequence; snapshotTime = sample.completedAtMs;
        if (previous && sample.sequence <= previous.sequence) {
          if (sample.sequence === previous.sequence && sample.completedAtMs !== previous.completedAtMs) fail("completion changed after publication");
          continue;
        }
        if (previous && (sample.sequence !== previous.sequence + 1 || sample.completedAtMs <= previous.completedAtMs)) fail("completion gap or nonpositive interval");
        previous = sample;
        firstMs ??= sample.completedAtMs;
        if (sample.completedAtMs < firstMs + 2000) continue;
        samples.push({ sequence: sample.sequence, completedAtMs: sample.completedAtMs });
        if (sample.completedAtMs - samples[0]!.completedAtMs >= 5000) {
          if (samples.length < 101) fail("fewer than 100 complete intervals");
          if (samples.length < minimumFrames) continue;
          const intervals = samples.slice(1).map((entry, index) => entry.completedAtMs - samples[index]!.completedAtMs).sort((a, b) => a - b);
          result = { label, metric: "application-completion-interval", clock: "wall-clock", source: source!, timebase: timebase!, epoch: epoch!,
            startTick: negotiated.tick!, startMs: samples[0]!.completedAtMs, endMs: sample.completedAtMs,
            durationMs: sample.completedAtMs - samples[0]!.completedAtMs, intervalCount: intervals.length, dropped: { min: minimumDropped!, max: maximumDropped },
            completionIntervalP50Ms: (intervals[Math.floor((intervals.length - 1) / 2)]! + intervals[Math.floor(intervals.length / 2)]!) / 2, samples };
          break measurement;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (result === undefined) fail("missing five-second duration coverage");
  } catch (error) { failed = true; failure = error; }
  const errors: unknown[] = [];
    try {
      const restored = await bounded(() => mode("fixed-step")) as { mode?: string };
      if (restored?.mode !== "fixed-step") fail("clock restoration unavailable");
    } catch (error) { errors.push(error); }
    try { await bounded(release); } catch (error) { errors.push(error); }
  if (errors.length) throw new AggregateError(failed ? [failure, ...errors] : errors, "TN_PLAYTEST_COMPLETION_WINDOW_FAILED: cleanup failed");
  if (failed) throw failure;
  return result!;
}
