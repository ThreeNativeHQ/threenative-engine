import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CORE_VERSION } from "../src/version.js";

let installTelemetry: typeof import("../src/telemetry.js").installTelemetry;
let uninstallTelemetry: typeof import("../src/telemetry.js").uninstallTelemetry;

type Listener = (event: unknown) => void;
type SendBeacon = ReturnType<typeof vi.fn>;

const ENDPOINT = "https://threenative.com/api/telemetry";

let beacon: SendBeacon;
let fetchMock: ReturnType<typeof vi.fn>;
let infos: unknown[][];
let listeners: Map<string, Listener>;
let removeListener: ReturnType<typeof vi.fn>;

/** One browser page: an https location, a beacon, and a global event target. */
function stubPage(search = ""): void {
  vi.stubGlobal("location", { protocol: "https:", search });
  beacon = vi.fn();
  vi.stubGlobal("navigator", { sendBeacon: beacon });
  listeners = new Map<string, Listener>();
  removeListener = vi.fn((type: string) => listeners.delete(type));
  vi.stubGlobal("addEventListener", (type: string, listener: Listener) => {
    listeners.set(type, listener);
  });
  vi.stubGlobal("removeEventListener", removeListener);
}

/** Every event the stub transport was handed, decoded. */
function sent(): Record<string, unknown>[] {
  return beacon.mock.calls.map((call) => JSON.parse(String(call[1])) as Record<string, unknown>);
}

function bootLine(): unknown {
  return infos.at(-1)?.[0];
}

