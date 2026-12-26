import { type Mesh, Scene } from "three";
import { afterEach, describe, expect, it } from "vitest";
import { isComputeDriven } from "../src/compute-driven.js";
import { type DistantSmokeEffect, createDistantSmoke } from "../src/vfx/index.js";

const alive: DistantSmokeEffect[] = [];
const smoke = (...options: Parameters<typeof createDistantSmoke>) => {
  const made = createDistantSmoke(...options);
  alive.push(made);
  return made;
};
const card = (effect: DistantSmokeEffect) => effect.children[0] as Mesh;
afterEach(() => {
  for (const effect of alive.splice(0)) effect.dispose();
});

describe("distant smoke", () => {
  it("is one draw of two triangles on the game clock", () => {
    const column = smoke();
    expect(isComputeDriven(column)).toBe(true);
    expect(column.children).toHaveLength(1);
    expect(card(column).geometry.index?.count).toBe(6);
  });

  it("scales with height and size, up to where the last puff fades", () => {
    expect(smoke({ height: 100 }).reach).toBeCloseTo(116.7);
    expect(smoke({ height: 100, size: 2 }).reach).toBeCloseTo(233.4);
  });

  it("thins out after the fire dies, comes back, and seeks", () => {
    const column = smoke();
    column.update(10).extinguish().update(17);
    expect(column.lit).toBe(false);
    expect(card(column).visible).toBe(true);
    column.update(25);
    expect(card(column).visible).toBe(false);
    column.ignite().update(32);
    expect(card(column).visible).toBe(true);
    column.reset();
    expect([column.time, column.lit]).toEqual([0, true]);
  });

  it("draws nothing at amount 0, and changes while it runs", () => {
    const column = smoke({ amount: 0 });
    expect(card(column).visible).toBe(false);
    column.set({ amount: 1.5, palette: { lit: [1, 0, 0], shade: [0, 0, 0] }, wind: [0, 40] });
    expect(card(column).visible).toBe(true);
  });

  it("names a wrong option", () => {
    expect(() => createDistantSmoke({ height: 0 })).toThrow(/height/u);
    expect(() => createDistantSmoke({ amount: 3 })).toThrow(/amount/u);
    expect(() => createDistantSmoke({ wind: [Number.NaN, 0] })).toThrow(/wind/u);
  });

  it("leaves the scene when released", () => {
    const column = smoke();
    const scene = new Scene().add(column);
    column.dispose();
    column.dispose();
    expect(scene.children).toEqual([]);
  });
});
