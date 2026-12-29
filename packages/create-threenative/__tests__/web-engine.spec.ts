/**
 * PRD-540 phase 1: `engine: "threenative"` routes a web build's `three`, `three/webgpu` and `three/tsl`
 * imports to the Wasm engine; the legacy build is unchanged.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { build, createServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import { createWebBrandPlugin } from "../src/web-brand.js";
import {
  WASM_BOOT_STALL_MS,
  WASM_ENGINE_ENTRY,
  WASM_THREADS_ENTRY,
  WEB_ENGINE_ID,
  createWebEnginePlugin,
  esmEntry,
  webRuntimeDecoders,
} from "../src/web-engine.js";

const roots: string[] = [];
/** A string only upstream three's own Object3D carries (the binding's JS Vector3 keeps three's messages). */
const UPSTREAM_OBJECT3D = "Object3D.add: object not an instance of THREE.Object3D.";
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

// three exports no ./package.json; its entry sits in build/.
const THREE = path.resolve(
  path.dirname(createRequire(path.join(import.meta.dirname, "../package.json")).resolve("three")),
  "..",
);

/** A game importing all three upstream entry points, with three and (optionally) the Wasm entry. */
async function project(withWasm: boolean): Promise<string> {
  const root = await makeTempDir("tn-web-engine-");
  roots.push(root);
  await mkdir(path.join(root, "node_modules/@threenative/runtime-native"), { recursive: true });
  await symlink(THREE, path.join(root, "node_modules/three"), "dir");
  const runtime = path.join(root, "node_modules/@threenative/runtime-native");
  await writeFile(path.join(runtime, "package.json"), '{"name":"@threenative/runtime-native"}');
  if (withWasm) {
    await mkdir(path.dirname(path.join(runtime, WASM_ENGINE_ENTRY)), { recursive: true });
    for (const entry of [WASM_ENGINE_ENTRY, WASM_THREADS_ENTRY])
      await writeFile(
        path.join(runtime, entry),
        "export default async function createModule() { return {}; }\n",
      );
  }
  await writeFile(path.join(root, "package.json"), '{"name":"game","type":"module"}');
  await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
  await writeFile(
    path.join(root, "index.html"),
    '<script type="module" src="/game.js"></script>\n',
  );
  await writeFile(
    path.join(root, "game.js"),
    [
      'import { Mesh, Vector3 } from "three";',
      'import { WebGPURenderer } from "three/webgpu";',
      'import { pass } from "three/tsl";',
      "globalThis.game = [Mesh, Vector3, WebGPURenderer, pass];",
      "",
    ].join("\n"),
  );
  return root;
}

function collectEagerNames(html: string, contents: ReadonlyMap<string, string>): Set<string> {
  const eagerNames = new Set<string>();
  for (const match of html.matchAll(/(?:src|href)="[^"]*\/assets\/([^"]+\.js)"/gu)) {
    if (match[1] !== undefined) eagerNames.add(match[1]);
  }
  const queue = [...eagerNames];
  while (queue.length > 0) {
    const current = queue.pop();
    const code = current === undefined ? undefined : contents.get(current);
    if (code === undefined) continue;
    for (const match of code.matchAll(/\bfrom\s*["']\.\/([^"']+\.js)["']/gu)) {
      const dep = match[1];
      if (dep !== undefined && contents.has(dep) && !eagerNames.has(dep)) {
        eagerNames.add(dep);
        queue.push(dep);
      }
    }
  }
  return eagerNames;
}

async function bundleAssets(
  root: string,
  native: boolean,
  configured: boolean | "baseline" = false,
): Promise<{ eager: string; lazy: string; all: string }> {
  const brand = createWebBrandPlugin();
  const baseline = {
    name: brand.name,
    configResolved: brand.configResolved,
    transformIndexHtml: brand.transformIndexHtml,
    generateBundle: brand.generateBundle,
  };
  await build({
    configFile: false,
    logLevel: "silent",
    root,
    build: { outDir: "dist", minify: false, target: "es2022" },
    plugins:
      configured === "baseline"
        ? [baseline]
        : configured
          ? [brand]
          : native
            ? [createWebEnginePlugin({ root, engine: "threenative" })]
            : [],
  });
  const html = await readFile(path.join(root, "dist/index.html"), "utf8");
  const assets = path.join(root, "dist/assets");
  const files = (await readdir(assets)).filter((name) => name.endsWith(".js"));
  const contents = new Map(
    await Promise.all(
      files.map(async (name) => [name, await readFile(path.join(assets, name), "utf8")] as const),
    ),
  );
  const eagerNames = collectEagerNames(html, contents);
  const eager = [...eagerNames].map((name) => contents.get(name) ?? "").join("\n");
  const lazy = files
    .filter((name) => !eagerNames.has(name))
    .map((name) => contents.get(name) ?? "")
    .join("\n");
  const all = files.map((name) => contents.get(name) ?? "").join("\n");
  return { eager, lazy, all };
}

async function bundle(
  root: string,
  native: boolean,
  configured: boolean | "baseline" = false,
): Promise<string> {
  return (await bundleAssets(root, native, configured)).all;
}

type IBoot = {
  reload?: () => void;
  /** Stands for `bindWebEngine`: it gets the (fenced) `createModule`, as the real one does. */
  bind: (createModule: (options?: unknown) => Promise<unknown>) => Promise<unknown>;
  stored?: Map<string, string>;
  createModule?: () => unknown;
  /** The page's own fetch, which the module counts the engine binary's bytes through. */
  fetch?: typeof fetch;
  requestAdapter?: () => Promise<unknown>;
};

/** Runs the generated web-engine module with its imports stubbed, on the page globals it reads. */
async function bootGenerated(root: string, options: IBoot) {
  const { reload, bind, stored = new Map<string, string>(), createModule = () => ({}) } = options;
  const source =
    (await createWebEnginePlugin({ root, engine: "threenative" }).load(WEB_ENGINE_ID)) ?? "";
  const body = source
    .replace(/^import \{ bindWebEngine \} from .*;$/mu, "")
    .replace(/\bimport\(/gu, "load(")
    .replace(/export const \{[^}]*\} = engine;/u, "return engine;");
  const host = globalThis as Record<string, unknown>;
  const keys = [
    "navigator",
    "location",
    "sessionStorage",
    "crossOriginIsolated",
    "__tnWebThreads",
    "__tnWebEngineFallback",
    "__TN_ENGINE__",
    "fetch",
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, host[key]]));
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { gpu: { requestAdapter: options.requestAdapter ?? (async () => ({})) } },
  });
  Object.assign(host, {
    crossOriginIsolated: true,
    location: reload === undefined ? undefined : { reload, search: "" },
    sessionStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
  });
  host.__tnWebEngineFallback = undefined;
  host.__TN_ENGINE__ = undefined;
  if (options.fetch !== undefined) host.fetch = options.fetch;
  const load = async (specifier: string) =>
    specifier.includes("tn-native-engine-web")
      ? { default: createModule }
      : { upstream: specifier, TSL: {} };
  const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor;
  const done = new AsyncFunction("load", "bindWebEngine", body)(load, bind) as Promise<
    Record<string, unknown>
  >;
  return {
    done,
    state: () => ({ fallback: host.__tnWebEngineFallback, kind: host.__TN_ENGINE__, stored }),
    restore: () => {
      for (const [key, value] of Object.entries(saved))
        Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    },
  };
}

