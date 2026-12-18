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
