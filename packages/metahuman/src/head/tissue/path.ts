import { headIndex } from "../indexed.js";
export type SkullFront = (x: number, y: number, slope?: Float64Array) => number | null;
// A tension-only cable in the plane through its endpoints and the antero-
// posterior axis. The upper convex hull gives the taut polyline over the
// orbital rim. Differentiate contact height as well as planar interpolation
// so tension follows the wrapping surface as the insertion moves.
const steps = 24;
export function cable(front: SkullFront) {
  const height = new Float64Array(steps + 1);
  const hull = new Uint8Array(steps + 1);
  const nx = height.slice();
  const ny = height.slice();
  const slope = new Float64Array(2);
  const derivative = new Float64Array(6);
  return function measure(
    p: ArrayLike<number>,
    a: number,
    b: number,
    route?: number[] | null,
    g?: Float64Array,
    target = 0,
    stiffness = 0,
  ) {
    const x = headIndex(p, a);
    const y = headIndex(p, a + 1);
    const dx = headIndex(p, b) - x;
    const dy = headIndex(p, b + 1) - y;
    const r = Math.sqrt(dx * dx + dy * dy) / steps;
    let last = 0;
    height[0] = headIndex(p, a + 2);
    for (let j = 1; j <= steps; j++) {
      if (j === steps) height[j] = headIndex(p, b + 2);
      else {
        const z = front(x + (dx * j) / steps, y + (dy * j) / steps, slope);
        height[j] = z ?? Number.NEGATIVE_INFINITY;
        nx[j] = headIndex(slope, 0);
        ny[j] = headIndex(slope, 1);
      }
      while (last) {
        const u = headIndex(hull, last - 1);
        const v = headIndex(hull, last);
        if (
          (headIndex(height, v) - headIndex(height, u)) * (j - v) >
          (headIndex(height, j) - headIndex(height, v)) * (v - u)
        )
          break;
        last--;
      }
      hull[++last] = j;
    }
    let length = 0;
    let planar = 0;
    let previous = 0;
    derivative.fill(0);
    if (route) route.push(x, y, headIndex(height, 0));
    for (let j = 1; j <= last; j++) {
      const u = headIndex(hull, j - 1);
      const v = headIndex(hull, j);
      const d = v - u;
      const dz = headIndex(height, v) - headIndex(height, u);
      const len = Math.sqrt((d * r) ** 2 + dz * dz);
      length += len;
      if (route) route.push(x + (dx * v) / steps, y + (dy * v) / steps, headIndex(height, v));
      if (!g) continue;
      const vertical = dz / Math.max(1e-8, len);
      planar += (d / steps) ** 2 / Math.max(1e-8, len);
      if (!u) derivative[2] = -vertical;
      else {
        const diff = previous - vertical;
        const w = u / steps;
        derivative[0] = headIndex(derivative, 0) + (1 - w) * headIndex(nx, u) * diff;
        derivative[1] = headIndex(derivative, 1) + (1 - w) * headIndex(ny, u) * diff;
        derivative[3] = headIndex(derivative, 3) + w * headIndex(nx, u) * diff;
        derivative[4] = headIndex(derivative, 4) + w * headIndex(ny, u) * diff;
      }
      previous = vertical;
    }
    if (!g) return length;
    if (length <= target) return 0;
    const force = stiffness * (length - target);
    g[a] = headIndex(g, a) + force * (headIndex(derivative, 0) - dx * planar);
    g[a + 1] = headIndex(g, a + 1) + force * (headIndex(derivative, 1) - dy * planar);
    g[a + 2] = headIndex(g, a + 2) + force * headIndex(derivative, 2);
    g[b] = headIndex(g, b) + force * (headIndex(derivative, 3) + dx * planar);
    g[b + 1] = headIndex(g, b + 1) + force * (headIndex(derivative, 4) + dy * planar);
    g[b + 2] = headIndex(g, b + 2) + force * previous;
    return 0.5 * force * (length - target);
  };
}
