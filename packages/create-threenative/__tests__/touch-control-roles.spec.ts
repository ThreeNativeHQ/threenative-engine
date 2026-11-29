import { PerspectiveCamera, Vector2 } from "three";
import { describe, expect, it } from "vitest";
import { TouchControls as MetroidvaniaControls } from "../templates/metroidvania/src/render/touch-controls.js";
import { TouchControls as PortalControls } from "../templates/portal-puzzle/src/render/touch-controls.js";

describe.each([
  { name: "Portal Puzzle", Controls: PortalControls },
  { name: "Metroidvania", Controls: MetroidvaniaControls },
])("$name touch controls", ({ Controls }) => {
  it("keeps a stick press as movement across the compact action ring", () => {
    const controls = new Controls(new PerspectiveCamera());
    const size = { height: 320, width: 390 };
    const finger = { pointerType: "touch", position: new Vector2(144, 74) };
    const pointers = new Map([[1, finger]]);

    const edges = new Map([[1, [{ position: new Vector2(108, 212), type: "down" }]]]);
    const drag = controls.update(pointers, size, edges);
    expect(drag.move.y).toBeGreaterThan(0);
    expect(controls.root.children[0]?.position.toArray()).toEqual([108, 212, 0]);
    expect("usePressed" in drag ? drag.usePressed : drag.interactPressed).toBe(false);

    controls.update(new Map(), size, new Map());
    const press = controls.update(pointers, size, new Map());
    expect("usePressed" in press ? press.usePressed : press.interactPressed).toBe(true);
    expect(press.move.lengthSq()).toBe(0);
    controls.dispose();
  });

  it("reads a tap that ended before the tick", () => {
    const controls = new Controls(new PerspectiveCamera());
    const position = new Vector2(144, 74);
    const edges = new Map([
      [
        1,
        [
          { pointerType: "touch", position, type: "down" },
          { pointerType: "touch", position, type: "up" },
        ],
      ],
    ]);
    const input = controls.update(new Map(), { height: 320, width: 390 }, edges);
    expect("usePressed" in input ? input.usePressed : input.interactPressed).toBe(true);
    controls.dispose();
  });

  it("keeps the edge of the stick clear of the attack button at 320 pixels", () => {
    const controls = new Controls(new PerspectiveCamera());
    const edges = new Map([[1, [{ position: new Vector2(170, 218), type: "down" }]]]);
    const pointers = new Map([[1, { pointerType: "touch", position: new Vector2(174, 218) }]]);
    const input = controls.update(pointers, { height: 320, width: 320 }, edges);
    expect(input.attackPressed).toBe(false);
    expect(input.move.x).toBeGreaterThan(0);
    controls.dispose();
  });
});
