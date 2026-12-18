import { Vector3 } from "three";
import { headIndex } from "../indexed.js";
import { sat, smooth } from "./surface.js";
/**
 * Bind two-ring socket occlusion on a welded portrait mesh, then sample its posed positions.
 * @requires npm i @threenative/metahuman
 * @situation approximate periocular tissue shadowing from the actual rolling lid geometry
 * @example const occlusion = bindPeriocular(rest, triangles)(posed);
 */
export function bindPeriocular(rest: Float32Array, triangles: ArrayLike<number>) {
  if (rest.length % 3 || triangles.length % 3 || !rest.every(Number.isFinite))
    throw new RangeError("Invalid periocular mesh");
  const count = rest.length / 3;
  const adjacent = Array.from({ length: count }, () => new Set<number>());
  const fans = Array.from({ length: count }, () => [] as number[]);
  for (let i = 0; i < triangles.length; i += 3) {
    const a = headIndex(triangles, i);
    const b = headIndex(triangles, i + 1);
    const c = headIndex(triangles, i + 2);
    if ([a, b, c].some((id) => !Number.isInteger(id) || id < 0 || id >= count))
      throw new RangeError("Invalid periocular triangle");
    for (const [root, left, right] of [
      [a, b, c],
      [b, c, a],
      [c, a, b],
    ] as const) {
      headIndex(adjacent, root).add(left).add(right);
      headIndex(fans, root).push(left, right);
    }
  }
  const sockets = adjacent.flatMap((oneRing, id) => {
    const x = Math.abs(headIndex(rest, id * 3)) * 1000 - 32;
    const y = headIndex(rest, id * 3 + 1) * 1000 - 1608;
    const weight =
      smooth(1.09, 0.43, (x / 24) ** 2 + (y / 18) ** 2) *
      smooth(0.075, 0.092, headIndex(rest, id * 3 + 2));
    if (weight <= 0) return [];
    const ring = new Set(oneRing);
    for (const neighbor of oneRing)
      for (const second of headIndex(adjacent, neighbor)) ring.add(second);
    ring.delete(id);
    return [{ id, weight, ring }];
  });
  const shade = new Float32Array(count);
  const point = new Vector3();
  const left = new Vector3();
  const right = new Vector3();
  const normal = new Vector3();
  return (posed: Float32Array): Float32Array => {
    if (posed.length < rest.length || !posed.subarray(0, rest.length).every(Number.isFinite))
      throw new RangeError("Invalid posed periocular mesh");
    for (const { id, weight, ring } of sockets) {
      point.fromArray(posed, 3 * id);
      normal.set(0, 0, 0);
      const face = headIndex(fans, id);
      for (let i = 0; i < face.length; i += 2) {
        left.fromArray(posed, headIndex(face, i) * 3).sub(point);
        right.fromArray(posed, headIndex(face, i + 1) * 3).sub(point);
        normal.add(left.cross(right));
      }
      normal.normalize();
      let horizon = 0;
      for (const sample of ring) {
        left
          .fromArray(posed, sample * 3)
          .sub(point)
          .normalize();
        horizon += Math.max(0, normal.dot(left) - 0.035);
      }
      shade[id] = weight * sat((3.15 * horizon) / Math.max(1, ring.size));
    }
    return shade;
  };
}
