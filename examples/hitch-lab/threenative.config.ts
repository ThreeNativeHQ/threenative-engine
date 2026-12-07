import type { IThreeNativeConfig } from "@threenative/core";

const engine = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
  ?.env?.HITCH_ENGINE;

const config: IThreeNativeConfig = {
  ...(engine === "threejs" ? { engine: "threejs" as const } : {}),
  app: { id: "com.threenative.hitchlab", name: "hitch-lab", version: "1.0.0", build: 1 },
  // maxFps 0: no frame cap, so each rAF interval is one engine frame and a stall is not hidden by a skipped render.
  display: { orientation: "landscape", fullscreen: true, keepScreenOn: true, maxFps: 0 },
  window: { title: "hitch-lab", width: 1280, height: 720 },
  nativeEntry: "src/game.ts",
  // Pinned so frame cost is a property of the scene, not of the resolution scaler's warm-up.
  renderer: { preferWebGPU: true, resolutionScale: 1, antialias: false },
  ui: { renderer: "native" },
};

export default config;
