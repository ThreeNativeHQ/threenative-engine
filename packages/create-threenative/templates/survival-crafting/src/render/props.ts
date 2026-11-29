// Generated for you. The two figures are dressed apart by a material swap on one rig: no asset.
import { MeshStandardMaterial, type Object3D } from "three";

import { palette } from "./palette.js";

/** The prowler: rust red, the one figure that hurts. */
export const prowlerMaterial = new MeshStandardMaterial({
  color: palette.tints.prowler,
  roughness: 0.6,
});

/**
 * Swap the skin material on a cloned rig, so one asset dresses the player and the prowler apart.
 * Only skinned meshes change.
 */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}
