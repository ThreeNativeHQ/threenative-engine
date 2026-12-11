import { Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { building } from "../src/narva-buildings.js";
import { NarvaMesh } from "../src/narva-kit.js";

describe("Narva small building architecture", () => {
  it("keeps roof tiles off vertical house gables", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    building(mesh, { width: 9, height: 6, depth: 8, floors: 1 }, "house", "intact");
    const tiles = add.mock.calls.filter(([slot]) => slot === "tile");
    expect(tiles.length).toBeGreaterThan(0);
    for (const [, geometry] of tiles) {
      geometry.computeBoundingBox();
      // A roof slab may have a thin vertical edge, but not a full-height tiled gable.
      const positions = geometry.getAttribute("position");
      const normals = geometry.getAttribute("normal");
      const verticalY: number[] = [];
      for (let i = 0; i < positions.count; i++) {
        if (Math.abs(normals.getZ(i)) > 0.99) verticalY.push(positions.getY(i));
      }
      if (verticalY.length)
        expect(Math.max(...verticalY) - Math.min(...verticalY)).toBeLessThan(2.1);
    }
    expect(
      add.mock.calls.some(
        ([slot, geometry]) => slot === "plaster" && geometry.type === "ExtrudeGeometry",
      ),
    ).toBe(true);
  });
  it.each(["house", "market", "civic"])("recesses %s glazing behind the outer masonry", (mode) => {
    const mesh = new NarvaMesh(1, "summer");
    const box = vi.spyOn(mesh, "box");
    const add = vi.spyOn(mesh, "add");
    building(mesh, { width: 9, height: 6, depth: 8, floors: 1 }, mode, "intact");
    const glass = add.mock.calls
      .filter(([slot]) => slot === "glass")
      .map(([, geometry]) => {
        geometry.computeBoundingBox();
        return geometry.boundingBox?.getCenter(new Vector3());
      });
    expect(glass.length).toBeGreaterThan(0);
    for (const position of glass) expect(position?.z).toBeLessThan(3.88);
    expect(box.mock.calls.some(([slot]) => slot === "wood")).toBe(true);
  });
  it("sets civic glazing behind a walkable colonnade", () => {
    const mesh = new NarvaMesh(1, "summer");
    const box = vi.spyOn(mesh, "box");
    const add = vi.spyOn(mesh, "add");
    building(mesh, { width: 21, height: 6.1, depth: 11, floors: 1 }, "civic", "intact");
    const panes = add.mock.calls.filter(([slot]) => slot === "glass");
    expect(panes.length).toBeGreaterThan(0);
    for (const [, geometry] of panes) {
      geometry.computeBoundingBox();
      expect(geometry.boundingBox?.max.z).toBeLessThan(4.3);
    }
    expect(
      box.mock.calls.some(
        ([slot, size]) => slot === "concrete" && size[0] < 1 && size[2] > 0.4 && size[1] > 3,
      ),
    ).toBe(true);
  });
  it("gives house openings masonry reveals at least 35 cm deep", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    building(mesh, { width: 9, height: 6, depth: 8, floors: 1 }, "house", "intact");
    const glazing = add.mock.calls.filter(([slot]) => slot === "glass");
    expect(glazing.length).toBeGreaterThan(0);
    for (const [, geometry] of glazing) {
      geometry.computeBoundingBox();
      expect(geometry.boundingBox?.max.z).toBeLessThan(3.65);
    }
    expect(
      add.mock.calls.filter(([slot, geometry]) => {
        geometry.computeBoundingBox();
        return (
          slot === "plaster" &&
          geometry.boundingBox &&
          geometry.boundingBox.max.z - geometry.boundingBox.min.z >= 0.45
        );
      }).length,
    ).toBeGreaterThan(6);
  });
  it.each(["house", "civic", "market"])(
    "constructs recessed openings on both sides and rear of %s",
    (mode) => {
      const mesh = new NarvaMesh(1, "summer");
      const box = vi.spyOn(mesh, "box");
      const add = vi.spyOn(mesh, "add");
      building(mesh, { width: 9, height: 6, depth: 8, floors: 1 }, mode, "intact");
      const glass = add.mock.calls
        .filter(([slot]) => slot === "glass")
        .map(([, geometry]) => {
          geometry.computeBoundingBox();
          return geometry.boundingBox?.getCenter(new Vector3());
        });
      for (const side of [-1, 1])
        expect(glass.some((position) => position && side * position.x > 4)).toBe(true);
      expect(glass.some((position) => position && position.z < -3.5)).toBe(true);
      if (mode === "house") {
        expect(
          box.mock.calls.filter(
            ([slot, size]) => slot === "concrete" && size[1] > 2 && size[2] > 7,
          ),
        ).toHaveLength(0);
      }
    },
  );
});
