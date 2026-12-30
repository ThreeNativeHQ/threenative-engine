// `threenative()` (PRD-915): every Vite plugin and dev-server default the kits share, in one call.
// A kit's `vite.config.ts` names only what is its own (React, Tailwind); a new piece of plumbing
// lands here once instead of being stamped into sixteen configs and every game made from them.
import { existsSync, readdirSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { type IAssetLibraryOptions, createAssetLibraryPlugin } from "./asset-library/plugin.js";
import { packWebRootAnimations, warnUiEntry } from "./build.js";
import { loadConfig } from "./config.js";
import { createEngineCatalogPlugin } from "./engine-catalog.js";
import { createEngineFreshnessPlugin } from "./engine-freshness.js";
import { createFreezeReportPlugin } from "./freeze-report.js";
import { assertScaffoldedGame } from "./index.js";
import { createKernelPlugin } from "./kernels.js";
import { createWebBrandPlugin } from "./web-brand.js";
import { packsAnimations, webRuntimeDecoders } from "./web-engine.js";

export interface IThreeNativeKitOptions {
  /** The Asset Library at `/__assets/` and the `Game | Asset Library` switcher; `false` drops both. */
  readonly assetLibrary?: IAssetLibraryOptions | false;
  /** Recompile `assets/` into `public/` while `pnpm dev` runs. Default true. */
  readonly assetsWatch?: boolean;
}

interface IDevServer {
  readonly config: {
    readonly root: string;
    readonly publicDir: string;
    readonly logger: { info(message: string): void; error(message: string): void };
  };
  readonly ws: { send(payload: { type: "full-reload" }): void };
  readonly watcher?: { emit(event: "add", file: string): unknown };
  readonly httpServer?: { once(event: "close", listener: () => void): unknown } | null;
}

/**
 * Vite serves a `public/` file only once its watcher has named it, and answers any other request with
 * the page. The watcher runs behind a cook on a loaded machine, so the cook names its files itself.
 */
function announcePublicFiles({ config: { publicDir }, watcher }: IDevServer): void {
  if (watcher === undefined || !existsSync(publicDir)) return;
  for (const entry of readdirSync(publicDir, { recursive: true, withFileTypes: true }))
    if (entry.isFile()) watcher.emit("add", path.join(entry.parentPath, entry.name));
}

/**
 * Recompiles assets/ into public/ while the dev server runs, so editing a texture does not
 * need a rebuild. Serve-only by declaration: builds compile through `threenative build`.
 */
export function createAssetsWatchPlugin() {
  return {
    name: "threenative-assets-watch",
    apply: "serve" as const,
    // A cook writes many files into `public/`, and Vite reloaded the page for each of them: 45 reloads
    // in a second left the GPU holding one device per reload until it ran out of memory. A `public/` file
    // is no module, so no reload belongs to it; the settled cook reloads the page once instead.
    hotUpdate({ file, server }: { readonly file: string; readonly server: IDevServer }) {
      return file.startsWith(`${server.config.publicDir}/`) ? [] : undefined;
    },
    async configureServer(server: IDevServer) {
      // The game's own `@threenative/assets` (a peer), so the dev cook is the build's cook.
      const [{ watchAssets }, config] = await Promise.all([
        import("@threenative/assets"),
        loadConfig(server.config.root),
      ]);
      const handle = watchAssets({
        ...(config.assets ? { config: config.assets } : {}),
        cwd: server.config.root,
        runtimeDecoders: webRuntimeDecoders(config),
        onChange: ({ compiled }) => {
          if (compiled.length === 0) return;
          announcePublicFiles(server);
          server.ws.send({ type: "full-reload" });
        },
      });
      server.httpServer?.once("close", () => handle.close());
      // Nothing is served before the first cook settles: until it does, `public/` has no
      // `assets.manifest.json` and every asset answers from its source fallback, so a page loaded
      // in that window reports `via: "source"` for every resource — the starter's asset scenario
      // asserts the cooked output answered, and the reloads Vite sends for `public/` land on a page
      // a playtest is driving (template-nonvisual, 2026-12-02). Serving early was tried to shorten a
      // cold preview and it cannot be made safe: the page has no way to pick up the cook without a
      // navigation. A consumer that only needs to know the cook finished, such as a kit bake script,
      // waits for this log line instead of for the server.
      await handle.ready;
      announcePublicFiles(server);
      server.config.logger.info("threenative assets: first cook settled");
    },
  };
}

/**
 * Stops a hand-wired project before any other plugin does work (`TN_SCAFFOLD_REQUIRED`), and warns
 * about a HUD that native could not show (`TN_UI_ENTRY_MISSING`). Here and not in `threenative
 * build` alone, because a game that runs plain `vite` never reaches that command.
 */
function scaffoldRequired() {
  return {
    name: "threenative-scaffold-required",
    // Ahead of the brand plugin, whose config error would send a hand-wired project another way.
    enforce: "pre" as const,
    async config(user: { readonly root?: string }) {
      const root = path.resolve(user.root ?? process.cwd());
      await assertScaffoldedGame(root);
      warnUiEntry(root, (await loadConfig(root)).ui.renderer);
    },
  };
}

/**
 * Packs the clips of the models Vite copied from `public/` or that the game imports, for a game that runs plain
 * `vite build` (PRD-1048). `threenative build` covers its own output. A model that the game's own plugin emits
 * stays open, because the game's next tool may have to read it.
 */
function packViteAnimations() {
  let paths: { readonly root: string; readonly publicDir: string } | undefined;
  return {
    name: "threenative-pack-animations",
    apply: "build" as const,
    configResolved(config: { readonly root: string; readonly publicDir: string }) {
      paths = config;
    },
    async writeBundle(
      output: { readonly dir?: string },
      bundle: Readonly<Record<string, { readonly originalFileNames?: readonly string[] }>>,
    ) {
      if (paths === undefined || output.dir === undefined) return;
      if (!packsAnimations(await loadConfig(paths.root))) return;
      // `publicDir: false` resolves to an empty string.
      const copied = existsSync(paths.publicDir)
        ? await readdir(paths.publicDir, { recursive: true })
        : [];
      // Vite names the source of a file the game imports, and a plugin's own file has none.
      const imported = Object.keys(bundle).filter(
        (file) => bundle[file]?.originalFileNames?.length,
      );
      await packWebRootAnimations(path.resolve(paths.root, output.dir), paths.publicDir, [
        ...copied,
        ...imported,
      ]);
    },
  };
}

/** Dev-server and build defaults every kit carried: a polling watch, and the worker page's twin. */
function kitDefaults() {
  return {
    name: "threenative-kit-defaults",
    config(user: {
      readonly root?: string;
      readonly build?: {
        readonly rollupOptions?: { readonly input?: unknown };
        readonly rolldownOptions?: { readonly input?: unknown };
      };
    }) {
      const root = path.resolve(user.root ?? process.cwd());
      // A build that names its own input keeps it: the native HUD build sets one page with code
      // splitting off, and this hook runs inside build(), after that override.
      const named = user.build?.rollupOptions?.input ?? user.build?.rolldownOptions?.input;
      return {
        server: {
          watch: {
            ignored: [
              "**/.threenative/performance/**",
              "**/artifacts/**",
              "**/captures/**",
              "**/screenshots/**",
              "**/playtests/**",
              "**/proof-artifacts/**",
            ],
            usePolling: true,
          },
        },
        // `index.html` runs the game in a worker (the default); `main.html` runs it on the page thread.
        ...(named === undefined && existsSync(path.join(root, "main.html"))
          ? { build: { rollupOptions: { input: { index: "index.html", main: "main.html" } } } }
          : {}),
      };
    },
  };
}

/**
 * Every plugin a ThreeNative kit needs, in order: the scaffold check, engine freshness, brand and web engine, the
 * freeze report, the engine catalog, the C++ kernels, the Asset Library, the assets watch, the packed clips, and the
 * dev-server defaults.
 *
 * @example
 * export default defineConfig({ plugins: [threenative(), react(), tailwindcss()] });
 */
export function threenative(options: IThreeNativeKitOptions = {}) {
  return [
    scaffoldRequired(),
    createEngineFreshnessPlugin(),
    createWebBrandPlugin(),
    createFreezeReportPlugin(),
    createEngineCatalogPlugin(),
    createKernelPlugin(),
    ...(options.assetLibrary === false ? [] : [createAssetLibraryPlugin(options.assetLibrary)]),
    ...(options.assetsWatch === false ? [] : [createAssetsWatchPlugin()]),
    packViteAnimations(),
    kitDefaults(),
  ];
}
