import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { drainPlaytestEvents } from "./playtest-events.js";
import { Play } from "./scenes/Play.js";
import type { GameState } from "./state.js";

const game = defineGame<GameState, undefined>({
  input: {
    // Right and left read relative to the opponent: toward walks in, away holds a guard. Down
    // crouches (guards lows, ducks highs). Q and E sidestep into and out of the screen.
    move: {
      down: ["ArrowDown", "KeyS"],
      left: ["ArrowLeft", "KeyA"],
      right: ["ArrowRight", "KeyD"],
      up: [],
    },
    sidestepIn: { buttons: [4], keys: ["KeyQ", "KeyW", "ArrowUp"] },
    sidestepOut: { buttons: [5], keys: ["KeyE"] },
    high: { buttons: [3], keys: ["KeyJ"] },
    mid: { buttons: [2], keys: ["KeyK"] },
    low: { buttons: [0], keys: ["KeyL"] },
    launcher: { buttons: [1], keys: ["KeyI"] },
    restart: { buttons: [9], keys: ["KeyR"] },
    // Playtest stations: each sets up one mechanic (see `STATIONS` in `scenes/stations.ts`).
    // They answer only under a playtest runner, never in a real build.
    station1: { keys: ["Digit1"] },
    station2: { keys: ["Digit2"] },
    station3: { keys: ["Digit3"] },
    station4: { keys: ["Digit4"] },
    station5: { keys: ["Digit5"] },
    station6: { keys: ["Digit6"] },
    station7: { keys: ["Digit7"] },
    station8: { keys: ["Digit8"] },
    station9: { keys: ["Digit9"] },
    station10: { keys: ["Digit0"] },
  },
  plugins: [playtest({ events: drainPlaytestEvents })],
  display: config.display,
  renderer: config.renderer,
  scenes: { play: Play },
  seed: 1999,
  start: "play",
});

export default game;

/** The UI sends `restart`, `pause` or `resume`; the game decides what each means. */
game.ui.onIntent((intent) => {
  if (intent === "restart") void game.goto("play");
  if (intent === "pause") game.pause();
  if (intent === "resume") game.resume();
  game.state.set({
    uiReady: game.ui.connected,
    ...(intent === "pause" || intent === "resume" ? { paused: intent === "pause" } : {}),
  });
  game.state.flush();
});
