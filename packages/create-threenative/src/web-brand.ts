import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { type IResolvedThreeNativeConfig, loadConfig } from "./config.js";
import { type IWebEnginePlugin, WEB_ENGINE_ID, createWebEnginePlugin } from "./web-engine.js";

export interface IWebBrandVitePlugin {
  readonly name: string;
  readonly enforce: "pre";
  config(config: { readonly root?: string }): Promise<
    { optimizeDeps: { exclude: string[] } } | undefined
  >;
  resolveId(source: string, importer?: string): string | null;
  load(id: string): Promise<string | null>;
  configResolved(config: {
    readonly root: string;
    readonly command?: "build" | "serve";
    readonly publicDir?: string | false;
  }): Promise<void>;
  transformIndexHtml(
    html: string,
    context?: { readonly bundle?: Readonly<Record<string, IBundleFile>> },
  ): string;
  configureServer(server: IDevServer): void;
  configurePreviewServer(server: IMiddlewareServer): void;
  generateBundle(this: {
    emitFile(asset: { fileName: string; source: string; type: "asset" }): void;
  }): void;
}

type Middleware = (
  req: { url?: string },
  res: { setHeader(key: string, value: string): void; end(body: string): void },
  next: () => void,
) => void;

interface IMiddlewareServer {
  readonly middlewares: { use(handler: Middleware): void };
}

/** The dev server's watcher, socket and restart: present in `pnpm dev`, absent in preview. */
interface IDevServer extends IMiddlewareServer {
  readonly watcher?: {
    add(file: string): void;
    on(event: "change" | "add", listener: (file: string) => void): void;
  };
  readonly ws?: { send(payload: { type: "full-reload"; path?: string }): void };
  readonly config?: {
    readonly logger?: { info(message: string): void; error(message: string): void };
  };
  restart?(): Promise<void>;
}

/**
 * Cross-origin isolation (PRD-752 phase 4): the threaded web engine runs on shared memory, which a
 * browser gives only to a page served with both headers. Every asset a kit loads is same-origin, so
 * `require-corp` blocks nothing; a game that loads cross-origin assets without CORP headers switches
 * to `credentialless`. A host that cannot set headers gets them from the build's service worker.
 */
export const ISOLATION_HEADERS: Readonly<Record<string, string>> = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Opener-Policy": "same-origin",
};

/** `?tnIsolation=0` serves a page without the headers: the single-thread arm of an A/B on one build. */
export const isolationMiddleware: Middleware = (req, res, next) => {
  if (!/[?&]tnIsolation=0(?:&|$)/u.test(req.url ?? ""))
    for (const [key, value] of Object.entries(ISOLATION_HEADERS)) res.setHeader(key, value);
  next();
};

/**
 * The same headers for a static host that reads a `_headers` file (Netlify, Cloudflare Pages), plus
 * a year-long immutable cache for Vite's content-hashed `assets/` files (PRD-860): a repeat visit
 * then reads them from disk with no revalidation round trip, and a new build has new names.
 */
export function renderIsolationHeaders(): string {
  return `/*\n${Object.entries(ISOLATION_HEADERS)
    .map(([key, value]) => `  ${key}: ${value}\n`)
    .join("")}/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n`;
}

/**
 * A host that cannot set headers (itch.io, GitHub Pages, a plain static server) still gets isolation:
 * the build ships this service worker, which adds the headers to every response it serves. The page
 * registers it and reloads once; a page the worker cannot isolate starts the engine, which refuses.
 */
export const ISOLATION_WORKER_FILE = "tn-isolation-sw.js";
export function renderIsolationWorker(): string {
  return `self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.cache === "only-if-cached" && request.mode !== "same-origin") return;
  event.respondWith(
    fetch(request).then((response) => {
      if (response.status === 0) return response;
      const headers = new Headers(response.headers);
${Object.entries({ ...ISOLATION_HEADERS, "Cross-Origin-Resource-Policy": "cross-origin" })
  .map(
    ([key, value]) => `      headers.set("${key}", "${value}");
`,
  )
  .join(
    "",
  )}      return new Response(response.body, { headers, status: response.status, statusText: response.statusText });
    }),
  );
});
`;
}

