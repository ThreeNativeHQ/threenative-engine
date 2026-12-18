import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";

// The owned Wasm C++ engine renders this scene by default (engine default since 2026-10-15).
// `TN_ENGINE=threejs` is the named override: plain upstream three, the control arm. The engine
// choice lives in threenative.config.ts, and the brand plugin binds the engine it names.
const headers = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Opener-Policy": "same-origin",
};

export default defineConfig({
  preview: { headers },
  server: { headers },
  resolve: { dedupe: ["three"] },
  plugins: [createWebBrandPlugin()],
});
