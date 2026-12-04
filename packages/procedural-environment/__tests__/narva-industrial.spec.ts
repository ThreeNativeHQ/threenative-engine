import { describe, expect, it, vi } from "vitest";
import { industrial } from "../src/narva-dressing.js";
import { NarvaMesh } from "../src/narva-kit.js";

const dimensions = { width: 2.85, height: 3.93, depth: 13, floors: 1 };

describe("Narva rail construction", () => {
  it("builds tank cars from metal with paired load-bearing bogies", () => {
    const kit = new NarvaMesh(7, "summer");
    const add = vi.spyOn(kit, "add");
    const box = vi.spyOn(kit, "box");
    const anchor = vi.spyOn(kit, "anchor");
    industrial(kit, dimensions, "tank-car");
    expect(add.mock.calls.some(([slot]) => slot === "concrete")).toBe(false);
    const frames = box.mock.calls.filter(
      ([slot, size, center]) =>
        slot === "steel" && size[2] > 1.5 && size[2] < 2.5 && center[1] < 0.8,
    );
    expect(frames.length).toBeGreaterThanOrEqual(4);
    expect(anchor).toHaveBeenCalledWith("coupler-north", [0, 0.82, 6.5]);
    expect(anchor).toHaveBeenCalledWith("coupler-south", [0, 0.82, -6.5], Math.PI);
  });

  it("gives boxcar sliding doors raised handles and a longer travel rail", () => {
    const kit = new NarvaMesh(7, "summer");
    const box = vi.spyOn(kit, "box");
    industrial(kit, dimensions, "boxcar");
    const handles = box.mock.calls.filter(
      ([slot, size, center]) =>
        slot === "steel" &&
        Math.abs(center[0]) > dimensions.width / 2 + 0.1 &&
        size[1] > 0.25 &&
        size[1] < 0.6 &&
        size[2] < 0.1,
    );
    expect(handles.length).toBe(2);
    const rails = box.mock.calls.filter(
      ([slot, size, center]) =>
        slot === "steel" &&
        Math.abs(center[0]) > dimensions.width / 2 &&
        size[2] > dimensions.depth * 0.4,
    );
    expect(rails.length).toBeGreaterThanOrEqual(2);
  });

  it("supports cross-spanning pipework on the reference pipe gantry", () => {
    const kit = new NarvaMesh(7, "summer");
    const add = vi.spyOn(kit, "add");
    const anchor = vi.spyOn(kit, "anchor");
    industrial(kit, { ...dimensions, width: 9, height: 7, depth: 10 }, "gantry");
    const pipes = add.mock.calls.filter(([, geometry]) => {
      if (geometry.type !== "CylinderGeometry") return false;
      geometry.computeBoundingBox();
      const bounds = geometry.boundingBox;
      return bounds && bounds.max.x - bounds.min.x > 8 && bounds.min.y > 5;
    });
    expect(pipes.length).toBe(3);
    expect(anchor).toHaveBeenCalledWith("beam-top", [0, 7.105, 0]);
  });

  it("joins a curved roof to framed boxcar ends", () => {
    const kit = new NarvaMesh(7, "summer");
    const add = vi.spyOn(kit, "add");
    industrial(kit, dimensions, "boxcar");
    const roof = add.mock.calls.find(([slot]) => slot === "roof");
    expect(roof?.[1].type).toBe("ExtrudeGeometry");
    const ends = add.mock.calls.filter(
      ([slot, geometry]) => slot === "paint" && geometry.type === "ExtrudeGeometry",
    );
    expect(ends.length).toBe(2);
  });

  it("mates open-ended tanker barrel to formed caps and curved saddle plates", () => {
    const kit = new NarvaMesh(7, "summer");
    const add = vi.spyOn(kit, "add");
    industrial(kit, dimensions, "tank-car");
    const barrel = add.mock.calls.find(([, geometry]) => {
      const parameters = (geometry as import("three").CylinderGeometry).parameters;
      return (
        geometry.type === "CylinderGeometry" && parameters.radiusTop > 1 && parameters.height > 8
      );
    });
    expect((barrel?.[1] as import("three").CylinderGeometry).parameters.openEnded).toBe(true);
    expect(
      add.mock.calls.filter(
        ([slot, geometry]) => slot === "rust" && geometry.type === "ExtrudeGeometry",
      ).length,
    ).toBe(2);
  });
});
