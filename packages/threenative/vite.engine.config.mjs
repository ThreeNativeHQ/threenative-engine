// The full-engine CDN folder (PRD-967): one entry per bare name a game imports, built with the
// engine's own web-engine plugin so `three` resolves to the Wasm engine. `base: "./"` keeps every
// chunk and .wasm URL relative to the entry, so the folder works from any CDN path.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
// Workspace-only: the plugin is not a public export of create-threenative, and Vite bundles this config.
import { createWebEnginePlugin } from "../create-threenative/src/web-engine.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const entries = readdirSync(`${here}engine-src`).filter((file) => file.endsWith(".js"));
const wasm = fileURLToPath(
  new URL("../runtime-native/build/web/tn-native-engine-web.mjs", import.meta.url),
);

export default defineConfig({
  plugins: [createWebEnginePlugin({ engine: "threenative", singleThread: true, wasm })],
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
