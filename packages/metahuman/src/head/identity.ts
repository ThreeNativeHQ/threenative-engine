import { Quaternion, Vector3 } from "three";
import { type IFaceArchive, JOINTS } from "./archive.js";
import { headIndex } from "./indexed.js";

export interface IHeadPatchTransform {
  readonly weights?: ArrayLike<number>;
  readonly scale?: number;
  readonly rotation?: readonly [number, number, number, number];
  readonly translation?: readonly [number, number, number];
}

export type HeadPatchEdit = ArrayLike<number> | IHeadPatchTransform;

export function shapeDelta(
  data: IFaceArchive,
  edits: Readonly<Record<string, HeadPatchEdit>>,
  headScale: number,
): Float32Array {
  if (!Number.isFinite(headScale)) throw new Error("Invalid FACE head scale");
  const scale = Math.min(1.3, Math.max(0.75, headScale));
  const out = new Float32Array(data.native.length + JOINTS * 3);
  const q = new Quaternion();
  const rest = new Vector3();
  const point = new Vector3();
  for (const patch of data.patches) {
    const edit = edits[patch.id];
    if (!edit) continue;
    const transform: IHeadPatchTransform = "length" in edit ? { weights: edit } : edit;
    const weights = transform.weights;
    const localScale = transform.scale ?? 1;
    const translation = transform.translation ?? [0, 0, 0];
    const rotation = transform.rotation ?? [0, 0, 0, 1];
    if (
      (weights &&
        (weights.length !== patch.modes || !Array.from(weights).every(Number.isFinite))) ||
      !Number.isFinite(localScale) ||
      localScale <= 0 ||
      !translation.every(Number.isFinite) ||
      !rotation.every(Number.isFinite) ||
      Math.hypot(...rotation) < 1e-8
    ) {
      throw new Error(`Invalid FACE patch edit ${patch.id}`);
    }
    q.fromArray(rotation).normalize();
    const origin = new Vector3().fromArray(patch.origin ?? [0, 0, 0]);
    const predicted = new Float64Array(patch.ids.length * 3);
    if (weights)
      for (let mode = 0; mode < patch.modes; mode++) {
        const factor = (weights[mode] ?? 0) * (patch.quant[mode] ?? 0);
        if (!factor) continue;
        for (let i = 0; i < predicted.length; i++) {
          predicted[i] =
            headIndex(predicted, i) + factor * headIndex(patch.pca, mode * predicted.length + i);
        }
      }
    for (let row = 0; row < patch.ids.length; row++) {
      const i = headIndex(patch.ids, row) * 3;
      rest.fromArray(data.mean, i).sub(origin);
      point
        .fromArray(predicted, row * 3)
        .add(rest)
        .applyQuaternion(q)
        .multiplyScalar(localScale)
        .sub(rest);
      const weight = headIndex(patch.weights, row);
      out[i] = headIndex(out, i) + weight * (point.x + 0.1 * translation[0]);
      out[i + 1] = headIndex(out, i + 1) + weight * (point.y + 0.1 * translation[1]);
      out[i + 2] = headIndex(out, i + 2) + weight * (point.z + 0.1 * translation[2]);
    }
  }
  if (scale !== 1)
    for (let i = 0; i < Math.min(data.mean.length, out.length); i++) {
      out[i] =
        scale * headIndex(out, i) +
        (scale - 1) * (headIndex(data.mean, i) - headIndex(data.mean, 84 * 3 + (i % 3)));
    }
  return out;
}
