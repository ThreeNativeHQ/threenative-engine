import { afterEach, describe, expect, it, vi } from "vitest";
import { filmHud, frameStats, limitVerdict, shortcutLabel } from "../src/dev-menu-panel.js";
import {
  DEV_MENU_DEFAULTS,
  DEV_MENU_STORAGE_KEY,
  devMenuLog,
  enginePictures,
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

import { unwatchSpeakers, watchSpeakers } from "../src/dev-menu-sound.js";

type Verdict = Parameters<typeof limitVerdict>[0];
const summary = (mean: number) => ({
  max: mean,
  mean,
  p50: mean,
  p95: mean,
  p99: mean,
  samples: 1,
});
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

  it("names the fallback of a worker game before its first report", () => {
    vi.stubGlobal("document", page());
    vi.stubGlobal("location", { protocol: "https:" });
    vi.stubGlobal("navigator", { webdriver: true });
    vi.stubGlobal("addEventListener", vi.fn());
    vi.stubGlobal("removeEventListener", vi.fn());
    installDevMenu(true, "TN_WASM_DEVICE_LOST");
    expect(runningEngine()).toEqual({ engine: "threejs", fallbackReason: "TN_WASM_DEVICE_LOST" });
    uninstallDevMenu();
    expect(runningEngine()).toEqual({ engine: "wasm" });
  });

  it("puts the browser's audio functions back when the game switched the menu off", () => {
    class AudioNode {
      connect(): void {}
      disconnect(): void {}
    }
    class AudioDestinationNode extends AudioNode {}
    const { connect, disconnect } = AudioNode.prototype;
    vi.stubGlobal("window", { AudioDestinationNode, AudioNode });
    unwatchSpeakers();
    watchSpeakers();
    expect(AudioNode.prototype.connect).not.toBe(connect);
    installDevMenu(false);
    expect(AudioNode.prototype.connect).toBe(connect);
    expect(AudioNode.prototype.disconnect).toBe(disconnect);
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

describe("the film with the HUD", () => {
  class Element {
    readonly children: Element[] = [];
    readonly attributes = new Map<string, string>();
    readonly listeners = new Map<string, () => void>();
    readonly style = { cssText: "" };
    readonly draws: unknown[] = [];
    id = "";
    width = 0;
    height = 0;
    parentElement: Element | null = null;
    requestPaint = vi.fn();
    constructor(
      readonly tagName: string,
      private readonly drawable = true,
    ) {}
    get nextElementSibling(): Element | null {
      const row = this.parentElement?.children ?? [];
      return row[row.indexOf(this) + 1] ?? null;
    }
    insertBefore(child: Element, before: Element | null) {
      child.remove();
      const at = before === null ? this.children.length : this.children.indexOf(before);
      this.children.splice(at, 0, child);
      child.parentElement = this;
    }
    append(child: Element) {
      this.insertBefore(child, null);
    }
    after(child: Element) {
      this.parentElement?.insertBefore(child, this.nextElementSibling);
    }
    remove() {
      const row = this.parentElement?.children;
      row?.splice(row.indexOf(this), 1);
      this.parentElement = null;
    }
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }
    addEventListener(name: string, listener: () => void) {
      this.listeners.set(name, listener);
    }
    querySelectorAll() {
      return [];
    }
    getContext() {
      return {
        clearRect: () => undefined,
        drawImage: (source: unknown) => this.draws.push(source),
        ...(this.drawable ? { drawElementImage: (e: unknown) => this.draws.push(e) } : {}),
      };
    }
  }
  const stage = (drawable = true) => {
    const body = new Element("BODY");
    const [before, engine, main, menu] = ["DIV", "CANVAS", "MAIN", "DIV"].map((tag) => {
      const element = new Element(tag);
      body.append(element);
      return element;
    }) as [Element, Element, Element, Element];
    menu.id = "tn-dev-menu";
    engine.width = 1280;
    engine.height = 640;
    let next: (() => void) | undefined;
    const host = {
      cancelAnimationFrame: () => {
        next = undefined;
      },
      devicePixelRatio: 1,
      document: { createElement: (tag: string) => new Element(tag.toUpperCase(), drawable) },
      innerHeight: 800,
      innerWidth: 1600,
      requestAnimationFrame: (callback: () => void) => {
        next = callback;
        return 1;
      },
    };
    vi.stubGlobal("window", host);
    const first = vi.fn();
    const film = filmHud(engine as unknown as HTMLCanvasElement, first);
    const frames = (count: number, drawn = true) => {
      for (let frame = 0; frame < count; frame += 1) {
        if (drawn) enginePictures.drawn += 1;
        next?.();
      }
    };
    return { before, body, engine, film, first, frames, main, menu };
  };

  it("keeps the last picture when the engine skips one", () => {
    const { engine, film, first, frames } = stage();
    const { draws } = film.canvas as unknown as Element;
    frames(4);
    expect(first).not.toHaveBeenCalled();
    frames(1);
    expect(first).toHaveBeenCalledOnce();
    expect(draws).toHaveLength(2);
    expect(draws[0]).toBe(engine);
    frames(3, false);
    expect(draws).toHaveLength(2);
    frames(1);
    expect(draws).toHaveLength(4);
  });

  it("borrows the layers after the canvas has painted and puts them back in their order", () => {
    const { before, body, engine, film, frames, main, menu } = stage();
    const order = [before, engine, main, menu];
    frames(3);
    expect(main.parentElement).toBe(body);
    frames(1);
    expect(main.parentElement?.attributes.has("drawable")).toBe(true);
    expect(menu.parentElement).toBe(body);
    film.stop();
    expect(body.children).toEqual(order);
  });

  it("films the engine's canvas alone in a browser without HTML-in-Canvas", () => {
    const { body, engine, film } = stage(false);
    expect(film.canvas).toBe(engine);
    expect(body.children).toHaveLength(4);
  });
});
