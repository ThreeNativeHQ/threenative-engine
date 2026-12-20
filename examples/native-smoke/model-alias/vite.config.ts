import { resolve } from "node:path";
import { defineConfig } from "vite";
import { createWebBrandPlugin } from "../../../packages/create-threenative/src/web-brand.js";
import { createWebEnginePlugin } from "../../../packages/create-threenative/src/web-engine.js";

export default defineConfig({
  root: resolve(import.meta.dirname, ".."),
  publicDir: resolve(import.meta.dirname, "../dist/model-alias"),
  optimizeDeps: { exclude: ["three", "three/webgpu", "three/tsl", "three-mesh-bvh"] },
  resolve: {
    alias: {
      "@threenative/core/playtest": resolve(
        import.meta.dirname,
        "../../../packages/core/src/playtest.ts",
      ),
      "@threenative/core": resolve(import.meta.dirname, "../../../packages/core/src/index.ts"),
    },
  },
  server: {
    headers: {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin",
    },
  },
  plugins: [
    createWebBrandPlugin(),
    createWebEnginePlugin({
      engine: "threenative",
      wasm: resolve(
        import.meta.dirname,
        "../../../packages/runtime-native/build/web/tn-native-engine-web.mjs",
      ),
    }),
  ],
});
