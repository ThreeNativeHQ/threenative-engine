import { Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
import { type IExtremityMesh, validateMesh } from "./nail-plate.js";

interface IDisk {
  readonly id: number;
  readonly center: Vector3;
  readonly normal: Vector3;
  readonly area: number;
}

function cell(x: number, y: number, z: number) {
  return (x & 31) | ((y & 31) << 5) | ((z & 31) << 10);
}

function exchange(a: IDisk, b: IDisk, rangeSquared: number, shadow: Float32Array, delta: Vector3) {
  const d2 = delta.subVectors(b.center, a.center).lengthSq();
  if (d2 >= rangeSquared) return;
  const h1 = delta.dot(a.normal);
  const h2 = -delta.dot(b.normal);
  const horizon = 0.0012;
  if (h1 <= -horizon || h2 <= -horizon) return;
  const variance = 1.5 * (a.area + b.area);
  const opposition = Math.max(0, (1 - a.normal.dot(b.normal)) * 0.5);
  const alignment = 0.5 + 0.5 * opposition;
  const overlap = opposition * alignment * smooth(0, 1, alignment + Math.min(h1, h2) / horizon);
  const facing = Math.max(h1, 0) * Math.max(h2, 0) + variance * overlap;
  const taper = 1 - d2 / rangeSquared;
  const kernel =
    facing * taper * (1 + (3 * d2 + 4 * variance) / rangeSquared) * (taper / (d2 + variance)) ** 2;
  shadow[a.id] = (shadow[a.id] as number) + b.area * kernel;
  shadow[b.id] = (shadow[b.id] as number) + a.area * kernel;
}

/**
 * Compute short-range Bunnell oriented disk obscurance over welded toe vertices.
 * @requires npm i @threenative/metahuman
 * @situation Bake a contact shadow field before rendering closely spaced toes.
 * @override radius: reach in metres between 0.004 and 0.0105.
 * @example const field = toeOcclusion(posedSkin, posedNormals, toeIds);
 */
export function toeOcclusion(
  mesh: IExtremityMesh,
  normals: Float32Array,
  ids: Iterable<number>,
  radius = 0.0105,
) {
  validateMesh(mesh);
  const { positions, triangles } = mesh;
  if (
    normals.length !== positions.length ||
    !normals.every(Number.isFinite) ||
    !Number.isFinite(radius) ||
    radius < 0.004 ||
    radius > 0.0105
  )
    throw new RangeError("Invalid toe occlusion input");
  const active = new Set(ids);
  const shadow = new Float32Array(positions.length / 3);
  for (const id of active)
    if (!Number.isInteger(id) || id < 0 || id >= shadow.length)
      throw new RangeError("Invalid toe occlusion vertex");
  const area = new Float32Array(shadow.length);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  for (let f = 0; f < triangles.length; f += 3) {
    const i = triangles[f] as number;
    const j = triangles[f + 1] as number;
    const k = triangles[f + 2] as number;
    if (!active.has(i) && !active.has(j) && !active.has(k)) continue;
    a.fromArray(positions, 3 * i);
    b.fromArray(positions, 3 * j).sub(a);
    c.fromArray(positions, 3 * k).sub(a);
    const share = b.cross(c).length() / (6 * Math.PI);
    for (const id of [i, j, k]) area[id] = (area[id] as number) + share;
  }
  const grid: IDisk[][] = Array.from({ length: 32 ** 3 });
  const disks: IDisk[] = [];
  const coords = (p: Vector3) =>
    [Math.floor(p.x / radius), Math.floor(p.y / radius), Math.floor(p.z / radius)] as const;
  for (const id of active) {
    const weight = area[id] as number;
    if (weight < 1e-14) continue;
    const normal = new Vector3().fromArray(normals, 3 * id).normalize();
    if (!normal.lengthSq()) continue;
    const center = new Vector3().fromArray(positions, 3 * id);
    const disk = { id, normal, center, area: weight };
    disks.push(disk);
    const key = cell(...coords(center));
    grid[key] ??= [];
    grid[key].push(disk);
  }
  for (const disk of disks) {
    const [x, y, z] = coords(disk.center);
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++) {
          for (const other of grid[cell(x + dx, y + dy, z + dz)] ?? [])
            if (other.id > disk.id) exchange(disk, other, radius * radius, shadow, a);
        }
  }
  return shadow.map((value) => (value > 0.9 ? 1 - 0.1 / (1 + 10 * (value - 0.9)) : value));
}
