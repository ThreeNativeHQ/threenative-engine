import { afterEach, describe, expect, it, vi } from "vitest";
import { frameStats, limitVerdict, shortcutLabel } from "../src/dev-menu-panel.js";
import {
  DEV_MENU_DEFAULTS,
  DEV_MENU_STORAGE_KEY,
  devMenuLog,
  fallbackNotice,
  installDevMenu,
  isShortcut,
  latestDevMenuReport,
  noteDevMenuReport,
  onDevMenuReport,
  readDevMenuSettings,
  routeDevMenuToPage,
  runningEngine,
  uninstallDevMenu,
} from "../src/dev-menu.js";

type Verdict = Parameters<typeof limitVerdict>[0];
const summary = (mean: number) => ({ max: mean, mean, p50: mean, p95: mean, p99: mean });
const window = (over: Partial<Verdict> & { render?: number; update?: number } = {}): Verdict => ({
  drawnFps: 30,
  frame: summary(4),
  longTasks: { available: true, count: 0, longestMs: 0, afterFirstFrameMs: 0 },
  phases: {
    hostGap: summary(0),
    overlay: summary(0),
    render: summary(over.render ?? 0),
    residual: summary(0),
    ui: summary(0),
    update: summary(over.update ?? 0),
  },
  targetFps: 60,
  ...over,
});
const stored = (value: string | null) =>
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => (key === DEV_MENU_STORAGE_KEY ? value : null),
  });

const page = () => ({
  addEventListener: vi.fn(),
  body: {},
  getElementById: () => null,
  removeEventListener: vi.fn(),
});

afterEach(() => {
  uninstallDevMenu();
  vi.unstubAllGlobals();
});

describe("developer menu settings", () => {
  it("uses the defaults when nothing is stored or the entry is damaged", () => {
    stored(null);
    expect(readDevMenuSettings()).toEqual(DEV_MENU_DEFAULTS);
    for (const damaged of ["{", "null", "7", '{"menu":{"code":"KeyK"},"video":"yes"}']) {
      stored(damaged);
      expect(readDevMenuSettings()).toEqual(DEV_MENU_DEFAULTS);
    }
  });

  it("keeps a stored shortcut and the default of the other one", () => {
    const record = { alt: true, code: "KeyR", ctrl: false, meta: false, shift: false };
    stored(JSON.stringify({ record, video: false }));
    expect(readDevMenuSettings()).toEqual({ menu: DEV_MENU_DEFAULTS.menu, record, video: false });
  });

  it("refuses a plain game key and a bare modifier", () => {
    const plain = { alt: false, code: "KeyW", ctrl: false, meta: false, shift: false };
    expect(isShortcut(plain)).toBe(false);
    expect(isShortcut({ ...plain, shift: true })).toBe(false);
    expect(isShortcut({ ...plain, code: "ControlLeft", ctrl: true })).toBe(false);
    expect(isShortcut({ ...plain, code: "F9" })).toBe(true);
    expect(isShortcut({ ...plain, ctrl: true })).toBe(true);
  });

  it("names the default shortcuts as a keyboard shows them", () => {
    expect(shortcutLabel(DEV_MENU_DEFAULTS.menu)).toBe("Ctrl+Shift+`");
    expect(shortcutLabel(DEV_MENU_DEFAULTS.record)).toBe("Ctrl+Shift+9");
  });
});

