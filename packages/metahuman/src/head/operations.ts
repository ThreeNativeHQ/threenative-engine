import { Quaternion } from "three";
import type { IHeadPatchTransform } from "./identity.js";
import { headIndex, headValue } from "./indexed.js";

export function blendPatch(
  base: IHeadPatchTransform,
  target: IHeadPatchTransform,
  amount: number,
): IHeadPatchTransform {
  if (
    !Number.isFinite(amount) ||
    amount < 0 ||
    amount > 1 ||
    base.weights?.length !== target.weights?.length ||
    (target.weights && !Array.from(target.weights).every(Number.isFinite)) ||
    (target.scale !== undefined && (!Number.isFinite(target.scale) || target.scale <= 0)) ||
    (target.rotation &&
      (!target.rotation.every(Number.isFinite) || Math.hypot(...target.rotation) < 1e-8)) ||
    (target.translation && !target.translation.every(Number.isFinite))
  ) {
    throw new Error("Invalid FACE blend");
  }
  const lerp = (a: number, b: number) => a + amount * (b - a);
  const a = base.translation ?? [0, 0, 0];
  const b = target.translation ?? a;
  const q = new Quaternion().fromArray(base.rotation ?? [0, 0, 0, 1]).normalize();
  const r = new Quaternion().fromArray(target.rotation ?? q.toArray()).normalize();
  return {
    scale: lerp(base.scale ?? 1, target.scale ?? base.scale ?? 1),
    rotation: q.slerp(r, amount).toArray(),
    translation: [lerp(a[0], b[0]), lerp(a[1], b[1]), lerp(a[2], b[2])],
    weights:
      base.weights &&
      Array.from(base.weights, (v, i) => lerp(v, headIndex(headValue(target.weights), i))),
  };
}
