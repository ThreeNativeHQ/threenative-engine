/**
 * The seven balanced poses the Momentum body engine ships. Each name is a key in the preset
 * table `configure` reads; `a` is the grounded neutral standing pose.
 */
export const MOMENTUM_POSES = Object.freeze({
  a: "A-pose",
  t: "T-pose",
  relaxed: "Relaxed",
  contrapposto: "Contrapposto",
  stride: "Stride",
  squat: "Squat",
  reach: "Reach",
} as const);

/** One of the seven built-in Momentum pose names. */
export type MomentumPoseName = keyof typeof MOMENTUM_POSES;
