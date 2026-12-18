import { type Bone, Quaternion, Vector3 } from "three";
import { worldRotation } from "./ik.js";
import { homologousName } from "./retarget-data.js";
import { type IBodyEffector, type IHingeConstraint, createFBIK } from "./retarget-pbik.js";

function depth(bone: Bone): number {
  let result = 0;
  for (let parent = bone.parent; parent !== null; parent = parent.parent) result++;
  return result;
}

/**
 * Transfers MetaHuman, Mixamo and SOMA joint motion relative to each rig's fitted bind frame.
 * @situation retarget a source skeleton's local pose onto a fitted character and optionally pin effectors
 * @requires npm i @threenative/metahuman
 * @example const retarget = createRetargeter(sourceBones, targetBones); retarget();
 */
export function createRetargeter(
  source: readonly Bone[],
  target: readonly Bone[],
  options?: { readonly solveRoot: Bone; readonly hinges?: readonly IHingeConstraint[] },
) {
  const byName = new Map<string, Bone>();
  for (const bone of source) {
    const name = homologousName(bone.name);
    if (byName.has(name)) throw new Error(`Ambiguous retarget source joint: ${name}.`);
    byName.set(name, bone);
  }
  const pairs = [...target]
    .sort((a, b) => depth(a) - depth(b))
    .flatMap((bone) => {
      const name = homologousName(bone.name);
      const input = byName.get(name);
      if (input === undefined) return [];
      return [
        {
          input,
          output: bone,
          inverse: input.getWorldQuaternion(new Quaternion()).invert(),
          basis: bone.getWorldQuaternion(new Quaternion()),
          name,
          inputRest: input.getWorldPosition(new Vector3()),
          outputRest: bone.getWorldPosition(new Vector3()),
        },
      ];
    });
  if (pairs.length === 0) throw new Error("Retarget rigs have no homologous joints.");
  const solve = options === undefined ? undefined : createFBIK(options.solveRoot, options.hinges);
  const root =
    pairs.find(({ name }) => name === "root") ?? pairs.find(({ name }) => name === "pelvis");
  const pelvis = pairs.find(({ name }) => name === "pelvis");
  const sourceHeight = pelvis?.inputRest.y;
  const outputHeight = pelvis?.outputRest.y;
  const scale =
    sourceHeight !== undefined &&
    outputHeight !== undefined &&
    sourceHeight > 1e-6 &&
    outputHeight > 1e-6
      ? outputHeight / sourceHeight
      : 1;
  return (effectors?: readonly IBodyEffector[]) => {
    if (effectors !== undefined && solve === undefined)
      throw new Error("Retarget pinning requires a solve root.");
    if (root !== undefined) {
      const offset = root.input
        .getWorldPosition(new Vector3())
        .sub(root.inputRest)
        .multiplyScalar(scale)
        .add(root.outputRest);
      root.output.position.copy(
        root.output.parent === null ? offset : root.output.parent.worldToLocal(offset),
      );
    }
    const frames = pairs.map((pair) =>
      pair.input.getWorldQuaternion(new Quaternion()).multiply(pair.inverse).multiply(pair.basis),
    );
    for (const [i, { output }] of pairs.entries()) worldRotation(output, frames[i] as Quaternion);
    return effectors === undefined ? undefined : solve?.(effectors);
  };
}
