import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * The asset decoders the web build ships, per format.
 *
 * Meshopt geometry decodes on both engines: on `engine: "threenative"` the engine's own glTF loader
 * decompresses EXT/KHR_meshopt_compression with meshoptimizer, which `pnpm wasm:build` provisions
 * and without which the `tn-native-engine-web` target refuses to link (PRD-861).
 *
 * KTX2 decodes on both engines too: the owned engine transcodes KHR_texture_basisu to BC7 or ETC2
 * and uploads the blocks, or RGBA8 on a device with neither (PRD-867), and three's KTX2Loader runs
 * on it. The web cook keeps an authored WebP a KTX2 cannot undercut, so Midway's KTX2 cook is
 * 98,236,952 B against 125,132,608 B with WebP model textures.
 *
 * Packed clips (`TN_animation_acl`, PRD-1048) are the owned engine's: it plays them compressed, and
 * upstream three has no decoder. A page that falls back to three reads them through
 * `web-engine-acl-animation.js`.
 *
 * `threenative build` and each template's dev-server asset watch both read it, so the two cook the
 * same bytes.
 */
export function webRuntimeDecoders(config: {
  readonly engine?: "threejs" | "threenative";
}): { readonly acl: boolean; readonly ktx2: boolean; readonly meshopt: boolean } {
  return { acl: config.engine !== "threejs", ktx2: true, meshopt: true };
}

/** Whether a web build packs the clips of models the cook did not make: `assets.models: "none"` leaves each model as it is. */
export function packsAnimations(config: {
  readonly engine?: "threejs" | "threenative";
  readonly assets?: { readonly models?: unknown };
}): boolean {
  return webRuntimeDecoders(config).acl && config.assets?.models !== "none";
}

/** The module every `three`, `three/webgpu` and `three/tsl` import becomes under `engine: "threenative"`. */
export const WEB_ENGINE_ID = "\0threenative:web-engine";
const UPSTREAM = ["three", "three/webgpu", "three/tsl"] as const;
const POST_EFFECT_EXPORTS: ReadonlyMap<string, string> = new Map([
  ["GTAONode", "ao"],
  ["DenoiseNode", "denoise"],
  ["SMAANode", "smaa"],
  ["BloomNode", "bloom"],
  ["TRAANode", "traa"],
  ["FilmNode", "film"],
  ["Lut3DNode", "lut3D"],
  // Refused on use, as on the V8 player: upstream's copies run `Fn(...).setLayout(...)` at import.
  ["FXAANode", "fxaa"],
  ["GodraysNode", "godrays"],
  ["SSGINode", "ssgi"],
  ["SSRNode", "ssr"],
  ["SharpenNode", "sharpen"],
]);
const POST_EFFECT_PREFIX = "\0threenative:web-engine-post-effect:";
const GLTF_LOADER_ID = "\0threenative:web-engine-gltf-loader";
/**
 * Addons the engine binds as its own classes (as the V8 bundler maps them): the addon path becomes a
 * module re-exporting the engine class, so the upstream addon never extends an engine base it does
 * not match (upstream RoundedBoxGeometry writes `type` on the engine BoxGeometry).
 */
const ENGINE_ADDON_CLASSES: Readonly<Record<string, string>> = {
  "three/addons/geometries/RoundedBoxGeometry.js": "RoundedBoxGeometry",
};
const ENGINE_ADDON_PREFIX = "\0threenative:web-engine-addon:";
/** three's SkeletonUtils addon over the engine's SkeletonUtils namespace (shared with the V8 player). */
const SKELETON_UTILS_ID = "\0threenative:web-engine-skeleton-utils";
// PRD-899: on the owned engine physics runs the Rust crate, so Rapier's compat build stays out.
const RAPIER_COMPAT_ID = "\0threenative:web-engine-rapier-compat";
/** The product Wasm entry inside the installed `@threenative/runtime-native` (PRD-540 phase 2). */
export const WASM_ENGINE_ENTRY = "build/web/tn-native-engine-web.mjs";
/**
 * The threaded engine beside it (PRD-752 phase 4), the one every page loads: the engine's job pool has
 * workers on every page. A missing module, a page without cross-origin isolation, or a pool with no
 * worker refuses to start (owner, 2026-10-29: "just force all to use worker threads"). The
 * single-thread entry stays for Node hosts (tests, the ABI check), which have no isolation.
 */
