import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/native/index.ts", "src/dna/index.ts"],
  format: ["esm"],
  target: "es2022",
  dts: true,
  sourcemap: false,
  clean: true,
  splitting: false,
  treeshake: true,
});
