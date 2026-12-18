import type { Vector3 } from "three";

export type HairLockKind = "straight" | "wave" | "curl" | "braid" | "short";

export interface ILockFrictionSample {
  displacement: Vector3;
  materialMotion?: Vector3;
  normal: Vector3;
  tangent: Vector3;
  indentation: number;
  gap: number;
  friction: number;
  kind: HairLockKind;
  fabric: boolean;
  sliding?: boolean;
}

const grip = { straight: 1, wave: 1, curl: 0.81, braid: 0.78, short: 0.56 };
const spread = { straight: 1, wave: 0.55, curl: 0.08, braid: 0, short: 0.22 };

export function lockFriction(sample: ILockFrictionSample) {
  const { normal, tangent, kind } = sample;
  const correction = sample.displacement.clone();
  if (sample.materialMotion) correction.sub(sample.materialMotion);
  correction.addScaledVector(normal, -correction.dot(normal));
  const t = tangent.clone().addScaledVector(normal, -tangent.dot(normal));
  const along = correction.dot(t) / Math.max(0.1, t.lengthSq());
  const cross = Math.abs(correction.dot(tangent.clone().cross(normal)));
  correction.addScaledVector(t, -0.55 * along);
  const distance = correction.length();
  const weight = Math.max(0, Math.min(1, 1 - sample.gap / 0.002));
  const pressure = Math.min(
    0.0038,
    0.0011 + 0.91 * Math.max(0, Math.min(0.003, sample.indentation)),
  );
  const limit = weight * sample.friction * grip[kind] * (sample.fabric ? 1.28 : 1) * pressure;
  const sliding = distance > limit * (sample.sliding ? 0.77 : 1.14);
  const strength =
    distance < 1e-8 || limit <= 0 ? 0 : sliding ? Math.min(1, (0.65 * limit) / distance) : 1;
  const fan =
    0.4 *
    weight *
    spread[kind] *
    Math.min(
      1,
      (cross * strength + 0.32 * Math.min(1, sample.friction) * Math.min(0.003, cross)) * 420,
    );
  return { correction: correction.multiplyScalar(-strength), sliding, fan };
}