export const WASM_THREADS_ENTRY = "build/web/tn-native-engine-web-threads.mjs";
/** The refusal a page without engine worker threads raises (TN_FRAME_BUDGET.threads names the cause). */
const THREADS_OFF = "TN_WEB_THREADS_OFF";

/**
 * three's math modules the engine's own JS value classes borrow (PRD-742). They carry no renderer,
 * so the runtime may bundle them; a game still may not (the deep-import refusal below).
 */
const ENGINE_MATH_MODULES = new Set([
  "three/src/math/Box3.js",
  "three/src/math/Color.js",
  "three/src/math/ColorManagement.js",
  "three/src/math/Euler.js",
  "three/src/math/Frustum.js",
  "three/src/math/Matrix3.js",
  "three/src/math/Matrix4.js",
  "three/src/math/Quaternion.js",
  "three/src/math/Ray.js",
  "three/src/math/Sphere.js",
  "three/src/math/Vector2.js",
  "three/src/math/Vector3.js",
  "three/src/math/Vector4.js",
  // three's loader base classes (browser-loaders.ts): fetch and request tracking, no drawing.
  "three/src/loaders/Cache.js",
  "three/src/loaders/FileLoader.js",
  "three/src/loaders/Loader.js",
  "three/src/loaders/LoadingManager.js",
]);
/** Where the browser back end's value classes live: only these may import three's math modules. */
const ENGINE_MATH_IMPORTER =
  /[\\/](?:browser-math\.ts|browser-loaders\.ts|web-engine-runtime\.js)(?:\?.*)?$/u;

export interface IWebEnginePlugin {
  readonly name: string;
  readonly enforce: "pre";
  configResolved(config: { readonly root: string; readonly command?: "build" | "serve" }): void;
  resolveId(source: string, importer?: string): string | null;
  load(id: string): Promise<string | null>;
}

/** A browser module: bundled beside this one in `dist`, or the three-native workspace source. */
function browserModule(built: string, source: string): string {
  const bundled = fileURLToPath(new URL(`./${built}`, import.meta.url));
  if (existsSync(bundled)) return bundled;
  const workspace = fileURLToPath(new URL(`../../three-native/src/${source}`, import.meta.url));
  if (existsSync(workspace)) return workspace;
  throw new Error(`TN_WEB_ENGINE_RUNTIME_MISSING: neither ${bundled} nor ${workspace} exists.`);
}

/** The binding runtime every upstream three import resolves through. */
const runtimeModule = () => browserModule("web-engine-runtime.js", "browser-entry.ts");

/**
 * How long the browser may take to answer `requestAdapter` before the page counts as one without
 * WebGPU. A playtest that declared a software adapter raises it with `__THREENATIVE_ADAPTER_ANSWER_MS__`.
 */
const ADAPTER_ANSWER_MS = 10_000;

/** Core's `STARTUP_STALL_MS`: how long the Wasm engine's start may stand still before it fails over. */
export const WASM_BOOT_STALL_MS = 45_000;

// The engine is the default; upstream three is the user's choice to make, never a build fix.
const OPT_OUT =
  'engine: "threejs" in threenative.config.ts switches to upstream three only when the user asks for it.';

function wasmModule(root: string, explicit: string | undefined): string {
  if (explicit !== undefined) {
    if (!existsSync(explicit))
      throw new Error(
        `TN_WASM_ENGINE_MISSING: engine "threenative" needs the Wasm engine at ${explicit}.`,
      );
    return explicit;
  }
  let entry: string;
  try {
    const require = createRequire(path.join(root, "package.json"));
    entry = path.join(
      path.dirname(require.resolve("@threenative/runtime-native/package.json")),
      WASM_ENGINE_ENTRY,
    );
  } catch {
    throw new Error(
      `TN_WASM_ENGINE_MISSING: engine "threenative" needs @threenative/runtime-native installed in ${root}; install it (its npm package ships the Wasm engine). ${OPT_OUT}`,
    );
  }
  if (!existsSync(entry))
    throw new Error(
      `TN_WASM_ENGINE_MISSING: engine "threenative" needs the Wasm engine at ${entry}; reinstall @threenative/runtime-native, or in a ThreeNative checkout run \`pnpm wasm:build\` from the repository root (it fetches stb, cgltf and webp-source, then builds), or build it with \`cmake --build build/wasm --target tn-native-engine-web\` in packages/runtime-native. ${OPT_OUT}`,
    );
  return entry;
}

