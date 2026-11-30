import type { IThreeNativeConfig } from "@threenative/core";

const config: IThreeNativeConfig = {
  app: { id: "com.threenative.prd948flood", name: "PRD-948 Dam Break", version: "1.0.0", build: 1 },
  display: { fullscreen: true, keepScreenOn: true, orientation: "landscape" },
  nativeEntry: "src/game.ts",
  renderer: { preferWebGPU: true },
  ui: { renderer: "native" },
};

export default config;
