// The two fighters are one mannequin told apart by a material swap.
import { MeshStandardMaterial, type Object3D } from "three";

/** The player's suit: the kit's one saturated blue. */
export const p1Material = new MeshStandardMaterial({ color: 0x2a6cf0, roughness: 0.5 });
/** The opponent's suit: the HUD's red. */
export const cpuMaterial = new MeshStandardMaterial({ color: 0xd0532a, roughness: 0.5 });

/** Swap the skin material on a cloned rig. Only skinned meshes change, so one asset dresses both fighters. */
export function dress(rig: Object3D, material: MeshStandardMaterial): void {
  rig.traverse((object) => {
    const mesh = object as { isSkinnedMesh?: boolean; material?: unknown };
    if (mesh.isSkinnedMesh === true) mesh.material = material;
  });
}