/** The ESM file for a resolved upstream entry. `require.resolve("three")` takes the `require`
 * condition, `build/three.cjs`, and loading that printed three's THREE_CJS_DEPRECATED warning on
 * every dev start. A `.cjs` entry is swapped for its package's `exports["."].import`. */
export function esmEntry(resolved: string): string {
  if (!resolved.endsWith(".cjs")) return resolved;
  for (let dir = path.dirname(resolved); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const manifest = path.join(dir, "package.json");
    if (!existsSync(manifest)) continue;
    const root = (
      JSON.parse(readFileSync(manifest, "utf8")) as {
        exports?: { "."?: { import?: unknown; require?: unknown } };
      }
    ).exports?.["."];
    const sameEntry =
      typeof root?.require === "string" && path.join(dir, root.require) === resolved;
    return sameEntry && typeof root?.import === "string" ? path.join(dir, root.import) : resolved;
  }
  return resolved;
}

/** Resolves an upstream `three` entry or addon path from `root`'s installed package, ESM-first. */
function resolveUpstreamEntry(root: string, specifier: string): string {
  const require = createRequire(path.join(root, "package.json"));
  return esmEntry(require.resolve(specifier));
}

/** Every export name of the project's own upstream three, which the game was written against. */
async function upstreamNames(root: string): Promise<string[]> {
  const modules = await Promise.all(
    UPSTREAM.map(
      (id) => import(pathToFileURL(resolveUpstreamEntry(root, id)).href) as Promise<object>,
    ),
  );
  return [...new Set(modules.flatMap((module) => Object.keys(module)))]
    .filter((name) => name !== "default" && name !== "module.exports")
    .sort();
}

/** A refused export's error, as `refused` in three-native's browser-entry.ts words it. */
const REFUSAL = /^(TN_[A-Z0-9_]+): (\S+) is not available on the Wasm engine\.$/u;

type CreateModule = (options: Record<string, unknown>) => Promise<object>;

/**
 * Every upstream export name the installed Wasm engine refuses, with the code a page throws on its
 * first use (PRD-830). The runtime decides, not a copy of its rules: the catalog alone marks names
 * `unsupported` that the runtime binds (WebGPURenderer, pass). This boots the single-thread engine
 * in Node, binds the project's names as a page does, and reads back each refusal.
 */
export async function upstreamRefusals(
  root: string,
  wasm?: string,
): Promise<ReadonlyMap<string, string>> {
  const entry = wasmModule(root, wasm);
  const binary = readFileSync(entry.replace(/\.mjs$/u, ".wasm"));
  const create = ((await import(pathToFileURL(entry).href)) as { default: CreateModule }).default;
  const { bindWebEngine } = (await import(pathToFileURL(runtimeModule()).href)) as {
    bindWebEngine: (
      create: CreateModule,
      names: readonly string[],
    ) => Promise<Record<string, unknown>>;
  };
  const names = await upstreamNames(root);
  const bound = await bindWebEngine(
    (options) =>
      create({
        ...options,
        print: () => {},
        printErr: () => {},
        // The web build fetches its .wasm by URL; Node has no page to fetch from.
        instantiateWasm(
          imports: WebAssembly.Imports,
          receive: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void,
        ) {
          void WebAssembly.instantiate(binary, imports).then((result) =>
            receive(result.instance, result.module),
          );
          return {};
        },
      }),
    names,
  );
  return refusalsOf(bound, names);
}

/** Each refused name in `bound` (bindUpstreamExports's output) with the code its first use throws. */
export function refusalsOf(
  bound: Readonly<Record<string, unknown>>,
  names: readonly string[],
): ReadonlyMap<string, string> {
  const refusals = new Map<string, string>();
  for (const name of names) {
    const value = bound[name];
    if (typeof value !== "function") continue;
    try {
      Reflect.ownKeys(value); // a refusal throws on any read, a bound class never does
    } catch (error) {
      const match = REFUSAL.exec(error instanceof Error ? error.message : "");
      if (match?.[2] === name && match[1] !== undefined) refusals.set(name, match[1]);
    }
  }
  return refusals;
}