/**
 * Runs before the game module: registers the worker and reloads once under it. `__tnIsolation`
 * settles only when that cannot help, so the engine's refusal waits for it and never races a reload.
 * The session flag stops a reload loop on a host the worker cannot isolate.
 */
const ISOLATION_BOOT = `<script>(() => {
  const key = "tnIsolationReload";
  const store = (use) => { try { return use(sessionStorage); } catch { return null; } };
  if (globalThis.crossOriginIsolated) return void store((s) => s.removeItem(key));
  if (!isSecureContext || !("serviceWorker" in navigator) || !("gpu" in navigator) || /[?&]tnIsolation=0(?:&|$)/.test(location.search)) return;
  globalThis.__tnIsolation = navigator.serviceWorker.register("${ISOLATION_WORKER_FILE}")
    .then(() => navigator.serviceWorker.ready)
    .then(() => {
      if (store((s) => s.getItem(key)) !== null) return void store((s) => s.removeItem(key));
      if (store((s) => (s.setItem(key, "1"), true)) !== true) return;
      location.reload();
      return new Promise(() => {});
    }, () => {});
})();</script>`;

/**
 * The build identity `ctx.assets.memo` keys on (PRD-860): the hashed entry script, which changes
 * whenever any of the game's code does. Only a production page has one; the dev server's entry is
 * `src/main.ts`, so a dev page writes none and generated content rebuilds every run there.
 */
export function withBuildId(html: string): string {
  const entry = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]*\/assets\/[^"]+\.js)"/iu.exec(
    html,
  )?.[1];
  if (entry === undefined) return html;
  return html.replace(
    /<script/iu,
    `<script>globalThis.__TN_BUILD_ID__ = ${JSON.stringify(entry).replaceAll("<", "\\u003c")};</script>\n    <script`,
  );
}

/**
 * The game's own name and the engine drawing it, written before the game module (PRD-905).
 *
 * Error telemetry has to name the game a `TN_*` code broke and the renderer it ran on, and neither
 * is something core can read at run time: the project's name lives in `threenative.config.ts` and
 * the engine is an import alias this plugin resolves. So both ride the page, in the same inline
 * script shape `withBuildId` uses, escaped the same way so a name can never close the tag.
 */
export function withBootGlobals(
  html: string,
  config: Pick<IResolvedThreeNativeConfig, "app" | "engine"> &
    Partial<Pick<IResolvedThreeNativeConfig, "telemetry">>,
): string {
  const write = (name: string, value: unknown): string =>
    `globalThis.${name} = ${JSON.stringify(value).replaceAll("<", "\\u003c")}; `;
  // `telemetry: { crashReports: false }` (PRD-918): the dev-run reporter's off switch; a launch
  // that asks with `?tnTelemetry=1` still turns it back on.
  const telemetry =
    config.telemetry?.crashReports === false
      ? "if (!/[?&]tnTelemetry=1(?:&|$)/u.test(location.search)) globalThis.__THREENATIVE_TELEMETRY__ = false; "
      : "";
  return html.replace(
    /<script/iu,
    // `__TN_INIT__` is the record `game.start()` checks (TN_CONFIG_MISSING): this page went through
    // the project's loaded threenative.config.ts.
    // A function replacer: a `$'` or `$&` in a game name is text, not a replacement pattern.
    () =>
      `<script>${write("__TN_INIT__", { route: "project", game: config.app.name })}${write("__TN_GAME__", config.app.name)}${write("__TN_ENGINE__", config.engine)}${telemetry}</script>\n    <script`,
  );
}

/**
 * Propagates `sessionStorage.tnWebglFallback` to same-origin `new Worker(...)` URLs so worker
 * games that fell back to WebGL2 after a mid-boot WebGPU failure boot into WebGL2 cleanly.
 */
const WEBGL_FALLBACK_WORKER_BOOT = `<script>(() => {
  try { if (sessionStorage.getItem("tnWebglFallback") !== "1") return; } catch { return; }
  const NativeWorker = globalThis.Worker;
  if (typeof NativeWorker !== "function") return;
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) {
      try {
        const target = new URL(String(url), location.href);
        if (
          (target.protocol === "http:" || target.protocol === "https:") &&
          target.origin === location.origin &&
          !target.searchParams.has("tnWebglFallback")
        ) {
          target.searchParams.set("tnWebglFallback", "1");
          url = target.href;
        }
      } catch {}
      super(url, options);
    }
  };
})();</script>`;

