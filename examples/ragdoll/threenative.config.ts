import type { IThreeNativeConfig } from "@threenative/core";

// The owned engine by default; `TN_ENGINE=threejs` is the named override for the control arm.
const config: IThreeNativeConfig = {
  engine: process.env.TN_ENGINE === "threejs" ? "threejs" : "threenative",
  ui: { renderer: "native" },
};

export default config;
