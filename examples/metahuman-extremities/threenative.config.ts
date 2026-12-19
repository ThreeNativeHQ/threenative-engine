import type { IThreeNativeConfig } from "@threenative/core";

// here because a game does not start or build without one (TN_CONFIG_MISSING).
// The owned engine by default (engine unset); `TN_ENGINE=threejs` is the named override for the three.js control arm.
const config: IThreeNativeConfig = process.env.TN_ENGINE === "threejs" ? { engine: "threejs" } : {};

export default config;
