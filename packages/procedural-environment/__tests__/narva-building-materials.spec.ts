import { describe, expect, it, vi } from "vitest";
import { building } from "../src/narva-buildings.js";
import { NarvaMesh } from "../src/narva-kit.js";

describe("Narva building surface wear", () => {
  it.each(["house", "market", "civic"])("concentrates %s masonry wear near the ground", (mode) => {
    const mesh = new NarvaMesh(1, "summer");
    const add = vi.spyOn(mesh, "add");
    building(mesh, { width: 9, height: 6, depth: 8, floors: 1 }, mode, "intact");
    const colors: [number[], number[]] = [[], []];
    for (const [slot, geometry] of add.mock.calls) {
      if (slot !== (mode === "house" ? "plaster" : "concrete")) continue;
      const p = geometry.getAttribute("position");
      const c = geometry.getAttribute("color");
      for (let i = 0; i < p.count; i++) {
        if (p.getY(i) < 0.4) colors[0].push(c.getX(i));
        if (p.getY(i) > 1.3 && p.getY(i) < 2) colors[1].push(c.getX(i));
      }
    }
    expect(colors[0].length).toBeGreaterThan(0);
    expect(colors[1].length).toBeGreaterThan(0);
    const mean = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean(colors[0])).toBeLessThan(mean(colors[1]) - 0.15);
  });
});
