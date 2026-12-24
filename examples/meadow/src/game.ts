import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { Meadow, type MeadowState } from "./scenes/Meadow.js";

export default defineGame<MeadowState>({
  // 0.86 rad: the reference page's field of view.
  camera: { far: 2000, near: 0.05, projection: "perspective", fov: (0.86 * 180) / Math.PI },
  container:
    typeof document === "undefined" ? undefined : (document.getElementById("app") ?? undefined),
  input: {
    forward: { keys: ["KeyW", "ArrowUp"] },
    back: { keys: ["KeyS", "ArrowDown"] },
    left: { keys: ["KeyA", "ArrowLeft"] },
    right: { keys: ["KeyD", "ArrowRight"] },
    nextSeason: { keys: ["KeyR"] },
    nextStyle: { keys: ["KeyE"] },
    run: { keys: ["ShiftLeft", "ShiftRight"] },
  },
  plugins: [playtest()],
  display: config.display,
  // The scene's own shaders grade their colour (render/air.ts), so the engine's tone curve stays out.
  renderer: { ...config.renderer, toneMapping: "none" as const },
  scenes: { meadow: Meadow },
  seed: 41,
  start: "meadow",
});
