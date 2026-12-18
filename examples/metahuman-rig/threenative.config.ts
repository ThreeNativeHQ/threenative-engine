import type { IThreeNativeConfig } from "@threenative/core";

// The owned engine by default; `TN_ENGINE=threejs` is the named override for the upstream three arm.
const config: IThreeNativeConfig = {
  engine: process.env.TN_ENGINE === "threejs" ? "threejs" : "threenative",
};

export default config;
