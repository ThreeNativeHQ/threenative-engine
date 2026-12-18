import { expand, normals } from "../dna/mesh.js";

// A lifted point changes every corner of every incident triangle. For an
// exact normal at those corners, sum *all* their faces in the original order.
// Keep the second ring in the compact working mesh only. Its normals and
// those of the rest of the body stay under the caller's control.
/**
 * Bind an exact two-ring normal updater to immutable welded indices.
 * @requires npm i @threenative/metahuman
 * @situation Refresh normals after editing only a hand or foot.
 * @example const update = createLocalNormals(vertexCount, triangles, changedIds);
 */
export function createLocalNormals(count: number, indices: Uint32Array, changed: Iterable<number>) {
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    indices.length % 3 ||
    indices.some((i) => i >= count)
  )
    throw new RangeError("Invalid normal topology");
  const active = new Uint8Array(count);
  for (const i of changed) {
    if (!Number.isInteger(i) || i < 0 || i >= count) throw new RangeError("Invalid changed vertex");
    active[i] = 1;
  }
  const ring = active.slice();
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j] as number;
    const b = indices[j + 1] as number;
    const c = indices[j + 2] as number;
    if (active[a] || active[b] || active[c]) ring[a] = ring[b] = ring[c] = 1;
  }
  const map = new Int32Array(count).fill(-1);
  const ids: number[] = [];
  const faces: number[] = [];
  function add(i: number) {
    if ((map[i] as number) < 0) {
      map[i] = ids.length;
      ids.push(i);
    }
    return map[i] as number;
  }
  for (let i = 0; i < count; i++) if (ring[i]) add(i);
  const affected = ids.length;
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j] as number;
    const b = indices[j + 1] as number;
    const c = indices[j + 2] as number;
    if (ring[a] || ring[b] || ring[c]) faces.push(add(a), add(b), add(c));
  }
  const local = Uint32Array.from(ids);
  const triangles = Uint32Array.from(faces);
  const points = new Float32Array(3 * local.length);
  const normal = new Float32Array(points.length);
  return function shade(positions: Float32Array, source: Float32Array, out = source.slice()) {
    if (
      positions.length !== 3 * count ||
      source.length !== positions.length ||
      out.length !== positions.length
    )
      throw new RangeError("Invalid normal frame");
    expand(positions, local, points);
    normals(points, triangles, normal);
    if (source !== out) out.set(source);
    for (let i = 0, j = 0; i < affected; i++, j += 3) {
      const k = 3 * (local[i] as number);
      out[k] = normal[j] as number;
      out[k + 1] = normal[j + 1] as number;
      out[k + 2] = normal[j + 2] as number;
    }
    return out;
  };
}
