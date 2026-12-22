import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { CrowdLod } from "./scenes/CrowdLod.js";

/** The crowd page (`?crowdLod`), and the native entry of `playtest:crowd:desktop`. */
const game = defineGame({
  input: { toggleNear: { keys: ["Space"] } },
  plugins: [playtest()],
  display: config.display,
  renderer: config.renderer,
  scenes: { crowd: CrowdLod },
  start: "crowd",
});

export default game;
