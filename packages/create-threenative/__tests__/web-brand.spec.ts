import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { makeTempDir } from "../../../test-support/temp-dir.js";
import {
  createWebBrandPlugin,
  withBootGlobals,
  withBootSplash,
  withBuildId,
  withEnginePreload,
} from "../src/web-brand.js";

const roots: string[] = [];

interface IFakeResponse {
  body: string;
  headers: Record<string, string>;
  setHeader(key: string, value: string): void;
  end(body: string): void;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

describe("web branding adapter", () => {
  it("uses config identity for HTML metadata and the emitted manifest", async () => {
    const root = await makeTempDir("threenative-web-brand-");
    roots.push(root);
    await mkdir(path.join(root, "public"), { recursive: true });
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "brand-game", type: "module" }),
    );
    await writeFile(
      path.join(root, "public/icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg" />\n',
    );
    await writeFile(
      path.join(root, "threenative.config.ts"),
      `export default {
        app: { name: "Branded Quest", icons: { web: { favicon: "public/icon.svg" } } },
        bootSplash: { backgroundColor: "#123456" },
      };\n`,
    );
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root });
    const html =
      plugin.transformIndexHtml(`<!doctype html><html><head><title>old</title><link rel="icon" href="data:," /><link rel="icon" href="/old.ico" /></head><body>
      <div data-threenative-launch><span data-threenative-launch-name>old</span></div>
    </body></html>`);
    expect(html).toContain("<title>Branded Quest</title>");
    expect(html).toContain('rel="icon" href="/icon.svg"');
    expect(html.match(/rel="icon"/gu)).toHaveLength(1);
    expect(html).not.toContain("/old.ico");
    expect(html).not.toContain("data:,");
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toContain("data-threenative-launch-name>Branded Quest");

