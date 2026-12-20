import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import { type IPhysicsContext, rapier } from "@threenative/physics";
import { type ISmokeState, SmokeScene } from "./api-surface-smoke-scene.js";

const game = defineGame<ISmokeState, IPhysicsContext>({
  plugins: [rapier(), playtest()],
  scenes: { play: SmokeScene },
  start: "play",
});

export default game;
