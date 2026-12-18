import { BufferAttribute, type BufferGeometry, Vector3 } from "three";
import { normals } from "../dna/mesh.js";

/**
 * Recomputes expression normal deltas on welded topology and copies them to each UV corner.
 * @situation preserve smooth facial expression normals at UV seams in a GLB
 * @requires npm i @threenative/metahuman
 * @example shapeNormals(mesh.geometry, weldedPositions, weldedTriangles, cornerVertices);
 */
export function shapeNormals(
  geometry: BufferGeometry,
  base: Float32Array,
  triangles: ArrayLike<number>,
  corners: ArrayLike<number>,
): void {
  const positions = geometry.morphAttributes.position;
  if (positions === undefined || positions.length === 0) return;
  const source = normals(base, triangles);
  const normal = new Float32Array(base.length);
  geometry.morphAttributes.normal = positions.map((attribute) => {
    if (attribute.count !== corners.length || attribute.itemSize !== 3)
      throw new Error("Invalid expression morph corners.");
    const posed = base.slice();
    for (let i = 0; i < corners.length; i++) {
      const j = 3 * (corners[i] as number);
      posed[j] = (base[j] as number) + attribute.getX(i);
      posed[j + 1] = (base[j + 1] as number) + attribute.getY(i);
      posed[j + 2] = (base[j + 2] as number) + attribute.getZ(i);
    }
    normals(posed, triangles, normal);
    const delta = new Float32Array(corners.length * 3);
    for (let i = 0; i < corners.length; i++) {
      for (let c = 0; c < 3; c++) {
        const at = 3 * (corners[i] as number) + c;
        const value = (normal[at] as number) - (source[at] as number);
        delta[3 * i + c] = Math.abs(value) > 0.0002 ? value : 0;
      }
    }
    const result = new BufferAttribute(delta, 3);
    result.name = attribute.name;
    return result;
  });
}

/**
 * Repairs degenerate UV tangents and makes stored tangents orthogonal to the vertex normals.
 * @situation export a normal-mapped rig with valid tangents even at degenerate UV corners
 * @requires npm i @threenative/metahuman
 * @example portableTangents(skinnedMesh.geometry);
 */
export function portableTangents(geometry: BufferGeometry): void {
  const normal = geometry.getAttribute("normal");
  if (geometry.index === null || normal === undefined || !geometry.hasAttribute("uv")) return;
  geometry.computeTangents();
  const tangent = geometry.getAttribute("tangent");
  const n = new Vector3();
  const t = new Vector3();
  for (let i = 0; i < tangent.count; i++) {
    n.fromBufferAttribute(normal, i).normalize();
    if (n.lengthSq() < 1e-12) throw new Error("Invalid tangent frame normal.");
    t.fromBufferAttribute(tangent, i).addScaledVector(n, -n.dot(t));
    const valid = Number.isFinite(t.lengthSq()) && t.lengthSq() > 1e-12;
    if (!valid) t.set(Math.abs(n.y) < 0.9 ? 0 : 1, Math.abs(n.y) < 0.9 ? 1 : 0, 0).cross(n);
    t.normalize();
    tangent.setXYZW(i, t.x, t.y, t.z, valid && tangent.getW(i) < 0 ? -1 : 1);
  }
  tangent.needsUpdate = true;
}
