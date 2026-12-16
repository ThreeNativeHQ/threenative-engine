import type { IThreeNativeConfig } from "@threenative/core";

// A fixture, not a shipped game: it keeps the upstream three renderer it always ran on. The file is
// here because a game does not start or build without one (TN_CONFIG_MISSING).
const config: IThreeNativeConfig = { engine: "threejs" };

export default config;
