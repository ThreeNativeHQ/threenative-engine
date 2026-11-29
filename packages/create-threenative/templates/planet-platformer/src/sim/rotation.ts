import { MathUtils, Vector3 } from "three";

const axis = new Vector3();

/** Ease between unit directions, with a preferred turn axis at the antipode. */
export function rotateToward(
  current: Vector3,
  target: Vector3,
  blend: number,
  fallback: Vector3,
): void {
  const dot = MathUtils.clamp(current.dot(target), -1, 1);
  if (dot > 0.999999) {
    current.copy(target);
    return;
  }
  axis.crossVectors(current, target);
  if (axis.lengthSq() < 1e-6) {
    // An antipodal turn needs a side axis (gravity-facing, ActorMovementUtil.cpp:495).
    axis.copy(fallback).addScaledVector(current, -fallback.dot(current));
    if (axis.lengthSq() < 1e-6) axis.set(1, 0, 0).cross(current);
    if (axis.lengthSq() < 1e-6) axis.set(0, 0, 1).cross(current);
  }
  current.applyAxisAngle(axis.normalize(), Math.acos(dot) * blend).normalize();
}
