// Parametric human body engine: the Apache-2.0 Momentum Human Rig (MHR v1.2.2) evaluated over a
// gzipped `FMR1` archive, with 28 body sliders plus height, seven balanced poses, leg sculpting,
// crease fairing and watertight forefoot carving.
export {
  createMomentumBody,
  loadMomentumBody,
  MOMENTUM_CONTROLS,
  MOMENTUM_DEFAULTS,
  MOMENTUM_POSES,
} from "./momentum/index.js";
export type {
  ICharacterBodyEngine,
  IMomentumArchive,
  IMomentumArchiveSource,
  IMomentumBody,
  IMomentumBodyControl,
  IMomentumBodyFrame,
  IMomentumBodyLoadOptions,
  IMomentumBodyPoseOptions,
  IMomentumLandmarks,
  IMomentumRegions,
  IMomentumRigState,
  IMomentumSideLandmarks,
  MomentumBodySliderId,
  MomentumBodyValues,
  MomentumPoseName,
} from "./momentum/index.js";

export {
  type IBodyTopology,
  type IFrmaBodyTopology,
  momentumBodyTopology,
  readFrmaTopology,
  unpackFrmaTopology,
} from "./archive.js";
export type { BodySample } from "./sampling.js";
export type { BodyTape, BodyVector } from "./tables.js";
export { bodyTapePoints, createBodyMeasurements, type IBodyMeasurements } from "./tapes.js";
export {
  bodyMeasurementRanges,
  type IBodyChannelSweep,
  type IBodyMeasurementRange,
  type IBodyRangeOptions,
} from "./ranges.js";
export {
  adjustBodyFat,
  type BodyMeasurementEvaluator,
  fitBodyMeasurements,
  type IBodyFit,
  type IBodyFitOptions,
  type IBodyMeasurementTarget,
} from "./solve.js";

export {
  blendBodyRegions,
  type IBodyBindOffsets,
  type IBodyBlendMask,
  type IBodyBlendOptions,
  type IBodyDonor,
  type IBodyDonorState,
  type IBodyResiduals,
  type IBodySnapshot,
  type IBodySnapshotLayout,
  readBodyBlendMasks,
  readBodyResiduals,
  readBodySnapshot,
} from "./blend.js";
export { extractBodyRelief } from "./definition.js";
export {
  BODY_EVALUATION_STAGES,
  type BodyEvaluationStage,
  evaluateBodyShape,
  type IBodyBindFrame,
  type IBodyShape,
  type IBodyShapeOptions,
} from "./pipeline.js";
export type { IBodySculptControls } from "./sculpt.js";
export { shinDisplacement, shinGLSL } from "./shin.js";
export {
  fitBodyStance,
  type IBodyStance,
  type IBodyStanceOptions,
  measureBodyClearance,
} from "./stance.js";
export type { IBodyNeckFit, IBodySurveyCorrections } from "./survey/correct.js";
export { type IBodyFootLandmarks, measureBodyFoot } from "./survey/foot.js";
export { bodySectionField, type IBodySectionShape } from "./survey/sections.js";
export {
  createBodySlicer,
  type IBodySlice,
  type IBodySliceOptions,
  type IBodySlicer,
} from "./survey/slices.js";
export type { BodySurfaceControls } from "./survey/surface.js";
export {
  AIST_BODY_SOURCES,
  aistBodySurvey,
  type IBodySurveyOptions,
  surveyBodyTargets,
} from "./survey/targets.js";
export {
  type BodyWorkerReply,
  type IBodyWorkerPort,
  type IBodyWorkerRequest,
  installBodyMeasurementWorker,
} from "./measurement-worker.js";
export {
  createBodyMeasurementWorkerClient,
  type IBodyMeasurementWorkerClient,
} from "./worker-client.js";
