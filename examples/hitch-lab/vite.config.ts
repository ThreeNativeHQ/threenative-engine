import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";

// The brand plugin follows `engine` in threenative.config.ts; HITCH_ENGINE=threejs picks upstream three.
export default defineConfig({
  plugins: [createWebBrandPlugin()],
  server: {
    headers: {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin",
    },
  },
  preview: {
    headers: {
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Opener-Policy": "same-origin",
    },
  },
});
