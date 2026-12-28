import { threenative } from "create-threenative";
import { defineConfig } from "vite";

// The engine's worker threads need a cross-origin isolated page.
const headers = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Opener-Policy": "same-origin",
};

export default defineConfig({
  plugins: [threenative({ assetLibrary: false, assetsWatch: false })],
  preview: { headers },
  server: { headers },
});
