// Generated for you. One floor's meshes, built from the cell table in `src/level.ts`.
//
// Floor tiles merge into one mesh and wall tiles into another, so a whole floor is two draws.
// Low walls keep nearby rooms visible from the follow camera.
import { BoxGeometry, type BufferGeometry, Group, Mesh } from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { type IFloor, SPAN, TILE, inside, tileToWorld, walkable } from "../level.js";
import { floorMaterial, structureMaterial, worldGridUVs } from "./materials.js";

const WALL_HEIGHT = 1.2;
const SLAB = 0.3;

export function createWorld(floor: IFloor): Group {
  const group = new Group();
  group.name = `floor-${floor.number}`;
  const floors: BufferGeometry[] = [];
  const walls: BufferGeometry[] = [];
  for (let y = 0; y < SPAN; y += 1) {
    for (let x = 0; x < SPAN; x += 1) {
      const at = tileToWorld({ x, y });
      if (walkable(floor, x, y)) {
        floors.push(new BoxGeometry(TILE, SLAB, TILE).translate(at.x, -SLAB / 2, at.z));
        continue;
      }
      // A wall tile is drawn only beside a floor tile: the rest is never seen.
      const edge = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ].some(
        ([dx, dy]) =>
          inside(x + (dx ?? 0), y + (dy ?? 0)) && walkable(floor, x + (dx ?? 0), y + (dy ?? 0)),
      );
      if (edge)
        walls.push(new BoxGeometry(TILE, WALL_HEIGHT, TILE).translate(at.x, WALL_HEIGHT / 2, at.z));
    }
  }
  for (const [name, parts, material] of [
    ["floor-tiles", floors, floorMaterial],
    ["wall-tiles", walls, structureMaterial],
  ] as const) {
    const merged = mergeGeometries(parts as BufferGeometry[], false);
    for (const part of parts) part.dispose();
    const mesh = new Mesh(worldGridUVs(merged), material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
