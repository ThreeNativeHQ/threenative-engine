// The full-engine CDN folder (PRD-967): one entry per bare name a game imports, built with the
// engine's own web-engine plugin so `three` resolves to the Wasm engine. `base: "./"` keeps every
// chunk and .wasm URL relative to the entry, so the folder works from any CDN path.
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
// Workspace-only: the plugin is not a public export of create-threenative, and Vite bundles this config.
import { createWebEnginePlugin } from "../create-threenative/src/web-engine.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const entries = readdirSync(`${here}engine-src`).filter((file) => file.endsWith(".js"));
// The bare name each entry re-exports (`export * from "<name>";`), so the folder states its own import map.
const importMap = {
  imports: Object.fromEntries(
    entries.map((file) => {
      const name = /from "([^"]+)"/u.exec(readFileSync(`${here}engine-src/${file}`, "utf8"))?.[1];
      if (name === undefined)
        throw new Error(`TN_ENGINE_ENTRY: engine-src/${file} re-exports no module.`);
      return [name, `./${file.replace(/\.js$/u, ".mjs")}`];
    }),
  ),
};
const wasm = fileURLToPath(
  new URL("../runtime-native/build/web/tn-native-engine-web.mjs", import.meta.url),
);

export default defineConfig({
  plugins: [
    createWebEnginePlugin({ engine: "threenative", singleThread: true, wasm }),
    {
      // Paths are relative to the folder: a page resolves them against the folder URL it pins.
      name: "threenative-engine-import-map",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "importmap.json",
          source: `${JSON.stringify(importMap, null, 2)}\n`,
        });
      },
    },
  ],
  base: "./",
  logLevel: "warn",
  build: {
    outDir: "dist/engine",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: Object.fromEntries(
        entries.map((file) => [file.replace(/\.js$/u, ""), `engine-src/${file}`]),
      ),
      preserveEntrySignatures: "strict",
      output: {
        format: "es",
        entryFileNames: "[name].mjs",
        chunkFileNames: "c/[name]-[hash].mjs",
        assetFileNames: "a/[name]-[hash][extname]",
      },
    },
  },
});
