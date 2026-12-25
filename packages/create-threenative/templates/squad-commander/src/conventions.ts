import {
  GroundSnap,
  type IGroundSnapRequest,
  attachToBone,
  normaliseToMetres,
  skeletonBones,
} from "@threenative/core";
import type { Object3D } from "three";

/** The combat mannequin's right hand, by the name the rig authors it under. */
export const HAND_BONE = "hand_r";

export interface ISquadConventions {
  readonly applyGrounding: (surfaceY: number, dt: number) => void;
  /** The same grounding as a request, for a crowd that grounds in one `GroundSnap.applyAll`. */
  readonly grounding: (surfaceY: number, dt: number) => IGroundSnapRequest;
  /** The bone the held weapon resolved to, read back by name. */
  readonly attachedBone: string;
  readonly boneNames: readonly string[];
  readonly groundSnap: GroundSnap;
  readonly normaliseFactor: number;
}

/**
 * The three conventions a rigged character owes its level, in the order they depend on each other.
 *
 * `model` is the cloned rig; `weapon` is a small mesh this game owns and the hand has to hold.
 */
export function preparePlayerConventions(model: Object3D, weapon?: Object3D): ISquadConventions {
  // The mannequin's Head joint is at the base of the skull. Scaling that joint to 1.545 m
  // gives the leader a 1.8 m standing figure to match the capsule in Leader.ts.
  const normaliseFactor = normaliseToMetres(model, { axis: "height", metres: 1.545 });
  // An optional held prop follows the hand bone through every clip. Bare-handed rigs report
  // an empty bone name.
  if (weapon !== undefined) attachToBone(model, HAND_BONE, weapon);
  const groundSnap = new GroundSnap(model);
  return {
    applyGrounding: (surfaceY, dt) => groundSnap.apply(model, surfaceY, dt),
    attachedBone: weapon?.parent?.name ?? "",
    boneNames: skeletonBones(model),
    groundSnap,
    grounding: (surfaceY, dt) => ({ snap: groundSnap, group: model, surfaceY, dt }),
    normaliseFactor,
  };
}
