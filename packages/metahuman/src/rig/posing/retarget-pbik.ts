import { type Bone, MathUtils, Quaternion, Vector3 } from "three";
import { nativeRigHost, solveNativePbik } from "../../native/rig.js";
import { aimBone, worldRotation } from "./ik.js";

export interface IHingeConstraint {
  readonly bone: Bone;
  readonly axis: Vector3;
  readonly min: number;
  readonly max: number;
}

export interface IBodyEffector {
  readonly end: Bone;
  readonly position: Vector3;
  readonly rotation?: Quaternion;
}

interface IHinge extends IHingeConstraint {
  readonly bind: Quaternion;
}

function hingeLimb(hinge: IHinge, upper: Bone, end: Bone, goal: Vector3): void {
  const a = hinge.bone.position.clone();
  const b = end.position.clone();
  const inverse = hinge.bind.clone().invert();
  const u = a.clone().applyQuaternion(inverse);
  const dotAxis = u.dot(hinge.axis) * b.dot(hinge.axis);
  const cosine = u.dot(b) - dotAxis;
  const sine = u.dot(hinge.axis.clone().cross(b));
  const amplitude = Math.hypot(cosine, sine);
  const start = upper.getWorldPosition(new Vector3());
  if (amplitude < 1e-12 || goal.distanceToSquared(start) < 1e-16) return;
  const desiredDot = (goal.distanceToSquared(start) - a.lengthSq() - b.lengthSq()) * 0.5;
  const phase = Math.atan2(sine, cosine);
  const turn = Math.acos(MathUtils.clamp((desiredDot - dotAxis) / amplitude, -1, 1));
  const candidates = [phase + turn, phase - turn].map((theta) => {
    const angle = theta - 2 * Math.PI * Math.round(theta / (2 * Math.PI));
    return MathUtils.clamp(angle, hinge.min, hinge.max);
  });
  const error = (theta: number) =>
    Math.abs(dotAxis + cosine * Math.cos(theta) + sine * Math.sin(theta) - desiredDot);
  const angle =
    error(candidates[0] as number) <= error(candidates[1] as number)
      ? (candidates[0] as number)
      : (candidates[1] as number);
  hinge.bone.quaternion
    .copy(hinge.bind)
    .multiply(new Quaternion().setFromAxisAngle(hinge.axis, angle));
  hinge.bone.updateWorldMatrix(true, true);
  aimBone(upper, end.getWorldPosition(new Vector3()).sub(start), goal.clone().sub(start));
}

/**
 * Solves multiple full-body effectors with shared ancestors and local hinge limits.
 * @situation plant feet and reach hands on an articulated character with a shared pelvis and spine
 * @constraint expects a unit-scale skeleton in metres and solves at most 20 iterations
 * @requires npm i @threenative/metahuman
 * @example const solve = createFBIK(pelvis, hinges); const result = solve(effectors);
 */
