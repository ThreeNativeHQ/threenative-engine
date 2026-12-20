import type { IThreeNativeConfig } from "@threenative/core";

// A test fixture, not a shipped game: the native exposure contract is bundled through bundle.mjs,
// which requires the project's config before it writes the init record (TN_CONFIG_MISSING).
const config: IThreeNativeConfig = { engine: "threejs" };

export default config;
