import { type Bone, Euler, MathUtils, Quaternion, type Vector3 } from "three";
import { solveLimb, worldRotation } from "./ik.js";
import { type GroundStance, legPlacement } from "./poses.js";

export interface ILoadBearingLeg {
  readonly hip: Bone;
  readonly knee: Bone;
  readonly ankle: Bone;
  /** Lowest sample of the level sole in ankle-local metres. */
  readonly sole: Vector3;
  readonly soleSamples?: readonly Vector3[];
  readonly pole: Vector3;
}

function soleHeight(leg: ILoadBearingLeg): number {
  const world = (sample: Vector3) => leg.ankle.localToWorld(sample.clone()).y;
  return Math.min(world(leg.sole), ...(leg.soleSamples ?? []).map(world));
}

/**
 * Fits two load-bearing legs to a common plane from the measured limb lengths.
 * @situation ground a fitted body in stride, squat, contrapposto or sitting
 * @requires npm i @threenative/metahuman
 * @example const ground = prepareLegs(pelvis, leftLeg, rightLeg); ground("squat");
 */
export function prepareLegs(pelvis: Bone, left: ILoadBearingLeg, right: ILoadBearingLeg) {
  const legs = [left, right];
  const bind = pelvis.position.clone();
  const length = legs.map(
    ({ hip, knee, ankle }) =>
      hip
        .getWorldPosition(ankle.position.clone())
        .distanceTo(knee.getWorldPosition(ankle.position.clone())) +
      knee
        .getWorldPosition(ankle.position.clone())
        .distanceTo(ankle.getWorldPosition(ankle.position.clone())),
  );
  const neutral = legs.map((leg) => leg.ankle.getWorldPosition(leg.ankle.position.clone()));
  const ankleBind = legs.map((leg) => leg.ankle.getWorldQuaternion(new Quaternion()));

  return (stance: GroundStance): void => {
    pelvis.position.copy(bind);
    pelvis.updateWorldMatrix(true, true);
    const offsets = legPlacement[stance];
    const frames = offsets.map(([, , pitch, yaw], i) =>
      new Quaternion()
        .setFromEuler(new Euler(MathUtils.degToRad(pitch), MathUtils.degToRad(yaw), 0, "YXZ"))
        .multiply(ankleBind[i] as Quaternion),
    );
    const goals = legs.map((leg, i) => {
      const result = (neutral[i] as Vector3).clone();
      const [side, ahead] = offsets[i] as readonly [number, number, number, number];
      result.x += side * (length[i] as number);
      result.z += ahead * (length[i] as number);
      const height = (sample: Vector3) => sample.clone().applyQuaternion(frames[i] as Quaternion).y;
      result.y = -Math.min(height(leg.sole), ...(leg.soleSamples ?? []).map(height));
      return result;
    });
    // Both legs share the lower feasible hip height.
    const shift = Math.min(
      ...legs.map((leg, i) => {
        const delta = leg.hip.getWorldPosition(leg.ankle.position.clone()).sub(goals[i] as Vector3);
        const reach =
          (length[i] as number) * (stance === "sitting" ? 0.62 : stance === "squat" ? 0.74 : 0.985);
        return (
          Math.sqrt(Math.max(0, reach * reach - delta.x * delta.x - delta.z * delta.z)) - delta.y
        );
      }),
    );
    const world = pelvis.getWorldPosition(pelvis.position.clone());
    world.y += shift;
    pelvis.position.copy(pelvis.parent === null ? world : pelvis.parent.worldToLocal(world));
    pelvis.updateWorldMatrix(false, true);
    for (const [i, leg] of legs.entries()) {
      solveLimb(leg.hip, leg.knee, leg.ankle, goals[i] as Vector3, leg.pole);
      worldRotation(leg.ankle, frames[i] as Quaternion);
    }
  };
}

/**
 * Shortens the lower leg enough to level its sole with the higher sole.
 * @situation correct a planted foot after interpolating two supported body poses
 * @requires npm i @threenative/metahuman
 * @example const repair = prepareFootLock(leftLeg, rightLeg); repair();
 */
export function prepareFootLock(left: ILoadBearingLeg, right: ILoadBearingLeg): () => boolean {
  return () => {
    const gap = soleHeight(left) - soleHeight(right);
    if (Math.abs(gap) < 0.0002) return false;
    const leg = gap > 0 ? right : left;
    const goal = leg.ankle.getWorldPosition(leg.ankle.position.clone());
    const orientation = leg.ankle.getWorldQuaternion(new Quaternion());
    goal.y += Math.abs(gap);
    solveLimb(leg.hip, leg.knee, leg.ankle, goal, leg.pole);
    worldRotation(leg.ankle, orientation);
    return true;
  };
}

/**
 * Moves the fitted pelvis within both planted legs' reach and preserves ankle orientations.
 * @situation drag a MetaHuman pelvis while keeping both planted feet at their current transforms
 * @requires npm i @threenative/metahuman
 * @example hipDrag(pelvis, pelvisGoal, leftLeg, rightLeg);
 */
export function hipDrag(
  pelvis: Bone,
  target: Vector3,
  left: ILoadBearingLeg,
  right: ILoadBearingLeg,
): void {
  if (![target.x, target.y, target.z].every(Number.isFinite))
    throw new Error("Invalid pelvis target.");
  const origin = pelvis.getWorldPosition(pelvis.position.clone());
  const delta = target.clone().sub(origin);
  const legs = [left, right].map((leg) => {
    const hip = leg.hip.getWorldPosition(leg.hip.position.clone());
    const knee = leg.knee.getWorldPosition(leg.knee.position.clone());
    const end = leg.ankle.getWorldPosition(leg.ankle.position.clone());
    return {
      leg,
      span: hip.clone().sub(end),
      end,
      reach: hip.distanceTo(knee) + knee.distanceTo(end) - 1e-8,
    };
  });
  let scale = 1;
  const travel = delta.lengthSq();
  if (travel < 1e-16) return;
  for (const { span, reach } of legs) {
    const dot = delta.dot(span);
    const discriminant = dot * dot - travel * (span.lengthSq() - reach * reach);
    scale = Math.min(scale, Math.max(0, (Math.sqrt(Math.max(0, discriminant)) - dot) / travel));
  }
  origin.addScaledVector(delta, scale);
  pelvis.position.copy(pelvis.parent === null ? origin : pelvis.parent.worldToLocal(origin));
  pelvis.updateWorldMatrix(false, true);
  for (const { leg, end } of legs) solveLimb(leg.hip, leg.knee, leg.ankle, end, leg.pole);
}
