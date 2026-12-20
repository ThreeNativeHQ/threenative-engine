import tailwindcss from "@tailwindcss/vite";
import { compileAssets, watchAssets } from "@threenative/assets";
import react from "@vitejs/plugin-react";
import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";
import type { Plugin } from "vite";
import config from "./threenative.config.js";

/**
 * Recompiles `assets/` into `public/` while the dev server runs, so editing the `world/` package
 * does not need a rebuild. Serve-only by declaration: builds compile through `threenative build`.
 */
function assetsWatchPlugin(): Plugin {
  const options = {
    config: config.assets,
    runtimeDecoders: { ktx2: false, meshopt: false },
  };
  return {
    name: "threenative-assets-watch",
    apply: "serve",
    async configResolved({ root }) {
      // Vite snapshots public/ before configureServer. Index the cooked URLs before startup
      // instead of relying on file-watch events to discover them before the first request.
      await compileAssets({ ...options, cwd: root });
    },
    async configureServer(server) {
      const handle = watchAssets({ ...options, cwd: server.config.root });
      server.httpServer?.once("close", () => handle.close());
      await handle.ready;
    },
  };
}

export default defineConfig({
  plugins: [createWebBrandPlugin(), react(), tailwindcss(), assetsWatchPlugin()],
});
