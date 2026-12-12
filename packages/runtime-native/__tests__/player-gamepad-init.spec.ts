import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * BUG-fox-start-stall: `navigator.getGamepads()` (gamepads.cpp) opened SDL's gamepad subsystem on
 * its first call, and core's input makes that call on the first gameplay tick. Opening it scans
 * udev and HIDAPI: 85 ms with no pad attached, 150-170 ms on a loaded host, one frozen frame right
 * after the reveal of every desktop game. The player opens it with the window instead, before the
 * first present.
 */
const run = readFileSync(path.resolve("packages/runtime-native/src/engine/player/run.cpp"), "utf8");

describe("engine player gamepad subsystem", () => {
  it("opens the gamepad subsystem right after SDL_Init, before the window is created", () => {
    const init = run.indexOf("SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS)");
    const gamepad = run.indexOf("SDL_InitSubSystem(SDL_INIT_GAMEPAD)");
    const window = run.indexOf("SDL_CreateWindow(", init);
    expect(init).toBeGreaterThan(-1);
    expect(gamepad).toBeGreaterThan(init);
    expect(window).toBeGreaterThan(gamepad);
  });
});