export function withWebglFallbackWorkerFlag(html: string): string {
  if (!/<script\b[^>]*\btype="module"/iu.test(html)) return html;
  return html.replace(/<script\b[^>]*\btype="module"/iu, `${WEBGL_FALLBACK_WORKER_BOOT}\n    $&`);
}

export interface IBundleFile {
  readonly fileName: string;
  readonly type: string;
  readonly moduleIds?: readonly string[];
  readonly source?: string | Uint8Array;
}

const INLINE_MANIFEST_BYTES = 64 * 1024;

function readPublicManifest(publicDir: string | false, serve: boolean): boolean | string {
  if (publicDir === false || process.env.THREENATIVE_NATIVE_BUNDLE !== undefined) return false;
  const file = path.join(publicDir, "assets.manifest.json");
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat?.isFile() !== true) return false;
  return !serve && stat.size <= INLINE_MANIFEST_BYTES ? readFileSync(file, "utf8") : true;
}

/**
 * Starts the engine's Wasm download with the page (PRD-860). The glue that fetches it loads only
 * after the entry script ran, so a first visit's network idled until ~330 ms and the 1 MB module
 * ended at ~800 ms; Rapier's chunk then waited for the engine to boot. This head script preloads the
 * Wasm the page will run (the threads build only when isolated: otherwise the isolation worker may
 * reload the page) and, once it lands, Rapier, so each gets the whole link in turn. Only for a Wasm
 * this browser has not fetched: a preloaded response loses V8's compiled-code cache, and a repeat
 * visit that recompiled the module was ~150 ms slower on a laptop.
 */
export function withEnginePreload(
  html: string,
  bundle: Readonly<Record<string, IBundleFile>> | undefined,
  threaded: boolean,
  publicManifest: boolean | string = false,
): string {
  const files = Object.values(bundle ?? {});
  const moduleEntry = /<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]*)"/iu.exec(html);
  const entry = moduleEntry?.[1];
  const entryFile = files.find((file) => entry?.endsWith(file.fileName) === true);
  const base =
    entry === undefined || entryFile === undefined
      ? "./"
      : entry.slice(0, entry.length - entryFile.fileName.length);
  const manifest = "assets.manifest.json";
  const manifestFile = files.find((file) => file.fileName === manifest);
  const manifestSource = typeof publicManifest === "string" ? publicManifest : manifestFile?.source;
  const contents =
    manifestSource instanceof Uint8Array && manifestSource.byteLength <= INLINE_MANIFEST_BYTES
      ? Buffer.from(manifestSource).toString("utf8")
      : manifestSource;
  const quote = (value: string | undefined) =>
    JSON.stringify(value ?? null).replaceAll("<", "\\u003c");
  let preloaded = html;
  const file = base + manifest;
  if (
    moduleEntry !== null &&
    typeof contents === "string" &&
    Buffer.byteLength(contents) <= INLINE_MANIFEST_BYTES
  ) {
    const script = `<script>globalThis.__THREENATIVE_ASSET_MANIFEST__=${quote(contents)};globalThis.__THREENATIVE_ASSET_MANIFEST_HREF__=${quote(file)};</script>`;
    // Keep the charset declaration and the splash style ahead of the manifest payload.
    preloaded = `${html.slice(0, moduleEntry.index)}${script}\n    ${html.slice(moduleEntry.index)}`;
  } else if (publicManifest !== false || manifestFile !== undefined) {
    const hint = `<link rel="preload" href="${htmlAttribute(file)}" as="fetch" crossorigin>`;
    preloaded = html.replace(/<head\b[^>]*>/iu, (tag) => `${tag}\n    ${hint}`);
  }
  if (entryFile === undefined) return preloaded;
  const href = (test: (file: IBundleFile) => boolean): string | undefined => {
    const found = files.find(test);
    return found === undefined ? undefined : base + found.fileName;
  };
  const threads = href((file) => /tn-native-engine-web-threads-[^/]*\.wasm$/u.test(file.fileName));
  const plain = href((file) =>
    /tn-native-engine-web-(?!threads-)[^/]*\.wasm$/u.test(file.fileName),
  );
  const wasm = threaded ? threads : plain;
  if (wasm === undefined) return preloaded;
  // These JavaScript downloads otherwise wait for the adapter probe and engine instantiation.
  const glueModule = threaded ? "/tn-native-engine-web-threads.mjs" : "/tn-native-engine-web.mjs";
  const bootModules = files
    .filter(
      (file) =>
        file.type === "chunk" &&
        file !== entryFile &&
        file.moduleIds?.some(
          (id) => id.endsWith(glueModule) || id.endsWith("/web-engine-post-effects.js"),
        ),
    )
    .map((file) => quote(base + file.fileName))
    .join(", ");
  const rapier = href(
    (file) =>
      file.type === "chunk" &&
      file.moduleIds?.some((id) => id.includes("/@dimforge/rapier3d")) === true,
  );
  const script = `<script>(() => {
  if (globalThis.navigator && !("gpu" in globalThis.navigator)) return;
  const link = (rel, href, as) => {
    const tag = Object.assign(document.createElement("link"), { rel, href, crossOrigin: "anonymous" });
    if (as !== undefined) tag.as = as;
    return document.head.appendChild(tag);
  };
  if (${threaded} && !globalThis.crossOriginIsolated) return;
  for (const moduleHref of [${bootModules}]) link("modulepreload", moduleHref);
  const href = ${quote(wasm)};
  const store = (use) => { try { return use(localStorage); } catch { return null; } };
  if (store((s) => s.getItem("tnEngineWasm")) === href) return;
  const wasm = link("preload", href, "fetch");
  const rapier = ${quote(rapier)};
  wasm.onload = wasm.onerror = () => {
    store((s) => s.setItem("tnEngineWasm", href));
    if (rapier !== null) link("modulepreload", rapier);
  };
})();</script>`;
  return preloaded.replace(/<script/iu, `${script}\n    <script`);
}