export function createFBIK(root: Bone, constraints: readonly IHingeConstraint[] = []) {
  const hinges = new Map<Bone, IHinge>();
  for (const hinge of constraints) {
    if (
      hinges.has(hinge.bone) ||
      !Number.isFinite(hinge.axis.lengthSq()) ||
      hinge.axis.lengthSq() < 1e-12 ||
      !Number.isFinite(hinge.min) ||
      !Number.isFinite(hinge.max) ||
      hinge.min > hinge.max ||
      hinge.min < -Math.PI ||
      hinge.max > Math.PI ||
      hinge.min > 0 ||
      hinge.max < 0
    ) {
      throw new Error("Invalid PBIK hinge.");
    }
    hinges.set(hinge.bone, {
      ...hinge,
      axis: hinge.axis.clone().normalize(),
      bind: hinge.bone.quaternion.clone(),
    });
  }
  const host = nativeRigHost();
  const scratch = new Vector3();
  return (effectors: readonly IBodyEffector[], tolerance = 0.0001) => {
    if (effectors.length === 0 || !(tolerance > 0 && Number.isFinite(tolerance)))
      throw new Error("PBIK requires goals and a finite tolerance.");
    const paths = effectors.map(({ end, position }) => {
      if (!position.toArray().every(Number.isFinite)) throw new Error("Invalid PBIK goal.");
      const path: Bone[] = [];
      let parent = end.parent;
      while (parent !== null && (parent as Bone).isBone) {
        path.push(parent as Bone);
        if (parent === root) return path;
        parent = parent.parent;
      }
      throw new Error("PBIK effector is outside the solve root.");
    });
    if (host !== undefined) return solveNativePbik(host, root, hinges, effectors, paths, tolerance);
    const membership = new Map<Bone, number[]>();
    for (const [i, path] of paths.entries()) {
      for (const bone of path) {
        const members = membership.get(bone) ?? [];
        members.push(i);
        membership.set(bone, members);
      }
    }
    const shared = [...membership].filter(([bone, pins]) => pins.length > 1 && !hinges.has(bone));
    const axisError = new Vector3();
    const angular = new Vector3();
    const rotation = new Quaternion();
    const measure = () =>
      Math.max(
        ...effectors.map(({ end, position }) => end.getWorldPosition(scratch).distanceTo(position)),
      );
    let maxError = measure();
    let iterations = 0;
    const projected = (v: Vector3, axis: Vector3) => v.addScaledVector(axis, -v.dot(axis));
    while (maxError > tolerance && iterations < 20) {
      for (const [i, { end, position }] of effectors.entries()) {
        const path = paths[i] as Bone[];
        const first = path[0] as Bone;
        const hinge = hinges.get(first);
        if (hinge !== undefined && path[1] !== undefined) hingeLimb(hinge, path[1], end, position);
        for (const bone of path.slice(hinge !== undefined && path[1] !== undefined ? 2 : 0)) {
          if ((membership.get(bone)?.length ?? 0) > 1 && !hinges.has(bone)) break;
          const point = bone.getWorldPosition(new Vector3());
          const tip = end.getWorldPosition(new Vector3());
          if (tip.distanceToSquared(position) <= tolerance * tolerance) break;
          const from = tip.sub(point);
          const to = position.clone().sub(point);
          const constrained = hinges.get(bone);
          if (constrained === undefined) {
            aimBone(bone, from, to);
            continue;
          }
          const axis = constrained.axis
            .clone()
            .applyQuaternion(bone.getWorldQuaternion(new Quaternion()));
          projected(from, axis);
          projected(to, axis);
          if (from.lengthSq() < 1e-16 || to.lengthSq() < 1e-16) continue;
          const change = Math.atan2(axis.dot(from.clone().cross(to)), from.dot(to));
          const relative = constrained.bind.clone().invert().multiply(bone.quaternion);
          const previous =
            2 *
            Math.atan2(
              relative.x * constrained.axis.x +
                relative.y * constrained.axis.y +
                relative.z * constrained.axis.z,
              relative.w,
            );
          const angle = MathUtils.clamp(previous + change, constrained.min, constrained.max);
          bone.quaternion
            .copy(constrained.bind)
            .multiply(new Quaternion().setFromAxisAngle(constrained.axis, angle));
          bone.updateWorldMatrix(false, true);
        }
      }
      // A shared joint must respond to every pin that depends on it. Project the
      // position errors together so one limb cannot repeatedly undo another.
      for (const [bone, pins] of shared) {
        const pivot = bone.getWorldPosition(new Vector3());
        let moment = 1e-6;
        angular.set(0, 0, 0);
        for (const id of pins) {
          const { end, position } = effectors[id] as IBodyEffector;
          const origin = end.getWorldPosition(new Vector3());
          const lever = origin.clone().sub(pivot);
          const error = position.clone().sub(origin);
          angular.add(axisError.crossVectors(lever, error));
          moment += lever.lengthSq();
        }
        const magnitude = angular.length();
        if (magnitude < 1e-10) continue;
        const stiffness = bone === root ? 0.8 : /clavicle/iu.test(bone.name) ? 0.45 : 0;
        const step = Math.min(MathUtils.degToRad(20), (1.3 * (1 - stiffness) * magnitude) / moment);
        worldRotation(
          bone,
          rotation
            .setFromAxisAngle(angular.divideScalar(magnitude), step)
            .multiply(bone.getWorldQuaternion(new Quaternion())),
        );
      }
      iterations++;
      maxError = measure();
    }
    for (const { end, rotation } of effectors)
      if (rotation !== undefined) worldRotation(end, rotation);
    return { iterations, maxError, converged: maxError <= tolerance };
  };
}
