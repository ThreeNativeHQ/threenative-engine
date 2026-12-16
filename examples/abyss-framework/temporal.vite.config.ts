import { fileURLToPath } from "node:url";
import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";

// Asset-free qualification scene, using this checkout's bundled bridge and render source directly.
export default defineConfig({
  plugins: [createWebBrandPlugin()],
  build: { rollupOptions: { input: fileURLToPath(new URL("./temporal.html", import.meta.url)) } },
  resolve: {
    alias: {
      "@threenative/playtest/three": fileURLToPath(
        new URL("../../packages/playtest/dist/three/index.js", import.meta.url),
      ),
    },
  },
});
