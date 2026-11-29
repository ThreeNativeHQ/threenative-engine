// Generated for you. The map's meshes, built from the tables in `src/level.ts`.
//
// Everything in `solid` becomes a fixed trimesh collider (the scene hands it to
// `buildStaticColliders`), so the body stands on and stops at exactly what the player sees.
import { Group, Mesh, MeshStandardMaterial, PlaneGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { FLOORS, PIT_FLOOR, WALLS } from "../level.js";
import { floorMaterial, structureMaterial, worldGridUVs } from "./materials.js";

const BEVEL = 0.03;
/** The pit floor: the grid, darkened, far below the walkways. */
const pitMaterial = new MeshStandardMaterial({ color: 0x2a2b30, roughness: 0.9 });

export interface IWorld {
  /** Floors, walls and rails: what blocks the body. */
  readonly solid: Group;
  /** The pit floor: drawn, never stood on. */
  readonly dressing: Group;
}

export function createWorld(): IWorld {
  const solid = new Group();
  solid.name = "world-solid";
  const box = (
    x: number,
    z: number,
    base: number,
    width: number,
    depth: number,
    height: number,
    material: MeshStandardMaterial,
    name: string,
  ): void => {
    const geometry = new RoundedBoxGeometry(width, height, depth, 2, BEVEL);
    geometry.translate(x, base + height / 2, z);
    const mesh = new Mesh(worldGridUVs(geometry), material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    solid.add(mesh);
  };
  for (const [id, x, z, top, width, depth, height] of FLOORS)
    box(x, z, top - height, width, depth, height, floorMaterial, `floor-${id}`);
  for (const [index, [x, z, base, width, depth, height]] of WALLS.entries())
    box(x, z, base, width, depth, height, structureMaterial, `wall-${index}`);

  const dressing = new Group();
  dressing.name = "world-dressing";
  const pit = new Mesh(new PlaneGeometry(140, 80).rotateX(-Math.PI / 2), pitMaterial);
  pit.name = "pit-floor";
  pit.position.set(0, PIT_FLOOR, -6);
  pit.receiveShadow = true;
  dressing.add(pit);
  return { dressing, solid };
}
