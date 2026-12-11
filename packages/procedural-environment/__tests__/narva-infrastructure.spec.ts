import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { describe, expect, it, vi } from "vitest";
import { NarvaMesh } from "../src/narva-kit.js";
import { bridge, riverbank } from "../src/narva-streets.js";

function build(mode: string, height = 5) {
  const kit = new NarvaMesh(7, "summer");
  const add = vi.spyOn(kit, "add");
  const anchor = vi.spyOn(kit, "anchor");
  const dimensions = { width: 12, height, depth: 40, floors: 1 };
  if (mode.startsWith("bridge")) bridge(kit, dimensions, mode);
  else riverbank(kit, dimensions, mode);
  const material = new MeshBasicMaterial({ side: DoubleSide });
  return { parts: add.mock.calls.map(([, geometry]) => new Mesh(geometry, material)), anchor };
}

describe("Narva bridge and embankment construction", () => {
  it("batters the embankment face back from its waterline toe", () => {
    const { parts } = build("river-bank");
    const front = (y: number) =>
      new Raycaster(new Vector3(10, y, 5), new Vector3(-1, 0, 0)).intersectObjects(parts)[0]?.point
        .x;
    expect(front(1)).toBeDefined();
    expect(front(4)).toBeLessThan((front(1) ?? 0) - 0.7);
  });
  it("meets the stair walk anchor without an extra raised sidewalk lip", () => {
    const { parts, anchor } = build("river-stairs");
    const landing = anchor.mock.calls.find(([name]) => name === "stairs-walk")?.[1];
    if (!landing) throw new Error("Missing upper landing");
    const ray = new Raycaster(new Vector3(landing[0] - 0.2, 8, 0), new Vector3(0, -1, 0));
    expect(ray.intersectObjects(parts)[0]?.point.y).toBeCloseTo(landing[1], 4);
  });
  it("provides a water-level landing before the first riser", () => {
    const { parts } = build("river-stairs");
    const ray = new Raycaster(new Vector3(5.8, 3, 0), new Vector3(0, -1, 0));
    expect(ray.intersectObjects(parts)[0]?.point.y).toBeCloseTo(0, 4);
  });
  it("carries deep longitudinal girders below the bridge slab", () => {
    const { parts } = build("bridge-pier");
    const ray = new Raycaster(new Vector3(4.5, 0, 10), new Vector3(0, 1, 0));
    const hit = ray.intersectObjects(parts)[0];
    expect(hit).toBeDefined();
    expect(hit?.point.y).toBeLessThan(3.5);
  });
});
