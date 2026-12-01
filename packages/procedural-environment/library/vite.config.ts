// `pnpm asset-library`: the engine's view of every element this package bakes, served by the
// shared Asset Library (create-threenative's `createAssetLibraryPlugin`, PRD-915). This file only
// names the source; the shell, viewers and API live once in create-threenative.
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineConfig } from "vite";
// By path, not by name: create-threenative depends on @threenative/assets, which depends on this
// package, so a workspace dependency here would close a cycle. Build create-threenative first.
import { createAssetLibraryPlugin } from "../../create-threenative/dist/asset-library.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "../dist/index.js");
// Built, and by a runtime import: a static import of src would make every source edit restart
// the server, and the restarted server stops hearing the dist watcher below.
const api = path.join(here, "../dist/asset-library.js");
const ready = path.join(here, "../dist/asset-library.ready");
async function loadSource(version: number) {
  const { proceduralEnvironmentSource } = (await import(
    `${pathToFileURL(api).href}?v=${version}`
  )) as typeof import("../src/asset-library.js");
  return proceduralEnvironmentSource({
    root: here,
    cargoShipPreview: "/cargo-ship.html?walk=1",
    cache: path.join(here, ".cache"),
    load: () => import(`${pathToFileURL(dist).href}?v=${version}`),
    client: path.join(here, "../src/asset-library-client.ts"),
  });
}
let version = Date.now();
const initial = await loadSource(version);
let current = Promise.resolve(initial);

export default defineConfig({
  root: here,
  plugins: [
    createAssetLibraryPlugin({
      mountPath: "/",
      title: "Asset Library",
      project: false,
      devShell: false,
      // Fetch Cloudflare's public catalog and lazy-load selected models on demand alongside local bakes.
      cloudflare: true,
      sources: [
        {
          ...initial,
          catalog: async () => (await current).catalog(),
          handle: async (...args) => (await current).handle(...args),
          // Live: `tsup --watch` rewrites dist; drop every bake and reload the page on the new code.
          configureServer(server) {
            // The folder, not the file: tsup deletes and rewrites dist, and a lone file watch ends there.
            server.watcher.add(path.dirname(dist));
            server.watcher.on("all", (event, changed) => {
              if (changed !== ready || event === "unlink") return;
              const next = ++version;
              current = current
                .then(
                  (source) => source.reset(),
                  () => {},
                )
                .then(() => loadSource(next));
              void current.then(
                () => server.ws.send({ type: "full-reload" }),
                (error: unknown) => console.error("Asset Library rebuild failed", error),
              );
            });
          },
        },
      ],
    }),
  ],
  server: { open: true },
});
