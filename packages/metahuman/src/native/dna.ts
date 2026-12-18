import {
  decodeBodyDna as decodeBody,
  decodeFaceDna as decodeFace,
  readBodyState as readBody,
  readFaceState as readFace,
} from "../dna/index.js";
import { MetaHumanAssetError } from "../errors.js";
import { nativeMetaHumanHost } from "./host.js";

export * from "../dna/index.js";

function validate(bytes: ArrayBuffer | ArrayBufferView, kind: "dna" | "body" | "face"): void {
  const host = nativeMetaHumanHost();
  if (typeof host.validateInterchange !== "function") {
    throw new Error("TN_NATIVE_METAHUMAN_MISSING: runtime has no DNA/state validation");
  }
  const input = ArrayBuffer.isView(bytes)
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : bytes;
  const code = host.validateInterchange(input, kind);
  if (code !== "") throw new MetaHumanAssetError(code, "Native DNA/state validation failed.");
}

/**
 * Decode body DNA 2.5 after the native host checks the file and bind definition.
 * @situation read a MetaHuman body rig and its four geometry LODs in a native game
 * @example const body = decodeBodyDna(bytes, archive, rig);
 */
export const decodeBodyDna: typeof decodeBody = (bytes, archive, body) => {
  validate(bytes, "dna");
  return decodeBody(bytes, archive, body);
};

/**
 * Decode face DNA 2.5 after native interchange validation.
 * @situation read the eight face LODs from a MetaHuman DNA file in a native game
 * @example const face = decodeFaceDna(bytes);
 */
export const decodeFaceDna: typeof decodeFace = (bytes) => {
  validate(bytes, "dna");
  return decodeFace(bytes);
};

/**
 * Read a Creator .body state after the native host validates its Eigen matrices.
 * @situation import a Creator body state in a native game
 * @example const state = readBodyState(bytes);
 */
export const readBodyState: typeof readBody = (bytes) => {
  validate(bytes, "body");
  return readBody(bytes);
};

/**
 * Read a Creator .face state after the native host validates its patches and normals.
 * @situation import a Creator face state in a native game
 * @example const state = readFaceState(bytes);
 */
export const readFaceState: typeof readFace = (bytes) => {
  validate(bytes, "face");
  return readFace(bytes);
};