export interface IWebEngineOptions {
  /** The project root; Vite's own root when omitted. */
  readonly root?: string;
  /** `threenative.config.ts`'s `engine`: anything but `"threenative"` leaves upstream three alone. */
  readonly engine?: "threejs" | "threenative";
  /** The Wasm engine's ES module, for a workspace build that does not install runtime-native. */
  readonly wasm?: string;
  /**
   * Refuse a page without worker threads (TN_WEB_THREADS_OFF). Default: everywhere but a Vite build,
   * so the dev server, playtests and conformance fail closed while a shipped game still loads: it
   * falls back to the single-thread engine and warns (owner, 2026-11-08: "so at least the game loads").
   */
  readonly strict?: boolean;
  /**
   * Bundle only the single-thread engine (PRD-967). A page pasted into another host cannot send
   * COOP/COEP, so the threaded build would never load there; a CDN folder for such pages ships one
   * engine. Requires `strict: false`, since a refusal is about threads.
   */
  readonly singleThread?: boolean;
}

/**
 * Routes a web build's upstream three imports to the Wasm engine (PRD-540) when `engine` is
 * `"threenative"`. Deep imports into three's own source would bundle the upstream engine beside it, so
 * they fail the build. The scaffold's web branding plugin applies the config switch for Vite.
 */
