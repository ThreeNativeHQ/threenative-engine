import { PlaneGeometry } from "three";
import { expect, it, vi } from "vitest";
import { planeGrid } from "../src/plane-grid.js";

function grid() {
  const g = new PlaneGeometry(1, 1, 2, 2);
  const p = g.getAttribute("position");
  for (let i = 0; i < 9; i++)
    p.setXYZ(
      i,
      i % 3 === 0 ? -5 : i % 3 === 1 ? -3 : 7,
      i === 4 ? 8 : 0,
      i < 3 ? -10 : i < 6 ? 0 : 4,
    );
  return g;
}
it("samples both triangles of stretched cells, including live edits and edge extrapolation", () => {
  const g = grid();
  const a = planeGrid(g);
  expect(planeGrid(g)).toBe(a);
  expect(a.surfaceAt(-4, -5)).toBe(0);
  expect(a.surfaceAt(-3.5, -2.5)).toBe(4);
  expect(a.surfaceAt(-3, 0)).toBe(8);
  expect(a.surfaceAt(2, 1)).toBe(2);
  g.getAttribute("position").setY(4, 12);
  expect(a.surfaceAt(2, 1)).toBe(3);
  expect(a.surfaceAt(-3, 0)).toBe(12);
  expect(a.surfaceAt(-3, 8)).toBe(-12);
});
it("includes both cells touching a row boundary without attribute reads each frame", () => {
  const g = grid();
  const a = planeGrid(g);
  const read = vi.spyOn(g.getAttribute("position"), "getZ");
  expect(a.rowsBetween(-20, -11)).toEqual({ start: 0, end: 0 });
  expect(a.rowsBetween(0, 0)).toEqual({ start: 0, end: 2 });
  expect(a.rowsBetween(1, 4)).toEqual({ start: 1, end: 2 });
  expect(a.rowsBetween(5, 10)).toEqual({ start: 2, end: 2 });
  expect(read).not.toHaveBeenCalled();
});
it("retains row windows, rebuilds after index changes, and restores the full index", () => {
  const g = new PlaneGeometry(200, 4, 200, 4).rotateX(-Math.PI / 2);
  const full = g.index;
  if (!full) throw new Error("expected index");
  const a = planeGrid(g);
  const eye = { x: 0, z: 3 };
  a.clipRows(1, 3, eye, -1, 1, 2);
  const partial = g.index;
  if (!partial) throw new Error("expected clip");
  expect(partial).not.toBe(full);
  expect(g.drawRange.count).toBeLessThan(200 * 2 * 6);
  const version = partial.version;
  a.clipRows(1, 3, eye, -1, 1, 2);
  expect(partial.version).toBe(version);
  full.needsUpdate = true;
  a.clipRows(1, 3, eye, -1, 1, 2);
  expect(partial.version).toBe(version + 1);
  a.clipRows(1, 3, eye, Number.NEGATIVE_INFINITY, 1, 2);
  expect(g.index).toBe(full);
  expect(g.drawRange).toEqual({ start: 1200, count: 2400 });
});
it("refuses collapsed grid axes", () => {
  const g = grid();
  g.getAttribute("position").setX(1, -5);
  expect(() => planeGrid(g)).toThrow(/increasing/);
});
it("keeps exact bin boundaries in the preceding cell", () => {
  const g = new PlaneGeometry(16, 2, 16, 2).rotateX(-Math.PI / 2);
  const a = planeGrid(g);
  for (let i = 1; i < 16; i++) {
    expect(a.columnAt(i - 8)).toBe(i - 1);
    expect(a.columnAt(i - 8 + 1e-10)).toBe(i);
  }
});
