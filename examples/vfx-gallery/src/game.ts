import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { Gallery, budgetKnob, drainGalleryEvents } from "./scenes/Gallery.js";
import type { GalleryState } from "./scenes/Gallery.js";
import { Library } from "./scenes/Library.js";
import { Volumes } from "./scenes/Volumes.js";

// `?scene=volumes` opens one volumetric effect at its reference pose, `?scene=library` the spell effects.
const wanted =
  typeof location === "undefined" ? null : new URLSearchParams(location.search).get("scene");

const game = defineGame<GalleryState>({
  camera: { far: 100, near: 0.1, projection: "perspective", fov: 60 },
  container:
    typeof document === "undefined" ? undefined : (document.getElementById("app") ?? undefined),
  input: {
    nextPage: { keys: ["KeyN"] },
    panRight: { keys: ["KeyD"] },
    panLeft: { keys: ["KeyA"] },
    toggleCull: { keys: ["KeyC"] },
    toggleBudget: { keys: ["KeyB"] },
  },
  // One-second windows, so a budget change reaches the effects within the scenario's wait.
  frameBudget: {
    reportEvery: 60,
    onWindow(window) {
      // The render mean and separate compute p50 estimate total GPU work in this window.
      budgetKnob.gpuEstimateMs =
        window.gpuMs === undefined || window.gpuCompute === undefined
          ? undefined
          : window.gpuMs + window.gpuCompute;
      budgetKnob.gpuComputeMs = window.gpuCompute;
      if (
        budgetKnob.maxFps !== undefined &&
        budgetKnob.gpuEstimateMs !== undefined &&
        window.gpuCompute !== undefined &&
        window.gpuCompute > 0 &&
        window.targetFps !== undefined &&
        budgetKnob.gpuEstimateMs > 1000 / window.targetFps
      )
        budgetKnob.overBudgetWindows += 1;
    },
  },
  plugins: [playtest({ events: drainGalleryEvents })],
  // `maxFps` is read at every budget window, so the scene can move the frame target at run time.
  display: {
    ...config.display,
    get maxFps() {
      return budgetKnob.maxFps;
    },
  },
  renderer: config.renderer,
  scenes: { gallery: Gallery, volumes: Volumes, library: Library },
  seed: 316,
  start: wanted === "volumes" || wanted === "library" ? wanted : "gallery",
});

export default game;