    const emitted: Record<string, string> = {};
    plugin.generateBundle.call({
      emitFile: ({ fileName, source }: { fileName: string; source: string }) => {
        emitted[fileName] = source;
      },
    });
    expect(JSON.parse(emitted["manifest.webmanifest"] ?? "")).toMatchObject({
      background_color: "#123456",
      icons: [{ purpose: "any", src: "/icon.svg", type: "image/svg+xml" }],
      name: "Branded Quest",
      theme_color: "#123456",
    });
  });
  it("serves the linked manifest from the dev server, where no bundle is emitted", async () => {
    const root = await makeTempDir("threenative-web-brand-dev-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "dev-game", type: "module" }),
    );
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { name: "Dev Quest" } };\n',
    );
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root });
    let handler:
      | ((req: { url?: string }, res: IFakeResponse, next: () => void) => void)
      | undefined;
    plugin.configureServer({
      middlewares: {
        use: (use) => {
          handler = use;
        },
      },
    });
    const res: IFakeResponse = {
      body: "",
      headers: {},
      setHeader: (k, v) => {
        res.headers[k] = v;
      },
      end: (b) => {
        res.body = b;
      },
    };
    let passed = false;
    handler?.({ url: "/manifest.webmanifest" }, res, () => {
      passed = true;
    });
    // Without this route Vite answers the link with index.html and Chrome logs
    // "Manifest: Line: 1, column: 1, Syntax error." on every dev page load.
    expect(passed).toBe(false);
    expect(res.headers["Content-Type"]).toBe("application/manifest+json");
    expect(JSON.parse(res.body)).toMatchObject({ name: "Dev Quest" });
    handler?.({ url: "/index.html" }, res, () => {
      passed = true;
    });
    expect(passed).toBe(true);
  });
  it("serves the Wasm engine's pages cross-origin isolated, and a ?tnIsolation=0 page without (PRD-752)", async () => {
    const root = await makeTempDir("threenative-web-brand-isolation-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "isolated-game", type: "module" }),
    );
    const served = async (
      engine: string,
      hook: "configureServer" | "configurePreviewServer",
      url: string,
    ): Promise<Record<string, string>> => {
      await writeFile(
        path.join(root, "threenative.config.ts"),
        `export default { app: { name: "Isolated" }, engine: "${engine}" };\n`,
      );
      const plugin = createWebBrandPlugin();
      await plugin.configResolved({ root });
      const handlers: ((req: { url?: string }, res: IFakeResponse, next: () => void) => void)[] =
        [];
      plugin[hook]({ middlewares: { use: (use) => void handlers.push(use) } });
      const res: IFakeResponse = {
        body: "",
        headers: {},
        setHeader: (k, v) => {
          res.headers[k] = v;
        },
        end: (b) => {
          res.body = b;
        },
      };
      let next = true;
      for (const handler of handlers) {
        if (!next) break;
        next = false;
        handler({ url }, res, () => {
          next = true;
        });
      }
      return res.headers;
    };
    for (const hook of ["configureServer", "configurePreviewServer"] as const) {
      expect(await served("threenative", hook, "/")).toEqual({
        "Cross-Origin-Embedder-Policy": "require-corp",
        "Cross-Origin-Opener-Policy": "same-origin",
      });
      expect(
        await served("threenative", hook, "/src/worker.ts?worker_file&type=module"),
      ).toMatchObject({
        "Cross-Origin-Opener-Policy": "same-origin",
      });
      expect(await served("threenative", hook, "/?tnIsolation=0")).toEqual({});
      expect(await served("threenative", hook, "/main.html?a=1&tnIsolation=0")).toEqual({});
      expect(await served("threejs", hook, "/")).toEqual({});
    }
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root });
    const emitted: Record<string, string> = {};
    plugin.generateBundle.call({
      emitFile: ({ fileName, source }: { fileName: string; source: string }) => {
        emitted[fileName] = source;
      },
    });
    expect(emitted._headers).toBeUndefined();
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { name: "Isolated" } };\n',
    );
    await plugin.configResolved({ root });
    plugin.generateBundle.call({
      emitFile: ({ fileName, source }: { fileName: string; source: string }) => {
        emitted[fileName] = source;
      },
    });
    expect(emitted._headers).toBe(
      "/*\n  Cross-Origin-Embedder-Policy: require-corp\n  Cross-Origin-Opener-Policy: same-origin\n" +
        "/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n",
    );
  });
  it("leaves upstream three alone in a native bundle, whose host is not a browser (PRD-637)", async () => {
    const root = await makeTempDir("threenative-web-brand-native-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "native-bundle-game", type: "module" }),
    );
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { name: "Native Bundle" }, engine: "threenative" };\n',
    );
    const routed = async (): Promise<string | null> => {
      const plugin = createWebBrandPlugin();
      await plugin.configResolved({ root });
      return plugin.resolveId("three");
    };
    // The browser build routes three to the Wasm engine, whose module awaits its Wasm at the top
    // level. A native bundle is one script inside a non-async function, so that await fails to
    // parse: `build:android` of a fresh starter died on it.
    expect(await routed()).toBe("\0threenative:web-engine");
    process.env.THREENATIVE_NATIVE_BUNDLE = "android";
    try {
      expect(await routed()).toBeNull();
    } finally {
      // biome-ignore lint/performance/noDelete: an unset variable is absent, not the string "undefined".
      delete process.env.THREENATIVE_NATIVE_BUNDLE;
    }
  });
  it("routes three to the Wasm engine inside a worker bundle too (PRD-752)", async () => {
    // Vite runs only `worker.plugins` on a worker bundle. Without the resolver there, a game booted
    // in a worker ran upstream three, which rejected the engine's skin weights as `unorm32x4`.
    const root = await makeTempDir("threenative-web-brand-worker-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "worker-game", type: "module" }),
    );
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { name: "Worker Game" }, engine: "threenative" };\n',
    );
    const plugin = createWebBrandPlugin();
    const config = (await plugin.config({ root })) as {
      worker?: {
        format?: string;
        plugins?: () => { resolveId(source: string, importer?: string): unknown }[];
      };
    };
    await plugin.configResolved({ root });
    // ES output: the engine module awaits its Wasm at the top level.
    expect(config.worker?.format).toBe("es");
    const workerPlugins = config.worker?.plugins?.() ?? [];
    const routed = await Promise.all(workerPlugins.map((each) => each.resolveId("three")));
    expect(routed).toContain("\0threenative:web-engine");
  });
  it("keeps an authored favicon when config has no replacement", async () => {
    const root = await makeTempDir("threenative-web-brand-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "compute-probe", type: "module" }),
    );
    await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root, command: "serve" });
    const html = plugin.transformIndexHtml(
      '<html><head><link rel="icon" href="data:," /></head><body></body></html>',
    );
    expect(html).toContain('<link rel="icon" href="data:," />');
    expect(html.match(/rel="icon"/gu)).toHaveLength(1);
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
  });

  it("writes the hashed entry script as the build id ctx.assets.memo keys on, and none in dev (PRD-860)", () => {
    const built = withBuildId(
      '<head>\n    <script type="module" crossorigin src="/assets/index-DsA_BRqT.js"></script>\n</head>',
    );
    expect(built).toContain(
      '<script>globalThis.__TN_BUILD_ID__ = "/assets/index-DsA_BRqT.js";</script>',
    );
    expect(built.indexOf("__TN_BUILD_ID__")).toBeLessThan(built.indexOf('type="module"'));
    const dev = '<script type="module" src="/src/main.ts"></script>';
    expect(withBuildId(dev)).toBe(dev);
  });

  it("writes the game's name and engine before the game module, escaped (PRD-905)", async () => {
    const root = await makeTempDir("threenative-web-brand-telemetry-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "telemetry-game", type: "module" }),
    );
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { name: "Branded <Quest>" } };\n',
    );
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root, command: "serve" });
    const html = plugin.transformIndexHtml(
      '<head>\n    <script type="module" src="/src/main.ts"></script>\n</head>',
    );
    expect(html).toContain(
      '<script>globalThis.__TN_INIT__ = {"route":"project","game":"Branded \\u003cQuest>"}; globalThis.__TN_GAME__ = "Branded \\u003cQuest>"; globalThis.__TN_ENGINE__ = "threenative"; </script>',
    );
    expect(html.indexOf("__TN_GAME__")).toBeLessThan(html.indexOf('type="module"'));
  });

  it("writes a game name with a replacement pattern in it as text, so the init record survives", () => {
    const html = withBootGlobals(
      '<head><script type="module" src="/src/main.ts"></script></head>',
      {
        app: { name: "Cash $'n $& Carry" } as never,
        engine: "threenative",
      },
    );
    expect(html).toContain(
      'globalThis.__TN_INIT__ = {"route":"project","game":"Cash $\'n $& Carry"};',
    );
    expect(html.match(/<script/gu)).toHaveLength(2);
  });

  it("turns the dev-run crash reporter off when telemetry.crashReports is false (PRD-918)", async () => {
    const root = await makeTempDir("threenative-web-brand-crash-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "quiet-game", type: "module" }),
    );
    const plugin = createWebBrandPlugin();
    const page = '<head>\n    <script type="module" src="/src/main.ts"></script>\n</head>';
    await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
    await plugin.configResolved({ root });
    expect(plugin.transformIndexHtml(page)).not.toContain("__THREENATIVE_TELEMETRY__");
    await writeFile(
      path.join(root, "threenative.config.ts"),
      "export default { telemetry: { crashReports: false } };\n",
    );
    await plugin.configResolved({ root });
    const html = plugin.transformIndexHtml(page);
    expect(html).toContain("globalThis.__THREENATIVE_TELEMETRY__ = false;");
    expect(html.indexOf("__THREENATIVE_TELEMETRY__")).toBeLessThan(html.indexOf('type="module"'));
  });

  it("starts the engine's Wasm with the page, then Rapier, instead of after the entry script ran (PRD-860)", () => {
    const html =
      '<head>\n    <script type="module" crossorigin src="/game/assets/index-A1.js"></script>\n</head>';
    const bundle = {
      "assets/index-A1.js": { fileName: "assets/index-A1.js", type: "chunk", moduleIds: [] },
      "assets/tn-native-engine-web-threads-T1.wasm": {
        fileName: "assets/tn-native-engine-web-threads-T1.wasm",
        type: "asset",
      },
      "assets/tn-native-engine-web-P1.wasm": {
        fileName: "assets/tn-native-engine-web-P1.wasm",
        type: "asset",
      },
      "assets/threads-G1.js": {
        fileName: "assets/threads-G1.js",
        type: "chunk",
        moduleIds: ["/n/runtime-native/build/web/tn-native-engine-web-threads.mjs"],
      },
      "assets/post-G2.js": {
        fileName: "assets/post-G2.js",
        type: "chunk",
        moduleIds: ["/n/create-threenative/dist/web-engine-post-effects.js"],
      },
      "assets/rapier-R1.js": {
        fileName: "assets/rapier-R1.js",
        type: "chunk",
        moduleIds: ["/n/node_modules/@dimforge/rapier3d-compat/rapier.es.js"],
      },
    };
    const threaded = withEnginePreload(html, bundle, true);
    // Isolated, the threads build; not isolated, nothing (the isolation worker may reload the page).
    expect(threaded).toContain('"/game/assets/tn-native-engine-web-threads-T1.wasm"');
    expect(threaded).not.toContain("web-P1.wasm");
    expect(threaded).toContain('"/game/assets/rapier-R1.js"');
    expect(threaded.indexOf("tn-native-engine-web-threads-T1")).toBeLessThan(
      threaded.indexOf('type="module"'),
    );
    // A repeat visit skips it: a preloaded response loses V8's compiled-code cache, and recompiling the
    // module cost a laptop's repeat visit ~150 ms. The script runs as the page would run it.
    const run = (isolated: boolean, stored: Record<string, string>) => {
      const links: { rel: string; href: string; onload?: () => void }[] = [];
      const source = /<script>([\s\S]*?)<\/script>/u.exec(threaded)?.[1] ?? "";
      new Function("document", "localStorage", "globalThis", source)(
        {
          createElement: () => ({}),
          head: {
            appendChild: (tag: (typeof links)[number]) => {
              links.push(tag);
              return tag;
            },
          },
        },
        {
          getItem: (key: string) => stored[key] ?? null,
          setItem: (key: string, value: string) => {
            stored[key] = value;
          },
        },
        { crossOriginIsolated: isolated },
      );
      return links;
    };
    const stored: Record<string, string> = {};
    const first = run(true, stored);
    expect(first.map(({ rel, href }) => [rel, href])).toEqual([
      ["modulepreload", "/game/assets/threads-G1.js"],
      ["modulepreload", "/game/assets/post-G2.js"],
      ["preload", "/game/assets/tn-native-engine-web-threads-T1.wasm"],
    ]);
    first.find((tag) => tag.rel === "preload")?.onload?.();
    expect(first.at(-1)?.href).toBe("/game/assets/rapier-R1.js");
    expect(run(true, stored).map(({ href }) => href)).toEqual([
      "/game/assets/threads-G1.js",
      "/game/assets/post-G2.js",
    ]);
    expect(run(false, {})).toEqual([]);
    const plain = withEnginePreload(html, bundle, false);
    expect(plain).toContain('"/game/assets/tn-native-engine-web-P1.wasm"');
    expect(plain).not.toContain("threads-T1.wasm");
    // The dev server has no bundle, and a build without the engine has no Wasm to start.
    expect(withEnginePreload(html, undefined, true)).toBe(html);
    expect(
      withEnginePreload(html, { "assets/index-A1.js": bundle["assets/index-A1.js"] }, true),
    ).toBe(html);
  });

  it("propagates tnWebglFallback=1 onto same-origin Worker URLs after a fallback reload", async () => {
    const root = await makeTempDir("threenative-web-brand-worker-fallback-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "worker-fallback", type: "module" }),
    );
    await writeFile(path.join(root, "threenative.config.ts"), "export default {};\n");
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root, command: "serve" });
    const html = plugin.transformIndexHtml(
      '<head><script type="module" src="/src/main.ts"></script></head>',
    );
    const match = html.match(
      /<script>(\(\(\) => \{\s*try \{ if \(sessionStorage\.getItem\("tnWebglFallback"\)[\s\S]*?)<\/script>/u,
    );
    expect(match?.[1]).toBeTruthy();
    const seen: string[] = [];
    class FakeWorker {
      constructor(url: string | URL) {
        seen.push(String(url));
      }
    }
    const g = { Worker: FakeWorker };
    new Function("sessionStorage", "location", "globalThis", match?.[1] ?? "")(
      { getItem: (key: string) => (key === "tnWebglFallback" ? "1" : null) },
      { href: "https://example.test/", origin: "https://example.test" },
      g,
    );
    new g.Worker("/assets/worker.js");
    new g.Worker("blob:https://example.test/abc");
    expect(seen).toEqual([
      "https://example.test/assets/worker.js?tnWebglFallback=1",
      "blob:https://example.test/abc",
    ]);
  });

  it("paints the worker page's splash from its own head, before any script runs (PRD-962)", () => {
    const splash = (html: string): string => /<style>([\s\S]*?)<\/style>/u.exec(html)?.[1] ?? "";
    const brand = { app: { name: "Branded Quest" }, bootSplash: { backgroundColor: "#0d1b2a" } };
    const html = withBootSplash(
      '<!doctype html><html><head>\n    <title>Game</title>\n    <script type="module" src="/src/worker-page.ts"></script>\n  </head><body>\n    <div id="root"></div>\n  </body></html>',
      brand,
    );
    // The contract the page listener and the 3D cover read: the wrapper id, a native progress
    // element that starts empty, and a live status the screen reader can announce.
    expect(html).toContain(
      '<div id="tn-boot-splash" role="status" aria-label="Loading Branded Quest">' +
        '<span aria-hidden="true">Loading…</span>' +
        '<progress max="1" value="0" aria-label="Loading progress"></progress></div>',
    );
    // Authored before the app's container, so the splash is what the first frame paints.
    expect(html.indexOf('id="tn-boot-splash"')).toBeLessThan(html.indexOf('id="root"'));
    // Zero JavaScript and zero network in the critical path: the style is inline, in the head,
    // ahead of every script, so the browser paints it without waiting for a module or a request.
    expect(splash(html)).toContain("background:#0d1b2a");
    expect(splash(html)).not.toContain("url(");
    expect(splash(html)).not.toContain("<script");
    expect(html.indexOf("<style>")).toBeLessThan(html.indexOf("<script"));
    // Under the boot-failure surface (z-index 1000): a failed boot must not be hidden by a splash
    // the page listener never gets to lift.
    expect(Number(/#tn-boot-splash\{[^}]*z-index:\s*(\d+)/u.exec(html)?.[1])).toBeLessThan(1000);
    // A build's worker entry is a hashed asset; the same page gets the same splash.
    const built = withBootSplash(
      '<head><script type="module" crossorigin src="/game/assets/worker-page-C3xY.js"></script></head><body><div id="root"></div></body>',
      brand,
    );
    expect(built).toContain('id="tn-boot-splash"');
    expect(built.indexOf("<style>")).toBeLessThan(built.indexOf("<script"));
  });

  it("loads the built game's stylesheet without holding the inline splash paint", () => {
    const main = '<link rel="stylesheet" crossorigin href="/assets/index.css">';
    const print = '<link rel="stylesheet" media="print" href="/print.css">';
    const page = `<head><script type="module" crossorigin src="/assets/worker-page-C3xY.js"></script>${main}${print}</head><body></body>`;
    const html = withBootSplash(page, { app: { name: "Game" } }, {});
    expect(html).toMatch(/index\.css"[^>]*data-tn-boot-styles[^>]*media="print"[^>]*onload=/u);
    expect(html).toContain(`<noscript>${main}</noscript>`);
    expect(html).toContain(print);
  });

  it("splashes the actual Vite index chunk and preloads its manifest before the game module", () => {
    const page =
      '<head><script type="module" crossorigin src="/game/assets/index-A1.js"></script></head><body><div id="root"></div></body>';
    const bundle = {
      "assets/index-A1.js": {
        fileName: "assets/index-A1.js",
        type: "chunk",
        moduleIds: ["/tmp/game/src/main.ts"],
      },
    };
    const brand = { app: { name: "Collectathon" }, bootSplash: { backgroundColor: "#0d1b2a" } };
    expect(withBootSplash(page, brand, bundle)).toContain('id="tn-boot-splash"');
    const linked = withEnginePreload(page, bundle, false, true);
    expect(linked).toContain('rel="preload" href="/game/assets.manifest.json" as="fetch"');
    expect(linked.indexOf('as="fetch"')).toBeLessThan(linked.indexOf('type="module"'));
  });

  it("embeds a small cooked manifest before the game module and escapes script markup", () => {
    const page =
      '<head><meta charset="UTF-8"><style>#tn-boot-splash { display: grid; }</style><script type="module" src="/game/assets/index-A1.js"></script></head>';
    const bundle = { entry: { fileName: "assets/index-A1.js", type: "chunk" } };
    const manifest = JSON.stringify({ version: 1, entries: { "</script>$&": {} } });
    const html = withEnginePreload(page, bundle, false, manifest);
    const source = html.match(/<script>(.*?)<\/script>/u)?.[1];
    expect(source).toBeDefined();
    const parsed = new Function("globalThis", `${source}; return globalThis;`)({});
    expect(parsed.__THREENATIVE_ASSET_MANIFEST__).toBe(manifest);
    expect(parsed.__THREENATIVE_ASSET_MANIFEST_HREF__).toBe("/game/assets.manifest.json");
    expect(html).not.toContain('as="fetch"');
    expect(html.indexOf("__THREENATIVE_ASSET_MANIFEST__")).toBeLessThan(
      html.indexOf('type="module"'),
    );
    expect(html.indexOf("</style>")).toBeLessThan(html.indexOf("__THREENATIVE_ASSET_MANIFEST__"));
    expect(html.indexOf('<meta charset="UTF-8">')).toBeLessThan(
      html.indexOf("__THREENATIVE_ASSET_MANIFEST__"),
    );
    expect(withEnginePreload(page, bundle, false, "é".repeat(32769))).toContain('as="fetch"');
  });

  it("leaves pages without a recognized game entry alone (PRD-962)", () => {
    const brand = { app: { name: "Branded Quest" }, bootSplash: { backgroundColor: "#0d1b2a" } };
    for (const page of [
      '<head><script type="module" src="/src/worker-game-entry.ts"></script></head><body><div id="root"></div></body>',
      '<head><link rel="icon" href="data:," /></head><body></body>',
    ])
      expect(withBootSplash(page, brand)).toBe(page);
    // Not the worker's own module script either: the worker has no DOM to paint into.
    const workerOnly =
      '<head></head><body><script type="module" src="/src/worker.ts"></script></body>';
    expect(withBootSplash(workerOnly, brand)).toBe(workerOnly);
  });

  it("keeps the bar legible on any brand colour and restyleable from the game's CSS (PRD-962)", () => {
    const css = (html: string): string => /<style>([\s\S]*?)<\/style>/u.exec(html)?.[1] ?? "";
    const page =
      '<head><script type="module" src="/src/worker-page.ts"></script></head><body></body>';
    const bar = (background: string): string | undefined =>
      /--tn-boot-bar:\s*(#[0-9a-f]{6})/iu.exec(
        css(
          withBootSplash(page, {
            app: { name: "Bar" },
            bootSplash: { backgroundColor: background },
          }),
        ),
      )?.[1];
    // Dark brand colour: a white bar. Light one: a dark bar. Both read at a glance.
    expect(bar("#0d1b2a")).toBe("#ffffff");
    expect(bar("#6aaaea")).toBe("#111111");
    // No `bootSplash`: the same black the manifest and theme-color already fall back to.
    const plain = css(withBootSplash(page, { app: { name: "Bar" } }));
    expect(plain).toContain("background:#000000");
    expect(plain).toContain("--tn-boot-bar:#ffffff");
    // A named override on the same element, like every default this project ships: a game's own
    // stylesheet loads after this one and wins.
    expect(plain).toContain("var(--tn-boot-bar)");
    expect(plain).toContain("var(--tn-boot-track)");
  });

  it("leaves a native host's page splashless: it has no page DOM, and keeps the 3D cover (PRD-962)", async () => {
    const root = await makeTempDir("threenative-web-brand-native-splash-");
    roots.push(root);
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ name: "native-hud", type: "module" }),
    );
    await writeFile(
      path.join(root, "threenative.config.ts"),
      'export default { app: { name: "Native HUD" }, bootSplash: { backgroundColor: "#0d1b2a" } };\n',
    );
    const plugin = createWebBrandPlugin();
    await plugin.configResolved({ root, command: "serve" });
    const page =
      '<head><script type="module" src="/src/worker-page.ts"></script></head><body></body>';
    expect(plugin.transformIndexHtml(page)).toContain('id="tn-boot-splash"');
    // The native HUD build runs this hook on a web view inside the host, whose game runs natively
    // behind it: the host paints the 3D cover, and nothing would lift a DOM splash there.
    process.env.THREENATIVE_NATIVE_BUNDLE = "ui";
    try {
      expect(plugin.transformIndexHtml(page)).not.toContain("tn-boot-splash");
    } finally {
      // biome-ignore lint/performance/noDelete: an unset variable is absent, not the string "undefined".
      delete process.env.THREENATIVE_NATIVE_BUNDLE;
    }
  });

  it("preserves author-defined HTML loading screens and stylesheets without injecting #tn-boot-splash", () => {
    const brand = { app: { name: "Midway" }, bootSplash: { backgroundColor: "#102a37" } };
    const cssLink = '<link rel="stylesheet" crossorigin href="/assets/index.css">';
    const bundle = {
      "assets/index-A1.js": {
        fileName: "assets/index-A1.js",
        type: "chunk",
        moduleIds: ["/tmp/game/src/main.ts"],
      },
    };
    const customLoading = `<head>${cssLink}<script type="module" crossorigin src="/assets/index-A1.js"></script></head><body><div id="loading">MIDWAY</div></body>`;
    const customSplash = `<head>${cssLink}<script type="module" crossorigin src="/assets/index-A1.js"></script></head><body><div id="tn-boot-splash">CUSTOM</div></body>`;
    const optedOut = `<head>${cssLink}<script type="module" crossorigin src="/assets/index-A1.js"></script></head><body data-tn-boot-splash="off"><div id="root"></div></body>`;

    for (const page of [customLoading, customSplash, optedOut]) {
      const result = withBootSplash(page, brand, bundle);
      expect(result).toBe(page);
      expect(result).not.toContain("data-tn-boot-styles");
    }
    expect(customLoading).not.toContain('id="tn-boot-splash"');

    const standard = `<head>${cssLink}<script type="module" crossorigin src="/assets/index-A1.js"></script></head><body><div id="root"></div></body>`;
    expect(withBootSplash(standard, brand, bundle)).toContain('id="tn-boot-splash"');
  });
});
