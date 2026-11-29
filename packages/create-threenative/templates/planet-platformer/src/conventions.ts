import { GroundSnap, attachToBone, normaliseToMetres, skeletonBones } from "@threenative/core";
import type { Object3D } from "three";

/** The combat mannequin's right hand, by the name the rig authors it under. */
export const HAND_BONE = "hand_r";

export interface IKitConventions {
  /** The bone a held prop resolved to, read back by name; "" when the hands are empty. */
  readonly attachedBone: string;
  readonly boneNames: readonly string[];
  readonly groundSnap: GroundSnap;
  readonly normaliseFactor: number;
}

/**
 * The conventions a rigged character owes its level, in the order they depend on each other.
 *
 * `model` is the cloned rig; `prop` is an optional small mesh the right hand holds.
 */
export function preparePlayerConventions(model: Object3D, prop?: Object3D): IKitConventions {
  // A skinned figure is measured from its origin to its crown joint, and on this Unreal-style
  // skeleton that is `Head`, the base of the skull. 1.545 m at that joint puts the top of the head
  // at 1.8 m.
  const normaliseFactor = normaliseToMetres(model, { axis: "height", metres: 1.545 });
  if (prop !== undefined) attachToBone(model, HAND_BONE, prop);
  // The feet meet the floor through `GroundSnap`. On a planetoid the floor is the sphere under the
  // soles; the hero re-projects onto it every tick in its own frame, so the snap measures only.
  const groundSnap = new GroundSnap(model);
  return {
    attachedBone: prop?.parent?.name ?? "",
    boneNames: skeletonBones(model),
    groundSnap,
    normaliseFactor,
  };
}
