import type { IPlaytestPointer } from "../scenario.js";

// Several scenarios in one batch open overlapping browser windows on one virtual display. Chromium
// treats the covered windows as occluded and throttles their rAF to ~1 Hz, so a startup gate that
// waits for sustained frames never reveals inside its deadline (survival-horror hit 180 s on three
// of four parallel scenarios while the top window passed in 41 s). Keep every window rendering.
const UNTHROTTLED_WINDOW_ARGS = [
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
  "--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling",
] as const;

export const WEBGPU_BROWSER_ARGS = [
  "--ozone-platform=x11",
  ...UNTHROTTLED_WINDOW_ARGS,
  "--enable-unsafe-webgpu",
  "--disable-gpu-sandbox",
  // SwiftShader compiles rain's startup pipelines for 15 s on a 4-vCPU runner. Chromium's GPU
  // watchdog kills a GPU task past 10 s (exit RESULT_CODE_HUNG), the device is lost and the cover
  // never lifts (run 49690075514). A real hang still ends in the runner's own operation timeout.
  "--disable-gpu-watchdog",
  "--ignore-gpu-blocklist",
  // Keep Vulkan available on both hardware and software adapters.
  "--enable-features=Vulkan",
  // No forced ANGLE/Vulkan (--use-angle=vulkan --use-vulkan --disable-vulkan-surface): on a KDE
  // Xwayland host display it blacked out the sky while the same NVIDIA adapter drew it without them.
] as const;

/**
 * WebGL from SwiftShader: a playtest lane that has a browser but no GPU.
 *
 * A hosted container (or a SwiftShader-only CI box) has no adapter for WebGPU to reach, and the
 * WebGPU recipe's device is lost at the first present — `TN_PLAYTEST_PAGE_CRASHED` on a run that
 * never had a chance. Chromium's own software WebGL rasteriser has no device to lose, so the game
 * boots, ticks and draws, slowly. It is a *logic and layout* lane, not render evidence, and the
 * report says which renderer it measured.
 *
 * `--enable-unsafe-swiftshader` is explicit on purpose: since Chromium 121 a software WebGL
 * context is refused unless this feature is named, and the refusal surfaces as a game that could
 * not create a context rather than as the recipe's problem.
 *
 * `--disable-blink-features=WebGPU` asks for the WebGPU feature to be off. Measured on Chromium
 * 1255 it does **not** remove `navigator.gpu`; the page sees the object and `requestAdapter()`
 * answers "No available adapters.", which is what turns a WebGPU-first engine onto its WebGL path
 * here. The flag stays because versions that do honour it remove the feature outright, and the
 * lane must not depend on which one it meets. What this recipe guarantees either way is the one
 * thing the WebGPU lane cannot: no device to lose.
 */
export const WEBGL_SOFTWARE_BROWSER_ARGS = [
  "--ozone-platform=x11",
  ...UNTHROTTLED_WINDOW_ARGS,
  "--use-gl=angle",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--ignore-gpu-blocklist",
  "--disable-blink-features=WebGPU",
] as const;

export type BrowserRecipe = "webgl-software" | "webgpu";

export const BROWSER_RECIPES: readonly BrowserRecipe[] = ["webgpu", "webgl-software"];

/** The Chromium arguments a named recipe contributes; an unknown name is the caller's error. */
export function recipeBrowserArgs(recipe: BrowserRecipe): readonly string[] {
  return recipe === "webgl-software" ? WEBGL_SOFTWARE_BROWSER_ARGS : WEBGPU_BROWSER_ARGS;
}

/** Allow performance probes to sample render work instead of Xvfb's compositor cadence. */
export const PERFORMANCE_BROWSER_ARGS = [
  "--disable-frame-rate-limit",
  "--disable-gpu-vsync",
] as const;

/**
 * What a run adds for its measurements. A frame-time assertion unthrottles only the private Xvfb,
 * whose compositor timer would pace the frames. On a real display the gated rAF interval must stay
 * the display's cadence: unthrottled, a game faster than 60 fps read the swapchain's back-pressure
 * (one ~17 ms wait every few callbacks) as a 17.5 ms interval p95. The completion window measures
 * unthrottled completion on the session display by design.
 *
 * A game drawing from a worker (PRD-752) keeps the frame-rate limit: Xvfb's compositor does not
 * pace a worker's OffscreenCanvas frames, and `--disable-frame-rate-limit` throttled them (the
 * shooter presented 36 ms frames with it, 16.7 ms without), the opposite of its effect on a page.
 */
export function measurementBrowserArgs(
  performance: boolean,
  completion: boolean,
  display: "real" | "virtual",
  gameThread: "page" | "worker" = "page",
): readonly string[] {
  const args = completion || (performance && display === "virtual") ? PERFORMANCE_BROWSER_ARGS : [];
  return gameThread === "worker" ? args.filter((argument) => argument !== "--disable-frame-rate-limit") : args;
}

export function resolveBrowserArguments(browserArgs: readonly string[] | undefined): string[] {
  return [...(browserArgs ?? [])];
}

const SOFTWARE_ADAPTER =
  /swiftshader|llvmpipe|lavapipe|softwarerasterizer|software adapter|basic render/i;

/**
 * Name a software adapter from what `adapter.info` reported. Every field is searched because
 * which one carries the giveaway depends on the platform: Linux Dawn puts `swiftshader` in
 * `architecture`, Mesa reports `llvmpipe` in `description`, and a headless Windows run says
 * `Microsoft Basic Render Driver` in `device`.
 */
export function softwareAdapterName(adapter: Readonly<Record<string, string>> | undefined): string | undefined {
  if (adapter === undefined) return undefined;
  for (const value of Object.values(adapter)) {
    if (typeof value === "string" && SOFTWARE_ADAPTER.test(value)) return value;
  }
  return undefined;
}

export interface IBrowserPointerChange {
  isPrimary: boolean;
  pointer: Required<IPlaytestPointer>;
  type: "pointerdown" | "pointermove" | "pointerup";
}

export function reconcileBrowserPointers(
  previous: ReadonlyMap<number, Required<IPlaytestPointer>>,
  next: readonly IPlaytestPointer[],
): IBrowserPointerChange[] {
  const normalized = new Map(next.map((pointer) => [pointer.id, {
    buttons: pointer.buttons ?? 1,
    id: pointer.id,
    x: pointer.x,
    y: pointer.y,
  }]));
  const previousPrimary = previous.keys().next().value;
  const nextPrimary = normalized.keys().next().value;
  const changes: IBrowserPointerChange[] = [];
  for (const pointer of previous.values()) {
    if (!normalized.has(pointer.id)) {
      changes.push({ isPrimary: pointer.id === previousPrimary, pointer: { ...pointer, buttons: 0 }, type: "pointerup" });
    }
  }
  for (const pointer of normalized.values()) {
    const old = previous.get(pointer.id);
    if (old === undefined) {
      changes.push({ isPrimary: pointer.id === nextPrimary, pointer, type: "pointerdown" });
    } else if (old.x !== pointer.x || old.y !== pointer.y || old.buttons !== pointer.buttons) {
      changes.push({ isPrimary: pointer.id === nextPrimary, pointer, type: "pointermove" });
    }
  }
  return changes;
}
