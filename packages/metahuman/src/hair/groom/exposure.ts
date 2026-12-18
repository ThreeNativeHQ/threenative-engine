import { Vector3 } from "three";
import { N, stride } from "../curves.js";

export const spansPerSection = 4;
export const sectionsPerFiber = Math.ceil((N - 1) / spansPerSection);
const directions: Vector3[] = [];
for (let x = -4; x <= 4; x++) {
  for (let y = -4; y <= 4; y++) {
    const z = 4 - Math.abs(x) - Math.abs(y);
    if (z < 0) continue;
    directions.push(new Vector3(x, y, z).normalize());
    if (z > 0) directions.push(new Vector3(x, y, -z).normalize());
  }
}

export function viewDirections(): Vector3[] {
  return directions.map((direction) => direction.clone());
}

export function closestHairView(direction: Vector3): number {
  let best = 0;
  for (let i = 1; i < directions.length; i++) {
    if ((directions[i] as Vector3).dot(direction) > (directions[best] as Vector3).dot(direction))
      best = i;
  }
  return best;
}

export function bakeExposure(fibers: Float32Array): Uint32Array[] {
  const count = (fibers.length / stride) * sectionsPerFiber;
  const centers: Vector3[] = [];
  for (let id = 0; id < count; id++) {
    const first =
      (Math.floor(id / sectionsPerFiber) * N + (id % sectionsPerFiber) * spansPerSection) * 3;
    const last =
      first + 3 * Math.min(spansPerSection, N - 1 - (id % sectionsPerFiber) * spansPerSection);
    centers.push(
      new Vector3().fromArray(fibers, first).lerp(new Vector3().fromArray(fibers, last), 0.5),
    );
  }
  const u = new Vector3();
  const v = new Vector3();
  return directions.map((direction) => {
    u.set(Math.abs(direction.y) < 0.8 ? 0 : 1, Math.abs(direction.y) < 0.8 ? 1 : 0, 0)
      .cross(direction)
      .normalize();
    v.crossVectors(direction, u);
    const front = new Map<string, { id: number; depth: number }>();
    for (let id = 0; id < centers.length; id++) {
      const center = centers[id] as Vector3;
      const cell = `${Math.floor(center.dot(u) / 0.0021)},${Math.floor(center.dot(v) / 0.0021)}`;
      const depth = center.dot(direction);
      const old = front.get(cell);
      if (!old || old.depth < depth) front.set(cell, { id, depth });
    }
    const mask = new Uint32Array(Math.ceil(count / 32));
    for (const { id } of front.values())
      mask[id >>> 5] = (mask[id >>> 5] as number) | (1 << (id & 31));
    return mask;
  });
}
