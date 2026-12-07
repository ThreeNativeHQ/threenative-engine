import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { Lab } from "./scenes/Lab.js";

const game = defineGame({
  plugins: [playtest()],
  display: config.display,
  // `?webgl` asks for the WebGL2 backend instead of WebGPU, for the fallback lane.
  renderer: {
    ...config.renderer,
    preferWebGPU: globalThis.location?.search.includes("webgl") !== true,
  },
  scenes: { lab: Lab },
  start: "lab",
});

export default game;
