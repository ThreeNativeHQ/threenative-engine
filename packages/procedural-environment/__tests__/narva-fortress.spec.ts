import { Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { landmark } from "../src/narva-buildings.js";
import { NarvaMesh } from "../src/narva-kit.js";

describe("Narva fortress masonry", () => {
  it("keeps a broad gate passage clear through the full wall depth", async () => {
    const kit = new NarvaMesh(7, "summer");
    landmark(kit, { width: 11, height: 8.2, depth: 4.5, floors: 1 }, "gatehouse", "intact");
    const group = await kit.finish("gate", false, "#ffffff");
    group.updateMatrixWorld(true);
    for (const x of [-1.5, 0, 1.5]) {
      const ray = new Raycaster(new Vector3(x, 1.5, 5), new Vector3(0, 0, -1));
      expect(ray.intersectObject(group, true)).toHaveLength(0);
    }
  });

  it("breaches the ruined wall silhouette while retaining tall connecting ends", async () => {
    const kit = new NarvaMesh(7, "summer");
    landmark(kit, { width: 16, height: 7.5, depth: 2.9, floors: 1 }, "rampart-ruined", "ruined");
    const group = await kit.finish("ruin", false, "#ffffff");
    group.updateMatrixWorld(true);
    const top = (x: number) => {
      const ray = new Raycaster(new Vector3(x, 12, 0), new Vector3(0, -1, 0));
      const hit = ray.intersectObject(group, true)[0];
      if (!hit) throw new Error("Missing wall foundation");
      return hit.point.y;
    };
    expect(top(0)).toBeLessThan(2);
    expect(top(-7.7)).toBeGreaterThan(5.5);
    expect(top(7.7)).toBeGreaterThan(5.5);
  });
});
