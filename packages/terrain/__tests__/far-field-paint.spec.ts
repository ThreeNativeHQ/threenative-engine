import { HeightfieldCollar } from "@threenative/core/world";
import { BufferAttribute } from "three";
import { expect, it, vi } from "vitest";
import { collarSampler } from "../src/package/far-field.js";

const collar = new HeightfieldCollar({
  resolution: 65,
  size: 128,
  rings: 32,
  ringDistance: (ring) => (ring / 32) * 600,
  walkBand: 64,
  height: () => 4,
});

it("paints a far tree's quad through the array, with no engine setX per corner", () => {
  const count = collar.geometry.getAttribute("position").count;
  const canopy = new BufferAttribute(new Float32Array(count), 1);
  const setX = vi.spyOn(canopy, "setX");
  collarSampler(collar).paint(canopy, 300, 10, 0.75);
  const quad = collar.locate(300, 10);
  expect(quad).toBeDefined();
  if (quad === undefined) return;
  const corners = [
    collar.index(quad.lower, quad.from),
    collar.index(quad.lower, quad.to),
    collar.index(quad.upper, quad.from),
    collar.index(quad.upper, quad.to),
  ];
  for (const index of corners) expect(canopy.getX(index)).toBe(0.75);
  expect(Array.from(canopy.array).reduce((sum, value) => sum + value, 0)).toBeCloseTo(
    0.75 * new Set(corners).size,
  );
  expect(setX).not.toHaveBeenCalled();
});

it("keeps the raise-only rule: a lower value leaves a painted corner as it was", () => {
  const count = collar.geometry.getAttribute("position").count;
  const canopy = new BufferAttribute(new Float32Array(count), 1);
  const sampler = collarSampler(collar);
  sampler.paint(canopy, 300, 10, 1);
  sampler.paint(canopy, 300, 10, 0.25);
  const quad = collar.locate(300, 10);
  if (quad === undefined) throw new Error("no quad");
  expect(canopy.getX(collar.index(quad.lower, quad.from))).toBe(1);
});
