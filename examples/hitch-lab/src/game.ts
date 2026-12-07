import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { Lab } from "./scenes/Lab.js";

const game = defineGame({
  plugins: [playtest()],
  display: config.display,
  renderer: config.renderer,
  scenes: { lab: Lab },
  start: "lab",
});

export default game;
