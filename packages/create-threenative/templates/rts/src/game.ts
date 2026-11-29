import { defineGame } from "@threenative/core";
import { playtest } from "@threenative/core/playtest";
import config from "../threenative.config.js";
import { sendSceneIntent } from "./orders.js";
import { Play } from "./scenes/Play.js";
import type { GameState } from "./state.js";

// game.state is the single store: the fixed-step loop writes it, and React and the playtest read it.
const game = defineGame<GameState, undefined>({
  // An orthographic rig, because a battlefield's far side is the same size as its near side.
  // The scene owns the framing; this only says which kind of camera it is driving.
  camera: { far: 600, near: 1, projection: "orthogonal", size: 30 },
  input: {
    // The four directions of `input.vector("move")`, which pan the camera. Declared rather than
    // inherited from the default binding, so the axis the scene reads is visible where the game is
    // defined — and so nothing else can quietly claim a key this camera already owns. Arrows only,
    // as in the genre: the letter keys are orders (A attacks), and a key that both orders and pans
    // slides the view out from under the click it was arming.
    move: {
      down: ["ArrowDown"],
      left: ["ArrowLeft"],
      right: ["ArrowRight"],
      up: ["ArrowUp"],
    },
    // Wheel, pinch and the right stick share one portable camera intent. Negative DOM deltaY
    // (toward the user) is positive scroll intent on browser and native.
    zoom: { gamepadAxes: [3], pinch: true, scroll: true },
    // A button per player gesture, so a press is read as a press and never as a polled key set.
    attack: { keys: ["KeyA"] },
    army: { keys: ["F2"] },
    base: { keys: ["Space"] },
    cancel: { keys: ["Escape"] },
    hold: { keys: ["KeyH"] },
    // The two buttons the quick bar shows with a key in AstraCraft and this bar used to show bare:
    // the key is the label's source of truth, so `V` and `F4` are bound or they are not printed.
    idle: { keys: ["F4"] },
    moveOrder: { keys: ["KeyM"] },
    retreat: { keys: ["KeyV"] },
    // The scene answers these stations only under the playtest runner.
    stationTerrain: { keys: ["Digit6"] },
    stationFormation: { keys: ["Digit7"] },
    stationResearch: { keys: ["Digit8"] },
    stationFog: { keys: ["Digit9"] },
    stopOrder: { keys: ["KeyS"] },
  },
  // `playtest()` installs the bridge a scenario needs to observe entities and state. Without it,
  // semantic assertions fail closed with TN_PLAYTEST_BRIDGE_MISSING rather than passing.
  plugins: [playtest()],
  display: config.display,
  renderer: config.renderer,
  scenes: { play: Play },
  // Seeded worldgen: one number makes the whole match — the map, the rocks, the AI — reproducible.
  seed: 471,
  start: "play",
  // The HUD reads whole numbers off a 20 Hz clock, and the scene republishes the camera and the
  // selection's centroid every frame, so the publisher's byte-compare never skips one: left on the
  // rendered-frame default, every frame paid a JSON serialization and a React render inside the
  // frame task for a HUD that had nothing new to show. Named, the store publishes 20 times a second
  // and an idle frame publishes nothing. The playtests read the same fields, on the same clock.
  stateFlushMs: 50,
});

export default game;

/**
 * What the UI can ask the game to do.
 *
 * Intents are one-way and named by the game: the UI sends `army`, `place` or `train` and the scene
 * decides what each means. Nothing comes back this way — the HUD reads the published state
 * instead, which keeps one source of truth on the side that owns the simulation.
 */
game.ui.onIntent((intent, payload) => {
  // A new match: `game.goto` rebuilds the scene and resets the state to its initial shape.
  if (intent === "restart") {
    game.resume();
    void game.goto("play");
    return;
  }
  if (intent === "pause") {
    game.pause();
    sendSceneIntent("cancel");
  }
  if (intent === "resume") game.resume();
  // Only the pause and resume intents move the flag: an order sent while paused leaves it held.
  game.state.set({
    uiReady: game.ui.connected,
    ...(intent === "pause" || intent === "resume" ? { paused: intent === "pause" } : {}),
  });
  game.state.flush();
  if (intent !== "pause" && intent !== "resume") sendSceneIntent(intent, payload);
});
