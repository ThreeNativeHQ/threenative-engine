import { type Mesh, Raycaster, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { streetscape } from "../src/narva-dressing.js";
import { NarvaMesh } from "../src/narva-kit.js";

const dimensions = { width: 0.55, height: 2.4, depth: 0.13, floors: 1 };

describe("Narva street furniture construction", () => {
  it("gives a crossing sign an independent blue face and raised pedestrian symbol", async () => {
    const kit = new NarvaMesh(1, "summer");
    streetscape(kit, dimensions, "crossing-sign");
    const group = await kit.finish("sign", false, "#ffffff");
    expect(group.children.some((child) => child.name === "sign-blue")).toBe(true);
    group.updateMatrixWorld(true);
    const head = new Raycaster(new Vector3(0, 2.174, 1), new Vector3(0, 0, -1));
    const hits = head.intersectObjects(group.children);
    expect((hits[0]?.object as Mesh)?.name).toBe("void");
    expect(hits[0]?.point.z).toBeGreaterThan(0.13);
  });

  it("protects signal lenses with projecting overhead shades", async () => {
    const kit = new NarvaMesh(1, "summer");
    streetscape(kit, { ...dimensions, width: 0.27, height: 3.5, depth: 0.24 }, "traffic-signal");
    const group = await kit.finish("signal", false, "#ffffff");
    group.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(0, 3.5, 0.34), new Vector3(0, -1, 0));
    const hits = ray.intersectObjects(group.children);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]?.point.y).toBeGreaterThan(3.38);
    expect(group.children.some((child) => child.name === "signal-red")).toBe(true);
  });
});
