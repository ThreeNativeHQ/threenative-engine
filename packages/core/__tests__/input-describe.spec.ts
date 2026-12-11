import { describe, expect, it } from "vitest";
import { InputMap } from "../src/input.js";

function map(): InputMap {
  return new InputMap(
    {
      move: {
        down: ["ArrowDown", "KeyS"],
        left: ["ArrowLeft", "KeyA"],
        right: ["ArrowRight", "KeyD"],
        up: ["ArrowUp", "KeyW"],
      },
      run: { buttons: [7], keys: ["ShiftLeft", "ShiftRight"] },
      jump: { buttons: [0], keys: ["Space"] },
      fire: { mouseButtons: [0, 2], keys: ["KeyF"] },
      zoom: { gamepadAxes: [3], pinch: true, scroll: true },
    },
    new EventTarget(),
    new EventTarget(),
    () => [],
    "allow",
  );
}

describe("InputMap.describeBindings", () => {
  it("formats keyboard, mouse and gamepad labels for each requested action, in order", () => {
    const [jump, run, move, fire, zoom] = map().describeBindings([
      "jump",
      "run",
      "move",
      "fire",
      "zoom",
    ]);
    expect(jump).toMatchObject({
      action: "jump",
      keys: ["Space"],
      buttons: ["A"],
      keyboard: "Space",
      gamepad: "A",
    });
    // Left and right Shift are one key to a player.
    expect(run).toMatchObject({
      keys: ["Shift"],
      buttons: ["RT"],
      keyboard: "Shift",
      gamepad: "RT",
    });
    expect(move).toMatchObject({
      up: ["↑", "W"],
      left: ["←", "A"],
      down: ["↓", "S"],
      right: ["→", "D"],
      keyboard: "↑←↓→ / WASD",
      gamepad: "Left stick",
    });
    expect(fire).toMatchObject({
      keys: ["F"],
      mouseButtons: ["Left click", "Right click"],
      keyboard: "F / Left click / Right click",
      gamepad: "",
    });
    expect(zoom).toMatchObject({ keyboard: "Wheel", gamepad: "Right stick ↕", touch: "Pinch" });
  });

  it("names PlayStation buttons on request", () => {
    const [jump, run] = map().describeBindings(["jump", "run"], { gamepadStyle: "playstation" });
    expect(jump?.gamepad).toBe("✕");
    expect(run?.gamepad).toBe("R2");
  });

  it("describes every action when no list is given, an empty list as nothing", () => {
    const input = map();
    expect(input.describeBindings().map((entry) => entry.action)).toEqual([
      "move",
      "run",
      "jump",
      "fire",
      "zoom",
    ]);
    expect(input.describeBindings([])).toEqual([]);
  });

  it("follows a rebinding, so a hint never shows a stale key", () => {
    const input = map();
    input.setBinding("jump", { keys: ["KeyJ"] });
    expect(input.describeBindings(["jump"])[0]).toMatchObject({ keyboard: "J", gamepad: "" });
  });

  it("throws TN_BINDING_UNKNOWN for an action the game never declared", () => {
    expect(() => map().describeBindings(["dash"])).toThrow("TN_BINDING_UNKNOWN");
  });
});
