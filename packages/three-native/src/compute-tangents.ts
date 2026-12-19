/**
 * three's `BufferGeometry.computeTangents` (r187, MIT), over scalars instead of Vector3/Vector2 so it
 * needs no math classes: per-vertex tangents from the indexed triangles' uv derivatives, Gram-Schmidt
 * orthogonalised against the normal, handedness in w. Shared by both back ends (object-surface.ts).
 * Based on http://www.terathon.com/code/tangent.html.
 */

interface IAttribute {
  readonly count: number;
  getX(index: number): number;
  getY(index: number): number;
  getZ(index: number): number;
  setXYZW(index: number, x: number, y: number, z: number, w: number): unknown;
}

interface ITangentGeometry {
  readonly index: IAttribute | null;
  readonly attributes: Record<string, IAttribute | undefined>;
  readonly groups: readonly { start: number; count: number }[];
  getAttribute(name: string): IAttribute | undefined;
  setAttribute(name: string, attribute: unknown): unknown;
}

type AttributeConstructor = new (array: Float32Array, itemSize: number) => unknown;

/** Builds the method for a back end's `BufferAttribute`. */
export function makeComputeTangents(
  BufferAttribute: AttributeConstructor,
): (this: ITangentGeometry) => void {
  return function computeTangents(this: ITangentGeometry): void {
    const { index, attributes } = this;
    const position = attributes.position;
    const normal = attributes.normal;
    const uv = attributes.uv;
    if (index === null || position === undefined || normal === undefined || uv === undefined) {
      console.error(
        "THREE.BufferGeometry: .computeTangents() failed. Missing required attributes (index, position, normal or uv)",
      );
      return;
    }
    const count = position.count;
    let tangent = this.getAttribute("tangent");
    if (tangent === undefined || tangent.count !== count) {
      tangent = new BufferAttribute(new Float32Array(4 * count), 4) as IAttribute;
      this.setAttribute("tangent", tangent);
    }
    // tan1 (s direction) and tan2 (t direction), three floats a vertex each.
    const tan1 = new Float64Array(3 * count);
    const tan2 = new Float64Array(3 * count);
    const used = new Uint8Array(count);
    const handleTriangle = (a: number, b: number, c: number): void => {
      used[a] = used[b] = used[c] = 1;
      const bx = position.getX(b) - position.getX(a);
      const by = position.getY(b) - position.getY(a);
      const bz = position.getZ(b) - position.getZ(a);
      const cx = position.getX(c) - position.getX(a);
      const cy = position.getY(c) - position.getY(a);
      const cz = position.getZ(c) - position.getZ(a);
      const ub = uv.getX(b) - uv.getX(a);
      const vb = uv.getY(b) - uv.getY(a);
      const uc = uv.getX(c) - uv.getX(a);
      const vc = uv.getY(c) - uv.getY(a);
      const r = 1 / (ub * vc - uc * vb);
      // Silently ignore degenerate uv triangles having coincident or colinear vertices.
      if (!Number.isFinite(r)) return;
      const s = [(bx * vc - cx * vb) * r, (by * vc - cy * vb) * r, (bz * vc - cz * vb) * r];
      const t = [(cx * ub - bx * uc) * r, (cy * ub - by * uc) * r, (cz * ub - bz * uc) * r];
      for (const vertex of [a, b, c])
        for (let axis = 0; axis < 3; axis++) {
          tan1[3 * vertex + axis] = (tan1[3 * vertex + axis] ?? 0) + (s[axis] ?? 0);
          tan2[3 * vertex + axis] = (tan2[3 * vertex + axis] ?? 0) + (t[axis] ?? 0);
        }
    };
    const groups = this.groups.length === 0 ? [{ start: 0, count: index.count }] : this.groups;
    for (const group of groups)
      for (let j = group.start; j < group.start + group.count; j += 3)
        handleTriangle(index.getX(j), index.getX(j + 1), index.getX(j + 2));
    for (let v = 0; v < count; v++) {
      if (used[v] === 0) continue;
      const nx = normal.getX(v);
      const ny = normal.getY(v);
      const nz = normal.getZ(v);
      const tx = tan1[3 * v] ?? 0;
      const ty = tan1[3 * v + 1] ?? 0;
      const tz = tan1[3 * v + 2] ?? 0;
      // Gram-Schmidt orthogonalize.
      const dot = nx * tx + ny * ty + nz * tz;
      let ox = tx - nx * dot;
      let oy = ty - ny * dot;
      let oz = tz - nz * dot;
      const length = Math.hypot(ox, oy, oz) || 1;
      ox /= length;
      oy /= length;
      oz /= length;
      // Handedness.
      const cross =
        (ny * tz - nz * ty) * (tan2[3 * v] ?? 0) +
        (nz * tx - nx * tz) * (tan2[3 * v + 1] ?? 0) +
        (nx * ty - ny * tx) * (tan2[3 * v + 2] ?? 0);
      tangent.setXYZW(v, ox, oy, oz, cross < 0 ? -1 : 1);
    }
  };
}
