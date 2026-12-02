import { describe, expect, it, vi } from "vitest";
import { NarvaMesh } from "../src/narva-kit.js";
import { river, yard } from "../src/narva-streets.js";

const dimensions = { width: 40, depth: 40, height: 4, floors: 1 };

describe("Narva seasonal ground", () => {
  it("keeps snow on the perimeter with a clear central play and walking area", () => {
    const kit = new NarvaMesh(31, "winter");
    const add = vi.spyOn(kit, "add");
    yard(kit, dimensions, "courtyard-winter", "intact");
    const snow = add.mock.calls.filter(([slot]) => slot === "snow");
    expect(snow.length).toBeGreaterThan(0);
    for (const [, geometry] of snow) {
      const position = geometry.getAttribute("position");
      expect(position.count).toBeGreaterThan(24);
      for (let i = 0; i < position.count; i++) {
        expect(Math.max(Math.abs(position.getX(i)), Math.abs(position.getZ(i)))).toBeGreaterThan(
          10,
        );
        expect(Math.abs(position.getX(i))).toBeLessThanOrEqual(20);
        expect(Math.abs(position.getZ(i))).toBeLessThanOrEqual(20);
      }
    }
  });

  it("gives spring thaw wet depressions while preserving tile boundaries", () => {
    const kit = new NarvaMesh(9, "thaw");
    const add = vi.spyOn(kit, "add");
    const anchor = vi.spyOn(kit, "anchor");
    yard(kit, dimensions, "ground-tile", "intact");
    expect(add.mock.calls.some(([slot]) => slot === "water")).toBe(true);
    expect(anchor).toHaveBeenCalledWith("ground-north", [0, 0, 20]);
    const soil = add.mock.calls.find(([slot]) => slot === "ground")?.[1];
    if (!soil) throw new Error("Missing soil surface");
    const position = soil.getAttribute("position");
    const top = Array.from({ length: position.count }, (_, i) => position.getY(i)).filter(
      (y) => y > -0.1,
    );
    expect(new Set(top.map((y) => y.toFixed(4))).size).toBeGreaterThan(8);
  });

  it("keeps shoreline ice out of the open river channel", () => {
    const kit = new NarvaMesh(2, "winter");
    const add = vi.spyOn(kit, "add");
    river(kit, dimensions);
    const ice = add.mock.calls.filter(([slot]) => slot === "ice");
    expect(ice.length).toBeGreaterThan(20);
    const extents = ice.map(([, geometry]) => {
      geometry.computeBoundingBox();
      if (!geometry.boundingBox) throw new Error("Missing ice bounds");
      return geometry.boundingBox;
    });
    const shoreOffsets = new Set(extents.map((box) => ((box.min.x + box.max.x) / 2).toFixed(1)));
    expect(shoreOffsets.size).toBeGreaterThan(20);
    const areas = extents.map((box) => (box.max.x - box.min.x) * (box.max.z - box.min.z));
    expect(Math.max(...areas) / Math.min(...areas)).toBeGreaterThan(8);
    for (const [i, box] of extents.entries()) {
      expect(extents.slice(i + 1).every((other) => !box.intersectsBox(other))).toBe(true);
    }
    for (const [, geometry] of ice) {
      const p = geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) {
        expect(Math.abs(p.getX(i))).toBeGreaterThan(10);
        expect(Math.abs(p.getX(i))).toBeLessThanOrEqual(20);
        expect(Math.abs(p.getZ(i))).toBeLessThanOrEqual(20);
      }
    }
  });
  it("exports mapped granular snow and a separate smoother ice material", async () => {
    const snowKit = new NarvaMesh(31, "winter");
    yard(snowKit, dimensions, "courtyard-winter", "intact");
    const snowy = await snowKit.finish("snow-proof", true, "#ffffff");
    const snow = snowy.children.find((child) => child.name === "snow") as import("three").Mesh;
    const snowMaterial = snow.material as import("three").MeshStandardMaterial;
    expect(snowMaterial.map).toBeTruthy();
    expect(snowMaterial.normalMap).toBeTruthy();
    expect(snowMaterial.roughnessMap).toBeTruthy();
    const colors = snow.geometry.getAttribute("color");
    expect(
      Array.from({ length: colors.count }, (_, i) => colors.getX(i) - colors.getZ(i)).some(
        (difference) => difference > 0.04,
      ),
    ).toBe(true);
    const iceKit = new NarvaMesh(2, "winter");
    river(iceKit, dimensions);
    const frozen = await iceKit.finish("ice-proof", true, "#ffffff");
    const ice = frozen.children.find((child) => child.name === "ice") as import("three").Mesh;
    expect(ice).toBeTruthy();
    const iceMaterial = ice.material as import("three").MeshStandardMaterial;
    expect(iceMaterial.roughness).toBeLessThan(snowMaterial.roughness);
    expect(iceMaterial.color.b).toBeGreaterThan(iceMaterial.color.r);
  });
});
