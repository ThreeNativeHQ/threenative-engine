// Generated for you. Every prop on the floor is a few primitives on the grid materials: no asset.
import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
  OctahedronGeometry,
} from "three";
import type { ItemKind } from "../level.js";
import { propMaterial, structureMaterial } from "./materials.js";
import { palette } from "./palette.js";

/** The player: dark blue-grey, so the light floor frames it. */
export const playerMaterial = new MeshStandardMaterial({ color: 0x3d4a5c, roughness: 0.5 });
/** The monster: rust red, the one figure that hurts. */
export const monsterMaterial = new MeshStandardMaterial({ color: 0x9a4a32, roughness: 0.6 });

/**
 * Swap the skin material on a cloned rig, so one asset dresses the player and the monster apart.
 * Only skinned meshes change.
 */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}

const stairsMaterial = new MeshStandardMaterial({
  color: palette.accent,
  emissive: 0x10265a,
  roughness: 0.5,
});

/** The stairs down: a dark well with three accent steps sinking into it, the one blue thing on a floor. */
export function createStairs(): Group {
  const root = new Group();
  root.name = "stairs";
  const well = new Mesh(new BoxGeometry(1.8, 0.04, 1.8), structureMaterial);
  well.position.y = 0.02;
  well.receiveShadow = true;
  root.add(well);
  for (let step = 0; step < 3; step += 1) {
    const slab = new Mesh(new BoxGeometry(1.6 - step * 0.4, 0.1, 0.4), stairsMaterial);
    slab.position.set(0, 0.1 + (2 - step) * 0.1, -0.5 + step * 0.5);
    slab.castShadow = true;
    slab.receiveShadow = true;
    root.add(slab);
  }
  return root;
}

const herbMaterial = new MeshStandardMaterial({
  color: 0x4f9a5a,
  emissive: 0x10301a,
  roughness: 0.5,
});
const bladeMaterial = new MeshStandardMaterial({ color: 0xc9ccd2, metalness: 0.6, roughness: 0.3 });
const charmMaterial = new MeshStandardMaterial({
  color: 0xe8b86a,
  emissive: 0x4a3410,
  roughness: 0.35,
});

/** A floor item: a small shape that floats and turns, one silhouette per kind. */
export function createItem(kind: ItemKind): Group {
  const root = new Group();
  root.name = `item-${kind}`;
  const shape =
    kind === "herb"
      ? new Mesh(new IcosahedronGeometry(0.28), herbMaterial)
      : kind === "blade"
        ? new Mesh(new BoxGeometry(0.1, 0.8, 0.22), bladeMaterial)
        : new Mesh(new OctahedronGeometry(0.3), charmMaterial);
  shape.position.y = 0.9;
  shape.castShadow = true;
  root.add(shape);
  const plinth = new Mesh(new CylinderGeometry(0.3, 0.36, 0.1, 20), propMaterial);
  plinth.position.y = 0.05;
  plinth.receiveShadow = true;
  root.add(plinth);
  return root;
}
