import { build, defineConfig } from "tsup";

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/native/index.ts",
    "src/dna/index.ts",
    "src/skin/index.ts",
    "src/hair/index.ts",
    "src/clothing/patterns/index.ts",
    "src/body/index.ts",
    "src/rig/index.ts",
    "src/native/dna.ts",
    "src/hair/native.ts",
    "src/hair/mesh-worker.ts",
    "src/head/index.ts",
    "src/extremities/index.ts",
    "src/head/portrait/index.ts",
    "src/head/dentition/index.ts",
    "src/conform/index.ts",
    "src/dynamics/index.ts",
    "src/studio/index.ts",
    "src/conform/scan-worker.ts",
    "src/clothing/bake/index.ts",
    "src/head/lips/index.ts",
  ],
  format: ["esm"],
  target: "es2022",
  dts: true,
  sourcemap: false,
  clean: true,
  splitting: false,
  treeshake: true,
  noExternal: ["meshoptimizer/simplifier", "acorn"],
  async onSuccess() {
    // A browser module worker has no access to its document's import map.
    await build({
      config: false,
      entry: { "scan-worker": "src/conform/scan-worker.ts" },
      outDir: "dist/conform",
      format: ["esm"],
      target: "es2022",
      platform: "browser",
      noExternal: ["three"],
      minify: true,
      splitting: false,
    });
  },
});
