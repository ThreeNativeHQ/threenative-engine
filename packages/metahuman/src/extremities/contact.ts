import { Box3, Vector3 } from "three";
import { normals, smooth } from "../dna/mesh.js";
import { surfaceTree } from "./surface-tree.js";

export interface IContactRay {
  readonly vertices: Uint32Array;
  readonly triangles: Uint32Array;
}

const shell = 0.00054;
const search = 0.0035;

export function toeContact(
  positions: Float32Array,
  rays: readonly IContactRay[],
  amount: number,
  floor?: number,
  pins?: Uint8Array,
) {
  if (!amount) return;
  const delta = new Float32Array(positions.length);
  const loads = new Uint16Array(positions.length / 3);
  const displacement = new Float32Array(loads.length);
  const shares = new Float32Array(loads.length);
  const p = new Vector3();
  const n = new Vector3();
  const nearest = new Vector3();
  const point = new Vector3();
  const normal = new Vector3();
  const bary = new Vector3();
  const box = new Box3();
  const faces = rays.flatMap((ray) => Array.from(ray.triangles));
  const mobility = (i: number) =>
    pins?.[i]
      ? 0
      : floor === undefined
        ? 1
        : smooth(0.0004, 0.003, (positions[i * 3 + 1] as number) - floor);

  const pass = (surfaceNormal: Float32Array) => {
    delta.fill(0);
    loads.fill(0);
    const trees = rays.map((ray) => surfaceTree(positions, ray.triangles));
    const push = (i: number, distance: number) => {
      if (distance === 0) return;
      const k = i * 3;
      delta[k] = (delta[k] as number) + normal.x * distance;
      delta[k + 1] = (delta[k + 1] as number) + normal.y * distance;
      delta[k + 2] = (delta[k + 2] as number) + normal.z * distance;
      loads[i] = (loads[i] as number) + 1;
    };
    const query = (from: IContactRay, target: ReturnType<typeof surfaceTree>) => {
      for (const i of from.vertices) {
        p.fromArray(positions, 3 * i);
        n.fromArray(surfaceNormal, 3 * i);
        box.set(p, p).expandByScalar(search);
        let best = search * search;
        let hit: Parameters<Parameters<typeof target.visit>[1]>[0] | undefined;
        target.visit(box, (face) => {
          face.triangle.getNormal(normal);
          if (normal.dot(n) > -0.18) return false;
          face.triangle.closestPointToPoint(p, point);
          const distance = point.distanceToSquared(p);
          if (distance < best) {
            best = distance;
            nearest.copy(point);
            hit = face;
          }
          return false;
        });
        if (!hit) continue;
        hit.triangle.getNormal(normal);
        const gap = point.subVectors(p, nearest).dot(normal);
        if (gap >= shell || best - gap * gap > 0.00052 ** 2) continue;
        if (!hit.triangle.getBarycoord(nearest, bary)) continue;
        const w = mobility(i);
        const weights = hit.ids.map((id, j) => mobility(id) * bary.getComponent(j));
        const mass = w + weights.reduce((sum, weight, j) => sum + weight * bary.getComponent(j), 0);
        if (mass < 1e-5) continue;
        const depth = Math.min(0.0015, (shell - gap) / Math.max(0.35, mass));
        push(i, depth * w);
        hit.ids.forEach((id, j) => push(id, -depth * (weights[j] as number)));
      }
    };
    for (let i = 1; i < rays.length; i++) {
      query(rays[i - 1] as IContactRay, trees[i] as ReturnType<typeof surfaceTree>);
      query(rays[i] as IContactRay, trees[i - 1] as ReturnType<typeof surfaceTree>);
    }
    let moved = false;
    for (const ray of rays)
      for (const i of ray.vertices) {
        if (!loads[i]) continue;
        const k = 3 * i;
        const move = point.fromArray(delta, k).multiplyScalar(amount / (loads[i] as number));
        const depth = -move.dot(n.fromArray(surfaceNormal, k));
        if (depth < 1e-9) continue;
        displacement[i] = (displacement[i] as number) + depth;
        p.fromArray(positions, k).add(move);
        if (floor !== undefined) p.y = Math.max(floor, p.y);
        p.toArray(positions, k);
        moved = true;
      }
    return moved;
  };

  const surfaceNormal = normals(positions, faces);
  if (!pass(surfaceNormal)) return;
  const neighbors = new Map<number, Set<number>>();
  for (let f = 0; f < faces.length; f += 3)
    for (let j = 0; j < 3; j++) {
      const i = faces[f + j] as number;
      if (!neighbors.has(i)) neighbors.set(i, new Set());
      (neighbors.get(i) as Set<number>)
        .add(faces[f + ((j + 1) % 3)] as number)
        .add(faces[f + ((j + 2) % 3)] as number);
    }
  for (const [i, links] of neighbors) {
    if (!displacement[i]) continue;
    const free = [...links].filter((j) => !displacement[j] && mobility(j) > 0);
    for (const j of free)
      shares[j] = (shares[j] as number) + (0.65 * (displacement[i] as number)) / free.length;
  }
  for (const [i] of neighbors)
    if (shares[i]) {
      const k = i * 3;
      p.fromArray(positions, k).addScaledVector(
        n.fromArray(surfaceNormal, k),
        Math.min(shares[i] as number, 0.00032) * mobility(i),
      );
      if (floor !== undefined) p.y = Math.max(floor, p.y);
      p.toArray(positions, k);
    }
  for (let i = 0; i < 4; i++) if (!pass(normals(positions, faces, surfaceNormal))) break;
}

export function plantarContact(
  positions: Float32Array,
  groups: readonly Uint32Array[],
  amount: number,
  floor: number,
  pressure: Float32Array,
) {
  groups.forEach((group, id) => {
    const band = id === 5 ? 0.019 : id >= 6 ? 0.013 : id === 0 ? 0.01 : 0.0075;
    let x = 0;
    let z = 0;
    let total = 0;
    for (const i of group) {
      const k = 3 * i;
      const w = smooth(band, 0, (positions[k + 1] as number) - floor);
      x += w * (positions[k] as number);
      z += w * (positions[k + 2] as number);
      total += w;
    }
    if (total < 1e-6) return;
    x /= total;
    z /= total;
    for (const i of group) {
      const k = 3 * i;
      const y = (positions[k + 1] as number) - floor;
      const load = amount * smooth(band, 0, y);
      pressure[i] = load;
      const dx = (positions[k] as number) - x;
      const dz = (positions[k + 2] as number) - z;
      const bulge =
        id < 5
          ? 0
          : amount *
            smooth(0, band * 0.42, y) *
            smooth(band * 1.3, band * 0.45, y) *
            Math.min(0.069, (band * 0.052) / Math.max(0.001, Math.hypot(dx, dz)));
      positions[k] = (positions[k] as number) + dx * bulge;
      positions[k + 1] = floor + Math.max(0, y) * (1 - 0.55 * load);
      positions[k + 2] = (positions[k + 2] as number) + dz * bulge;
    }
  });
}
