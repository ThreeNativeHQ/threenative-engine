/**
 * PRD-1021: the forest river parts around the river rocks the bake placed in it.
 *
 * `riverRocks` reads the rocks straight from the baked prop package (`src/world/forest.props.json`
 * and its bucket files), and `waterCurrentAt` hands them to `WaterBodies` as obstacles. Just past
 * each rock that stands in the channel the swimmer is carried more slowly than the uniform drift it
 * had before, which `?rocks=off` keeps as the before arm.
 */
import { readFileSync } from "node:fs";
import { Heightfield } from "@threenative/core/world";
import type { IPropPackage } from "@threenative/terrain";
import { describe, expect, it } from "vitest";
import type { IBakedWorld } from "../src/render/ground/terrain.js";
import { speciesFor } from "../src/render/props/pack.js";
import { riverRocks, waterCurrentAt } from "../src/world/water.js";

const file = (name: string): Buffer =>
  readFileSync(new URL(`../src/world/${name}`, import.meta.url));
const forest = (JSON.parse(file("baked.json").toString()) as Record<string, IBakedWorld>)
  .forest as IBakedWorld;
const listing = JSON.parse(file("forest.props.json").toString()) as {
  cellSize: number;
  buckets: {
    bucket: string;
    kind: string;
    extent: unknown;
    cells: unknown;
    placements: string;
    ids: string;
  }[];
};
const pkg = {
  buckets: listing.buckets.map((bucket) => ({
    ...bucket,
    ids: JSON.parse(file(bucket.ids).toString()) as string[],
    placements: new Uint8Array(file(bucket.placements)),
    reach: new Float32Array(),
  })),
  cellSize: listing.cellSize,
} as unknown as IPropPackage;
const field = new Heightfield({
  columns: forest.resolution,
  depth: forest.size,
  heights: Float32Array.from(forest.heights),
  origin: { x: 0, z: 0 },
  rows: forest.resolution,
  width: forest.size,
});
const metres = speciesFor("forest").find((one) => one.asset === "riverrock")?.metres as number;
const river = (forest.rivers ?? [])[0] as { points: readonly (readonly number[])[]; width: number };

/** The downstream tangent of the river piece nearest (x, z). */
function downstream(x: number, z: number): [number, number] {
  let best = Number.POSITIVE_INFINITY;
  let tangent: [number, number] = [0, 0];
  for (let k = 1; k < river.points.length; k += 1) {
    const a = river.points[k - 1] as readonly number[];
    const b = river.points[k] as readonly number[];
    const d = Math.hypot((b[0] as number) - x, (b[2] as number) - z);
    if (d < best) {
      best = d;
      const length = Math.hypot(
        (b[0] as number) - (a[0] as number),
        (b[2] as number) - (a[2] as number),
      );
      tangent = [
        ((b[0] as number) - (a[0] as number)) / length,
        ((b[2] as number) - (a[2] as number)) / length,
      ];
    }
  }
  return tangent;
}

describe("the forest river around its rocks", () => {
  const rocks = riverRocks(pkg, metres);
  const before = waterCurrentAt(forest.rivers ?? [], forest.lakes ?? [], field);
  const after = waterCurrentAt(forest.rivers ?? [], forest.lakes ?? [], field, undefined, rocks);

  it("reads every river rock the bake placed, sized from the pack's species row", () => {
    expect(metres).toBe(0.8);
    expect(rocks.length).toBeGreaterThan(100);
    for (const rock of rocks) expect(rock.radius).toBeGreaterThan(0);
  });

  it("carries a swimmer more slowly just past a rock than the uniform drift did", () => {
    const ratios: number[] = [];
    for (const rock of rocks) {
      const [tx, tz] = downstream(rock.x, rock.z);
      const x = rock.x + tx * rock.radius * 2;
      const z = rock.z + tz * rock.radius * 2;
      const plain = before(x, z);
      const parted = after(x, z);
      if (!plain || !parted) continue;
      const speed = Math.hypot(plain.x, plain.z);
      if (speed > 0) ratios.push(Math.hypot(parted.x, parted.z) / speed);
    }
    expect(ratios.length).toBeGreaterThan(100);
    const mean = ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length;
    expect(mean).toBeLessThan(0.6);
  });
});