export function createWebEnginePlugin(options: IWebEngineOptions = {}): IWebEnginePlugin {
  let root = options.root;
  // A single-thread engine cannot refuse a page without threads, so it never defaults to strict.
  let strict = options.strict ?? options.singleThread !== true;
  const native = options.engine === "threenative";
  const projectRoot = (): string => {
    if (root === undefined)
      throw new Error("TN_WEB_ENGINE_ROOT: Vite has not resolved its config yet.");
    return root;
  };
  return {
    name: "threenative-web-engine",
    enforce: "pre",
    configResolved(config) {
      root ??= config.root;
      strict = options.strict ?? (options.singleThread !== true && config.command !== "build");
    },
    resolveId(specifier, importer = "") {
      if (!native) return null;
      // three ships each addon under `addons/` and under its older `examples/jsm/` path.
      const source = specifier.replace(/^three\/examples\/jsm\//u, "three/addons/");
      if ((UPSTREAM as readonly string[]).includes(source)) return WEB_ENGINE_ID;
      const engineClass = ENGINE_ADDON_CLASSES[source];
      if (engineClass !== undefined) return ENGINE_ADDON_PREFIX + engineClass;
      if (source === "three/addons/utils/SkeletonUtils.js") return SKELETON_UTILS_ID;
      if (source === "@dimforge/rapier3d-compat") return RAPIER_COMPAT_ID;
      // The engine's MeshBVH answers picking with its own raycast; the upstream package extends
      // three's math classes and cannot load over the engine.
      if (source === "three-mesh-bvh")
        return browserModule("web-engine-mesh-bvh.js", "addons/mesh-bvh.ts");
      if (source === "three-mesh-bvh/webgpu")
        return browserModule("web-engine-mesh-bvh-webgpu.js", "addons/mesh-bvh-webgpu.ts");
      // three's mergeGeometries over the engine's geometries; the upstream addon builds attributes
      // around arrays it fills afterwards, which an engine attribute has already copied.
      if (source === "three/addons/utils/BufferGeometryUtils.js")
        return browserModule(
          "web-engine-buffer-geometry-utils.js",
          "addons/buffer-geometry-utils.ts",
        );
      // three's DecalGeometry clipping, ported over the engine's geometry classes.
      if (source === "three/addons/geometries/DecalGeometry.js")
        return browserModule("web-engine-decal-geometry.js", "addons/decal-geometry.ts");
      // three's CCD IK solver, ported over the engine's bones and math classes.
      if (source === "three/addons/animation/CCDIKSolver.js")
        return browserModule("web-engine-ccd-ik-solver.js", "addons/ccd-ik-solver.ts");
      // Upstream's HDRLoader extends DataTextureLoader, which the engine does not bind; this one
      // decodes with the same RGBE parser into an engine DataTexture.
      if (source === "three/addons/loaders/HDRLoader.js")
        return browserModule("web-engine-hdr-loader.js", "addons/hdr-loader.ts");
      // GTAO, Denoise, SMAA and Bloom are the engine's live post effects (lane-531), shared with V8.
      // Models load through the engine's own glTF loader; upstream GLTFLoader never settles over it.
      if (source === "three/addons/loaders/GLTFLoader.js") return GLTF_LOADER_ID;
      if (source === "three/addons/loaders/LUTCubeLoader.js")
        return browserModule("web-engine-lut-cube-loader.js", "addons/lut-cube-loader-web.ts");
      if (source.startsWith("three/addons/tsl/display/") && source.endsWith(".js")) {
        const node = source.slice("three/addons/tsl/display/".length, -".js".length);
        if (POST_EFFECT_EXPORTS.has(node)) return POST_EFFECT_PREFIX + node;
      }
      if (
        /^three\/(?:src|build)\//u.test(source) &&
        !(ENGINE_MATH_MODULES.has(source) && ENGINE_MATH_IMPORTER.test(importer))
      )
        throw new Error(
          `TN_NATIVE_UPSTREAM_IMPORT: ${source} would bundle upstream three under engine "threenative"; import from three, three/webgpu or three/tsl.`,
        );
      return null;
    },
    async load(id) {
      if (native && id.startsWith(ENGINE_ADDON_PREFIX)) {
        const exportName = id.slice(ENGINE_ADDON_PREFIX.length);
        const specifier = Object.entries(ENGINE_ADDON_CLASSES).find(
          ([, name]) => name === exportName,
        )?.[0];
        if (specifier === undefined) return `export { ${exportName} } from "three";\n`;
        const upstream = resolveUpstreamEntry(projectRoot(), specifier);
        return [
          'import * as __tn from "three";',
          `export const ${exportName} = globalThis.__tnWebEngineFallback`,
          `  ? (await import(${JSON.stringify(upstream)})).${exportName}`,
          `  : __tn.${exportName};`,
          "",
        ].join("\n");
      }
      if (native && id === RAPIER_COMPAT_ID)
        return 'throw new Error("TN_PHYSICS_COMPAT_EXCLUDED: engine \\"threenative\\" runs physics on the Rapier crate; rapier3d-compat loads only under engine \\"threejs\\".");\n';
      if (native && id === SKELETON_UTILS_ID) {
        const upstream = resolveUpstreamEntry(projectRoot(), "three/addons/utils/SkeletonUtils.js");
        return [
          'import * as __tn from "three";',
          "const __up = globalThis.__tnWebEngineFallback",
          `  ? await import(${JSON.stringify(upstream)})`,
          "  : undefined;",
          "export const clone = __up ? __up.clone : (source) => __tn.SkeletonUtils.clone(source);",
          "export const retarget = __up?.retarget;",
          "export const retargetClip = __up?.retargetClip;",
          "",
        ].join("\n");
      }
      if (native && id === GLTF_LOADER_ID) {
        const upstream = resolveUpstreamEntry(projectRoot(), "three/addons/loaders/GLTFLoader.js");
        const engineGltf = browserModule("web-engine-gltf-loader.js", "addons/gltf-loader-web.ts");
        const aclAnimation = browserModule(
          "web-engine-acl-animation.js",
          "addons/acl-animation.ts",
        );
        return [
          'import "three";',
          "const __mod = globalThis.__tnWebEngineFallback",
          `  ? await import(${JSON.stringify(upstream)})`,
          `  : await import(${JSON.stringify(engineGltf)});`,
          // The cook packs clips for the engine, so three needs the decoder the engine has built in.
          "const __acl = globalThis.__tnWebEngineFallback",
          `  ? await import(${JSON.stringify(aclAnimation)})`,
          "  : undefined;",
          "export const GLTFLoader = __acl === undefined ? __mod.GLTFLoader",
          "  : class GLTFLoader extends __mod.GLTFLoader {",
          "      constructor(manager) { super(manager); __acl.registerAclAnimation(this); }",
          "    };",
          "",
        ].join("\n");
      }
      if (native && id.startsWith(POST_EFFECT_PREFIX)) {
        const node = id.slice(POST_EFFECT_PREFIX.length);
        const exported = POST_EFFECT_EXPORTS.get(node);
        if (exported === undefined) return null;
        const upstream = resolveUpstreamEntry(projectRoot(), `three/addons/tsl/display/${node}.js`);
        const enginePost = browserModule(
          "web-engine-post-effects.js",
          "addons/post-effects-web.ts",
        );
        return [
          'import "three/tsl";',
          "const __mod = globalThis.__tnWebEngineFallback",
          `  ? await import(${JSON.stringify(upstream)})`,
          `  : await import(${JSON.stringify(enginePost)});`,
          `export const { ${exported} } = __mod;`,
          'export default Reflect.get(__mod, "default");',
          "",
        ].join("\n");
      }
      if (!native || id !== WEB_ENGINE_ID) return null;
      // `__tnTsl` rides along for the post effects module: the engine TSL functions three does not
      // export by name (ao, bloom, ...).
      const names = [
        ...(await upstreamNames(projectRoot())),
        ...Object.values(ENGINE_ADDON_CLASSES),
        "SkeletonUtils",
        "__tnTsl",
        "__tnLoadGltf",
        "__tnHasDecodedImage",
      ];
      const single = wasmModule(projectRoot(), options.wasm);
      const threads = path.join(path.dirname(single), path.basename(WASM_THREADS_ENTRY));
      const singleThread = options.singleThread === true;
      if (singleThread && strict)
        throw new Error(
          "TN_WEB_ENGINE_SINGLE_THREAD_STRICT: singleThread bundles no threaded engine, so it cannot refuse a page without threads; pass strict: false.",
        );
      if (!singleThread && !existsSync(threads))
        throw new Error(
          `TN_WASM_THREADS_MISSING: engine "threenative" needs the threaded Wasm engine at ${threads}; reinstall @threenative/runtime-native, or in a ThreeNative checkout run \`pnpm wasm:build\` (presets wasm and wasm-threads). ${OPT_OUT}`,
        );
      const upstreamThree = resolveUpstreamEntry(projectRoot(), "three");
      const upstreamWebgpu = resolveUpstreamEntry(projectRoot(), "three/webgpu");
      const upstreamTsl = resolveUpstreamEntry(projectRoot(), "three/tsl");
      // Shared memory exists only on a cross-origin-isolated page (COOP + COEP: createWebBrandPlugin
      // sends them from the dev and preview servers, and a build's service worker adds them on a host
      // that sends none). `__tnIsolation` (web-brand's boot script) is pending while it reloads the page.
      const off = (detail: string): string =>
        `${THREADS_OFF}: ${detail} Serve the game over https or localhost (the build's service worker adds Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: require-corp), or send both headers; on itch.io enable "SharedArrayBuffer support".`;
      // The Wasm engine's start is bounded by core's startup stall policy (STARTUP_STALL_MS): it may
      // take as long as it needs while it moves (each downloaded chunk of the engine binary, each boot
      // phase), and fails over once it stands still that long. A slow mobile download keeps moving; a
      // hung instantiate or bind does not. A visible tab only: a hidden one is paused, not stalled.
      // The failed boot is fenced: a module that instantiates after the deadline never reaches bind,
      // so it attaches nothing to the page, and its worker threads are ended.
      const bootDeadline = [
        `  const __tnStallMs = ${WASM_BOOT_STALL_MS};`,
        '  let __tnMovedAt = Date.now(), __tnPhase = "probe", __tnLate = false, __tnWatch;',
        "  const __tnMoved = (phase) => { __tnPhase = phase; __tnMovedAt = Date.now(); };",
        "  const __tnFetch = globalThis.fetch;",
        "  const __tnDownloadWatch = new AbortController();",
        "  const __tnCountingFetch = function (input, init) {",
        "    const pending = __tnFetch.call(this, input, init);",
        "    if (!/\\.wasm(?:[?#]|$)/u.test(String(input?.url ?? input))) return pending;",
        '    __tnMoved("engine binary requested");',
        "    return pending.then((response) => {",
        // Watch progress separately so the compiler receives the response with its network metadata.
        '      if (response.body && typeof WritableStream === "function") {',
        "        try {",
        "          void response.clone().body?.pipeTo(new WritableStream({",
        '            write() { __tnMoved("engine binary downloading"); },',
        "          }), { signal: __tnDownloadWatch.signal }).catch(() => undefined);",
        "        } catch {}",
        "      }",
        "      return response;",
        "    });",
        "  };",
        '  if (typeof __tnFetch === "function") globalThis.fetch = __tnCountingFetch;',
        "  const __tnDeadline = new Promise((_, reject) => {",
        "    __tnWatch = setInterval(() => {",
        '      if (globalThis.document?.visibilityState === "hidden") __tnMovedAt = Date.now();',
        "      else if (Date.now() - __tnMovedAt >= __tnStallMs)",
        "        reject(new Error(`TN_WASM_BOOT_STALLED: the Wasm engine made no startup progress for ${__tnStallMs / 1000} s (last: ${__tnPhase})`));",
        "    }, 1000);",
        "  });",
        "  const __tnFence = (create) => (options) => Promise.resolve(create(options)).then((module) => {",
        "    if (!__tnLate) return module;",
        "    try { module?.PThread?.terminateAllThreads?.(); } catch {}",
        "    return new Promise(() => undefined);",
        "  });",
      ];
      const head = [
        `import { bindWebEngine } from ${JSON.stringify(runtimeModule())};`,
        "const __tnProbeWebGpu = async () => {",
        "  if (globalThis.__tnForceWebglFallback === true)",
        '    return { ok: false, reason: "forced WebGL2 fallback" };',
        '  if (/[?&]tnWebglFallback=1(?:&|$)/u.test(globalThis.location?.search ?? ""))',
        '    return { ok: false, reason: "the page asked for the Three.js engine (tnWebglFallback=1)" };',
        // One-shot (PRD-984): this load runs the Three.js engine, and the next load tries the Wasm
        // engine and WebGPU again, so one slow start never pins the tab for its whole life.
        "  try {",
        "    const __tnStore = globalThis.sessionStorage;",
        '    if (__tnStore?.getItem("tnWebglFallback") === "1") {',
        '      __tnStore.removeItem?.("tnWebglFallback");',
        '      return { ok: false, reason: __tnStore.getItem("tnEngineFallbackReason") ?? "the Wasm engine failed on the previous load" };',
        "    }",
        "  } catch {}",
        "  const gpu = globalThis.navigator?.gpu;",
        '  if (!gpu || typeof gpu.requestAdapter !== "function")',
        '    return { ok: false, reason: "WebGPU is not supported in this browser (navigator.gpu is unavailable)" };',
        "  try {",
        // A hung GPU process answers neither way, and the boot deadline starts only after this probe.
        "    let __tnTimer;",
        `    const __tnAnswerMs = globalThis.__THREENATIVE_ADAPTER_ANSWER_MS__ ?? ${ADAPTER_ANSWER_MS};`,
        "    const adapter = await Promise.race([gpu.requestAdapter(), new Promise((resolve, reject) => {",
        '      __tnTimer = setTimeout(() => reject(new Error("WebGPU not available on this browser (requestAdapter did not answer within " + __tnAnswerMs / 1000 + " s)")), __tnAnswerMs);',
        "    })]).finally(() => clearTimeout(__tnTimer));",
        "    if (!adapter)",
        '      return { ok: false, reason: "WebGPU not available on this browser (requestAdapter returned null)" };',
        "    // Retain adapter so Chromium Dawn does not tear down the wire instance on GC.",
        "    globalThis.__tnProbedWebGpuAdapter = adapter;",
        "    return { ok: true };",
        "  } catch (error) {",
        "    return { ok: false, reason: error instanceof Error ? error.message : String(error) };",
        "  }",
        "};",
        "let __tnWebGpu = await __tnProbeWebGpu();",
        "let engine;",
        "if (__tnWebGpu.ok) {",
        ...bootDeadline,
        "  try {",
        "  await Promise.race([__tnDeadline, (async () => {",
        "  if (globalThis.crossOriginIsolated !== true) await globalThis.__tnIsolation;",
        '  __tnMoved("cross-origin isolation settled");',
      ];
      const threadsReport = "${globalThis.__tnWebThreads}";
      const lines = strict
        ? [
            "  if (globalThis.crossOriginIsolated !== true)",
            `    throw new Error(${JSON.stringify(off("this page is not cross-origin isolated, so the engine cannot start its worker threads."))});`,
            `  const createModule = (await import(${JSON.stringify(threads)})).default;`,
            '  __tnMoved("engine module loaded");',
            `  engine = await bindWebEngine(__tnFence(createModule), ${JSON.stringify(names)});`,
            '  if (!String(globalThis.__tnWebThreads).startsWith("on"))',
            `    throw new Error(\`${THREADS_OFF}: the engine's job pool started no worker thread (${threadsReport}).\`);`,
          ]
        : [
            ...(singleThread
              ? [`  const createModule = (await import(${JSON.stringify(single)})).default;`]
              : [
                  "  const createModule = (",
                  "    globalThis.crossOriginIsolated === true",
                  `      ? await import(${JSON.stringify(threads)})`,
                  `      : await import(${JSON.stringify(single)})`,
                  "  ).default;",
                ]),
            '  __tnMoved("engine module loaded");',
            `  engine = await bindWebEngine(__tnFence(createModule), ${JSON.stringify(names)});`,
            '  if (!String(globalThis.__tnWebThreads).startsWith("on"))',
            `    console.warn(\`${off(`the engine runs without worker threads (${threadsReport}), so frames cost more.`).replaceAll("`", "\\`")}\`);`,
          ];
      // The Wasm engine did not download, instantiate or bind: the Three.js engine is the final attempt
      // (owner, 2026-12-13), once per tab, through the reload core's failOverToThreeEngine uses for later
      // failures, so no worker or partial state of the failed engine survives. A realm that cannot reload
      // binds Three.js here, before any game module ran. A strict threads refusal is the game's own
      // named override and stays a refusal.
      const tail = [
        "  })()]);",
        "  } catch (__tnError) {",
        "    __tnLate = true;",
        "    const __tnReason = __tnError instanceof Error ? __tnError.message : String(__tnError);",
        `    if (__tnReason.startsWith(${JSON.stringify(THREADS_OFF)})) throw __tnError;`,
        "    __tnWebGpu = { ok: false, reason: `the Wasm engine did not start: ${__tnReason}` };",
        "    let __tnReloading = false;",
        "    try {",
        '      if (globalThis.sessionStorage?.getItem("tnWebglFallback") !== "1" && typeof globalThis.location?.reload === "function") {',
        '        globalThis.sessionStorage.setItem("tnWebglFallback", "1");',
        '        globalThis.sessionStorage.setItem("tnEngineFallbackReason", __tnReason);',
        "        console.warn(`TN_ENGINE_FALLBACK: the Wasm engine could not start, so this page reloads once into the Three.js engine, the final attempt: ${__tnReason}`);",
        "        globalThis.location.reload();",
        "        __tnReloading = true;",
        "      }",
        "    } catch {}",
        "    if (__tnReloading) await new Promise(() => undefined);",
        "  } finally {",
        "    clearInterval(__tnWatch);",
        "    __tnDownloadWatch.abort();",
        "    if (globalThis.fetch === __tnCountingFetch) globalThis.fetch = __tnFetch;",
        "  }",
        "}",
        "if (!__tnWebGpu.ok) {",
        "  globalThis.__tnWebEngineFallback = __tnWebGpu.reason;",
        '  globalThis.__TN_ENGINE__ = "threejs";',
        "  const [__tnThree, __tnWebgpu, __tnTslMod] = await Promise.all([",
        `    import(${JSON.stringify(upstreamThree)}),`,
        `    import(${JSON.stringify(upstreamWebgpu)}),`,
        `    import(${JSON.stringify(upstreamTsl)}),`,
        "  ]);",
        "  engine = { ...__tnThree, ...__tnWebgpu, ...__tnTslMod, TSL: __tnWebgpu.TSL };",
        "}",
        `export const { ${names.join(", ")} } = engine;`,
        "",
      ];
      return [...head, ...lines, ...tail].join("\n");
    },
  };
}
