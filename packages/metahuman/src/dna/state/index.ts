export {
  BODY_BONE_COUNT,
  BODY_GUI_COUNT,
  BODY_MODEL,
  BODY_VERTEX_COUNT,
  FACE_MARKER_COUNT,
  FACE_MODEL,
  FACE_NORMAL_COUNT,
  FACE_PATCH_COUNTS,
  FACE_POINT_COUNT,
  STATE_FILE_LIMIT,
  STATE_LOD_COUNTS,
  bodyMagic,
  faceMagic,
  readBodyState,
  readFaceState,
  stateType,
  writeBodyState,
  writeFaceState,
} from "./binary.js";
export type { IBodyState, IFacePatchState, IFaceState } from "./binary.js";
export {
  bodyAxesFromRotations,
  bodyRotationsFromAxes,
  writeBodyStatePreserving,
} from "./body.js";
export { alignQuaternionHemisphere, writeFaceStatePreserving } from "./face.js";
export { bodyNormals } from "./normals.js";
export type { INormalLodSource } from "./normals.js";