/** Vite's output chunk is named after the HTML, so also check the source modules it bundled. */
function hasGamePageEntry(
  html: string,
  bundle: Readonly<Record<string, IBundleFile>> | undefined,
): boolean {
  for (const [tag] of html.matchAll(/<script\b[^>]*>/giu)) {
    if (!/\btype="module"/iu.test(tag)) continue;
    const src = /\bsrc="([^"]*)"/iu.exec(tag)?.[1]?.split(/[?#]/u, 1)[0] ?? "";
    if (/(?:^|\/)(?:main|worker-page)(?:-[^/]+)?\.[cm]?[jt]sx?$/u.test(src)) return true;
    const entry = Object.values(bundle ?? {}).find((file) => src.endsWith(file.fileName));
    if (
      entry?.moduleIds?.some((id) => /[\\/]src[\\/](?:main|worker-page)\.[cm]?[jt]sx?$/u.test(id))
    )
      return true;
  }
  return false;
}

/** config validates a brand colour to `#rrggbb`; anything else falls back, so the CSS carries no markup. */
function brandColor(value: string | undefined): string {
  const color = value ?? "#000000";
  return /^#[0-9a-f]{6}$/iu.test(color) ? color : "#000000";
}

/** WCAG relative luminance: above 0.179, a background reads light and takes dark ink. */
function relativeLuminance(color: string): number {
  const hex = /^#([0-9a-f]{6})$/iu.exec(color)?.[1] ?? "000000";
  const channel = (at: number): number => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/** Paint before the game module, then let the game or its worker host update the progress. */
export function withBootSplash(
  html: string,
  config: Pick<IResolvedThreeNativeConfig, "bootSplash"> & {
    readonly app: Pick<IResolvedThreeNativeConfig["app"], "name">;
  },
  bundle?: Readonly<Record<string, IBundleFile>>,
): string {
  if (!hasGamePageEntry(html, bundle) || !/<body\b/iu.test(html)) return html;
  // Games that already author their own HTML loading cover (e.g. `#loading` or `#tn-boot-splash`,
  // or explicit `data-tn-boot-splash="off"`) own first paint and must not be buried under a
  // generic z-index:999 cover or have their stylesheet deferred.
  if (
    /\bid\s*=\s*(["'])(?:loading|tn-boot-splash)\1/iu.test(html) ||
    /\bdata-tn-boot-splash\s*=\s*(["'])off\1/iu.test(html)
  )
    return html;
  const background = brandColor(config.bootSplash?.backgroundColor);
  const light = relativeLuminance(background) > 0.179;
  const css = [
    `#tn-boot-splash{--tn-boot-bar:${light ? "#111111" : "#ffffff"};--tn-boot-track:${light ? "rgba(0,0,0,0.16)" : "rgba(255,255,255,0.22)"};position:fixed;inset:0;z-index:999;display:grid;place-items:center;background:${background}}`,
    "#tn-boot-splash span{position:absolute;bottom:calc(50% + 16px);color:var(--tn-boot-bar);font:14px system-ui}",
    "#tn-boot-splash progress{appearance:none;width:min(62vw,75rem);height:6px;border:0;border-radius:999px;overflow:hidden;background:var(--tn-boot-track)}",
    "#tn-boot-splash progress::-webkit-progress-bar{background:var(--tn-boot-track)}",
    "#tn-boot-splash progress::-webkit-progress-value{background:var(--tn-boot-bar);border-radius:999px}",
    "#tn-boot-splash progress::-moz-progress-bar{background:var(--tn-boot-bar);border-radius:999px}",
  ].join("\n");
  // `role="status"` names the cover for a screen reader; the progress element carries the value,
  // so the page listener only has to set `value` and let the browser announce it.
  const markup = `<div id="tn-boot-splash" role="status" aria-label="Loading ${htmlAttribute(config.app.name)}"><span aria-hidden="true">Loading…</span><progress max="1" value="0" aria-label="Loading progress"></progress></div>`;
  // The generated game stylesheet can download while the inline cover paints.
  const page =
    bundle === undefined
      ? html
      : html.replace(
          /<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bcrossorigin\b)(?![^>]*\b(?:media|onload)\s*=)[^>]*>/giu,
          (link) =>
            `${link.replace(/\s*\/?>$/u, "")} data-tn-boot-styles media="print" fetchpriority="high" onload="this.media='all'" onerror="this.removeAttribute('data-tn-boot-styles')"><noscript>${link}</noscript>`,
        );
  const styled = page.replace(/(<head\b[^>]*>)/iu, (head) => `${head}\n    <style>${css}</style>`);
  return styled.replace(/(<body\b[^>]*>)/iu, (body) => `${body}\n    ${markup}`);
}

function htmlAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}

function publicUrl(root: string, value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const relative = path.isAbsolute(value) ? path.relative(root, value) : value;
  const normalized = relative.replaceAll(path.sep, "/").replace(/^public\//u, "");
  return `/${normalized.replace(/^\//u, "")}`;
}

function manifestIcon(
  root: string,
  source: string | undefined,
  purpose: string,
): Record<string, string> | undefined {
  const url = publicUrl(root, source);
  if (url === undefined) return undefined;
  const type = url.endsWith(".svg") ? "image/svg+xml" : "image/png";
  return { purpose, src: url, type };
}

export function renderWebManifest(root: string, config: IResolvedThreeNativeConfig): string {
  const web = config.app.icons?.web;
  const fallback = web?.favicon ?? config.app.icon;
  const icons = [
    manifestIcon(root, fallback, "any"),
    manifestIcon(root, web?.maskable ?? config.app.icon, "maskable"),
    manifestIcon(root, web?.monochrome, "monochrome"),
  ].filter((icon): icon is Record<string, string> => icon !== undefined);
  const background = config.bootSplash?.backgroundColor ?? "#000000";
  const manifest = Object.fromEntries([
    ["background_color", background],
    ["display", "fullscreen"],
    ["icons", icons],
    ["name", config.app.name],
    ["orientation", config.display.orientation],
    ["short_name", config.app.name],
    ["start_url", "."],
    ["theme_color", background],
  ]);
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

function metadataLinks(root: string, config: IResolvedThreeNativeConfig): string {
  const web = config.app.icons?.web;
  const favicon = publicUrl(root, web?.favicon ?? config.app.icon);
  const appleTouch = publicUrl(root, web?.appleTouch ?? config.app.icon);
  const links = [
    favicon === undefined ? undefined : `<link rel="icon" href="${htmlAttribute(favicon)}" />`,
    appleTouch === undefined
      ? undefined
      : `<link rel="apple-touch-icon" href="${htmlAttribute(appleTouch)}" />`,
    '<link rel="manifest" href="/manifest.webmanifest" />',
  ].filter((link): link is string => link !== undefined);
  const background = config.bootSplash?.backgroundColor ?? "#000000";
  links.push(`<meta name="theme-color" content="${htmlAttribute(background)}" />`);
  return links.join("\n    ");
}

function updateLaunchMarkup(
  root: string,
  config: IResolvedThreeNativeConfig,
  html: string,
): string {
  let output = html.replace(
    /(<title[^>]*>)[\s\S]*?(<\/title>)/iu,
    `$1${htmlAttribute(config.app.name)}$2`,
  );
  output = output.replace(
    /(<[^>]*data-threenative-launch-name[^>]*>)[\s\S]*?(<\/[^>]+>)/iu,
    `$1${htmlAttribute(config.app.name)}$2`,
  );
  const launchImage = publicUrl(root, config.bootSplash?.image);
  if (launchImage !== undefined) {
    output = output.replace(
      /<img([^>]*data-threenative-launch-image[^>]*)>/iu,
      (_match, attributes: string) =>
        `<img${attributes.replace(/\s+hidden(?:="[^"]*")?/iu, "")} src="${htmlAttribute(launchImage)}">`,
    );
  }
  const links = metadataLinks(root, config);
  if (publicUrl(root, config.app.icons?.web?.favicon ?? config.app.icon) !== undefined)
    output = output.replace(/\s*<link\s+rel="icon"[^>]*>/giu, "");
  output = output.replace(/\s*<link\s+rel="apple-touch-icon"[^>]*>/giu, "");
  output = output.replace(/\s*<link\s+rel="manifest"[^>]*>/giu, "");
  output = output.replace(/(<\/head>)/iu, `    ${links}\n  $1`);
  return output;
}

export function createWebBrandPlugin(): IWebBrandVitePlugin {
  let root = process.cwd();
  let config: IResolvedThreeNativeConfig | undefined;
  let publicDir: string | false;
  let engine: IWebEnginePlugin | undefined;
  // Set once the threaded engine is in the bundle: only then does the page need isolation at boot.
  let threaded = false;
  let serve = false;
  const load = async (id: string): Promise<string | null> => {
    const code = (await engine?.load(id)) ?? null;
    if (id === WEB_ENGINE_ID && code !== null) threaded = true;
    return code;
  };
  return {
    name: "threenative-web-brand",
    enforce: "pre",
    async config(vite) {
      const loaded = await loadConfig(path.resolve(vite.root ?? process.cwd()));
      // The dep optimizer does not run resolveId, so a pre-bundled dependency (core) would inline the
      // upstream packages the engine replaces; three-mesh-bvh builds a refused Line3 at module scope.
      // Physics loads its crate module by a URL relative to its own file, which a pre-bundled copy
      // moves (PRD-899).
      if (loaded.engine === "threenative" && process.env.THREENATIVE_NATIVE_BUNDLE === undefined)
        return {
          optimizeDeps: {
            exclude: [
              "three",
              "three/webgpu",
              "three/tsl",
              "three-mesh-bvh",
              "@threenative/physics",
            ],
          },
          // Vite runs only `worker.plugins` on a worker bundle, so a game booted in a worker
          // (PRD-752) needs the same resolver, as ES output for the engine's top-level await.
          worker: {
            format: "es",
            plugins: () => [
              {
                name: "threenative-web-engine-worker",
                enforce: "pre",
                resolveId: (source: string, importer?: string) =>
                  engine?.resolveId(source, importer) ?? null,
                load,
              },
            ],
          },
        };
      return undefined;
    },
    resolveId(source, importer) {
      return engine?.resolveId(source, importer) ?? null;
    },
    load,
    async configResolved(resolved) {
      root = resolved.root;
      publicDir = resolved.publicDir ?? path.join(root, "public");
      serve = resolved.command === "serve";
      config = await loadConfig(root);
      // The Wasm engine is the browser's. `runtime-native/scripts/bundle.mjs` builds a native
      // bundle through the project's own Vite config and names its target here: that bundle is one
      // script inside a non-async function, which the engine module's top-level await cannot parse
      // in, and its host brings its own engine.
      if (config.engine === "threenative" && process.env.THREENATIVE_NATIVE_BUNDLE === undefined)
        engine = createWebEnginePlugin({
          root,
          engine: config.engine,
          strict: resolved.command !== "build",
        });
    },
    transformIndexHtml(html, context) {
      if (config === undefined) throw new Error("TN_WEB_BRAND_CONFIG_MISSING");
      // The DOM splash is the page's own first paint (PRD-962), so it joins the head here, before
      // any script this hook writes. A native host paints the 3D cover instead: its HUD build runs
      // this hook too, on a web view whose game runs natively behind it.
      const launched = updateLaunchMarkup(root, config, html);
      const page =
        process.env.THREENATIVE_NATIVE_BUNDLE === undefined
          ? withBootSplash(launched, config, context?.bundle)
          : launched;
      const booted = withBootGlobals(withBuildId(page), config);
      const output =
        config.engine === "threenative" && (threaded || serve)
          ? withWebglFallbackWorkerFlag(booted)
          : booted;
      // Before the first script, so it runs ahead of the game module.
      const isolated = threaded
        ? output.replace(/<script/iu, `${ISOLATION_BOOT}\n    <script`)
        : output;
      return withEnginePreload(
        isolated,
        context?.bundle,
        threaded,
        readPublicManifest(publicDir, serve),
      );
    },
    // Every page links the manifest, and only a build emits it: in dev Vite would answer the link
    // with index.html, which the browser reports as a manifest syntax error on each load.
    configureServer(server) {
      if (config?.engine === "threenative") server.middlewares.use(isolationMiddleware);
      // A saved `threenative.config.ts` applies at once (PRD-918): the boot globals, title and
      // manifest re-read it on the next page load, and an engine switch restarts the server,
      // since the dep optimizer and the worker resolver were chosen for the old engine.
      const file = path.join(root, "threenative.config.ts");
      server.watcher?.add(file);
      const reload = async (changed: string): Promise<void> => {
        if (path.resolve(changed) !== file) return;
        const before = config;
        try {
          config = await loadConfig(root);
        } catch (error) {
          server.config?.logger?.error(
            `threenative.config.ts did not load; keeping the last good config. ${(error as Error).message}`,
          );
          return;
        }
        if (before !== undefined && before.engine !== config.engine && server.restart) {
          server.config?.logger?.info(
            `  ➜  engine changed to "${config.engine}": restarting the dev server`,
          );
          await server.restart();
          return;
        }
        server.ws?.send({ type: "full-reload" });
      };
      server.watcher?.on("change", (changed) => void reload(changed));
      server.watcher?.on("add", (changed) => void reload(changed));
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== "/manifest.webmanifest" || config === undefined)
          return next();
        res.setHeader("Content-Type", "application/manifest+json");
        res.end(renderWebManifest(root, config));
      });
    },
    configurePreviewServer(server) {
      if (config?.engine === "threenative") server.middlewares.use(isolationMiddleware);
    },
    generateBundle() {
      if (config === undefined) throw new Error("TN_WEB_BRAND_CONFIG_MISSING");
      this.emitFile({
        fileName: "manifest.webmanifest",
        source: renderWebManifest(root, config),
        type: "asset",
      });
      if (config.engine === "threenative")
        this.emitFile({ fileName: "_headers", source: renderIsolationHeaders(), type: "asset" });
      if (threaded)
        this.emitFile({
          fileName: ISOLATION_WORKER_FILE,
          source: renderIsolationWorker(),
          type: "asset",
        });
    },
  };
}
