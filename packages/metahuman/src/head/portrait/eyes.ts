import { SphereGeometry, Vector3 } from "three";

export const eyeDiameter = 26.18;
export const irisCentre = (side: -1 | 1): readonly [number, number] => [-0.37 * side, -1.18];

/**
 * Build the metre-space corneal globe with analytic anterior normals and planar atlas UVs.
 * @requires npm i @threenative/metahuman
 * @situation replace a portrait's matte eye globe with a fitted corneal surface
 * @example const globe = buildCornealSphere([-0.37, -1.18]);
 */
export function buildCornealSphere(centre: readonly [number, number]): SphereGeometry {
  if (!centre.every(Number.isFinite)) throw new RangeError("Invalid corneal centre");
  const geometry = new SphereGeometry(eyeDiameter * 0.0005, 72, 46);
  const { position, uv, normal } = geometry.attributes;
  if (!position || !uv || !normal) throw new Error("Incomplete sphere geometry");
  const gradient = new Vector3();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) * 1000;
    const y = position.getY(i) * 1000;
    const z = position.getZ(i) * 1000;
    const dx = x - centre[0];
    const dy = y - centre[1];
    const shape = Math.max(0, 1 - (dx * dx + dy * dy) / 42);
    if (z > 0 && shape > 0) {
      const slope = (4 * 0.765 * shape) / 42;
      gradient.set(x + z * dx * slope, y + z * dy * slope, z).normalize();
      normal.setXYZ(i, gradient.x, gradient.y, gradient.z);
      position.setZ(i, (z + 0.765 * shape * shape) * 0.001);
    }
    uv.setXY(i, 0.5 + x / eyeDiameter, 0.5 + y / eyeDiameter);
  }
  return geometry;
}
