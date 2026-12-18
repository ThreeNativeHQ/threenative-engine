import type { IBodyTopology } from "./archive.js";
import { createBodySlicer } from "./survey/slices.js";

export interface IBodyStanceOptions {
  readonly maxLegAngle?: number;
  readonly maxArmAngle?: number;
  readonly thighGap?: number;
  readonly armGap?: number;
}

export interface IBodyStance<T> {
  readonly frame: T;
  readonly legAngle: number;
  readonly armAngle: number;
  readonly thighGap: number;
  readonly armGap: number;
  readonly converged: boolean;
}

/**
 * Fit thigh and arm clearance against a pose sampler, with four bounded secant passes per axis.
 * @situation Keep inner thighs and arms from clipping in a close-fitting character pose.
 * @requires npm i @threenative/metahuman
 * @override options.thighGap: change the minimum inner-thigh clearance from 0.42 mm.
 * @constraint Clearance callbacks return signed distances in metres. Sampled frames must be deterministic.
 * @example const stance = fitBodyStance(poseForAngles, innerThighGap, torsoArmGap);
 */
export function fitBodyStance<T>(
  pose: (legAngle: number, armAngle: number) => T,
  thighClearance: (frame: T) => number,
  armClearance: (frame: T) => number,
  { maxLegAngle = 7.22, maxArmAngle = 8, thighGap = 0.00042, armGap = 0 }: IBodyStanceOptions = {},
): IBodyStance<T> {
  if (![maxLegAngle, maxArmAngle, thighGap, armGap].every((v) => Number.isFinite(v) && v >= 0))
    throw new RangeError("Invalid body stance options");
  const sample = (frame: T, clearance: (frame: T) => number) => {
    const gap = clearance(frame);
    if (!Number.isFinite(gap)) throw new RangeError("Invalid sampled body clearance");
    return gap;
  };
  function solve(
    frameAt: (angle: number) => T,
    clearance: (frame: T) => number,
    target: number,
    limit: number,
  ) {
    let lo = 0;
    let low = sample(frameAt(lo), clearance);
    if (low >= target || !limit) return lo;
    let hi = limit;
    let high = sample(frameAt(hi), clearance);
    if (high < target) return high > low ? hi : lo;
    for (let pass = 0; pass < 4; pass++) {
      const t = Math.max(0.05, Math.min(0.95, (target - low) / (high - low)));
      const angle = lo + (hi - lo) * t;
      const gap = sample(frameAt(angle), clearance);
      if (gap >= target) {
        hi = angle;
        high = gap;
      } else {
        lo = angle;
        low = gap;
      }
      if (high - target < 0.000001) break;
    }
    return hi;
  }
  const legAngle = solve((angle) => pose(angle, 0), thighClearance, thighGap, maxLegAngle);
  const armAngle = solve((angle) => pose(legAngle, angle), armClearance, armGap, maxArmAngle);
  const frame = pose(legAngle, armAngle);
  const inner = sample(frame, thighClearance);
  const outer = sample(frame, armClearance);
  return {
    frame,
    legAngle,
    armAngle,
    thighGap: inner,
    armGap: outer,
    converged: inner >= thighGap && outer >= armGap,
  };
}

/**
 * Find the minimum signed lateral separation between two body regions at common slice heights.
 * @situation Measure the inner-thigh or arm-to-torso clearance of a sampled stance.
 * @requires npm i @threenative/metahuman
 * @constraint Regions are ordered from negative to positive x. Sample heights use millimetres and the result uses metres.
 * @example const gap = measureBodyClearance(topology, frame.positions, rightThigh, leftThigh, [480, 510, 540]);
 */
export function measureBodyClearance(
  topology: IBodyTopology,
  positions: Float32Array,
  negative: ReadonlySet<number>,
  positive: ReadonlySet<number>,
  heightsMm: readonly number[],
): number {
  const right = createBodySlicer(topology, positions, { vertices: negative }).sweep(heightsMm);
  const left = createBodySlicer(topology, positions, { vertices: positive }).sweep(heightsMm);
  const rightEdge = new Map(right.map((row) => [row.level, row.right]));
  let minimum = Number.POSITIVE_INFINITY;
  for (const row of left) {
    const edge = rightEdge.get(row.level);
    if (edge !== undefined) minimum = Math.min(minimum, row.left - edge);
  }
  if (!Number.isFinite(minimum))
    throw new RangeError("Body clearance needs at least one common slice");
  return minimum * 0.001;
}
