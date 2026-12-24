import type { IThreeNativeConfig } from "@threenative/core";

// PRD-1029: one flock, moved by a C++ kernel or by the same code in TypeScript.
const config: IThreeNativeConfig = {
  app: {
    id: "com.threenative.gamekernels",
    name: "game-kernels",
    version: "1.0.0",
    build: 1,
  },
  engine: "threenative",
  window: { title: "game-kernels", width: 1280, height: 720 },
  nativeEntry: "src/game.ts",
  renderer: { preferWebGPU: true, resolutionScale: 1 },
  ui: { renderer: "native" },
};

export default config;
