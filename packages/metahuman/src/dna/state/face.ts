/**
 * Creator face-state helpers: quaternion hemisphere alignment and byte-preserving export.
 */
import { MetaHumanAssetError } from "../../errors.js";
import { type IFacePatchState, type IFaceState, readFaceState, writeFaceState } from "./binary.js";
import { bodyNormals } from "./normals.js";

export { bodyNormals };

function sameFloatArray(a: Float32Array, b: Float32Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameNumbers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameFaceState(a: IFaceState, b: IFaceState): boolean {
  return (
    a.version === b.version &&
    a.factor === b.factor &&
    a.symmetry === b.symmetry &&
    a.evaluateBody === b.evaluateBody &&
    a.orientation === b.orientation &&
    sameFloatArray(a.points, b.points) &&
    sameFloatArray(a.normals, b.normals) &&
    sameNumbers(a.markers, b.markers) &&
    sameNumbers(a.lods, b.lods) &&
    a.patches.length === b.patches.length &&
    a.patches.every((patch, index) => {
      const other = b.patches[index] as IFacePatchState;
      return (
        patch.scale === other.scale &&
        sameFloatArray(patch.center, other.center) &&
        sameFloatArray(patch.quaternion, other.quaternion) &&
        sameFloatArray(patch.weights, other.weights) &&
        sameFloatArray(patch.offsets, other.offsets)
      );
    })
  );
}

/**
 * Normalize one patch quaternion and flip its sign when it lies in the opposite hemisphere from
 * `reference`.
 */
export function alignQuaternionHemisphere(
  quaternion: Float32Array,
  reference: Float32Array,
): Float32Array {
  if (quaternion.length < 4 || reference.length < 4) {
    throw new MetaHumanAssetError(
      "TN_MH_STATE_DIMENSION",
      "Quaternions need four components for hemisphere alignment.",
    );
  }
  const x = quaternion[0] as number;
  const y = quaternion[1] as number;
  const z = quaternion[2] as number;
  const w = quaternion[3] as number;
  const length = Math.hypot(x, y, z, w);
  if (!Number.isFinite(length) || length < 1e-12) {
    throw new MetaHumanAssetError("TN_MH_STATE_FORMAT", "Cannot align a zero quaternion.");
  }
  let nx = x / length;
  let ny = y / length;
  let nz = z / length;
  let nw = w / length;
  const dot =
    nx * (reference[0] as number) +
    ny * (reference[1] as number) +
    nz * (reference[2] as number) +
    nw * (reference[3] as number);
  if (dot < 0) {
    nx = -nx;
    ny = -ny;
    nz = -nz;
    nw = -nw;
  }
  return Float32Array.from([nx, ny, nz, nw]);
}

/** Re-emit a face state, returning the exact original bytes when it was not modified. */
export function writeFaceStatePreserving(state: IFaceState, source?: Uint8Array): Uint8Array {
  if (source !== undefined && sameFaceState(readFaceState(source), state)) return source;
  return writeFaceState(state);
}
