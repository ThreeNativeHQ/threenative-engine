import type { Bone, Matrix4 } from "three";

/**
 * Aligns source head DNA with the target's fitted bind pose through the shared head joint.
 * @situation align a decoded facial hierarchy and mesh to a fitted body rig
 * @requires npm i @threenative/metahuman
 * @example const faceToBody = alignFaceBind(bodyHead, faceHead);
 */
export function alignFaceBind(bodyHead: Bone, faceHead: Bone): Matrix4 {
  bodyHead.updateWorldMatrix(true, false);
  faceHead.updateWorldMatrix(true, false);
  if (Math.abs(faceHead.matrixWorld.determinant()) < 1e-12)
    throw new Error("Singular facial bind frame.");
  return bodyHead.matrixWorld.clone().multiply(faceHead.matrixWorld.clone().invert());
}
