import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import type { IPhysicsContext } from "@threenative/physics";
import { rapier } from "@threenative/physics";
import config from "../threenative.config.js";
import { drainPlaytestEvents } from "./playtest-events.js";
import { Play } from "./scenes/Play.js";
import type { GameState } from "./state.js";

const game = defineGame<GameState, IPhysicsContext>({
  input: {
    // The four directions of `input.vector("move")`. Declared rather than inherited from the
    // default binding, so the axis every scene reads is visible where the game is defined.
    move: {
      down: ["ArrowDown", "KeyS"],
      left: ["ArrowLeft", "KeyA"],
      right: ["ArrowRight", "KeyD"],
      up: ["ArrowUp", "KeyW"],
    },
    // Space jumps on land and swims up in water.
    jump: { buttons: [0], keys: ["Space"] },
    // Hold to dig the block you aim at, or to punch a prowler in front.
    dig: { buttons: [2], keys: ["KeyF"], mouseButtons: [0] },
    // Hold to place the block in hand against the one you aim at.
    place: { buttons: [1], keys: ["KeyG"], mouseButtons: [2] },
    // The pack selection and the aim pitch.
    slotPrev: { keys: ["KeyZ"] },
    slotNext: { keys: ["KeyX"] },
    lookUp: { keys: ["KeyI"] },
    lookDown: { keys: ["KeyK"] },
    // The craft menu: the cursor, E puts or takes one item, Enter takes the result.
    craftMenu: { buttons: [3], keys: ["KeyC"] },
    cursorLeft: { keys: ["ArrowLeft", "KeyA"] },
    cursorRight: { keys: ["ArrowRight", "KeyD"] },
    cursorUp: { keys: ["ArrowUp", "KeyW"] },
    cursorDown: { keys: ["ArrowDown", "KeyS"] },
    interact: { keys: ["KeyE"] },
    craftTake: { keys: ["Enter"] },
    restart: { buttons: [9], keys: ["KeyR"] },
    // Playtest stations: each puts the game in one fixed test state (see `STATIONS` in
    // scenes/stations.ts). They answer only under a playtest runner, never in a real build.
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
    station13: { keys: ["KeyY"] },
    station14: { keys: ["KeyU"] },
    station15: { keys: ["KeyO"] },
    station16: { keys: ["KeyP"] },
  },
  plugins: [rapier(), playtest({ events: drainPlaytestEvents })],
  display: config.display,
  renderer: config.renderer,
  scenes: { play: Play },
  seed: 1999,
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
