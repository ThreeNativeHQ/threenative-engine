import { Box3, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { landmark } from "../src/narva-buildings.js";
import { buildFortressHill } from "../src/narva-fortress.js";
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

describe("Narva fortress precinct", () => {
  it.each([
    [100, 100, 8],
    [80, 120, 10],
  ])("seats a plateau and approach on a %s by %s m hill", async (width, depth, height) => {
    const group = await buildFortressHill({
      width,
      depth,
      height,
      seed: 7,
      season: "thaw",
      finish: "solid",
      tint: "#ffffff",
    });
    group.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(group);
    expect(bounds.min.y).toBeCloseTo(0, 5);
    expect(bounds.max.y).toBeCloseTo(height, 5);
    expect(bounds.min.x).toBeGreaterThanOrEqual(-width / 2 - 0.001);
    expect(bounds.max.x).toBeLessThanOrEqual(width / 2 + 0.001);
    expect(bounds.min.z).toBeGreaterThanOrEqual(-depth / 2 - 0.001);
    expect(bounds.max.z).toBeLessThanOrEqual(depth / 2 + 0.001);
    expect(group.getObjectByName("base")?.position.toArray()).toEqual([0, 0, 0]);
    expect(group.getObjectByName("plateau")?.position.toArray()).toEqual([0, height, 0]);
    expect(group.getObjectByName("approach-base")?.position.toArray()).toEqual([
      0,
      0,
      depth * 0.49,
    ]);
    for (const x of [-0.35, 0, 0.35])
      for (const z of [-0.27, 0, 0.27]) {
        const ray = new Raycaster(
          new Vector3(x * width, height + 2, z * depth),
          new Vector3(0, -1, 0),
        );
        expect(ray.intersectObject(group, true)[0]?.point.y).toBeCloseTo(height, 4);
      }
    const steps = Math.ceil(height / 0.18);
    for (const step of [0, Math.floor(steps / 2), steps - 1]) {
      const z = depth * 0.49 - ((step + 0.5) * depth * 0.21) / steps;
      const ray = new Raycaster(new Vector3(0, height + 2, z), new Vector3(0, -1, 0));
      expect(ray.intersectObject(group, true)[0]?.point.y).toBeCloseTo(
        ((step + 1) * height) / steps,
        4,
      );
    }
    const curtains = group.children.filter((child) =>
      child.name.startsWith("fortress-lower-curtain-"),
    );
    expect(curtains.length).toBeGreaterThanOrEqual(9);
    for (const direction of [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 0, -1)]) {
      const ray = new Raycaster(new Vector3(0, height * 0.3, 0), direction);
      expect(ray.intersectObjects(curtains, true).length).toBeGreaterThan(0);
    }
    expect(group.userData.sourceRecipe).toMatchObject({ form: "mesa", biome: "hills" });
  });
});
