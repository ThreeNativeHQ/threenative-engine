import { createWebBrandPlugin } from "create-threenative";
import { defineConfig } from "vite";

// Microsecond CPU spans need the isolated browser clock.
const headers = {
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Cross-Origin-Opener-Policy": "same-origin",
};

// `TN_BENCH_TARGET=web-engine` binds every `three` import to the owned Wasm engine instead of upstream
// three, the same arm `examples/engine-load-test` already carries. Without it this page is the plain
// three.js control, which is what most of its playtests assert against; the batch's own scenario
// (`animation-tick-batch`) needs the engine, because the JS loop it replaces only exists there. The
// choice lives in threenative.config.ts, and the brand plugin binds the engine it names.
export default defineConfig({
  preview: { headers },
  server: { headers },
  plugins: [createWebBrandPlugin()],
});