describe("esmEntry", () => {
  it("loads three's ESM build, not three.cjs, which prints THREE_CJS_DEPRECATED", async () => {
    const root = await makeTempDir("tn-esm-entry-");
    roots.push(root);
    const pkg = path.join(root, "node_modules", "three");
    await mkdir(path.join(pkg, "build"), { recursive: true });
    await writeFile(
      path.join(pkg, "package.json"),
      JSON.stringify({
        exports: {
          ".": { import: "./build/three.module.js", require: "./build/three.cjs" },
          "./webgpu": "./build/three.webgpu.js",
        },
        name: "three",
      }),
    );
    for (const file of ["three.cjs", "three.module.js", "three.webgpu.js"])
      await writeFile(path.join(pkg, "build", file), "");
    await writeFile(path.join(root, "package.json"), "{}");
    const require = createRequire(path.join(root, "package.json"));
    expect(require.resolve("three")).toBe(path.join(pkg, "build", "three.cjs"));
    expect(esmEntry(require.resolve("three"))).toBe(path.join(pkg, "build", "three.module.js"));
    expect(esmEntry(require.resolve("three/webgpu"))).toBe(
      path.join(pkg, "build", "three.webgpu.js"),
    );
  });
});

describe("createWebEnginePlugin", () => {
  it("uses config alone for Vite build and dev", async () => {
    const root = await project(true);
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src/game.ts"), "export default {};\n");
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { engine: "threenative" };\n',
    );
    const output = await bundleAssets(root, false, true);
    expect(output.eager).toContain("is not available on the Wasm engine");
    expect(output.eager).not.toContain(UPSTREAM_OBJECT3D);
    expect(output.lazy).toContain(UPSTREAM_OBJECT3D);
    // A host that sends no COOP/COEP headers (itch.io, GitHub Pages, a plain static server) still
    // starts the engine with threads: the build ships a worker that adds them, registered before
    // the game module runs. The legacy build below ships neither.
    const worker = await readFile(path.join(root, "dist/tn-isolation-sw.js"), "utf8");
    expect(worker).toContain('headers.set("Cross-Origin-Embedder-Policy", "require-corp")');
    expect(worker).toContain('headers.set("Cross-Origin-Opener-Policy", "same-origin")');
    const html = await readFile(path.join(root, "dist/index.html"), "utf8");
    expect(html.indexOf('register("tn-isolation-sw.js")')).toBeGreaterThan(-1);
    expect(html.indexOf('register("tn-isolation-sw.js")')).toBeLessThan(
      html.indexOf('type="module"'),
    );
    expect(output.eager).toContain("await globalThis.__tnIsolation;");
    const server = await createServer({
      root,
      configFile: false,
      plugins: [createWebBrandPlugin()],
      server: { middlewareMode: true, ws: false },
    });
    try {
      expect(await server.pluginContainer.resolveId("three")).toMatchObject({ id: WEB_ENGINE_ID });
      // The dep optimizer bypasses resolveId: a pre-bundled @threenative/core would inline upstream
      // three-mesh-bvh, whose module scope builds a Line3 the engine refuses (Midway dev boot).
      expect(server.config.optimizeDeps.exclude).toEqual(
        expect.arrayContaining(["three", "three/webgpu", "three/tsl", "three-mesh-bvh"]),
      );
    } finally {
      await server.close();
    }
  });

  it("keeps explicit legacy output byte-identical to today's build", async () => {
    const root = await project(false);
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src/game.ts"), "export default {};\n");
    const snapshot = async () => {
      const dist = path.join(root, "dist");
      const files = (await readdir(dist, { recursive: true }))
        .sort()
        .filter((name) => /\.(?:js|html|webmanifest)$/u.test(name));
      // PRD-905: the page names its engine for telemetry (`__TN_ENGINE__`), which is the one byte
      // range that differs by design between the default and the explicit legacy engine.
      return Promise.all(
        files.map(async (name) => [
          name,
          (await readFile(path.join(dist, name), "utf8")).replace(
            /globalThis\.__TN_ENGINE__ = "[^"]*";/u,
            "globalThis.__TN_ENGINE__ = <engine>;",
          ),
        ]),
      );
    };
    await bundle(root, false, "baseline");
    const baseline = await snapshot();
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { engine: "threejs" };\n',
    );
    await bundle(root, false, true);
    expect(await snapshot()).toEqual(baseline);
  });

  it("bundles the browser binding and addon modules into the published CLI", async () => {
    const { default: configs } = await import("../tsup.config.js");
    const entries = (Array.isArray(configs) ? configs : [configs]).flatMap((config) =>
      typeof config !== "function" && config.entry && !Array.isArray(config.entry)
        ? Object.keys(config.entry)
        : [],
    );
    for (const name of [
      "web-engine-runtime",
      "web-engine-mesh-bvh",
      "web-engine-mesh-bvh-webgpu",
      "web-engine-buffer-geometry-utils",
      "web-engine-decal-geometry",
      "web-engine-ccd-ik-solver",
      "web-engine-hdr-loader",
      "web-engine-lut-cube-loader",
      "web-engine-gltf-loader",
      "web-engine-post-effects",
    ])
      expect(entries).toContain(name);
  });

  it("ships only the web engine module, Wasm sidecar and symbol map from the native build directory", async () => {
    const manifest = JSON.parse(
      await readFile(new URL("../../runtime-native/package.json", import.meta.url), "utf8"),
    );
    expect(manifest.files).toContain(WASM_ENGINE_ENTRY);
    expect(manifest.files).toContain("build/web/tn-native-engine-web.wasm");
    expect(manifest.files.filter((file: string) => file.startsWith("build"))).toEqual([
      WASM_ENGINE_ENTRY,
      `${WASM_ENGINE_ENTRY}.symbols`,
      "build/web/tn-native-engine-web.wasm",
      WASM_THREADS_ENTRY,
      `${WASM_THREADS_ENTRY}.symbols`,
      "build/web/tn-native-engine-web-threads.wasm",
    ]);
  });

  it("does nothing for a legacy project, so the same dev config serves both engines", () => {
    for (const plugin of [createWebEnginePlugin(), createWebEnginePlugin({ engine: "threejs" })])
      for (const id of ["three", "three/webgpu", "three/tsl", "three-mesh-bvh"])
        expect(plugin.resolveId(id)).toBeNull();
  });

  it("keeps rapier3d-compat out of an owned-engine build and leaves it to engine threejs", async () => {
    const owned = createWebEnginePlugin({ root: "/game", engine: "threenative" });
    const id = owned.resolveId("@dimforge/rapier3d-compat");
    expect(id).not.toBeNull();
    expect(await owned.load(String(id))).toContain("TN_PHYSICS_COMPAT_EXCLUDED");
    expect(
      createWebEnginePlugin({ engine: "threejs" }).resolveId("@dimforge/rapier3d-compat"),
    ).toBeNull();
  });

  it("takes its root from Vite when the dev config names none", async () => {
    const root = await project(true);
    const plugin = createWebEnginePlugin({ engine: "threenative" });
    plugin.configResolved({ root });
    expect(await plugin.load(WEB_ENGINE_ID)).toContain(WASM_THREADS_ENTRY);
  });

  it("emits valid browser exports from Node's CommonJS interop namespace", async () => {
    const root = await project(true);
    const source = await createWebEnginePlugin({ root, engine: "threenative" }).load(WEB_ENGINE_ID);
    expect(source).not.toBeNull();
    expect(source).toContain("tnWebglFallback=1");
    await expect(transform(source ?? "", { loader: "js", format: "esm" })).resolves.toBeDefined();
  });

  it("fails over once when the Wasm engine's start stands still, keeps a slow start that moves, and fences a late result", async () => {
    const root = await project(true);
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // The real bind: the engine module first, then its job pool reports its threads.
    const passThrough = (create: (options?: unknown) => Promise<unknown>) =>
      create().then(() => {
        (globalThis as Record<string, unknown>).__tnWebThreads = "on (4 workers)";
        return { wasm: true };
      });
    try {
      // Instantiation never settles: bounded by the stall window, then the one reload into Three.js.
      let reloads = 0;
      const hung = await bootGenerated(root, {
        bind: passThrough,
        createModule: () => new Promise(() => undefined),
        reload: () => reloads++,
      });
      try {
        await vi.advanceTimersByTimeAsync(WASM_BOOT_STALL_MS - 2_000);
        expect(reloads).toBe(0);
        await vi.advanceTimersByTimeAsync(3_000);
        expect(reloads).toBe(1);
        expect(hung.state().stored.get("tnWebglFallback")).toBe("1");
        expect(hung.state().stored.get("tnEngineFallbackReason")).toMatch(
          /^TN_WASM_BOOT_STALLED: the Wasm engine made no startup progress for 45 s \(last: engine module loaded\)$/u,
        );
        await vi.advanceTimersByTimeAsync(5 * WASM_BOOT_STALL_MS);
        expect(reloads).toBe(1);
      } finally {
        hung.restore();
      }
      // A realm that cannot reload binds Three.js in place; the engine instantiating late reaches no
      // bind, attaches nothing, and its worker threads are ended.
      let finish: (module: unknown) => void = () => undefined;
      const terminateAllThreads = vi.fn();
      let bound = 0;
      const late = await bootGenerated(root, {
        bind: async (create) => {
          await create();
          bound++;
          return { wasm: true };
        },
        createModule: () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      });
      try {
        const settled = late.done;
        await vi.advanceTimersByTimeAsync(WASM_BOOT_STALL_MS + 1_000);
        expect(((await settled) as { upstream?: string }).upstream).toBeDefined();
        expect(late.state().kind).toBe("threejs");
        finish({ PThread: { terminateAllThreads } });
        await vi.advanceTimersByTimeAsync(10);
        expect(bound).toBe(0);
        expect(terminateAllThreads).toHaveBeenCalledTimes(1);
        expect(late.state().kind).toBe("threejs");
      } finally {
        late.restore();
      }
      // A late rejection is absorbed: no unhandled rejection, no second engine.
      let fail: (error: Error) => void = () => undefined;
      const rejected = await bootGenerated(root, {
        bind: passThrough,
        createModule: () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      });
      try {
        const settled = rejected.done;
        await vi.advanceTimersByTimeAsync(WASM_BOOT_STALL_MS + 1_000);
        await settled;
        fail(new Error("TN_WASM_INSTANTIATE: late"));
        await vi.advanceTimersByTimeAsync(10);
        expect(rejected.state().kind).toBe("threejs");
      } finally {
        rejected.restore();
      }
      // A slow download that keeps arriving (a chunk every 30 s for two minutes) is no stall.
      let fetchedResponse: Response | undefined;
      let compilerResponse: Response | undefined;
      const pageFetch = vi.fn(async () => {
        let sent = 0;
        fetchedResponse = new Response(
          new ReadableStream<Uint8Array>({
            pull: (stream) =>
              new Promise<void>((resolve) =>
                setTimeout(() => {
                  if (sent++ < 4) stream.enqueue(new Uint8Array(1024));
                  else stream.close();
                  resolve();
                }, 30_000),
              ),
          }),
          { headers: { "content-type": "application/wasm" } },
        );
        return fetchedResponse;
      });
      const slow = await bootGenerated(root, {
        bind: passThrough,
        createModule: async () => {
          compilerResponse = await globalThis.fetch("/assets/tn-native-engine-web-threads-x.wasm");
          return (await compilerResponse.arrayBuffer()).byteLength;
        },
        fetch: pageFetch as unknown as typeof fetch,
        reload: () => reloads++,
      });
      try {
        const settled = slow.done;
        await vi.advanceTimersByTimeAsync(160_000);
        expect(await settled).toEqual({ wasm: true });
        expect(reloads).toBe(1);
        expect(slow.state().kind).toBeUndefined();
        expect(pageFetch).toHaveBeenCalledTimes(1);
        // Chromium associates the compiled Wasm with the original network response.
        expect(compilerResponse).toBe(fetchedResponse);
        // The page's fetch is its own again once the engine started.
        expect(globalThis.fetch).toBe(pageFetch);
      } finally {
        slow.restore();
      }
    } finally {
      vi.useRealTimers();
      vi.restoreAllMocks();
    }
  });

  it("starts the Three.js engine, once, when the Wasm engine fails to download, instantiate or bind", async () => {
    const root = await project(true);
    const run = async (options: IBoot) => {
      const boot = await bootGenerated(root, options);
      try {
        const engine = await Promise.race([
          boot.done,
          new Promise<string>((resolve) => setTimeout(() => resolve("reloading"), 50)),
        ]);
        return { engine, ...boot.state() };
      } finally {
        boot.restore();
      }
    };
    const abi = () => Promise.reject(new Error("TN_WASM_ABI_MISMATCH: facade 7, engine 8"));
    // A page: the reload is the failover, once per tab, and it names why.
    const warn = console.warn;
    const lines: string[] = [];
    console.warn = (line: string) => lines.push(line);
    try {
      let reloads = 0;
      const first = await run({ bind: abi, reload: () => reloads++ });
      expect(first.engine).toBe("reloading");
      expect(reloads).toBe(1);
      expect(first.stored.get("tnWebglFallback")).toBe("1");
      expect(first.stored.get("tnEngineFallbackReason")).toBe(
        "TN_WASM_ABI_MISMATCH: facade 7, engine 8",
      );
      expect(lines.at(-1)).toMatch(/^TN_ENGINE_FALLBACK: .*final attempt: TN_WASM_ABI_MISMATCH/u);
      // The reloaded tab starts on Three.js without trying the Wasm engine again: no loop.
      let bound = 0;
      const second = await run({
        bind: () => {
          bound++;
          return abi();
        },
        reload: () => reloads++,
        stored: first.stored,
      });
      expect(bound).toBe(0);
      expect(reloads).toBe(1);
      expect(second.kind).toBe("threejs");
      // It names the real reason, and it spends the handoff (PRD-984): the next manual reload tries the
      // Wasm engine and WebGPU again instead of pinning the tab to the fallback for its whole life.
      expect(second.fallback).toBe("TN_WASM_ABI_MISMATCH: facade 7, engine 8");
      expect(second.stored.has("tnWebglFallback")).toBe(false);
      const third = await run({
        bind: () => {
          bound++;
          return abi();
        },
        reload: () => reloads++,
        stored: second.stored,
      });
      expect(bound).toBe(1);
      expect(third.engine).toBe("reloading");
      expect(reloads).toBe(2);
      reloads = 1;
      // A realm that cannot reload binds the Three.js engine in place, before any game module ran.
      const inPlace = await run({ bind: abi });
      expect(inPlace.kind).toBe("threejs");
      expect(inPlace.fallback).toBe(
        "the Wasm engine did not start: TN_WASM_ABI_MISMATCH: facade 7, engine 8",
      );
      expect((inPlace.engine as { upstream?: string }).upstream).toBeDefined();
      // A strict threads refusal is the game's own override: it stays a refusal.
      await expect(
        run({
          bind: () => Promise.reject(new Error("TN_WEB_THREADS_OFF: no pool")),
          reload: () => reloads++,
        }),
      ).rejects.toThrow("TN_WEB_THREADS_OFF");
      expect(reloads).toBe(1);
      // The Wasm engine that starts is the engine: Three.js is never loaded.
      const started = await run({
        bind: async () => {
          (globalThis as Record<string, unknown>).__tnWebThreads = "on (4 workers)";
          return { wasm: true };
        },
        reload: () => reloads++,
      });
      expect(started.engine).toEqual({ wasm: true });
      expect(started.kind).toBeUndefined();
      expect(reloads).toBe(1);
    } finally {
      console.warn = warn;
    }
  });

  it("starts the Three.js engine when the browser never answers the adapter request", async () => {
    const root = await project(true);
    vi.useFakeTimers();
    const bind = vi.fn(async () => ({}));
    const boot = await bootGenerated(root, { bind, requestAdapter: () => new Promise(() => {}) });
    try {
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await boot.done).toHaveProperty("upstream");
      expect(bind).not.toHaveBeenCalled();
      expect(boot.state()).toMatchObject({
        fallback: expect.stringContaining("requestAdapter did not answer"),
        kind: "threejs",
      });
    } finally {
      boot.restore();
      vi.useRealTimers();
    }
  });

  // A CI runner that stalled past 10 s ran one playtest on the WebGL fallback, where it timed out.
  it("waits longer for the adapter only when a playtest on a software adapter asks for it", async () => {
    const root = await project(true);
    const page = globalThis as Record<string, unknown>;
    page.__THREENATIVE_ADAPTER_ANSWER_MS__ = 40_000;
    vi.useFakeTimers();
    const late = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve({}), 20_000);
      });
    const bind = vi.fn(async () => {
      page.__tnWebThreads = "on (4 workers)";
      return {};
    });
    const boot = await bootGenerated(root, { bind, requestAdapter: late });
    try {
      await vi.advanceTimersByTimeAsync(20_000);
      await boot.done;
      expect(bind).toHaveBeenCalledOnce();
    } finally {
      boot.restore();
      vi.useRealTimers();
      page.__THREENATIVE_ADAPTER_ANSWER_MS__ = undefined;
    }
  });

  it("refuses a page or a pool without worker threads everywhere but a Vite build", async () => {
    const root = await project(false);
    const wasm = path.join(root, "engine/tn-native-engine-web.mjs");
    await mkdir(path.dirname(wasm), { recursive: true });
    await writeFile(wasm, "export default async function createModule() { return {}; }\n");
    const plugin = () => createWebEnginePlugin({ root, engine: "threenative", wasm });
    // No threaded build beside it: the build refuses, it never falls back to the single-thread engine.
    await expect(plugin().load(WEB_ENGINE_ID)).rejects.toThrow("TN_WASM_THREADS_MISSING");
    const threads = path.join(root, "engine/tn-native-engine-web-threads.mjs");
    await writeFile(threads, "export default async function createModule() { return {}; }\n");
    const loaded = (await plugin().load(WEB_ENGINE_ID)) ?? "";
    expect(loaded).toContain(`await import(${JSON.stringify(threads)})`);
    expect(loaded).not.toContain(`import(${JSON.stringify(wasm)})`);
    expect(loaded).toContain("globalThis.crossOriginIsolated !== true");
    expect(loaded).toContain("TN_WEB_THREADS_OFF: the engine's job pool started no worker thread");
    // A shipped game loads anyway (owner, 2026-11-08): no isolation means the single-thread engine and
    // a warning that names the fix, never a refusal.
    const vite = createWebEnginePlugin({ engine: "threenative", wasm });
    vite.configResolved({ root, command: "build" });
    const shipped = (await vite.load(WEB_ENGINE_ID)) ?? "";
    expect(shipped).toContain(`? await import(${JSON.stringify(threads)})`);
    expect(shipped).toContain(`: await import(${JSON.stringify(wasm)})`);
    expect(shipped).toContain(
      "console.warn(`TN_WEB_THREADS_OFF: the engine runs without worker threads",
    );
    expect(shipped).toContain('on itch.io enable "SharedArrayBuffer support"');
    expect(shipped).not.toContain("throw new Error");
    const dev = createWebEnginePlugin({ engine: "threenative", wasm });
    dev.configResolved({ root, command: "serve" });
    expect(await dev.load(WEB_ENGINE_ID)).toContain("throw new Error");
  });

  it("builds a single-thread engine for a page that can never be isolated (PRD-967)", async () => {
    const root = await project(false);
    const wasm = path.join(root, "engine/tn-native-engine-web.mjs");
    await mkdir(path.dirname(wasm), { recursive: true });
    await writeFile(wasm, "export default async function createModule() { return {}; }\n");
    // No threaded build beside it, and none is needed: a CDN folder for pasted pages ships one engine.
    const loaded =
      (await createWebEnginePlugin({ root, engine: "threenative", wasm, singleThread: true }).load(
        WEB_ENGINE_ID,
      )) ?? "";
    expect(loaded).toContain(`await import(${JSON.stringify(wasm)})`);
    expect(loaded).not.toContain("tn-native-engine-web-threads");
    expect(loaded).toContain("console.warn(`TN_WEB_THREADS_OFF");
    expect(loaded).not.toContain("throw new Error");
    await expect(transform(loaded, { loader: "js", format: "esm" })).resolves.toBeDefined();
    // A refusal needs threads, so the two options together are a configuration error.
    await expect(
      createWebEnginePlugin({
        root,
        engine: "threenative",
        wasm,
        singleThread: true,
        strict: true,
      }).load(WEB_ENGINE_ID),
    ).rejects.toThrow("TN_WEB_ENGINE_SINGLE_THREAD_STRICT");
  });

  it("loads the Wasm engine from an explicit module path when one is given", async () => {
    const root = await project(false);
    const wasm = path.join(root, "engine/tn-native-engine-web.mjs");
    await mkdir(path.dirname(wasm), { recursive: true });
    await writeFile(wasm, "export default async function createModule() { return {}; }\n");
    await writeFile(
      path.join(root, "engine/tn-native-engine-web-threads.mjs"),
      "export default async function createModule() { return {}; }\n",
    );
    const loaded = await createWebEnginePlugin({ root, engine: "threenative", wasm }).load(
      WEB_ENGINE_ID,
    );
    expect(loaded).toContain(JSON.stringify(wasm.replace(".mjs", "-threads.mjs")));
    await expect(
      createWebEnginePlugin({ root, engine: "threenative", wasm: `${wasm}.missing` }).load(
        WEB_ENGINE_ID,
      ),
    ).rejects.toThrow("TN_WASM_ENGINE_MISSING");
  });

  it("resolves the three entry points to the engine and refuses deep upstream imports", () => {
    const plugin = createWebEnginePlugin({ root: "/game", engine: "threenative" });
    for (const id of ["three", "three/webgpu", "three/tsl"])
      expect(plugin.resolveId(id)).toBe(WEB_ENGINE_ID);
    expect(plugin.resolveId("three/addons/controls/OrbitControls.js")).toBeNull();
    expect(() => plugin.resolveId("three/src/nodes/Nodes.js")).toThrow("TN_NATIVE_UPSTREAM_IMPORT");
    // The browser back end's value classes borrow three's math, as the V8 player bundles it.
    expect(
      plugin.resolveId(
        "three/src/math/Color.js",
        "/repo/packages/three-native/src/browser-math.ts",
      ),
    ).toBeNull();
    expect(
      plugin.resolveId(
        "three/src/math/Vector3.js",
        "/game/node_modules/create-threenative/dist/web-engine-runtime.js",
      ),
    ).toBeNull();
    expect(
      plugin.resolveId(
        "three/src/math/Color.js",
        "/game/node_modules/create-threenative/dist/web-engine-runtime.js",
      ),
    ).toBeNull();
    expect(
      plugin.resolveId(
        "three/src/math/ColorManagement.js",
        "/repo/packages/three-native/src/browser-math.ts",
      ),
    ).toBeNull();
    expect(() => plugin.resolveId("three/src/math/Color.js", "/game/src/main.ts")).toThrow(
      "TN_NATIVE_UPSTREAM_IMPORT",
    );
  });

  it("lets the engine's browser source import every upstream module it names", () => {
    const source = fileURLToPath(new URL("../../three-native/src/", import.meta.url));
    const plugin = createWebEnginePlugin({ root: "/game", engine: "threenative" });
    const imports = readdirSync(source)
      .filter((file) => file.startsWith("browser-") && file.endsWith(".ts"))
      .flatMap((file) =>
        [
          ...readFileSync(path.join(source, file), "utf8").matchAll(/from "(three\/src\/[^"]+)"/gu),
        ].map(([, id]) => [id as string, path.join(source, file)] as const),
      );
    expect(imports.length).toBeGreaterThan(10);
    // The workspace source and the bundled runtime: a missing name stops every page before its first frame.
    for (const [id, importer] of imports)
      for (const from of [
        importer,
        "/game/node_modules/create-threenative/dist/web-engine-runtime.js",
      ])
        expect(plugin.resolveId(id, from)).toBeNull();
  });

  it("resolves three-mesh-bvh to the engine's own MeshBVH, never the upstream package", () => {
    const resolved = createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
      "three-mesh-bvh",
    );
    expect(resolved).toMatch(
      /(?:three-native\/src\/addons\/mesh-bvh\.ts|web-engine-mesh-bvh\.js)$/u,
    );
  });

  it("resolves three-mesh-bvh/webgpu to an engine module that loads and refuses each export at use", async () => {
    const resolved = createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
      "three-mesh-bvh/webgpu",
    );
    expect(resolved).toMatch(
      /(?:three-native\/src\/addons\/mesh-bvh-webgpu\.ts|web-engine-mesh-bvh-webgpu\.js)$/u,
    );
    // Core's gpu-scene-bvh reads these three at module scope; reading must not throw, using must.
    const module = (await import(resolved as string)) as Record<string, { struct?: unknown }>;
    for (const name of ["bvhIntersectFirstHit", "rayStruct", "bvhNodeStruct"])
      expect(() => module[name]?.struct).toThrow(`TN_NATIVE_UNSUPPORTED_${name.toUpperCase()}`);
  });

  it("resolves BufferGeometryUtils to the engine's mergeGeometries, never the upstream addon", () => {
    const resolved = createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
      "three/addons/utils/BufferGeometryUtils.js",
    );
    expect(resolved).toMatch(
      /(?:three-native\/src\/addons\/buffer-geometry-utils\.ts|web-engine-buffer-geometry-utils\.js)$/u,
    );
  });

  it("resolves DecalGeometry to the engine port, never the upstream addon", () => {
    const resolved = createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
      "three/addons/geometries/DecalGeometry.js",
    );
    expect(resolved).toMatch(
      /(?:three-native\/src\/addons\/decal-geometry\.ts|web-engine-decal-geometry\.js)$/u,
    );
  });

  it("resolves CCDIKSolver to the engine port, never the upstream addon", () => {
    const resolved = createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
      "three/addons/animation/CCDIKSolver.js",
    );
    expect(resolved).toMatch(
      /(?:three-native\/src\/addons\/ccd-ik-solver\.ts|web-engine-ccd-ik-solver\.js)$/u,
    );
  });

  it("resolves three's RoundedBoxGeometry addon to a dual-dispatch module for engine and fallback", async () => {
    const root = await project(true);
    const plugin = createWebEnginePlugin({ root, engine: "threenative" });
    const resolved = plugin.resolveId("three/addons/geometries/RoundedBoxGeometry.js");
    expect(resolved).toBe("\0threenative:web-engine-addon:RoundedBoxGeometry");
    const code = await plugin.load(resolved as string);
    expect(code).toContain("globalThis.__tnWebEngineFallback");
    expect(code).toContain("RoundedBoxGeometry");
    await expect(transform(code ?? "", { loader: "js", format: "esm" })).resolves.toBeDefined();
    expect(
      createWebEnginePlugin({ root: "/game" }).resolveId(
        "three/addons/geometries/RoundedBoxGeometry.js",
      ),
    ).toBeNull();
  });

  it("resolves three's SkeletonUtils addon to a dual-dispatch module for engine and fallback", async () => {
    const root = await project(true);
    const plugin = createWebEnginePlugin({ root, engine: "threenative" });
    const resolved = plugin.resolveId("three/addons/utils/SkeletonUtils.js");
    expect(resolved).toBe("\0threenative:web-engine-skeleton-utils");
    const code = await plugin.load(resolved as string);
    expect(code).toContain("globalThis.__tnWebEngineFallback");
    expect(code).toContain("SkeletonUtils.clone");
    await expect(transform(code ?? "", { loader: "js", format: "esm" })).resolves.toBeDefined();
    expect(
      createWebEnginePlugin({ root: "/game" }).resolveId("three/addons/utils/SkeletonUtils.js"),
    ).toBeNull();
  });

  it("resolves an addon under three's older examples/jsm path as under addons", () => {
    const plugin = createWebEnginePlugin({ root: "/game", engine: "threenative" });
    expect(plugin.resolveId("three/examples/jsm/utils/SkeletonUtils.js")).toBe(
      "\0threenative:web-engine-skeleton-utils",
    );
  });

  it("resolves three's HDRLoader addon to the engine's own loader, never upstream", () => {
    const resolved = createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
      "three/addons/loaders/HDRLoader.js",
    );
    expect(resolved).toMatch(
      /(?:three-native\/src\/addons\/hdr-loader\.ts|web-engine-hdr-loader\.js)$/u,
    );
  });

  it("resolves three's LUTCubeLoader to the shared engine loader", () => {
    expect(
      createWebEnginePlugin({ root: "/game", engine: "threenative" }).resolveId(
        "three/addons/loaders/LUTCubeLoader.js",
      ),
    ).toMatch(
      /(?:three-native\/src\/addons\/lut-cube-loader-web\.ts|web-engine-lut-cube-loader\.js)$/u,
    );
  });

  it("resolves three's GTAO, Denoise, SMAA and Bloom addons to dual-dispatch post-effect modules", async () => {
    const root = await project(true);
    const plugin = createWebEnginePlugin({ root, engine: "threenative" });
    for (const [node, fn] of [
      ["GTAONode", "ao"],
      ["DenoiseNode", "denoise"],
      ["SMAANode", "smaa"],
      ["BloomNode", "bloom"],
      ["FilmNode", "film"],
      ["Lut3DNode", "lut3D"],
      ["TRAANode", "traa"],
    ]) {
      const resolved = plugin.resolveId(`three/addons/tsl/display/${node}.js`);
      expect(resolved).toBe(`\0threenative:web-engine-post-effect:${node}`);
      const code = await plugin.load(resolved as string);
      expect(code).toContain("globalThis.__tnWebEngineFallback");
      expect(code).toMatch(
        /(?:three-native\/src\/addons\/post-effects-web\.ts|web-engine-post-effects\.js)/u,
      );
      expect(code).toContain(`export const { ${fn} }`);
      await expect(transform(code ?? "", { loader: "js", format: "esm" })).resolves.toBeDefined();
    }
  });

  it("resolves the display addons the engine refuses to dual-dispatch post-effect modules", async () => {
    // Upstream's SSRNode runs `Fn(...).setLayout(...)` at import, which the engine's Fn does not carry.
    const root = await project(true);
    const plugin = createWebEnginePlugin({ root, engine: "threenative" });
    for (const node of ["FXAANode", "GodraysNode", "SSGINode", "SSRNode", "SharpenNode"]) {
      const resolved = plugin.resolveId(`three/addons/tsl/display/${node}.js`);
      expect(resolved).toBe(`\0threenative:web-engine-post-effect:${node}`);
      const code = await plugin.load(resolved as string);
      expect(code).toContain("globalThis.__tnWebEngineFallback");
      expect(code).toMatch(
        /(?:three-native\/src\/addons\/post-effects-web\.ts|web-engine-post-effects\.js)/u,
      );
      await expect(transform(code ?? "", { loader: "js", format: "esm" })).resolves.toBeDefined();
    }
  });

  it("resolves three's GLTFLoader to a dual-dispatch glTF loader module", async () => {
    const root = await project(true);
    const plugin = createWebEnginePlugin({ root, engine: "threenative" });
    const resolved = plugin.resolveId("three/addons/loaders/GLTFLoader.js");
    expect(resolved).toBe("\0threenative:web-engine-gltf-loader");
    const code = await plugin.load(resolved as string);
    expect(code).toContain("globalThis.__tnWebEngineFallback");
    expect(code).toMatch(
      /(?:three-native\/src\/addons\/gltf-loader-web\.ts|web-engine-gltf-loader\.js)/u,
    );
    await expect(transform(code ?? "", { loader: "js", format: "esm" })).resolves.toBeDefined();
  });

  it("fails the build when the Wasm engine is not installed", async () => {
    const root = await project(false);
    await expect(
      createWebEnginePlugin({ root, engine: "threenative" }).load(WEB_ENGINE_ID),
    ).rejects.toThrow("pnpm wasm:build");
  });

  it("bundles the Wasm engine binding eagerly and upstream three lazily; legacy bundles three eagerly", async () => {
    const root = await project(true);
    const native = await bundleAssets(root, true);
    expect(native.eager).toContain("is not available on the Wasm engine");
    expect(native.eager).toContain("createModule");
    expect(native.eager).toContain("__tnTsl");
    expect(native.eager).not.toContain(UPSTREAM_OBJECT3D);
    expect(native.lazy).toContain(UPSTREAM_OBJECT3D);
    await rm(path.join(root, "dist"), { recursive: true });
    const legacy = await bundle(root, false);
    expect(legacy).toContain(UPSTREAM_OBJECT3D);
    expect(legacy).not.toContain("is not available on the Wasm engine");
  }, 120_000);
});

describe("the web engine's asset decoders", () => {
  it("cooks meshopt and KTX2 on both engines, and packed clips on the owned one", () => {
    // PRD-867: the owned engine uploads BC7 or ETC2 blocks, and its KTX2 cook is the smaller one.
    const both = { ktx2: true, meshopt: true };
    expect(webRuntimeDecoders({})).toEqual({ ...both, acl: true });
    expect(webRuntimeDecoders({ engine: "threenative" })).toEqual({ ...both, acl: true });
    expect(webRuntimeDecoders({ engine: "threejs" })).toEqual({ ...both, acl: false });
  });

  it("is what every template's dev-server asset watch cooks with, as its build does", async () => {
    // Every kit's watch is the one in `threenative()` (PRD-915).
    const source = await readFile(
      path.resolve(import.meta.dirname, "../src/kit-plugins.ts"),
      "utf8",
    );
    expect(source).toContain("runtimeDecoders: webRuntimeDecoders(config)");
  });
});
