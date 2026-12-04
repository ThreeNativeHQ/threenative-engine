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
  it.each(["damaged", "ruined"] as const)(
    "leaves a localized trough in %s floor silhouettes",
    (state) => {
      for (const floors of [5, 9]) {
        const mesh = new NarvaMesh(1, "summer");
        const add = vi.spyOn(mesh, "add");
        apartment(mesh, { ...dimensions, floors }, state, "apartment");
        const bays = Math.round(dimensions.width / 3.55);
        const bayWidth = dimensions.width / bays;
        const levels = Array<number>(bays).fill(0);
        for (const [slot, geometry] of add.mock.calls) {
          if (slot !== "aggregate") continue;
          geometry.computeBoundingBox();
          const b = geometry.boundingBox;
          if (!b || b.max.y - b.min.y > 0.25 || b.max.x - b.min.x < bayWidth * 0.8) continue;
          const i = Math.floor(((b.min.x + b.max.x) / 2 + dimensions.width / 2) / bayWidth);
          if (i >= 0 && i < bays) levels[i] = Math.max(levels[i] ?? 0, b.min.y);
        }
        expect(
          levels.some(
            (y, i) =>
              i > 0 &&
              i < bays - 1 &&
              y < (levels[i - 1] ?? Number.NEGATIVE_INFINITY) &&
              y < (levels[i + 1] ?? Number.NEGATIVE_INFINITY),
          ),
        ).toBe(true);
      }
    },
  );
  it("retains rear support while removing slab fronts and leaning a remnant into the breach", () => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    apartment(mesh, dimensions, "ruined", "apartment");
    const measured = add.mock.calls.map(([slot, geometry]) => {
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      if (!bounds) throw new Error("Missing geometry bounds");
      return { slot, type: geometry.type, bounds };
    });
    const slabs = measured.filter(
      ({ slot, type, bounds }) =>
        slot === "aggregate" && type === "ExtrudeGeometry" && bounds.min.y > 2,
    );
    expect(
      slabs.some(({ bounds }) => bounds.max.z < 0 && bounds.min.z <= -dimensions.depth * 0.49),
    ).toBe(true);
    const leaned = slabs.filter(
      ({ bounds }) => bounds.max.y - bounds.min.y > dimensions.height * 0.7,
    );
    expect(leaned.length).toBeGreaterThan(0);
    const horizontal = measured.filter(
      ({ slot, bounds }) => slot === "aggregate" && bounds.max.y - bounds.min.y < 0.25,
    );
    for (const { bounds } of leaned) {
      const tip = bounds.min.y;
      const x = (bounds.min.x + bounds.max.x) / 2;
      expect(
        horizontal.some(
          ({ bounds: floor }) =>
            floor.min.x <= x &&
            floor.max.x >= x &&
            floor.min.y <= tip + 0.001 &&
            floor.max.y >= tip - 0.001 &&
            floor.min.z <= bounds.min.z &&
            floor.max.z >= bounds.max.z,
        ),
      ).toBe(true);
    }
    for (const { bounds } of slabs.filter(({ bounds }) => bounds.max.y - bounds.min.y < 0.25)) {
      expect(bounds.min.z).toBeLessThanOrEqual(-dimensions.depth * 0.49);
    }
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
