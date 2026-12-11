import { Image, createCanvas } from "@napi-rs/canvas";
import { Mesh, type MeshStandardMaterial } from "three";
import { describe, expect, it, vi } from "vitest";
import { building } from "../src/narva-buildings.js";
import { NarvaMesh } from "../src/narva-kit.js";

describe("Narva exported glazing", () => {
  it("keeps dielectric reflections and pane-local dirt in the opaque PBR material", async () => {
    const kit = new NarvaMesh(1, "summer");
    const add = vi.spyOn(kit, "add");
    building(kit, { width: 9, height: 6, depth: 8, floors: 1 }, "market", "intact");
    const panes = add.mock.calls.filter(([slot]) => slot === "glass");
    expect(panes.length).toBeGreaterThan(0);
    for (const [, geometry] of panes) {
      const uv = geometry.getAttribute("uv");
      for (let i = 0; i < uv.count; i++) {
        expect(uv.getX(i)).toBeGreaterThanOrEqual(0);
        expect(uv.getX(i)).toBeLessThanOrEqual(1);
        expect(uv.getY(i)).toBeGreaterThanOrEqual(0);
        expect(uv.getY(i)).toBeLessThanOrEqual(1);
      }
    }
    const group = await kit.finish("glazing", true, "#ffffff");
    const pane = group.children.find(
      (child) => child instanceof Mesh && child.material.name === "glass",
    ) as Mesh;
    const material = pane.material as MeshStandardMaterial;
    expect(material.metalness).toBe(0);
    expect(material.transparent).toBe(false);
    expect(material.opacity).toBe(1);
    expect(material.roughnessMap).toBeTruthy();
    const canvas = createCanvas(128, 128);
    const context = canvas.getContext("2d");
    const image = material.roughnessMap?.image;
    if (!(image instanceof Image)) throw new Error("Missing baked glass roughness image");
    context.drawImage(image, 0, 0, 128, 128);
    const sample = (x: number, y: number) =>
      ((context.getImageData(x, y, 1, 1).data[1] ?? 0) / 255) * material.roughness;
    expect(sample(64, 64)).toBeLessThan(0.13);
    expect(sample(2, 2)).toBeGreaterThan(sample(64, 64) + 0.15);
  });
});
