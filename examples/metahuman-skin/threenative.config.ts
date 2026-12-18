import type { IThreeNativeConfig } from "@threenative/core";

// here because a game does not start or build without one (TN_CONFIG_MISSING).
const config: IThreeNativeConfig = { engine: "threejs" };

export default config;
