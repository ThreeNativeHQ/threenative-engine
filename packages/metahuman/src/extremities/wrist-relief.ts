import { type Quaternion, Vector3 } from "three";
import { smooth } from "../dna/mesh.js";

export interface IWristFrame {
  readonly origin: Vector3;
  readonly rotation: Quaternion;
  readonly forearm: Vector3;
  readonly thumb?: Vector3;
}

const bell = (x: number, y: number, a: number, b: number, w: number, h: number) =>
  Math.exp(-0.5 * (((x - a) / w) ** 2 + ((y - b) / h) ** 2));

/**
 * Apply corrective soft tissue relief at the ulnar head and proximal thenar pad.
 * @requires npm i @threenative/metahuman
 * @situation Preserve wrist and thumb contours when a posed wrist bends and deviates.
 * @constraint Output and reference must be distinct welded position buffers.
 * @example applyWristRelief(posedPositions, restPositions, restWrist, posedWrist, 1, 100);
 */
export function applyWristRelief(
  positions: Float32Array,
  rest: Float32Array,
  base: IWristFrame,
  pose: IWristFrame,
  sign: 1 | -1,
  amount: number,
) {
  if (
    positions.length !== rest.length ||
    positions.length % 3 ||
    positions.buffer === rest.buffer ||
    !Number.isFinite(amount)
  )
    throw new RangeError("Invalid wrist mesh");
  const baseRotation = base.rotation.clone().normalize();
  const poseRotation = pose.rotation.clone().normalize();
  const inverse = baseRotation.clone().invert();
  const restAxis = base.forearm.clone().sub(base.origin);
  const scale = 0.105 * restAxis.length();
  if (!Number.isFinite(scale) || scale < 1e-6) return positions;
  const axis = pose.forearm
    .clone()
    .sub(pose.origin)
    .normalize()
    .applyQuaternion(poseRotation.clone().invert())
    .multiplyScalar(sign);
  restAxis.normalize().applyQuaternion(inverse).multiplyScalar(sign);
  const bend = smooth(0.21, 0.425, restAxis.y - axis.y) * Math.max(0, Math.min(100, amount)) * 0.01;
  const tilt = smooth(0.225, 0.43, axis.z - restAxis.z);
  const tuck =
    base.thumb && pose.thumb
      ? smooth(
          0.135,
          0.235,
          pose.thumb.clone().normalize().applyQuaternion(poseRotation.clone().invert()).z * sign -
            base.thumb.clone().normalize().applyQuaternion(inverse).z * sign,
        )
      : 0;
  if (!bend || (!tilt && !tuck)) return positions;
  const p = new Vector3();
  const delta = new Vector3();
  for (let k = 0; k < positions.length; k += 3) {
    p.fromArray(rest, k).sub(base.origin);
    if (p.lengthSq() > (5 * scale) ** 2) continue;
    const { x, y, z } = p.applyQuaternion(inverse).multiplyScalar(sign / scale);
    if (z < -0.2) {
      const band = Math.exp(-0.5 * ((y - 0.54 * x + 0.22) / 0.46) ** 2);
      const mask =
        smooth(-0.3, 1.02, x) *
        smooth(2.67, 1.9, x) *
        smooth(-0.49, 1.63, -z - 0.78 * x) *
        band *
        smooth(-0.2, -0.65, z);
      delta.set(0.08, 0.13, 0.135).multiplyScalar(mask * scale * sign * tuck * bend);
    } else {
      const mask =
        smooth(0.31, 0.9, z) *
        smooth(1.95, 1.55, z) *
        smooth(1.08, 0.63, Math.abs(y)) *
        smooth(2.16, 1.78, x) *
        smooth(-2.9, -2.15, x);
      const head = bell(x, y, -0.02, -0.37, 0.35, 0.36);
      const shaft = bell(x, y, -0.56, -0.57, 0.53, 0.46);
      const pad = bell(x, y, -0.23, 0.28, 0.46, 0.38);
      const heel = bell(x, y, 0.72, -0.13, 0.55, 0.4);
      delta
        .set(
          0.1 * head - 0.06 * shaft - 0.1 * pad + 0.08 * heel,
          0.1 * shaft + 0.035 * pad - 0.07 * heel,
          0.135 * head - 0.05 * shaft + 0.045 * pad - 0.055 * heel,
        )
        .multiplyScalar(mask * scale * sign * tilt * bend);
    }
    if (delta.lengthSq())
      p.fromArray(positions, k).add(delta.applyQuaternion(poseRotation)).toArray(positions, k);
  }
  return positions;
}
