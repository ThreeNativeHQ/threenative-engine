// Generated for you. The field's meshes, built from the tables in `src/level.ts`.
//
// Everything in `solid` becomes a fixed trimesh collider for the leader (the scene hands it to
// `buildStaticColliders`); followers, loads and the predator slide round the same rocks by rule.
import { Group, Mesh, PlaneGeometry, SphereGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { BASE, FIELD, NEST, ROCKS } from "../level.js";
import { floorMaterial, structureMaterial, worldGridUVs } from "./materials.js";
import { createBase, createSafeRing } from "./props.js";

export interface IField {
  /** Perimeter walls and rocks: what blocks the leader. */
  readonly solid: Group;
  /** Floor, base, rings: drawn, not collided with. */
  readonly dressing: Group;
}

export function createField(): IField {
  const solid = new Group();
  solid.name = "field-solid";
  const dressing = new Group();
  dressing.name = "field-dressing";

  // The perimeter and the rocks are flat static geometry: merged into one draw each.
  const { half, wallHeight } = FIELD;
  const sides: readonly (readonly [x: number, z: number, width: number, depth: number])[] = [
    [0, -half, half * 2 + 0.4, 0.4],
    [0, half, half * 2 + 0.4, 0.4],
    [-half, 0, 0.4, half * 2],
    [half, 0, 0.4, half * 2],
  ];
  const walls = sides.map(([x, z, width, depth]) =>
    new RoundedBoxGeometry(width, wallHeight, depth, 2, 0.03).translate(x, wallHeight / 2, z),
  );
  const perimeter = new Mesh(worldGridUVs(mergeGeometries(walls)), structureMaterial);
  perimeter.name = "perimeter";
  perimeter.castShadow = true;
  perimeter.receiveShadow = true;
  solid.add(perimeter);

  const boulders = ROCKS.map(([x, z, radius]) =>
    new SphereGeometry(radius, 20, 12).scale(1, 0.7, 1).translate(x, radius * 0.35, z),
  );
  const rocks = new Mesh(worldGridUVs(mergeGeometries(boulders)), structureMaterial);
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  rocks.name = "rocks";
  solid.add(rocks);

  const floor = new Mesh(
    worldGridUVs(new PlaneGeometry(half * 2 + 40, half * 2 + 40).rotateX(-Math.PI / 2)),
    floorMaterial,
  );
  floor.receiveShadow = true;
  dressing.add(floor);

  const base = createBase(BASE.radius);
  base.position.set(BASE.x, 0, BASE.z);
  dressing.add(base);
  const safe = createSafeRing(BASE.safeRange);
  safe.position.set(BASE.x, 0.02, BASE.z);
  dressing.add(safe);

  // The nest: a shallow dark ring where the predator sleeps.
  const nest = new Mesh(
    new RoundedBoxGeometry(2.6, 0.12, 2.6, 2, 0.05).translate(NEST.x, 0.06, NEST.z),
    structureMaterial,
  );
  nest.receiveShadow = true;
  nest.name = "nest";
  dressing.add(nest);
  return { dressing, solid };
}
