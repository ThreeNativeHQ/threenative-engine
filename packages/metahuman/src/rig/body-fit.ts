import { type Bone, Matrix4, Quaternion, Vector3 } from "three";
import type { ICharacterBodyEngine } from "../body/momentum/index.js";
import type { MomentumBodyValues } from "../body/momentum/parameters.js";
import type { MomentumPoseName } from "../body/momentum/poses.js";
import { homologousName } from "./posing/retarget-data.js";
import { type WeightInfluence, bestFour } from "./reduce.js";

/**
 * Samples Momentum pose skin transforms for a four-weight body reduction.
 * @situation preserve Momentum body movement when exporting a compact game rig
 * @requires npm i @threenative/metahuman
 * @example const motion = bodyMotionBasis(engine, sliders, ["stride", "squat"]); reduceGameRig(rig, motion);
 */
export function bodyMotionBasis(
  engine: Pick<ICharacterBodyEngine, "jointNames" | "evaluate">,
  values: MomentumBodyValues,
  poses: readonly MomentumPoseName[],
): (joint: Bone, point: Vector3) => Float64Array {
  if (poses.length === 0) throw new Error("Body motion fitting needs sampled poses.");
  const names = new Map(engine.jointNames.map((name, i) => [homologousName(name), i]));
  const position = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3();
  const frames = poses.map((pose) => {
    const frame = engine.evaluate(values, pose, { computeNormals: false });
    return engine.jointNames.map((_, i) => {
      const bind = new Matrix4().compose(
        position.fromArray(frame.restJoints, 3 * i),
        rotation.fromArray(frame.restRotations, 4 * i),
        scale.setScalar(frame.restScales[i] as number),
      );
      const posed = new Matrix4().compose(
        position.fromArray(frame.joints, 3 * i),
        rotation.fromArray(frame.rotations, 4 * i),
        scale.setScalar(frame.scales[i] as number),
      );
      if (
        !Number.isFinite(bind.determinant()) ||
        Math.abs(bind.determinant()) < 1e-12 ||
        !posed.elements.every(Number.isFinite)
      )
        throw new Error("Invalid Momentum motion frame.");
      return posed.multiply(bind.invert());
    });
  });
  return (joint, point) => {
    let index: number | undefined;
    for (let item: Bone | null = joint; item?.isBone; item = item.parent as Bone | null) {
      index = names.get(homologousName(item.name));
      if (index !== undefined) break;
    }
    if (index === undefined) throw new Error(`Momentum motion has no joint for ${joint.name}.`);
    const result = new Float64Array(3 * frames.length);
    for (const [i, frame] of frames.entries())
      position
        .copy(point)
        .applyMatrix4(frame[index] as Matrix4)
        .sub(point)
        .multiplyScalar(1000)
        .toArray(result, 3 * i);
    return result;
  };
}

/**
 * Preserves sampled body motion when reducing one skin row to four influences.
 * @situation choose four game-rig influences for a vertex in a body motion or finger pose sweep
 * @requires npm i @threenative/metahuman
 * @example const row = fitBodyWeights(sourceInfluences, sampledJointPositions);
 */
export function fitBodyWeights(
  source: readonly WeightInfluence[],
  samples?: (joint: number) => ArrayLike<number>,
): readonly WeightInfluence[] {
  if (
    source.length < 1 ||
    source.length > 24 ||
    source.some(
      ([id, weight]) =>
        !Number.isInteger(id) || id < 0 || !(weight >= 0 && Number.isFinite(weight)),
    )
  )
    throw new Error("Invalid body skin weights.");
  const sum = source.reduce((value, row) => value + row[1], 0);
  if (sum <= 0 || !Number.isFinite(sum)) throw new Error("Missing body skin weights.");
  const weights = source.map(([joint, weight]) => [joint, weight / sum] as const);
  if (weights.length <= 4) return weights;
  const evaluated = samples === undefined ? [] : weights.map(([joint]) => samples(joint));
  const dimension = evaluated[0]?.length ?? 0;
  const target = new Float64Array(dimension);
  for (const [i, sample] of evaluated.entries()) {
    if (sample.length !== dimension || !Array.from(sample).every(Number.isFinite))
      throw new Error("Invalid body motion sample.");
    for (let c = 0; c < dimension; c++)
      (target[c] as number) += (sample[c] as number) * (weights[i] as readonly [number, number])[1];
  }
  const n = weights.length;
  const gram = new Float64Array(n * n);
  for (let a = 0; a < n; a++) {
    for (let b = 0; b <= a; b++) {
      let value =
        (a === b ? 1 : 0) -
        (weights[a] as readonly [number, number])[1] -
        (weights[b] as readonly [number, number])[1];
      for (let c = 0; c < dimension; c++)
        value +=
          (((evaluated[a] as ArrayLike<number>)[c] as number) - (target[c] as number)) *
          (((evaluated[b] as ArrayLike<number>)[c] as number) - (target[c] as number));
      gram[a * n + b] = gram[b * n + a] = value;
    }
  }
  const output = bestFour(gram, n);
  const result = weights.flatMap(([joint], i) =>
    (output[i] as number) > 0 ? [[joint, output[i] as number] as const] : [],
  );
  if (result.length === 0) throw new Error("Could not reduce body skin weights.");
  return result.sort((a, b) => b[1] - a[1]);
}
