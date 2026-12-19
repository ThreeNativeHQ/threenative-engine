import { defineConfig } from "tsup";

export default defineConfig({
  // Three tiers in one package: `.` is the light-host browser client and owns no dependency;
  // `./cloudflare` is the server handler and must never be reachable from a game's browser build;
  // `./full` is the full-host client, so a light-host game downloads none of it.
  entry: ["src/client.ts", "src/cloudflare.ts", "src/full.ts"],
  format: ["esm"],
  target: "es2022",
  dts: true,
  sourcemap: false,
  clean: true,
  splitting: false,
  treeshake: true,
});
