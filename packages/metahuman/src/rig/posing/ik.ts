import { type Bone, Quaternion, Vector3 } from "three";

export function worldRotation(bone: Bone, rotation: Quaternion): void {
  const parent = bone.parent;
  bone.quaternion.copy(
    parent === null
      ? rotation
      : parent.getWorldQuaternion(new Quaternion()).invert().multiply(rotation),
  );
  bone.updateWorldMatrix(false, true);
}

export function aimBone(bone: Bone, from: Vector3, to: Vector3): void {
  if (from.lengthSq() < 1e-16 || to.lengthSq() < 1e-16) return;
  const rotation = new Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
  worldRotation(bone, rotation.multiply(bone.getWorldQuaternion(new Quaternion())));
}

/**
 * Bends a two-segment limb toward its pole while preserving segment lengths and end orientation.
 * @situation pose a MetaHuman two-segment limb using a pole vector and fixed segment lengths
 * @requires npm i @threenative/metahuman
 * @example solveLimb(upperArm, elbow, hand, target, elbowPole);
 */
export function solveLimb(upper: Bone, lower: Bone, end: Bone, goal: Vector3, pole: Vector3): void {
  if (![goal.x, goal.y, goal.z, pole.x, pole.y, pole.z].every(Number.isFinite))
    throw new Error("Invalid limb target.");
  const anchor = upper.getWorldPosition(new Vector3());
  const middle = lower.getWorldPosition(new Vector3());
  const tip = end.getWorldPosition(new Vector3());
  const rotation = end.getWorldQuaternion(new Quaternion());
  const a = middle.distanceTo(anchor);
  const b = tip.distanceTo(middle);
  const axis = goal.clone().sub(anchor);
  if (a < 1e-8 || b < 1e-8 || axis.lengthSq() < 1e-16) {
    throw new Error("Cannot solve a degenerate two-bone chain.");
  }
  const length = Math.max(Math.abs(a - b) + 1e-8, Math.min(a + b - 1e-8, axis.length()));
  axis.normalize();
  const along = (a * a - b * b + length * length) / (2 * length);
  const bend = pole.clone().addScaledVector(axis, -pole.dot(axis));
  if (bend.lengthSq() < 1e-16) {
    bend.set(Math.abs(axis.x) < 0.9 ? 1 : 0, Math.abs(axis.x) < 0.9 ? 0 : 1, 0);
    bend.addScaledVector(axis, -bend.dot(axis));
  }
  const nextMiddle = bend
    .normalize()
    .multiplyScalar(Math.sqrt(Math.max(0, a * a - along * along)))
    .addScaledVector(axis, along)
    .add(anchor);
  aimBone(upper, middle.sub(anchor), nextMiddle.clone().sub(anchor));
  const nextTip = axis.multiplyScalar(length).add(anchor);
  aimBone(lower, end.getWorldPosition(new Vector3()).sub(nextMiddle), nextTip.sub(nextMiddle));
  worldRotation(end, rotation);
}

/**
 * Distributes a torso drag over four vertebrae while preserving each segment's length.
 * @situation pose a MetaHuman spine by dragging its upper torso in world space
 * @requires npm i @threenative/metahuman
 * @example const error = dragTorso([spine1, spine2, spine3, spine4], chest, torsoGoal);
 */
export function dragTorso(
  spine: readonly [Bone, Bone, Bone, Bone],
  end: Bone,
  target: Vector3,
): number {
  if (![target.x, target.y, target.z].every(Number.isFinite))
    throw new Error("Invalid torso target.");
  for (const [i, child] of [...spine.slice(1), end].entries()) {
    let parent = child.parent;
    while (parent !== null && parent !== spine[i]) parent = parent.parent;
    if (parent === null) throw new Error("Invalid torso chain.");
  }
  const position = new Vector3();
  const update = new Quaternion();
  const orientation = new Quaternion();
  const tip = new Vector3();
  for (let pass = 0; pass < 20; pass++) {
    if (end.getWorldPosition(tip).distanceToSquared(target) < 1e-8) break;
    for (const [index, vertebra] of spine.entries()) {
      vertebra.getWorldPosition(position);
      const from = end.getWorldPosition(tip).sub(position);
      const to = target.clone().sub(position);
      if (from.lengthSq() < 1e-16 || to.lengthSq() < 1e-16) continue;
      update.setFromUnitVectors(from.normalize(), to.normalize());
      orientation.identity().slerp(update, 0.45 + 0.1 * index);
      worldRotation(vertebra, orientation.multiply(vertebra.getWorldQuaternion(update)));
    }
  }
  return end.getWorldPosition(tip).distanceTo(target);
}
