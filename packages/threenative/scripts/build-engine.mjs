// Builds the full-engine folder (PRD-967) when the Wasm engine is built, and says why when it is
// not. Packing stays fail-closed: publish:check refuses a threenative tarball without the folder.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const wasm = fileURLToPath(
  new URL("../../runtime-native/build/web/tn-native-engine-web.wasm", import.meta.url),
);
if (!existsSync(wasm)) {
  console.log(`engine folder: skipped, ${wasm} is not built (run \`pnpm wasm:build\`).`);
  process.exit(0);
}
execFileSync("vite", ["build", "-c", "vite.engine.config.mjs"], {
  cwd: fileURLToPath(new URL("..", import.meta.url)),
  stdio: "inherit",
  shell: process.platform === "win32",
});
