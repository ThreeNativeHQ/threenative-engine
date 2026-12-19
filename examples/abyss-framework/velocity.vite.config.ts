import { fileURLToPath } from "node:url";
import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [createWebBrandPlugin()],
  publicDir: false,
  build: {
    emptyOutDir: true,
    outDir: "../../artifacts/velocity-fixture",
    rollupOptions: {
      input: {
        motion: fileURLToPath(new URL("velocity.html", import.meta.url)),
        cost: fileURLToPath(new URL("velocity-cost.html", import.meta.url)),
      },
    },
  },
});
