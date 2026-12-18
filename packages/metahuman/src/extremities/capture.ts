import { MathUtils, Vector3 } from "three";
import { toes } from "./controls.js";

/**
 * Convert a captured 30-channel toe pose to editable extremity controls.
 * @requires npm i @threenative/metahuman
 * @situation Retarget captured toe angles to a carved foot with virtual DIP flexion.
 * @example const settings = capturedToeControls(capture);
 */
export function capturedToeControls(channels: ArrayLike<number>): Readonly<Record<string, number>> {
  const q = Array.from(channels);
  if (q.length !== 30 || !q.every(Number.isFinite))
    throw new RangeError("Expected 30 finite toe channels");
  const { clamp } = MathUtils;
  const flex = Math.min(
    1,
    Math.max(
      ...toes.map((_, i) =>
        Math.max(Math.abs(q[9 + i] as number) / 42, Math.abs(q[14 + i] as number) / 30),
      ),
    ),
  );
  const room = flex * 0.5 * Math.min(1, Math.max(...q.slice(9, 19).map(Math.abs)) / 16);
  const tucked =
    clamp((-(q[10] as number) - 7) / 10, 0, 1) * clamp(((q[15] as number) - 18) / 16, 0, 1);
  const controls: Record<string, number> = {
    ballFlex: q[8] as number,
    archFlex: clamp((q[8] as number) * 0.115, -2, 5),
    metatarsalFan: clamp((q[23] as number) * 0.21, 0, 1.6),
    plantarFolds: 88,
    toeFan: -Math.min(58, room * 109),
    toeCurl: tucked * 29,
  };
  for (const [i, id] of toes.entries()) {
    controls[`${id}Mtp`] = q[9 + i] as number;
    controls[`${id}Ip`] = (q[14 + i] as number) * (i ? 0.88 : 1);
    if (i) controls[`${id}Dip`] = Math.max(-5, (q[14 + i] as number) * 0.32);
    controls[`${id}Spread`] = (q[19 + i] as number) * 0.59;
    controls[`${id}Roll`] = q[25 + i] as number;
  }
  return controls;
}

/**
 * Solve the preview ankle lift and knee bend while preserving leg segment lengths.
 * @requires npm i @threenative/metahuman
 * @situation Preview an airborne foot before baking a toe gesture.
 * @override amount: fraction of the 58 mm rise, 38 mm advance and 8 degree pitch.
 * @example const lifted = previewFootLift(hip, knee, ankle, 0.5);
 */
export function previewFootLift(hip: Vector3, knee: Vector3, ankle: Vector3, amount: number) {
  if (![amount, ...hip.toArray(), ...knee.toArray(), ...ankle.toArray()].every(Number.isFinite))
    throw new RangeError("Invalid foot lift input");
  const upper = hip.distanceTo(knee);
  const lower = knee.distanceTo(ankle);
  if (upper < 1e-6 || lower < 1e-6) throw new RangeError("Degenerate leg");
  const lift = MathUtils.clamp(amount, 0, 1);
  if (!lift) return { knee: knee.clone(), ankle: ankle.clone(), pitch: 0 };
  const axis = ankle
    .clone()
    .sub(hip)
    .add(new Vector3(0, 0.058 * lift, 0.038 * lift));
  const distance = MathUtils.clamp(
    axis.length(),
    Math.abs(upper - lower) + 1e-7,
    upper + lower - 1e-7,
  );
  if (!axis.lengthSq()) axis.set(0, -1, 0);
  axis.normalize();
  const bend = knee.clone().sub(hip).addScaledVector(axis, -knee.clone().sub(hip).dot(axis));
  if (bend.lengthSq() < 1e-12) {
    bend.set(0, 0, 1).addScaledVector(axis, -axis.z);
    if (bend.lengthSq() < 1e-12) bend.set(1, 0, 0);
  }
  const along = (upper * upper + distance * distance - lower * lower) / (2 * distance);
  return {
    knee: hip
      .clone()
      .addScaledVector(axis, along)
      .addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, upper * upper - along * along))),
    ankle: hip.clone().addScaledVector(axis, distance),
    pitch: MathUtils.degToRad(8 * lift),
  };
}
