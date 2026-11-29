import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { drainPlaytestEvents } from "./playtest-events.js";
import { Play } from "./scenes/Play.js";
import type { GameState } from "./state.js";

const game = defineGame<GameState>({
  input: {
    // The cursor on the field: one cell per press of the `move` axis (keys, or the left stick),
    // and one cell per d-pad button.
    move: {
      down: ["ArrowDown", "KeyS"],
      left: ["ArrowLeft", "KeyA"],
      right: ["ArrowRight", "KeyD"],
      up: ["ArrowUp", "KeyW"],
    },
    cursorUp: { buttons: [12] },
    cursorDown: { buttons: [13] },
    cursorLeft: { buttons: [14] },
    cursorRight: { buttons: [15] },
    // Walk the selected unit to the cursor along the cheapest path.
    go: { buttons: [0], keys: ["Enter", "Space"] },
    // Fire at the enemy under the cursor, else the nearest one in sight: snap shot or burst.
    snap: { buttons: [2], keys: ["KeyF"] },
    burst: { buttons: [3], keys: ["KeyG"] },
    crouch: { buttons: [1], keys: ["KeyC"] },
    // Hold a snap shot in reserve: the unit shoots anything that spends time units in its sight.
    overwatch: { buttons: [4], keys: ["KeyO"] },
    turnLeft: { keys: ["KeyQ"] },
    turnRight: { keys: ["KeyE"] },
    next: { buttons: [5], keys: ["Tab", "KeyN"] },
    endTurn: { buttons: [8], keys: ["KeyT"] },
    restart: { buttons: [9], keys: ["KeyR"] },
    // Playtest stations: each puts the units at fixed cells (see `STATIONS` in `stations.ts`).
    // They answer only under a playtest runner (`UNDER_PLAYTEST`), never in a real build.
    // They exist so a scenario proves one mechanic in a few ticks; delete them with the playtests.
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
    station11: { keys: ["Minus"] },
    station12: { keys: ["Equal"] },
    station13: { keys: ["KeyZ"] },
    station14: { keys: ["KeyX"] },
  },
  plugins: [playtest({ events: drainPlaytestEvents })],
  display: config.display,
  renderer: config.renderer,
  scenes: { play: Play },
  seed: 2026,
  start: "play",
});

export default game;

/**
 * What the UI can ask the game to do.
 *
 * Intents are one-way and named by the game: the UI sends `restart`, `pause` or `resume` and the
 * game decides what each means. Nothing comes back this way — the UI reads the game's published
 * state instead, which keeps one source of truth on the side that owns the simulation.
 */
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
