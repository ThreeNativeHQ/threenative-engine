import type { IThreeNativeConfig } from "@threenative/core";

// The fog fixture renders on upstream three, like the other capture fixtures; its page declares
// the standalone route because the fog lane builds it with plain Vite, before create-threenative
// is built.
const config: IThreeNativeConfig = { engine: "threejs" };

export default config;
