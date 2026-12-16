import { afterEach, describe, expect, it, vi } from "vitest";
import { assertThreeNativeConfig } from "../src/config-marker.js";
import { defineGame } from "../src/game.js";
import { Scene } from "../src/scene.js";

class Idle extends Scene {
  static override readonly initialState = {};
}

afterEach(() => vi.unstubAllGlobals());

describe("a game starts only when it was built through threenative.config.ts", () => {
  it("passes when the build wrote the game name", () => {
    vi.stubGlobal("__TN_GAME__", "fox-game");
    expect(() => assertThreeNativeConfig()).not.toThrow();
  });

  it.each([undefined, "", 1, null])("throws TN_CONFIG_MISSING when the marker is %j", (marker) => {
    vi.stubGlobal("__TN_GAME__", marker);
    expect(() => assertThreeNativeConfig()).toThrow(/TN_CONFIG_MISSING[\s\S]*threenative\(\)/u);
  });

  it("names the config file and the Vite plugin in the fix", () => {
    vi.stubGlobal("__TN_GAME__", undefined);
    expect(() => assertThreeNativeConfig()).toThrow(
      /threenative\.config\.ts[\s\S]*create-threenative/u,
    );
  });

  it("refuses game.start() before it builds a renderer, and reports the launch failure", async () => {
    vi.stubGlobal("__TN_GAME__", undefined);
    const game = defineGame({ initialState: {}, scenes: { idle: Idle }, start: "idle" });
    await expect(game.start()).rejects.toThrow("TN_CONFIG_MISSING");
    expect(game.ctx).toBeUndefined();
  });
});