beforeEach(async () => {
  vi.resetModules();
  ({ installTelemetry, uninstallTelemetry } = await import("../src/telemetry.js"));
  infos = [];
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => {
    infos.push(args);
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  stubPage();
});

afterEach(() => {
  uninstallTelemetry();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("telemetry", () => {
  it("sends one scrubbed event for a warning that names a TN_ code", () => {
    vi.stubGlobal("__TN_GAME__", "branded-quest");
    const warn = console.warn;
    installTelemetry(undefined);
    beacon.mockClear();
    console.warn("TN_SOMETHING: x at https://a.b/c and /home/u/file.ts 123456");
    expect(sent()).toEqual([
      {
        backend: "wasm",
        code: "TN_SOMETHING",
        engine: CORE_VERSION,
        game: "branded-quest",
        level: "warn",
        message: "TN_SOMETHING: x at <url> and <path> <n>",
        mode: "dev",
        platform: "web",
        // The site caps every short field at 32 characters (threenative-site worker/telemetry.ts).
        session: expect.stringMatching(/^[0-9a-z]{1,32}$/u),
      },
    ]);
    // The game's own line still reaches the console, unchanged.
    expect(warn).toHaveBeenCalledWith(
      "TN_SOMETHING: x at https://a.b/c and /home/u/file.ts 123456",
    );
  });

  it("reports an uncaught error and an unhandled rejection as error-level events", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    listeners.get("error")?.({ error: new Error("TN_PHYSICS_FAILED: the body left the world") });
    listeners.get("unhandledrejection")?.({ reason: new Error("TN_SCENE_LOAD_FAILED: no mesh") });
    expect(sent().map((event) => [event.code, event.level])).toEqual([
      ["TN_PHYSICS_FAILED", "error"],
      ["TN_SCENE_LOAD_FAILED", "error"],
    ]);
  });

  it("takes the code from the error event's own message when it carried no error object", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    listeners.get("error")?.({ message: "TN_ASSET_FAILED: /assets/x.png 404" });
    expect(sent()).toHaveLength(1);
    expect(sent()[0]?.code).toBe("TN_ASSET_FAILED");
  });

  it("sends a code once, and stops at 50 events a session", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    console.warn("TN_REPEATED: once");
    console.warn("TN_REPEATED: once");
    expect(sent()).toHaveLength(1);
    for (let index = 0; index < 51; index += 1) console.warn(`TN_CODE_${index}: distinct`);
    expect(sent()).toHaveLength(49);
  });

  it("does no work per warning once the session cap is reached", () => {
    installTelemetry(undefined);
    for (let index = 0; index < 50; index += 1) console.warn(`TN_CAP_${index}: x`);
    let reads = 0;
    const late = new Error("unused");
    Object.defineProperty(late, "message", {
      get: () => {
        reads += 1;
        return "TN_LATE: after the cap";
      },
    });
    console.warn(late);
    expect(reads).toBe(0);
  });

  it("scans a bounded prefix", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    console.warn(`TN_HUGE: ${"/very/long/path".repeat(100_000)}`);
    const [event] = sent();
    expect(event?.code).toBe("TN_HUGE");
    expect(String(event?.message).length).toBeLessThanOrEqual(200);
  });

  it("keeps local diagnostics on the console without using telemetry quota", () => {
    const warn = console.warn;
    const error = console.error;
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    installTelemetry(undefined);

    for (const marker of [
      "TN_STARTUP_OFFSCREEN_BYTES",
      "TN_ASSET_UNUSED",
      "TN_BRIDGE_CENSUS",
      "TN_PROGRAM_LATE",
      "TN_FRAME_BUDGET",
      "TN_FRAME_HITCH",
    ]) {
      const line = `${marker}: local diagnostic`;
      console.warn(line);
      console.error(line);
      console.log(line);
      expect(warn).toHaveBeenCalledWith(line);
      expect(error).toHaveBeenCalledWith(line);
      expect(log).toHaveBeenCalledWith(line);
    }
    // The session start is the first of the session's 50 events (PRD-953 reports it), so 47 distinct
    // faults plus the two named ones below fill the quota exactly: a local diagnostic that spent one
    // would push `TN_START_FAILED`, the event a launch failure actually needs, out of the session.
    expect(sent().map((event) => event.code)).toEqual(["TN_SESSION_START"]);

    for (let index = 0; index < 47; index++) console.warn(`TN_FAULT_${index}: distinct`);
    console.warn("TN_SCENE_LOAD_FAILED: no mesh");
    console.error("TN_START_FAILED: launch failed");
    expect(sent()).toHaveLength(50);
    expect(
      sent()
        .slice(-2)
        .map((event) => event.code),
    ).toEqual(["TN_SCENE_LOAD_FAILED", "TN_START_FAILED"]);
  });

  it("never sends a log or info marker such as TN_FRAME_BUDGET", () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    installTelemetry(undefined);
    beacon.mockClear();
    console.info("TN_FRAME_BUDGET: {}");
    console.log("TN_AUTO_BATCH: {}");
    expect(sent()).toEqual([]);
  });

  it.each<[string, string, () => void]>([
    ["config", "config", () => undefined],
    ["TN_TELEMETRY", "TN_TELEMETRY", () => vi.stubEnv("TN_TELEMETRY", "0")],
    ["the query", "?tnTelemetry=0", () => stubPage("?tnTelemetry=0")],
    [
      "the global",
      "__THREENATIVE_TELEMETRY__",
      () => vi.stubGlobal("__THREENATIVE_TELEMETRY__", false),
    ],
    ["DO_NOT_TRACK", "DO_NOT_TRACK", () => vi.stubEnv("DO_NOT_TRACK", "1")],
  ])("installs nothing and names %s when that opt-out asks for off", (_name, override, setOff) => {
    const warn = console.warn;
    setOff();
    installTelemetry(_name === "config" ? { enabled: false } : undefined);
    expect(bootLine()).toBe(`TN_TELEMETRY off (${override})`);
    expect(console.warn).toBe(warn);
    console.warn("TN_AFTER_OPT_OUT: x");
    expect(beacon).not.toHaveBeenCalled();
  });

  it.each<[string, () => void]>([
    ["a browser runner", () => vi.stubGlobal("__THREENATIVE_PLAYTEST_RUNNER_EXPECTED__", true)],
    ["a device runner", () => vi.stubGlobal("TN_PLAYTEST_ENDPOINT", "mailbox")],
  ])("stays off under %s unless the launch asks for it", (_name, announce) => {
    announce();
    installTelemetry(undefined);
    expect(bootLine()).toBe("TN_TELEMETRY off (playtest)");
    console.warn("TN_IN_A_PLAYTEST: x");
    expect(beacon).not.toHaveBeenCalled();
    uninstallTelemetry();
    stubPage("?tnTelemetry=1");
    announce();
    installTelemetry(undefined);
    expect(bootLine()).toBe("TN_TELEMETRY on");
    console.warn("TN_IN_A_PLAYTEST: x");
    expect(sent().map((event) => event.code)).toEqual(["TN_SESSION_START", "TN_IN_A_PLAYTEST"]);
  });

  it("stays off in an automated browser unless the launch asks for it", () => {
    // Engine telemetry, 0.3.42: Studio's build loop drove its previews with Playwright on SwiftShader
    // and filed its watchdog kills and startup timeouts as player faults. WebDriver, Playwright and
    // Puppeteer all set navigator.webdriver; a scripted run is not a player.
    vi.stubGlobal("navigator", { sendBeacon: beacon, webdriver: true });
    installTelemetry(undefined);
    expect(bootLine()).toBe("TN_TELEMETRY off (automation)");
    console.warn("TN_IN_AUTOMATION: x");
    expect(beacon).not.toHaveBeenCalled();
    uninstallTelemetry();
    stubPage("?tnTelemetry=1");
    installTelemetry(undefined);
    expect(bootLine()).toBe("TN_TELEMETRY on");
    console.warn("TN_IN_AUTOMATION: x");
    expect(sent().map((event) => event.code)).toEqual(["TN_SESSION_START", "TN_IN_AUTOMATION"]);
  });

  it("uses a credential-free CORS keepalive for isolated cross-origin telemetry", () => {
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("location", { protocol: "https:", origin: "https://game.example", search: "" });
    const fetchCors = vi.fn<typeof fetch>(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchCors);

    installTelemetry(undefined);

    expect(bootLine()).toBe("TN_TELEMETRY on");
    expect(beacon).not.toHaveBeenCalled();
    expect(fetchCors).toHaveBeenCalledOnce();
    expect(fetchCors).toHaveBeenCalledWith(ENDPOINT, {
      body: expect.any(String),
      credentials: "omit",
      headers: { "Content-Type": "text/plain" },
      keepalive: true,
      method: "POST",
      mode: "cors",
    });
    expect(JSON.parse(String(fetchCors.mock.lastCall?.[1]?.body))).toMatchObject({
      code: "TN_SESSION_START",
      level: "info",
    });
  });

  it("reports one scene warning per dominant term and prints every warning locally", () => {
    const warn = console.warn;
    installTelemetry(undefined);
    beacon.mockClear();
    const warnings = [
      'TN_SCENE_WARNING:{"window":1,"dominantTerm":"drawCalls","renderMs":25}',
      'TN_SCENE_WARNING:{"window":2,"dominantTerm":"drawCalls","renderMs":28}',
      'TN_SCENE_WARNING:{"window":3,"dominantTerm":"triangles","renderMs":30}',
      'TN_SCENE_WARNING:{"window":4}',
      'TN_SCENE_WARNING:{"window":5}',
    ];
    for (const message of warnings) console.warn(message);
    expect(vi.mocked(warn).mock.calls).toEqual(warnings.map((message) => [message]));
    expect(sent().map((event) => event.message)).toEqual([warnings[0], warnings[2], warnings[3]]);
  });

  it("attributes wrapped native faults and ignores material approximation notes", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    console.warn("TN_RENDERER: TN_NATIVE_MATERIAL_APPROXIMATED MeshPhysicalMaterial");
    console.warn("TN_NATIVE_MATERIAL_APPROXIMATED MeshPhysicalMaterial");
    console.error("TN_RENDERER: TN_NATIVE_MATERIAL_UNSUPPORTED: invalid material");
    console.error("TN_NATIVE_MATERIAL_UNSUPPORTED: invalid material");
    console.error(
      "TN_RENDERER: TN_WASM_PREPARE: TN_NATIVE_BACKGROUND_UNSUPPORTED: invalid mapping",
    );
    console.error(
      "TN_RENDERER: TN_WASM_DEVICE_ERROR: failed while logging TN_NATIVE_MATERIAL_APPROXIMATED",
    );
    expect(sent().map((event) => [event.code, event.message])).toEqual([
      ["TN_NATIVE_MATERIAL_UNSUPPORTED", "TN_NATIVE_MATERIAL_UNSUPPORTED: invalid material"],
      ["TN_NATIVE_BACKGROUND_UNSUPPORTED", "TN_NATIVE_BACKGROUND_UNSUPPORTED: invalid mapping"],
      [
        "TN_WASM_DEVICE_ERROR",
        "TN_WASM_DEVICE_ERROR: failed while logging TN_NATIVE_MATERIAL_APPROXIMATED",
      ],
    ]);
  });

  it("still reports from an isolated page the endpoint's own origin serves", async () => {
    vi.resetModules();
    vi.stubGlobal("crossOriginIsolated", true);
    vi.stubGlobal("location", {
      origin: "https://threenative.com",
      protocol: "https:",
      search: "",
    });
    const fresh = await import("../src/telemetry.js");
    try {
      fresh.installTelemetry(undefined);
      expect(bootLine()).toBe("TN_TELEMETRY on");
    } finally {
      fresh.uninstallTelemetry();
    }
  });

  it.each<[string, boolean, string]>([
    ["the engine player, which has no network fetch", false, "TN_TELEMETRY off (no network)"],
    ["the legacy host, whose fetch reaches the network", true, "TN_TELEMETRY on"],
  ])("on %s it reports %#", async (_name, network, line) => {
    vi.resetModules();
    vi.stubGlobal("location", undefined);
    vi.stubGlobal("__THREENATIVE_NATIVE__", {
      platform: { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" },
    });
    if (network) vi.stubGlobal("__httpRequestAsync", () => undefined);
    const fresh = await import("../src/telemetry.js");
    try {
      fresh.installTelemetry(undefined);
      expect(bootLine()).toBe(line);
    } finally {
      fresh.uninstallTelemetry();
    }
  });

  it("uses the desktop telemetry POST seam and preserves production silence", async () => {
    vi.resetModules();
    const send = vi.fn();
    vi.stubGlobal("location", undefined);
    vi.stubGlobal("__THREENATIVE_NATIVE__", {
      platform: { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" },
    });
    vi.stubGlobal("__tnSendTelemetry", send);
    const fresh = await import("../src/telemetry.js");
    try {
      vi.stubGlobal("__TN_BUILD_ID__", "desktop");
      fresh.installTelemetry(undefined);
      console.error("TN_PROD: no request");
      expect(send).not.toHaveBeenCalled();

      vi.stubGlobal("__TN_BUILD_ID__", undefined);
      fresh.installTelemetry(undefined);
      console.error("TN_DESKTOP: dev fault");
      expect(
        send.mock.calls.map(([url, method, body]) => [url, method, JSON.parse(body).code]),
      ).toEqual([
        [ENDPOINT, "POST", "TN_SESSION_START"],
        [ENDPOINT, "POST", "TN_DESKTOP"],
      ]);
      expect(beacon).not.toHaveBeenCalled();
    } finally {
      fresh.uninstallTelemetry();
    }
  });

  it("reports a previous native crash once with only validated breadcrumb metadata", async () => {
    vi.resetModules();
    const send = vi.fn();
    vi.stubGlobal("location", undefined);
    vi.stubGlobal("__THREENATIVE_NATIVE__", {
      platform: { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" },
    });
    vi.stubGlobal("__tnSendTelemetry", send);
    vi.stubGlobal("__TN_GAME__", "/home/joao/private-project");
    const breadcrumb = "signal=11 version=0.3.29 platform=linux utc=1796158800";
    vi.stubGlobal("__tnPreviousCrash", breadcrumb);
    const fresh = await import("../src/telemetry.js");
    try {
      fresh.installTelemetry(undefined);
      fresh.uninstallTelemetry();
      fresh.installTelemetry(undefined);
      expect(Reflect.has(globalThis, "__tnPreviousCrash")).toBe(false);
      expect(send.mock.calls.map(([, , body]) => JSON.parse(body))).toEqual([
        expect.objectContaining({ code: "TN_SESSION_START" }),
        expect.objectContaining({
          code: "TN_NATIVE_CRASH_PREVIOUS",
          engine: "0.3.29",
          game: "unknown",
          level: "error",
          message: breadcrumb,
          mode: "dev",
          platform: "linux",
        }),
      ]);
    } finally {
      fresh.uninstallTelemetry();
    }
  });

  it.each(["prod", "opted out", "malformed", "other platform"])(
    "consumes a %s breadcrumb without sending it",
    async (reason) => {
      vi.resetModules();
      const send = vi.fn();
      vi.stubGlobal("location", undefined);
      vi.stubGlobal("__THREENATIVE_NATIVE__", {
        platform: { formFactor: "desktop", maxTouchPoints: 0, os: "linux", runtime: "native" },
      });
      vi.stubGlobal("__tnSendTelemetry", send);
      const platform = reason === "other platform" ? "windows" : "linux";
      const metadata = `signal=11 version=0.3.29 platform=${platform} utc=1796158800`;
      vi.stubGlobal(
        "__tnPreviousCrash",
        reason === "malformed" ? `${metadata} /home/alice/private.js` : metadata,
      );
      if (reason === "prod") vi.stubGlobal("__TN_BUILD_ID__", "desktop");
      const fresh = await import("../src/telemetry.js");
      try {
        fresh.installTelemetry(reason === "opted out" ? { enabled: false } : undefined);
        expect(Reflect.has(globalThis, "__tnPreviousCrash")).toBe(false);
        const expected =
          reason === "malformed" || reason === "other platform" ? ["TN_SESSION_START"] : [];
        expect(send.mock.calls.map(([, , body]) => JSON.parse(body).code)).toEqual(expected);
      } finally {
        fresh.uninstallTelemetry();
      }
    },
  );

  it("installs nothing on a host that is no platform a game runs on", () => {
    vi.stubGlobal("location", undefined);
    const warn = console.warn;
    installTelemetry(undefined);
    expect(bootLine()).toBe("TN_TELEMETRY off (no platform)");
    expect(console.warn).toBe(warn);
    console.warn("TN_NOWHERE: x");
    expect(beacon).not.toHaveBeenCalled();
  });

  it("restores the exact console methods, listeners and no-op second install on uninstall", () => {
    const warn = console.warn;
    const error = console.error;
    installTelemetry(undefined);
    beacon.mockClear();
    expect(bootLine()).toBe("TN_TELEMETRY on");
    const wrapped = console.warn;
    installTelemetry(undefined);
    expect(console.warn).toBe(wrapped);
    uninstallTelemetry();
    expect(console.warn).toBe(warn);
    expect(console.error).toBe(error);
    expect(removeListener.mock.calls.map((call) => call[0])).toEqual([
      "error",
      "unhandledrejection",
    ]);
    console.warn("TN_AFTER_UNINSTALL: x");
    expect(beacon).not.toHaveBeenCalled();
  });

  it("falls back to keepalive fetch without a beacon, and survives a rejected send", async () => {
    vi.stubGlobal("navigator", undefined);
    fetchMock = vi.fn(() => Promise.resolve(new Response(null)));
    vi.stubGlobal("fetch", fetchMock);
    installTelemetry(undefined);
    console.warn("TN_TRANSPORT: x");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, init] = fetchMock.mock.calls[1] as [
      string,
      { body: string; keepalive: boolean; method: string },
    ];
    expect(url).toBe(ENDPOINT);
    expect(init).toMatchObject({ keepalive: true, method: "POST" });
    expect(JSON.parse(init.body).code).toBe("TN_TRANSPORT");

    fetchMock.mockImplementation(() => Promise.reject(new Error("offline")));
    expect(() => console.warn("TN_OFFLINE: x")).not.toThrow();
    await Promise.resolve();
  });

  it("installs nothing in production: a page that carries a build id (PRD-918)", () => {
    const warn = console.warn;
    vi.stubGlobal("__TN_BUILD_ID__", "/assets/index-A1.js");
    installTelemetry(undefined);
    expect(bootLine()).toBe("TN_TELEMETRY off (prod)");
    expect(console.warn).toBe(warn);
    console.warn("TN_PROD: x");
    expect(beacon).not.toHaveBeenCalled();
    expect(sent()).toEqual([]);
  });

  it("installs nothing in production: a bundle whose launch is not a dev one (PRD-918)", async () => {
    vi.resetModules();
    vi.doMock("../src/game-dev-tools.js", () => ({ isDevLaunch: () => false }));
    try {
      const prod = await import("../src/telemetry.js");
      const warn = console.warn;
      prod.installTelemetry(undefined);
      expect(bootLine()).toBe("TN_TELEMETRY off (prod)");
      expect(console.warn).toBe(warn);
      console.warn("TN_PROD: x");
      expect(beacon).not.toHaveBeenCalled();
      prod.uninstallTelemetry();
    } finally {
      vi.doUnmock("../src/game-dev-tools.js");
      vi.resetModules();
    }
  });

  it.each([
    [undefined, undefined, "wasm"],
    ["threenative", undefined, "wasm"],
    ["threejs", undefined, "threejs"],
    ["threejs", "WebGPU unavailable", "wasm-fallback"],
  ])(
    "attributes the session and early warnings for engine %s and fallback %s",
    (engine, fallback, backend) => {
      vi.stubGlobal("__TN_ENGINE__", engine);
      vi.stubGlobal("__tnWebEngineFallback", fallback);
      installTelemetry(undefined);
      installTelemetry(undefined);
      console.warn("TN_SESSION_START: repeated launch marker");
      console.warn("TN_UI_UNMARKED_CONTROLS: early warning");
      uninstallTelemetry();
      installTelemetry(undefined);
      console.warn("TN_LATER: warning after reinstall");
      expect(sent().map((event) => [event.code, event.backend, event.mode])).toEqual([
        ["TN_SESSION_START", backend, "dev"],
        ["TN_UI_UNMARKED_CONTROLS", backend, "dev"],
        ["TN_LATER", backend, "dev"],
      ]);
      expect(new Set(sent().map((event) => event.session)).size).toBe(1);
    },
  );

  it("deduplicates fault cascades while preserving distinct and standalone faults", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    console.error("TN_RENDERER: TN_WASM_DEVICE_ERROR: GPU memory exhausted");
    console.error(
      "TN_WASM_RENDERER_LOST: this renderer draws nothing after this call. TN_WASM_DEVICE_ERROR: GPU memory exhausted",
    );
    console.error(
      "TN_DEVICE_LOST: The GPU device was lost (unknown): TN_WASM_DEVICE_ERROR: GPU memory exhausted",
    );
    console.error("TN_SCENE_LOAD_FAILED: Scene 'forest' failed to load: missing mesh");
    console.error("TN_STARTUP_FAILED: missing mesh");
    console.error("TN_START_FAILED: The game failed to start: missing mesh");
    console.error("TN_WASM_DEVICE_ERROR: invalid depth attachment");
    console.error("TN_START_FAILED: The game failed to start: invalid lighting");
    console.error("TN_UNRELATED: diagnostics mention TN_STARTUP_FAILED: missing mesh");
    console.error("TN_RENDERER: TN_WASM_PREPARE: invalid camera");
    console.error("TN_WASM_PREPARE: invalid camera");
    console.error("TN_WASM_COMPILE: missing root");
    console.error("TN_RENDERER: TN_WASM_COMPILE: missing root");
    expect(sent().map((event) => [event.code, event.message])).toEqual([
      ["TN_WASM_DEVICE_ERROR", "TN_WASM_DEVICE_ERROR: GPU memory exhausted"],
      ["TN_SCENE_LOAD_FAILED", "TN_SCENE_LOAD_FAILED: Scene 'forest' failed to load: missing mesh"],
      ["TN_WASM_DEVICE_ERROR", "TN_WASM_DEVICE_ERROR: invalid depth attachment"],
      ["TN_START_FAILED", "TN_START_FAILED: The game failed to start: invalid lighting"],
      ["TN_UNRELATED", "TN_UNRELATED: diagnostics mention TN_STARTUP_FAILED: missing mesh"],
      ["TN_WASM_PREPARE", "TN_WASM_PREPARE: invalid camera"],
      ["TN_WASM_COMPILE", "TN_WASM_COMPILE: missing root"],
    ]);
  });

  it("deduplicates a multiline device error with the device-loss diagnostic", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    const fault = "TN_WASM_DEVICE_ERROR: GPU memory exhausted\nallocation failed";
    console.error(fault);
    console.error(`TN_WASM_RENDERER_LOST: this renderer draws nothing after this call. ${fault}`);
    console.error(
      `TN_DEVICE_LOST: The GPU device was lost (unknown): ${fault}\nNothing can be drawn after this. The usual causes are ...`,
    );
    expect(sent().map((event) => event.message)).toEqual([fault]);
  });

  it("deduplicates startup wrappers that clip the same long cause at different offsets", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    const reason = "missing mesh in long dependency chain ".repeat(20);
    console.error(`TN_SCENE_LOAD_FAILED: Scene 'forest' failed to load: ${reason}`);
    console.error(`TN_STARTUP_FAILED: ${reason}`);
    console.error(`TN_START_FAILED: The game failed to start: ${reason}`);
    expect(sent().map((event) => event.code)).toEqual(["TN_SCENE_LOAD_FAILED"]);
  });

  it("names the shader fault, not the program key that came before it", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    const key = `1|0a2c|alphaTest|double|00vc000m0t|nodes:${"#77;5:null;".repeat(20)}`.slice(
      0,
      120,
    );
    const why = "TN_TSL_TYPE: mul: operands vec4<f32> and vec3<f32> do not match";
    console.error(`Loading failed: TN_NATIVE_SHADER_INVALID: material program ${key}...: ${why}`);
    expect(sent()[0]?.message).toBe(
      `Loading failed: TN_NATIVE_SHADER_INVALID: material program ${why}`,
    );
  });

  it("keeps both ends of a long message, because the cause is usually last", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    console.error(`TN_STARTUP_FAILED: ${"wrapped by a loader ".repeat(20)}: no such clip 'run'`);
    const message = String(sent()[0]?.message);
    expect(message).toHaveLength(200);
    expect(message).toMatch(/^TN_STARTUP_FAILED: wrapped by .*…/u);
    expect(message.endsWith(": no such clip 'run'")).toBe(true);
  });

  it("still sends two long messages that differ only past the cap once", () => {
    installTelemetry(undefined);
    beacon.mockClear();
    for (const at of [1, 2]) console.warn(`TN_LONG: ${"x ".repeat(120)} frame ${at}`);
    expect(sent()).toHaveLength(1);
  });

  it.each([
    ["Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0", "firefox 146"],
    [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
      "chrome 143",
    ],
    ["Mozilla/5.0 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0", "edge 143"],
    ["Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15", "safari 26"],
  ])(
    "names the browser inside the message, which the ingest route already takes",
    (ua, browser) => {
      vi.stubGlobal("navigator", { sendBeacon: beacon, userAgent: ua });
      installTelemetry(undefined);
      console.error(`TN_FAULT: ${"y ".repeat(200)}`);
      const events = sent();
      expect(events[0]?.message).toBe(`TN_SESSION_START [${browser}]`);
      expect(String(events[1]?.message).endsWith(` [${browser}]`)).toBe(true);
      // threenative-site refuses a message over 200 characters and any tenth field.
      expect(String(events[1]?.message).length).toBeLessThanOrEqual(200);
      expect(Object.keys(events[1] ?? {})).toHaveLength(9);
    },
  );

  it("names a standalone page's game from its init record", () => {
    vi.stubGlobal("__TN_INIT__", { route: "standalone", game: "one-file-game" });
    installTelemetry(undefined);
    expect(sent()[0]?.game).toBe("one-file-game");
  });
});
