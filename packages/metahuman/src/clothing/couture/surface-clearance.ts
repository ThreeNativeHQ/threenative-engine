import { type ISurfaceQuery, createSurfaceQuery } from "../patterns/fit.js";
import type { ICoutureSurface } from "./layer-light.js";

// Sample only triangles within reach of a horizontal band of the neutral body.
export function surfaceClearance(body: ICoutureSurface, gap: number) {
  const reach = Math.max(0.032, gap);
  const { indices, positions } = body;
  const queries = new Map<number, ISurfaceQuery>();
  function queryBand(band: number) {
    const triangles: number[] = [];
    const low = (band - 1) * reach;
    const high = (band + 2) * reach;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] as number;
      const b = indices[i + 1] as number;
      const c = indices[i + 2] as number;
      const y = positions[3 * a + 1] as number;
      const v = positions[3 * b + 1] as number;
      const w = positions[3 * c + 1] as number;
      if (Math.max(y, v, w) >= low && Math.min(y, v, w) <= high) triangles.push(a, b, c);
    }
    const query = createSurfaceQuery(triangles, positions);
    queries.set(band, query);
    return query;
  }

  return (p: Float32Array, i: number) => {
    const k = 3 * i;
    const x = p[k] as number;
    const y = p[k + 1] as number;
    const z = p[k + 2] as number;
    const band = Math.floor(y / reach);
    const tree = queries.get(band) ?? queryBand(band);
    if (!tree.closest(x, y, z, reach)) return;
    const push = Math.max(0, gap - (tree.dx * tree.nx + tree.dy * tree.ny + tree.dz * tree.nz));
    p[k] = x + push * tree.nx;
    p[k + 1] = y + push * tree.ny;
    p[k + 2] = z + push * tree.nz;
  };
}
