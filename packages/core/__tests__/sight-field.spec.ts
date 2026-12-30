import { PlaneGeometry } from "three";
import { describe, expect, it } from "vitest";
import { planeGrid } from "../src/plane-grid.js";
import { type ISightBox, SightField } from "../src/sight-field.js";

let seed = 7;
const random = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};
const between = (low: number, high: number) => low + (high - low) * random();

/** A plane in XZ with cells that grow away from the center, as a game's shore terrain has. */
function terrain() {
  const plane = new PlaneGeometry(2, 2, 60, 50);
  plane.rotateX(-Math.PI / 2);
  const p = plane.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    p.setXYZ(
      i,
      100 * Math.sign(x) * Math.abs(x) ** 1.4,
      4 * random(),
      80 * Math.sign(z) * Math.abs(z) ** 1.3,
    );
  }
  return plane;
}

const SPECIAL = { minX: -20, maxX: 10, minZ: 5, maxZ: 25 };
const special = (x: number, z: number) => 2 + Math.sin(x) + Math.cos(z);

/** The straight answer: every box, every sample. */
function sees(
  boxes: readonly ISightBox[],
  hidden: string,
  ground: (x: number, z: number) => number,
  floor: number,
  [ax, ay, az, bx, by, bz]: readonly [number, number, number, number, number, number],
) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  for (const { x, z, halfX, halfZ, top, yaw = 0, group } of boxes) {
    if (group === hidden) continue;
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    const u = (x - ax) * c - (z - az) * s;
    const v = (x - ax) * s + (z - az) * c;
    const du = dx * c - dz * s || 1e-10;
    const dv = dx * s + dz * c || 1e-10;
    const near = Math.max(0, u / du - halfX / Math.abs(du), v / dv - halfZ / Math.abs(dv));
    const far = Math.min(1, u / du + halfX / Math.abs(du), v / dv + halfZ / Math.abs(dv));
    if (near <= far && ay + dy * (dy < 0 ? far : near) <= ground(x, z) + top) return false;
  }
  const steps = Math.ceil(Math.hypot(dx, dz) * 4);
  for (let i = 1; i < steps; i++) {
    const f = i / steps;
    if (ay + dy * f <= Math.max(floor, ground(ax + dx * f, az + dz * f))) return false;
  }
  return true;
}

describe("SightField", () => {
  it("answers as a full scan of boxes and terrain does, also after an edit of the heights", () => {
    const grid = terrain();
    const field = new SightField({ floor: 0 });
    const boxes: ISightBox[] = Array.from({ length: 600 }, (_, i) => ({
      x: between(-110, 110),
      z: between(-90, 90),
      halfX: between(0.2, 4),
      halfZ: between(0.2, 2),
      top: i % 9 === 0 ? Number.POSITIVE_INFINITY : between(0.2, 3),
      ...(i % 3 ? { yaw: between(-3, 3) } : {}),
      ...(i % 4 ? {} : { group: i % 8 ? "door" : "gate" }),
    }));
    for (const box of boxes) field.add(box);
    field.setGround([{ grid, minX: -100, maxX: 100, minZ: -80, maxZ: 80 }], special, [SPECIAL]);
    field.show("gate", false);
    const ground = (x: number, z: number) =>
      Math.abs(x) <= 100 &&
      Math.abs(z) <= 80 &&
      !(x >= SPECIAL.minX && x <= SPECIAL.maxX && z >= SPECIAL.minZ && z <= SPECIAL.maxZ)
        ? planeGrid(grid).surfaceAt(x, z)
        : special(x, z);
    let clear = 0;
    const compare = () => {
      for (let i = 0; i < 4000; i++) {
        const x = between(-105, 105);
        const z = between(-85, 85);
        const line = [
          x,
          between(3, 9),
          z,
          x + between(-25, 25),
          between(3, 9),
          i % 50 ? z + between(-25, 25) : z,
        ] as const;
        const expected = sees(boxes, "gate", ground, 0, line);
        expect(field.clear(...line), line.join()).toBe(expected);
        if (expected) clear++;
      }
    };
    compare();
    const p = grid.getAttribute("position");
    for (let i = 0; i < p.count; i += 3) p.setY(i, 6 * random());
    compare();
    expect(clear).toBeGreaterThan(800);
    expect(clear).toBeLessThan(7200);
  });

  it("sees over flat ground without a terrain, and refuses a box that is no box", () => {
    const field = new SightField();
    field.add({ x: 0, z: 0, halfX: 1, halfZ: 1, top: 2 });
    expect(field.clear(-5, 1, 0, 5, 1, 0)).toBe(false);
    expect(field.clear(-5, 3, 0, 5, 3, 0)).toBe(true);
    expect(() => field.add({ x: Number.NaN, z: 0, halfX: 1, halfZ: 1, top: 2 })).toThrow(/finite/);
  });
});
