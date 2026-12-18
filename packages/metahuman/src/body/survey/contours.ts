import { smooth } from "../../dna/mesh.js";

// In neutral model space, a given distance along the chest is not the same
// as the distance out from the midline. Weight by both depth and breadth
// to redistribute the anterior surface without widening the rib cage.
const bell = (x: number, center: number, radius: number) =>
  Math.exp(-(((x - center) / radius) ** 2));
export function contourWeights(x: number, y: number, z: number) {
  const front = smooth(0.006, 0.097, z);
  const rear = smooth(0.005, -0.067, z);
  const upper = front * bell(y, 1.245, 0.078);
  const outer = bell(x, 0.125, 0.056);
  const side = bell(x, 0.149, 0.045);
  const middle = bell(x, 0.051, 0.045);
  const lower = front * bell(y, 0.821, 0.091);
  const rump = rear * bell(y, 0.866, 0.09);
  const lateral = bell(x, 0.114, 0.066);
  const hip = bell(x, 0.157, 0.053) * (bell(y, 0.878, 0.061) - 0.56 * bell(y, 0.963, 0.055));
  // Keep the lower ribs anchored while rolling the high posterior corner
  // down and forward. Blend over the neck boundary even on the midline.
  const scapula =
    smooth(0.017, -0.099, z) *
    smooth(0.21, 0.096, x) *
    smooth(1.269, 1.424, y) *
    smooth(1.49, 1.415, y);
  return {
    scapula,
    drop: scapula * smooth(1.337, 1.424, y),
    foldLift:
      bell(x, 0.187, 0.021) *
      bell(y, 1.246, 0.015) *
      bell(z, -0.03, 0.049) *
      smooth(0.225, 0.206, x),
    line: smooth(1.345, 1.422, y) * smooth(1.468, 1.435, y) * bell(x, 0.145, 0.038),
    blade: rear * bell(y, 1.432, 0.069) * smooth(0.202, 0.089, x) * smooth(1.465, 1.425, y),
    collar:
      front *
      smooth(1.449, 1.389, y) *
      bell(y, 1.372, 0.091) *
      (0.66 + 0.34 * bell(x, 0.091, 0.108)),
    fold: front * bell(x, 0.13, 0.048) * bell(y, 1.275, 0.071),
    arc: front * bell(x, 0.1, 0.071) * (bell(y, 1.284, 0.05) - 0.69 * bell(y, 1.22, 0.036)),
    lower: front * bell(x, 0.065, 0.099) * bell(y, 1.184, 0.036),
    sternum: front * bell(x, 0, 0.042) * bell(y, 1.197, 0.064),
    sidewall: front * bell(x, 0.136, 0.04) * bell(y, 1.211, 0.049),
    underside: front * bell(x, 0.086, 0.052) * bell(y, 1.207, 0.036),
    ribs: front * bell(y, 1.175, 0.061) * bell(x, 0.062, 0.103),
    cup: upper * (outer - 0.45 * middle),
    cupBreadth: upper * bell(x, 0.078, 0.074) * smooth(0, 0.059, x),
    side: side * front * bell(y, 1.234, 0.105),
    high: front * bell(y, 1.293, 0.06) * bell(x, 0.088, 0.093),
    pelvis:
      lower * bell(x, 0.069, 0.049) - 0.16 * front * bell(x, 0.017, 0.056) * bell(y, 0.86, 0.076),
    round: rump * (lateral - 0.55 * bell(x, 0.041, 0.051)),
    thigh: rear * bell(y, 0.762, 0.061) * bell(x, 0.091, 0.064),
    flank: hip * smooth(0.011, 0.073, z),
    lumbar: rear * bell(y, 0.924, 0.07) * bell(x, 0.05, 0.094),
  };
}
export interface ISurfaceContourValues {
  readonly scapula: number;
  readonly bustRound: number;
  readonly hipRound: number;
  readonly hipBlend: number;
  readonly underarm: number;
  readonly shoulderLine: number;
  readonly backArc: number;
  readonly chestSlope: number;
  readonly bustCurve: number;
}
export function shapeContours(
  pt: { i: number; contours: ReturnType<typeof contourWeights>; backOnly: boolean },
  p: Float32Array,
  values: ISurfaceContourValues,
) {
  const { i, contours: w } = pt;
  (p[i + 2] as number) += w.scapula * values.scapula;
  (p[i + 1] as number) -= 0.46 * w.drop * values.scapula;
  if (pt.backOnly) return;
  const { bustRound, hipRound, hipBlend } = values;
  (p[i] as number) +=
    Math.sign(p[i] as number) *
    ((0.42 * w.cupBreadth + 0.21 * w.side) * bustRound - 0.43 * hipBlend * w.flank);
  // Lift the inner sleeve along the local normal of the A-pose arm.
  (p[i] as number) += Math.sign(p[i] as number) * 0.78 * w.foldLift * values.underarm;
  (p[i + 1] as number) += 0.62 * w.foldLift * values.underarm;
  (p[i + 1] as number) += 0.42 * w.sidewall * bustRound + w.line * values.shoulderLine;
  (p[i + 2] as number) += w.blade * values.backArc;
  (p[i + 2] as number) +=
    values.chestSlope * (-w.collar + 0.41 * w.fold) +
    values.bustCurve *
      (w.arc + 0.52 * w.lower + 0.38 * w.sternum - 1.28 * w.sidewall + 0.96 * w.underside);
  (p[i + 2] as number) +=
    (w.cup + 0.42 * w.high + 0.52 * w.ribs) * bustRound -
    (w.round + 0.42 * w.thigh - 0.24 * w.lumbar) * hipRound +
    (w.pelvis - 0.66 * w.flank) * hipBlend;
}
