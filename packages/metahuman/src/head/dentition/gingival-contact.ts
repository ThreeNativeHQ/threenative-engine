import { headIndex } from "../indexed.js";
import type { IDentalArch } from "./types.js";

// Positions are in metres; store contact distances in millimetres.
export function gingivalContact(
  positions: Float64Array,
  tissue: Float32Array,
  arches: readonly IDentalArch[],
) {
  const band = 1.35;
  const scale = 1000 / band;
  const side = 72;
  const depth = 48;
  const first = new Int32Array(side * side * depth);
  const next = new Int32Array(positions.length / 3);
  const coord = (value: number, origin: number, size: number) =>
    Math.min(size - 1, Math.max(0, Math.floor((value - origin) * scale) + size / 2));
  const cell = (x: number, y: number, z: number) => x + side * (z + side * y);
  for (const { start, gums, wall } of arches) {
    first.fill(-1);
    for (let id = gums; id < wall; id++) {
      const at = id * 3;
      const key = cell(
        coord(headIndex(positions, at), 0, side),
        coord(headIndex(positions, at + 1), 1.536, depth),
        coord(headIndex(positions, at + 2), 0.092, side),
      );
      next[id] = headIndex(first, key);
      first[key] = id;
      tissue[id * 4 + 3] = band ** 2;
    }
    for (let id = start; id < gums; id++) {
      let best = band ** 2;
      if (headIndex(tissue, id * 4 + 1) > 0.13) {
        const at = id * 3;
        const x = headIndex(positions, at);
        const y = headIndex(positions, at + 1);
        const z = headIndex(positions, at + 2);
        const cx = coord(x, 0, side);
        const cy = coord(y, 1.536, depth);
        const cz = coord(z, 0.092, side);
        for (let i = Math.max(0, cy - 1); i <= Math.min(depth - 1, cy + 1); i++)
          for (let j = Math.max(0, cz - 1); j <= Math.min(side - 1, cz + 1); j++)
            for (let k = Math.max(0, cx - 1); k <= Math.min(side - 1, cx + 1); k++)
              for (
                let gum = headIndex(first, cell(k, i, j));
                gum >= 0;
                gum = headIndex(next, gum)
              ) {
                const at = gum * 3;
                const squared =
                  ((x - headIndex(positions, at)) ** 2 +
                    (y - headIndex(positions, at + 1)) ** 2 +
                    (z - headIndex(positions, at + 2)) ** 2) *
                  1e6;
                best = Math.min(best, squared);
                tissue[gum * 4 + 3] = Math.min(headIndex(tissue, gum * 4 + 3), squared);
              }
      }
      tissue[id * 4 + 3] = Math.sqrt(best);
    }
    for (let id = gums; id < wall; id++)
      tissue[id * 4 + 3] = Math.sqrt(headIndex(tissue, id * 4 + 3));
  }
}