describe("engine report", () => {
  it("names the Three.js fallback with its reason", () => {
    expect(runningEngine()).toEqual({ engine: "wasm" });
    vi.stubGlobal("__TN_ENGINE__", "threejs");
    expect(runningEngine()).toEqual({ engine: "threejs" });
    vi.stubGlobal("__tnWebEngineFallback", "TN_WASM_DEVICE_LOST");
    expect(runningEngine()).toEqual({ engine: "threejs", fallbackReason: "TN_WASM_DEVICE_LOST" });
  });

  it("tells the player about a fallback, and offers a restart only where one can help", () => {
    expect(fallbackNotice(undefined)).toBeUndefined();
    expect(
      fallbackNotice("the page asked for the Three.js engine (tnWebglFallback=1)"),
    ).toBeUndefined();
    expect(
      fallbackNotice("WebGPU is not supported in this browser (navigator.gpu is unavailable)")
        ?.restart,
    ).toBe(false);
    expect(
      fallbackNotice("A valid external Instance reference no longer exists: dropped"),
    ).toMatchObject({
      restart: true,
      text: expect.stringContaining("graphics card"),
    });
    expect(fallbackNotice("the Wasm engine did not start: x")?.restart).toBe(true);
  });

  it("hands each report to a listener until it leaves", () => {
    const seen = vi.fn();
    const off = onDevMenuReport(seen);
    const report = { backend: "webgpu", engine: "wasm", window: window() } as never;
    noteDevMenuReport(report);
    off();
    noteDevMenuReport(report);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(latestDevMenuReport()).toBe(report);
  });

  it("asks a worker game's page for the menu, and not when the game switched it off", () => {
    const route = vi.fn();
    routeDevMenuToPage(route);
    installDevMenu(false);
    expect(route).not.toHaveBeenCalled();
    installDevMenu(undefined, "TN_WASM_DEVICE_LOST");
    expect(route).toHaveBeenCalledExactlyOnceWith("TN_WASM_DEVICE_LOST");
    routeDevMenuToPage(undefined);
  });

  it("prints a console value that has no text, and never throws into the game", () => {
    const printed = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("location", { protocol: "https:", search: "" });
    vi.stubGlobal("document", page());
    vi.stubGlobal("addEventListener", vi.fn());
    vi.stubGlobal("removeEventListener", vi.fn());
    installDevMenu(undefined);
    const bare = Object.create(null) as object;
    expect(() => console.warn("odd", bare)).not.toThrow();
    expect(printed).toHaveBeenCalledExactlyOnceWith("odd", bare);
    expect(devMenuLog.at(-1)?.text).toBe("odd [object]");
    uninstallDevMenu();
    printed.mockRestore();
  });

  it("leaves an older native host alone: a file: location and a stub document are no page", () => {
    const listen = vi.fn();
    vi.stubGlobal("location", { protocol: "file:", search: "" });
    vi.stubGlobal("document", page());
    vi.stubGlobal("addEventListener", listen);
    vi.stubGlobal("removeEventListener", vi.fn());
    vi.stubGlobal("__THREENATIVE_NATIVE__", {
      platform: { formFactor: "mobile", maxTouchPoints: 5, os: "android", runtime: "native" },
    });
    const { warn } = console;
    installDevMenu(undefined);
    expect(console.warn).toBe(warn);
    expect(listen).not.toHaveBeenCalled();
    // The same page in a browser, for example a one-file export opened from the disk, has the menu.
    vi.stubGlobal("__THREENATIVE_NATIVE__", undefined);
    installDevMenu(undefined);
    expect(listen).toHaveBeenCalledOnce();
  });

  it("leaves a realm without a page alone", () => {
    const { error, warn } = console;
    installDevMenu(undefined);
    expect([console.error, console.warn]).toEqual([error, warn]);
  });
});

describe("frame numbers", () => {
  it("separates the average from the slowest pictures", () => {
    expect(frameStats([])).toEqual({ fps: 0, low: 0, worstMs: 0 });
    expect(frameStats([...Array<number>(99).fill(10), 100])).toEqual({
      fps: 91.7,
      low: 10,
      worstMs: 100,
    });
  });

  it("names what holds the frame rate", () => {
    expect(limitVerdict(window({ drawnFps: 59 }), 3)).toContain("On target");
    expect(limitVerdict(window({ frame: summary(20) }), 1.8)).toContain("computer is busy");
    expect(limitVerdict(window({ gpu: summary(18) }), 1)).toContain("graphics card");
    expect(
      limitVerdict(
        window({ longTasks: { available: true, count: 1, longestMs: 334, afterFirstFrameMs: 0 } }),
        1,
      ),
    ).toContain("blocked for 334 ms");
    expect(limitVerdict(window({ frame: summary(14), render: 8, update: 5 }), 1)).toContain(
      "drawing",
    );
    expect(limitVerdict(window({ frame: summary(14), render: 4, update: 9 }), 1)).toContain(
      "game logic",
    );
    expect(limitVerdict(window(), 1)).toContain("another program");
  });
});
