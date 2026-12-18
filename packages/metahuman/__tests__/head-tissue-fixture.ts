import { BoxGeometry } from "three";
import { headIndex, headValue } from "../src/head/indexed.js";

export function box() {
  const g = new BoxGeometry(122, 96, 22);
  const vertices = g.getAttribute("position");
  const lookup = new Map<string, number>();
  const positions: number[] = [];
  const ids = Array.from({ length: vertices.count }, (_, i) => {
    const xyz = [vertices.getX(i), vertices.getY(i), vertices.getZ(i)];
    const key = xyz.join(",");
    if (!lookup.has(key)) {
      lookup.set(key, positions.length / 3);
      positions.push(...xyz);
    }
    return headValue(lookup.get(key));
  });
  return {
    positions: Float32Array.from(positions),
    triangles: Uint32Array.from(headValue(g.index ?? undefined).array, (i) => headIndex(ids, i)),
  };
}

export function template() {
  const anchor = new Float32Array(24_049 * 3);
  const triangles = [];
  const set = (i: number, x: number, y: number, z: number) =>
    anchor.set([x / 1000, (1600 + y) / 1000, z / 1000], i * 3);
  for (let y = 0; y < 18; y++)
    for (let x = 0; x < 23; x++) {
      const i = y * 23 + x;
      const u = 6 * x - 66;
      set(i, u, 6 * y - 30, 105 - 0.002 * u * u);
      if (x && y) triangles.push(i - 24, i - 23, i, i - 24, i, i - 1);
    }
  for (const [i, x, y, z] of [
    [9921, 68, -15, 80],
    [15919, -68, -15, 80],
    [5003, 30, 28, 106],
    [1932, -30, 28, 106],
    [22907, 30, -16, 104],
    [19894, -30, -16, 104],
    [2949, 5, 64, 104],
    [16044, 0, 31, 113],
    [15850, 0, 14, 113],
    [3891, 47, 7, 109],
    [4019, 17, 7, 109],
    [4050, 30, 13, 112],
    [7636, 30, 1, 110],
    [820, -47, 7, 109],
    [948, -17, 7, 109],
    [979, -30, 13, 112],
    [13612, -30, 1, 110],
  ] as const)
    set(i, x, y, z);
  return { anchor, triangles: Uint32Array.from(triangles) };
}
