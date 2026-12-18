import { Triangle, Vector3 } from "three";
import { headIndex } from "../indexed.js";
export function bindSurface(
  rest: Float32Array,
  triangles: ArrayLike<number>,
  minY: number,
  maxY: number,
  minZ: number,
) {
  if (rest.length % 3 || triangles.length % 3 || !rest.every(Number.isFinite))
    throw new RangeError("Invalid portrait mesh");
  const bins = Array.from({ length: 32 }, () => [] as [number, number, number][]);
  const bin = (y: number) =>
    Math.max(0, Math.min(31, Math.floor((32 * (y - minY)) / (maxY - minY))));
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const weights = new Vector3();
  const triangle = new Triangle(a, b, c);
  for (let i = 0; i < triangles.length; i += 3) {
    const ids = [
      headIndex(triangles, i),
      headIndex(triangles, i + 1),
      headIndex(triangles, i + 2),
    ] as const;
    if (ids.some((id) => !Number.isInteger(id) || id < 0 || id * 3 >= rest.length))
      throw new RangeError("Invalid portrait triangle");
    a.fromArray(rest, ids[0] * 3);
    b.fromArray(rest, ids[1] * 3);
    c.fromArray(rest, ids[2] * 3);
    const low = Math.min(a.y, b.y, c.y);
    const high = Math.max(a.y, b.y, c.y);
    if (Math.max(a.z, b.z, c.z) < minZ || low > maxY || high < minY) continue;
    for (let row = bin(low); row <= bin(high); row++) headIndex(bins, row).push([...ids]);
  }
  return (x: number, y: number) => {
    const point = new Vector3(x, y, 0);
    let best:
      | {
          ids: readonly [number, number, number];
          weights: Vector3;
        }
      | undefined;
    let front = Number.NEGATIVE_INFINITY;
    for (const ids of headIndex(bins, bin(y))) {
      a.fromArray(rest, ids[0] * 3);
      b.fromArray(rest, ids[1] * 3);
      c.fromArray(rest, ids[2] * 3);
      const depths = [a.z, b.z, c.z] as const;
      a.z = b.z = c.z = 0;
      if (
        !triangle.getBarycoord(point, weights) ||
        Math.min(weights.x, weights.y, weights.z) < -1e-9
      )
        continue;
      const z = weights.x * depths[0] + weights.y * depths[1] + weights.z * depths[2];
      if (z >= minZ && z > front) {
        front = z;
        best = { ids, weights: weights.clone() };
      }
    }
    if (!best) throw new RangeError("Brow strand falls outside the forehead surface");
    const { ids, weights: w } = best;
    return (posed: Float32Array, lift: number, target: Vector3): Vector3 => {
      a.fromArray(posed, ids[0] * 3);
      b.fromArray(posed, ids[1] * 3);
      c.fromArray(posed, ids[2] * 3);
      target.copy(a).multiplyScalar(w.x).addScaledVector(b, w.y).addScaledVector(c, w.z);
      if (lift > 0) {
        b.sub(a);
        c.sub(a);
        b.cross(c).normalize();
        target.addScaledVector(b, b.z < 0 ? -lift : lift);
      }
      return target;
    };
  };
}
