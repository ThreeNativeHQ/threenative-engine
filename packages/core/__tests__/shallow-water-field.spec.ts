import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ShallowWaterField } from "../src/shallow-water-field.js";

const flat = { heightAt: () => 0 };

/** Flat ground at 0 for x < 0, a 1 m bank for x >= 0. */
const bank = { heightAt: (x: number) => (x < 0 ? 0 : 1) };

/** A paraboloid basin whose rim stands at `rim` metres, flat beyond it. */
const basin = (rim: number) => ({
  heightAt: (x: number, z: number) => Math.min(rim, 0.02 * (x * x + z * z)),
});

/** The fastest x-face between two cells that both hold more than 1 cm of water. */
function fastestWetFace(water: ShallowWaterField): number {
  const n = water.resolution;
  let fastest = 0;
  for (let j = 0; j < n; j++)
    for (let i = 1; i < n; i++)
      if (
        (water.depth[j * n + i - 1] as number) > 0.01 &&
        (water.depth[j * n + i] as number) > 0.01
      )
        fastest = Math.max(fastest, Math.abs(water.velocityX[j * (n + 1) + i] as number));
  return fastest;
}

describe("ShallowWaterField", () => {
  it("conserves a released column's volume to 0.1% over 600 steps on flat ground", () => {
    const water = new ShallowWaterField({ ground: flat, resolution: 64, size: 32 });
    expect(water.source(0, 0, 3, 100)).toBe(true);
    const before = water.volume();
    expect(before).toBeCloseTo(100, 4);
    let peak = 0;
    let lowest = 0;
    for (let step = 0; step < 600; step++) {
      water.advance(1 / 60);
      lowest = Math.min(lowest, ...water.depth);
      peak = Math.max(peak, Math.abs(water.sample(8, 0)?.velocity.x ?? 0));
    }
    expect(Math.abs(water.volume() - before) / before).toBeLessThan(1e-3);
    expect(lowest).toBeGreaterThanOrEqual(0);
    // The column really spread: water reached 8 m out and moved there.
    expect(peak).toBeGreaterThan(0.1);
    expect(water.sample(0, 0)?.depth).toBeLessThan(2);
  });

  it("brings water released above a basin to rest at one level below the rim", () => {
    const rim = 5;
    const water = new ShallowWaterField({ ground: basin(rim), resolution: 64, size: 40 });
    // 300 m³ is 15% of the 1963 m³ this paraboloid holds to its rim, dropped off-centre as a
    // 1.5 m slab; the analytic level is sqrt(300 · 0.04 / π) = 1.954 m.
    water.source(-2, 1, 8, 300);
    for (let step = 0; step < 60 * 60; step++) water.advance(1 / 60);
    expect(water.volume()).toBeCloseTo(300, 2);
    const levels: number[] = [];
    const n = water.resolution;
    for (let k = 0; k < n * n; k++) {
      const depth = water.depth[k] as number;
      if (depth > 0.01) levels.push((water.bottom[k] as number) + depth);
    }
    const high = Math.max(...levels);
    const low = Math.min(...levels);
    expect(high - low).toBeLessThan(0.01);
    expect(high).toBeLessThan(rim);
    expect((high + low) / 2).toBeCloseTo(1.954, 1);
    // Rest is measured where there is water to move: a film a tenth of a millimetre deep may
    // still trickle down the bank, carrying nothing.
    expect(fastestWetFace(water)).toBeLessThan(0.02);
  });

  it("runs a dam-break bore at the Stoker speed and height (momentum advection)", () => {
    // 1 m of water at rest against 0.1 m on flat ground, released at t = 0. The exact Riemann
    // solution: a bore travels at 3.105 m/s, carrying a 0.396 m plateau behind it (Stoker 1957).
    // The exact solution has no bed friction, so neither does this run.
    const release = (advection: boolean, alongZ = false) => {
      const water = new ShallowWaterField({
        advection,
        bedDrag: 0,
        friction: 0,
        ground: flat,
        resolution: 200,
        size: 40,
      });
      const n = water.resolution;
      // Released along x, or along z so the z faces' branch carries the bore.
      const at = (k: number) => (alongZ ? water.cellZ(Math.floor(k / n)) : water.cellX(k % n));
      for (let k = 0; k < n * n; k++) water.depth[k] = at(k) < 0 ? 1 : 0.1;
      for (let step = 0; step < 120; step++) water.advance(1 / 60);
      const middle = n / 2;
      let bore = 0;
      for (let i = 0; i < n; i++) {
        const k = alongZ ? i * n + middle : middle * n + i;
        if ((water.depth[k] as number) > (0.396 + 0.1) / 2) bore = at(k);
      }
      return { bore, plateau: (alongZ ? water.sample(0, 3) : water.sample(3, 0))?.depth ?? 0 };
    };
    const carried = release(true);
    expect(carried.bore).toBeCloseTo(2 * 3.105, 0);
    expect(carried.plateau).toBeCloseTo(0.396, 1);
    const alongZ = release(true, true);
    expect(alongZ.bore).toBeCloseTo(carried.bore, 5);
    expect(alongZ.plateau).toBeCloseTo(carried.plateau, 4);
    // The named override drops the momentum term: the bore lags by more than a metre.
    expect(release(false).bore).toBeLessThan(5);
  });

  it("throws a named error for an invalid domain or a non-finite source", () => {
    expect(() => new ShallowWaterField({ ground: flat, resolution: 0, size: 10 })).toThrow(
      "ShallowWaterField.resolution",
    );
    expect(() => new ShallowWaterField({ ground: flat, resolution: 16, size: 0 })).toThrow(
      "ShallowWaterField.size",
    );
    const water = new ShallowWaterField({ ground: flat, resolution: 16, size: 10 });
    expect(() => water.source(Number.NaN, 0, 1, 1)).toThrow("ShallowWaterField.source x");
    expect(() => water.source(0, 0, 1, Number.POSITIVE_INFINITY)).toThrow(
      "ShallowWaterField.source volume",
    );
    expect(() => water.source(0, 0, 0, 1)).toThrow("ShallowWaterField.source radius");
    expect(
      () =>
        new ShallowWaterField({ ground: { heightAt: () => Number.NaN }, resolution: 4, size: 4 }),
    ).toThrow("ShallowWaterField.ground height");
  });

  it("moves the water a body displaces without creating any", () => {
    const water = new ShallowWaterField({ ground: flat, resolution: 32, size: 16 });
    water.source(0, 0, 20, 16 * 16);
    const before = water.volume();
    const body = water.displace(0, 0, 1, 2);
    for (let step = 0; step < 120; step++) water.advance(1 / 60);
    expect(water.volume()).toBeCloseTo(before, 3);
    // Water left the cells under the body, and the level around it rose.
    expect(water.sample(0, 0)?.depth).toBeLessThan(0.9);
    expect(water.sample(6, 6)?.height).toBeGreaterThan(1);
    body?.release();
    for (const value of water.occupied) expect(value).toBeCloseTo(0, 6);
  });

  it("takes back all of a displacement a recenter cut across the domain edge", () => {
    const water = new ShallowWaterField({ ground: flat, resolution: 16, size: 16 });
    // A 2 m footprint at x = 6.5 covers cells 4.5 to 8.5; after the move the edge sits at x = 6,
    // so the footprint's centre is outside and two of its columns are still inside.
    const body = water.displace(6.5, 0, 2, 1);
    expect(body).toBeDefined();
    water.recenter(-2, 0);
    expect(water.contains(6.5, 0)).toBe(false);
    const left = water.occupied.reduce((sum, value) => sum + value, 0);
    expect(left).toBeGreaterThan(0);
    body?.release();
    expect(water.occupied.reduce((sum, value) => sum + value, 0)).toBeCloseTo(0, 6);
  });

  it("releases only what one displacement wrote, after the window left and came back", () => {
    const water = new ShallowWaterField({ ground: flat, resolution: 16, size: 16 });
    const total = () => water.occupied.reduce((sum, value) => sum + value, 0) * water.dx ** 2;
    const first = water.displace(6.5, 0, 2, 1);
    // The window moves until the first footprint has scrolled out, then back: its cells return
    // empty, and a second body writes into them.
    water.recenter(-6, 0);
    water.recenter(0, 0);
    const second = water.displace(6.5, 0, 2, 1);
    const held = total();
    expect(held).toBeGreaterThan(0.5);
    first?.release();
    expect(total()).toBeCloseTo(held, 6);
    second?.release();
    expect(total()).toBeCloseTo(0, 6);
  });

  it("reads a pool's own level at its edge, and no water on the dry bank beside it", () => {
    // A 0.5 m pool on x < 0 against a 1 m bank on x > 0; cell centres at -0.5 and 0.5.
    const water = new ShallowWaterField({ ground: bank, resolution: 16, size: 16 });
    for (let k = 0; k < water.depth.length; k++) if (k % 16 < 8) water.depth[k] = 0.5;
    const shore = water.sample(-0.25, 0);
    expect(shore?.height).toBeCloseTo(0.5, 6);
    expect(shore?.depth).toBeCloseTo(0.25, 6);
    const dry = water.sample(0.25, 0);
    expect(dry?.depth).toBe(0);
    expect(dry?.height).toBeCloseTo(0.75, 6);
    expect(water.surfaceAt(0.25, 0)).toBeUndefined();
  });

  it("drains, recenters and answers the WaterBodies queries", () => {
    const water = new ShallowWaterField({ ground: flat, resolution: 16, size: 16 });
    water.source(0, 0, 20, 64);
    expect(water.drain(0, 0, 20, 32)).toBeCloseTo(32, 4);
    expect(water.volume()).toBeCloseTo(32, 4);
    expect(water.surfaceAt(0, 0)).toBeCloseTo(0.125, 5);
    expect(water.currentAt(0, 0)).toEqual({ x: 0, z: 0 });
    expect(water.sample(100, 0)).toBeUndefined();
    water.recenter(4, 0);
    expect(water.centerX).toBe(4);
    // The band that scrolled in arrives dry; what scrolled out has left.
    expect(water.surfaceAt(11.5, 0)).toBeUndefined();
    expect(water.volume()).toBeCloseTo(24, 4);
  });
});

describe("ShallowWaterField step results", () => {
  it("keeps every depth and velocity bit of a wet and dry run", () => {
    const field = new ShallowWaterField({
      ground: { heightAt: (x, z) => Math.sin(x * 0.2) * 0.4 + Math.cos(z * 0.13) * 0.3 },
      resolution: 64,
      size: 32,
    });
    field.source(-5, -5, 8, 900);
    for (let i = 0; i < 100; i++) field.advance(1 / 60);
    field.displace(2, 2, 3, 20);
    for (let i = 0; i < 400; i++) {
      field.advance(1 / 60);
      if (i % 100 === 50) field.recenter(field.centerX + 1, field.centerZ);
    }
    const hash = createHash("sha1");
    for (const cells of [field.depth, field.velocityX, field.velocityZ])
      hash.update(new Uint8Array(cells.buffer));
    expect(hash.digest("hex")).toBe("d7e0a8e3c434a9b857b64861643e5e1d7c664d39");
  });
});
