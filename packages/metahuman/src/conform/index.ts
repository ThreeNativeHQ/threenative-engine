export type { IPhotoOutlineContact } from "./align/outline.js";
export type { IConformDetailOptions } from "./detail.js";
export type { IScanAnchor } from "./alignment.js";
export { conformScan, type IConformJoint2D, type IConformScanOptions } from "./fit.js";
export type { IConformMesh } from "./surface.js";
export { conformLinearScan, type IConformContour, type ILinearConformOptions } from "./linear.js";
export { type IPhotoCamera, projectPhoto } from "./align/projection.js";
export { rasterizeSilhouette } from "./align/silhouette.js";
export {
  autoAlignPhotos,
  type IPhotoAlignOptions,
  type IPhotoControl,
  type IPhotoLandmark,
  type IPhotoModelFrame,
  type IPhotoView,
} from "./align/solve.js";
export {
  createMediaPipePhotoDetector,
  type IMediaPipePhotoOptions,
  type IPhotoObservationBinding,
} from "./align/detect.js";
export {
  type IAppearance,
  type IAppearanceCheeks,
  type IAppearanceMakeup,
  type IAppearanceOptions,
  solveAppearance,
} from "./appearance/solve.js";
