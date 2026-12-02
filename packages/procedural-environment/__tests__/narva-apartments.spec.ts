import { describe, expect, it, vi } from "vitest";
import { apartment } from "../src/narva-buildings.js";
import { NarvaMesh } from "../src/narva-kit.js";

const dimensions = { width: 24, height: 3, depth: 9, floors: 5 };
describe("Narva apartment construction", () => {
  it("keeps fine blind stripes out of apartment window panes", () => {
    const mesh = new NarvaMesh(1, "summer");
    const box = vi.spyOn(mesh, "box");
    apartment(mesh, dimensions, "intact", "apartment");
    expect(
      box.mock.calls.filter(([slot, size]) => slot === "frame" && size[1] < 0.02),
    ).toHaveLength(0);
  });
  it("exposes fractured internal masonry instead of identical half-height room boxes", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    apartment(mesh, dimensions, "ruined", "apartment");
    const partitions = add.mock.calls.filter(
      ([slot, geometry]) => slot === "brick" && geometry.type === "ExtrudeGeometry",
    );
    expect(
      partitions.some(([, geometry]) => {
        geometry.computeBoundingBox();
        return (
          (geometry.boundingBox?.min.y ?? 0) > 2 &&
          (geometry.boundingBox?.max.y ?? 0) - (geometry.boundingBox?.min.y ?? 0) > 1
        );
      }),
    ).toBe(true);
  });
  it("fractures the long transverse walls through their thickness", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    apartment(mesh, dimensions, "ruined", "apartment");
    expect(
      add.mock.calls.some(([slot, geometry]) => {
        if (slot !== "concrete" || geometry.type !== "ExtrudeGeometry") return false;
        geometry.computeBoundingBox();
        const bounds = geometry.boundingBox;
        return (
          bounds &&
          bounds.max.x - bounds.min.x < 0.3 &&
          bounds.max.z - bounds.min.z > 5 &&
          bounds.max.y - bounds.min.y > 1
        );
      }),
    ).toBe(true);
  });
  it("concentrates collapsed rubble beneath the failed end rather than every bay equally", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    apartment(mesh, dimensions, "ruined", "apartment");
    let failedEnd = 0;
    let survivingEnd = 0;
    for (const [, geometry] of add.mock.calls) {
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      if (!bounds || bounds.max.y > 2 || bounds.max.z < 5.5) continue;
      const x = (bounds.min.x + bounds.max.x) / 2;
      if (x < -6) failedEnd++;
      if (x > 6) survivingEnd++;
    }
    expect(failedEnd).toBeGreaterThan(survivingEnd * 2);
  });
});
