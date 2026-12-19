import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createWebBrandPlugin, loadConfig } from "create-threenative";
import { defineConfig } from "vite";

interface IViteNetworkingConfig {
  enabled: boolean;
  endpoint?: string;
  issuerUrl?: string;
  room?: string;
  playerId?: string;
  transport?: "auto" | "webtransport" | "websocket";
}

const NETWORKING_CONFIG_KEYS = new Set([
  "enabled",
  "endpoint",
  "issuerUrl",
  "room",
  "playerId",
  "transport",
]);
const NETWORKING_TRANSPORTS = new Set(["auto", "webtransport", "websocket"]);

function networkingString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0)
    throw new Error(`THREENATIVE_NETWORKING_CONFIG: ${name} must be a nonempty string`);
  return value;
}

function networkingUrl(value: unknown, name: string): string {
  const text = networkingString(value, name);
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error(`THREENATIVE_NETWORKING_CONFIG: ${name} must be an HTTPS URL`);
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash)
    throw new Error(
      `THREENATIVE_NETWORKING_CONFIG: ${name} must be an HTTPS URL without credentials or a fragment`,
    );
  return parsed.toString();
}

function readNetworkingConfig(): IViteNetworkingConfig {
  const declaredPath = process.env.THREENATIVE_NETWORKING_CONFIG?.trim();
  if (declaredPath === undefined || declaredPath === "") return { enabled: false };
  const path = resolve(declaredPath);
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(
      `THREENATIVE_NETWORKING_CONFIG: cannot read ${path}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error(`THREENATIVE_NETWORKING_CONFIG: ${path} must contain an object`);
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!NETWORKING_CONFIG_KEYS.has(key))
      throw new Error(`THREENATIVE_NETWORKING_CONFIG: unknown key '${key}'`);
  }
  if (typeof record.enabled !== "boolean")
    throw new Error("THREENATIVE_NETWORKING_CONFIG: enabled must be boolean");
  if (!record.enabled) return { enabled: false };
  if (record.transport !== undefined && !NETWORKING_TRANSPORTS.has(record.transport as string))
    throw new Error(
      "THREENATIVE_NETWORKING_CONFIG: transport must be auto, webtransport or websocket",
    );
  return {
    enabled: true,
    endpoint: networkingUrl(record.endpoint, "endpoint"),
    issuerUrl: networkingUrl(record.issuerUrl, "issuerUrl"),
    playerId: networkingString(record.playerId, "playerId"),
    room: networkingString(record.room, "room"),
    ...(record.transport === undefined
      ? {}
      : { transport: record.transport as IViteNetworkingConfig["transport"] }),
  };
}

const networkingConfig = readNetworkingConfig();
/**
 * The proof runner stages one `networking-session.json` per client. A browser client fetches it
 * from its own page origin, so each browser client's dev server must serve the directory that
 * client's grant was written to instead of a shared `public/`. Unset keeps Vite's default.
 */
const networkingAssetDir = process.env.THREENATIVE_NETWORKING_ASSET_DIR?.trim();

function integerSetting(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`${name} must be a non-negative integer, received '${raw}'.`);
  return value;
}

function booleanSetting(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw new Error(`${name} must be 'true' or 'false', received '${raw}'.`);
}

function visibilitySetting(): number {
  const raw = process.env.THREENATIVE_JS_PROFILE_VISIBILITY ?? "1";
  const value = Number(raw);
  if (![0, 0.25, 0.5, 1].includes(value))
    throw new Error("THREENATIVE_JS_PROFILE_VISIBILITY must be 0, 0.25, 0.5, or 1.");
  return value;
}

function materialSetting(): "distinct" | "shared" {
  const value = process.env.THREENATIVE_JS_PROFILE_MATERIALS ?? "shared";
  if (value !== "distinct" && value !== "shared")
    throw new Error("THREENATIVE_JS_PROFILE_MATERIALS must be 'shared' or 'distinct'.");
  return value;
}

function frustumSetting(): "contain" | "default" {
  const value = process.env.THREENATIVE_JS_PROFILE_FRUSTUM ?? "default";
  if (value !== "contain" && value !== "default")
    throw new Error("THREENATIVE_JS_PROFILE_FRUSTUM must be 'contain' or 'default'.");
  return value;
}

const jsEngineProfile = {
  extraDrawControl: booleanSetting("THREENATIVE_JS_PROFILE_EXTRA_DRAW_CONTROL", false),
  frameWindow: integerSetting("THREENATIVE_JS_PROFILE_FRAME_WINDOW", 300),
  frustum: frustumSetting(),
  materials: materialSetting(),
  meshes: integerSetting("THREENATIVE_JS_PROFILE_MESHES", 0),
  pureJsIterations: integerSetting("THREENATIVE_JS_PROFILE_PURE_JS_ITERATIONS", 0),
  pureJsObjects: integerSetting("THREENATIVE_JS_PROFILE_PURE_JS_OBJECTS", 2358),
  visibility: visibilitySetting(),
  warmupFrames: integerSetting("THREENATIVE_JS_PROFILE_WARMUP_FRAMES", 60),
};

/**
 * The base `import.meta.url` is replaced with, for a bundle the host evaluates as a script.
 *
 * It is only ever used as the second argument to `new URL(...)` for an absolute `data:` URL, where
 * the base is ignored, so the value only has to be a well-formed absolute URL.
 */
const NATIVE_BUNDLE_URL = "file:///native-smoke.js";
let nativeInit = "";

const physicsScene =
  process.env.THREENATIVE_PHYSICS_SCENE === "enabled" ||
  process.env.THREENATIVE_PHYSICS_PROOF === "enabled" ||
  process.env.THREENATIVE_CONTINUOUS_COLLISION_PROOF === "enabled";
const continuousCollisionProof = process.env.THREENATIVE_CONTINUOUS_COLLISION_PROOF === "enabled";
const nativeBackend =
  process.env.THREENATIVE_NATIVE_BACKEND === "enabled" ||
  process.env.THREENATIVE_PHYSICS_PROOF === "enabled";
const loadingProof = process.env.THREENATIVE_LOADING_PROOF === "enabled";
/**
 * PRD-979: the dev server also starts the gated stream origin (`scripts/stream-origin.mjs`) and
 * proxies `/stream-origin/*` to it, so a relative asset path streams through the page's origin
 * while an absolute URL crosses origins. A native build takes the proof as its entry.
 */
const audioStreamProof = process.env.THREENATIVE_AUDIO_STREAM_PROOF === "enabled";
const streamOriginPort = integerSetting("STREAM_ORIGIN_PORT", 5184);
/**
 * The desktop UI-frame gate's build.
 *
 * `proveAudioDecodePromise` proves the `decodeAudioData` contract by decoding an empty buffer on
 * purpose, and the host correctly logs that refusal on stderr — which the playtest lane counts as
 * an unexpected console error and fails the run for. That is the right default for every other
 * lane, and this flag is not a waiver: it removes the deliberate negative case from a build whose
 * subject is the UI, so the gate keeps the strictest console policy there is. The proof still runs
 * in every other native build of this example, including the loading-proof one.
 */
const uiFrameGate = process.env.THREENATIVE_UI_FRAME_GATE === "enabled";
const packedFixture = resolve(import.meta.dirname, "physics-parity.scenario.json");
const fixture = readFileSync(
  existsSync(packedFixture)
    ? packedFixture
    : resolve(
        import.meta.dirname,
        "../../packages/physics/__tests__/fixtures/physics-parity.scenario.json",
      ),
  "utf8",
);

export default defineConfig({
  ...(networkingAssetDir === undefined || networkingAssetDir === ""
    ? {}
    : { publicDir: resolve(networkingAssetDir) }),
  build: {
    lib: {
      entry: resolve(
        import.meta.dirname,
        physicsScene
          ? "src/physics-main.ts"
          : audioStreamProof
            ? "src/audio-stream-main.ts"
            : "src/main.ts",
      ),
      fileName: () => "native-smoke.js",
      formats: ["es"],
    },
    minify: false,
    rollupOptions: { output: { codeSplitting: false } },
    target: "es2022",
  },
  define: {
    __TN_JS_ENGINE_PROFILE__: JSON.stringify(jsEngineProfile),
    __TN_PHYSICS_CONTROL__: JSON.stringify(process.env.THREENATIVE_PHYSICS_CONTROL ?? "normal"),
    __TN_PHYSICS_SCENARIO_BYTES__: JSON.stringify(fixture),
    __TN_PHYSICS_SCENARIO_SHA256__: JSON.stringify(
      createHash("sha256").update(fixture).digest("hex"),
    ),
    __TN_CONTINUOUS_COLLISION_PROOF__: JSON.stringify(continuousCollisionProof),
    __TN_LOADING_PROOF__: JSON.stringify(loadingProof),
    __TN_UI_FRAME_GATE__: JSON.stringify(uiFrameGate),
    __TN_NETWORKING_CONFIG__: JSON.stringify(networkingConfig),
    __TN_PLAYTEST_ENABLED__: JSON.stringify(process.env.THREENATIVE_PLAYTEST_BRIDGE !== "disabled"),
    __TN_RUNTIME__: JSON.stringify(nativeBackend ? "native" : "web"),
  },
  plugins: [
    // The dev pages need the marker `game.start()` requires. The one-file library build has no
    // HTML for the plugin's transform to write, so `threenative-native-project-init` below emits
    // the record from the project's own config.
    { ...createWebBrandPlugin(), apply: "serve" },
    {
      name: "threenative-native-project-init",
      apply: "build",
      async configResolved() {
        // `bundle.mjs` (and `threenative build`) already writes this record from the project's
        // config; only the plain Vite library build needs this plugin to add it.
        if (process.env.THREENATIVE_NATIVE_BUNDLE !== undefined) return;
        const config = await loadConfig(import.meta.dirname);
        nativeInit = [
          `globalThis.__TN_INIT__ = ${JSON.stringify({ route: "project", game: config.app.name })};`,
          `globalThis.__TN_GAME__ = ${JSON.stringify(config.app.name)};`,
          `globalThis.__TN_ENGINE__ = ${JSON.stringify(config.engine)};`,
        ].join("\n");
      },
      renderChunk(code: string) {
        return nativeInit === "" ? null : { code: `${nativeInit}\n${code}`, map: null };
      },
    },
    {
      // `import.meta` is only valid inside a module, and the native host evaluates this bundle as
      // a script. JavaScriptCore on iOS refused the whole file for it —
      // "SyntaxError: import.meta is only valid inside modules" — so the app initialised its
      // renderer, its GPU device and its JS engine, then died before its first frame.
      //
      // Every occurrence comes from three's Draco/Basis/KTX2 loaders writing
      // `new URL("data:...", import.meta.url)`, and the base of an absolute URL is ignored. A
      // constant is therefore exactly as correct, and is valid in script scope as well as module
      // scope. `verify-bundle.mjs` fails the build if any survive.
      name: "threenative-script-safe-bundle",
      renderChunk(code: string) {
        if (!code.includes("import.meta")) return null;
        return {
          code: code.replaceAll("import.meta.url", JSON.stringify(NATIVE_BUNDLE_URL)),
          map: null,
        };
      },
    },
    {
      name: "threenative-stream-origin",
      apply: "serve",
      async configureServer(server) {
        if (!audioStreamProof) return;
        // A computed specifier keeps esbuild from resolving the script while it bundles this
        // config: consumer proofs copy the config without that sibling and `vite build` must not
        // fail on a plugin that applies to `serve` only.
        const streamOrigin = new URL("./scripts/stream-origin.mjs", import.meta.url).href;
        const { startStreamOrigin } = await import(streamOrigin);
        const origin = await startStreamOrigin({
          dir: resolve(import.meta.dirname, ".stream-fixture"),
          port: streamOriginPort,
        });
        console.info(`TN_STREAM_ORIGIN:${origin.url}`);
        server.httpServer?.once("close", () => void origin.close());
      },
    },
    {
      name: "threenative-physics-scene",
      transformIndexHtml: (html) =>
        physicsScene ? html.replace("/src/main.ts", "/src/physics-main.ts") : html,
    },
  ],
  resolve: {
    conditions: nativeBackend ? ["threenative-native"] : [],
  },
  server: audioStreamProof
    ? {
        proxy: {
          "/stream-origin": {
            rewrite: (path) => path.replace(/^\/stream-origin/u, ""),
            target: `http://127.0.0.1:${streamOriginPort}`,
          },
        },
      }
    : {},
});
