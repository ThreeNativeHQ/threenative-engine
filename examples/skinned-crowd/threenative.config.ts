import type { IThreeNativeConfig } from "@threenative/core";

// The plain three.js control arm, unless `TN_BENCH_TARGET=web-engine` asks for the owned engine.
const config: IThreeNativeConfig = {
  engine: process.env.TN_BENCH_TARGET === "web-engine" ? "threenative" : "threejs",
};

export default config;
