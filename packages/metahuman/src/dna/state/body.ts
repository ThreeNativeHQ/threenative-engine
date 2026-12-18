/**
 * Creator body-state helpers: joint rotation/axis-matrix conversion with quaternion hemisphere
 * alignment and byte-preserving export.
 */
import { Matrix3, Matrix4, Quaternion } from "three";

import { MetaHumanAssetError } from "../../errors.js";
import { BODY_BONE_COUNT, type IBodyState, readBodyState, writeBodyState } from "./binary.js";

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

function sameBodyState(a: IBodyState, b: IBodyState): boolean {
  return (
    a.version === b.version &&
    a.delta === b.delta &&
    a.floor === b.floor &&
    a.faceBlend === b.faceBlend &&
    a.scale === b.scale &&
    a.evaluatePose === b.evaluatePose &&
    a.type === b.type &&
    sameFloatArray(a.gui, b.gui) &&
    sameFloatArray(a.v, b.v) &&
    sameFloatArray(a.j, b.j) &&
    sameFloatArray(a.seam, b.seam) &&
    sameFloatArray(a.positions, b.positions) &&
    sameFloatArray(a.joints, b.joints) &&
    sameFloatArray(a.axes, b.axes) &&
    sameNumbers(a.locks, b.locks) &&
    (a.faceState === null
      ? b.faceState === null
      : b.faceState !== null && sameFloatArray(a.faceState, b.faceState)) &&
    a.targets.length === b.targets.length &&
    a.targets.every(
      ([name, value], index) =>
        name === (b.targets[index] as readonly [string, number])[0] &&
        value === (b.targets[index] as readonly [string, number])[1],
    )
  );
}

/** Convert 342 neutral quaternions to their 3x3 column-major rotation matrices. */
export function bodyAxesFromRotations(rotations: Float32Array): Float32Array {
  if (rotations.length !== 4 * BODY_BONE_COUNT) {
    throw new MetaHumanAssetError(
      "TN_MH_STATE_DIMENSION",
      `Creator body rotations need ${4 * BODY_BONE_COUNT} components.`,
    );
  }
  const out = new Float32Array(BODY_BONE_COUNT * 9);
  const matrix = new Matrix3();
  const q = new Quaternion();
  const rotation = new Matrix4();
  for (let i = 0; i < BODY_BONE_COUNT; i += 1) {
    q.fromArray(rotations, i * 4).normalize();
    matrix.setFromMatrix4(rotation.makeRotationFromQuaternion(q)).toArray(out, 9 * i);
  }
  return out;
}

/**
 * Recover unit quaternions from 3x3 axis matrices, flipping each into the same hemisphere as
 * the supplied reference neutral quaternions.
 */
export function bodyRotationsFromAxes(
  axes: Float32Array,
  jointRotation: Float32Array,
): Float32Array {
  if (axes.length !== 9 * BODY_BONE_COUNT || jointRotation.length !== 4 * BODY_BONE_COUNT) {
    throw new MetaHumanAssetError(
      "TN_MH_STATE_DIMENSION",
      "Creator body axes or reference rotations have the wrong dimensions.",
    );
  }
  const out = new Float32Array(BODY_BONE_COUNT * 4);
  const mat = new Matrix3();
  const rotation = new Matrix4();
  const basis = new Quaternion();
  const q = new Quaternion();
  for (let i = 0; i < BODY_BONE_COUNT; i += 1) {
    mat.fromArray(axes, 9 * i);
    if (Math.abs(mat.determinant() - 1) > 0.01) {
      throw new MetaHumanAssetError(
        "TN_MH_STATE_FORMAT",
        `Unsupported bind transform at joint ${i}.`,
      );
    }
    q.setFromRotationMatrix(rotation.setFromMatrix3(mat)).normalize();
    if (q.dot(basis.fromArray(jointRotation, i * 4)) < 0) {
      q.set(-q.x, -q.y, -q.z, -q.w);
    }
    q.toArray(out, i * 4);
  }
  return out;
}

/** Re-emit a body state, returning the exact original bytes when it was not modified. */
export function writeBodyStatePreserving(state: IBodyState, source?: Uint8Array): Uint8Array {
  if (source !== undefined && sameBodyState(readBodyState(source), state)) return source;
  return writeBodyState(state);
}
