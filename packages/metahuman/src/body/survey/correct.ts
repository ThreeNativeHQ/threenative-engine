import { extent, smooth } from "../../dna/mesh.js";
import type { IBodyTopology } from "../archive.js";
import type { IBodyBindFrame } from "../pipeline.js";
import { type BodyNeckControls, shapeNeck } from "./neck.js";
import { type BodyProfileControls, profileField } from "./profile.js";
import { cross, pointMm, sub, unit } from "./slices.js";

export interface IBodySurveyCorrections extends BodyProfileControls, BodyNeckControls {
  readonly calfLength?: number;
  readonly pelvisLift?: number;
  readonly shoulderLevel?: number;
  readonly headDepth?: number;
  readonly headWidth?: number;
  readonly headHeight?: number;
  readonly palmDepth?: number;
  readonly heelWidth?: number;
  readonly innerAnkle?: number;
  readonly outerAnkle?: number;
  readonly forefoot?: number;
  readonly ballDepth?: number;
  readonly shoulderSpan?: number;
  readonly pelvicSpan?: number;
  readonly neckLift?: number;
  readonly sternalDrop?: number;
  readonly neckTransition?: number;
}
export interface IBodyNeckFit {
  readonly length?: number;
  readonly width?: number;
}
const bell = (x: number, c: number, r: number) => smooth(r, 0, Math.abs(x - c));
function handFrame(rest: IBodyBindFrame, suffix: string) {
  const ids = ["hand", "middle_01", "index_01", "pinky_01", "foot"].map(
    (key) => rest.jointNames?.indexOf(key + suffix) ?? -1,
  );
  if (ids.some((id) => id < 0)) return;
  const joint = (i: number) => pointMm(rest.joints, ids[i] as number);
  const wrist = joint(0);
  const palm = joint(1);
  const along = unit(sub(palm, wrist));
  const normal = unit(cross(sub(joint(2), joint(3)), along));
  return { wrist, palm, along, normal, ankle: joint(4) };
}

export function applySurveyCorrection(
  data: IBodyTopology,
  rest: IBodyBindFrame,
  config: IBodySurveyCorrections,
  neckFit?: IBodyNeckFit,
) {
  if (
    !Object.values(config).every((value) => value === undefined || Number.isFinite(value)) ||
    (neckFit?.length !== undefined &&
      (!Number.isFinite(neckFit.length) || neckFit.length < -32 || neckFit.length > 20)) ||
    (neckFit?.width !== undefined &&
      (!Number.isFinite(neckFit.width) || Math.abs(neckFit.width) > 18))
  )
    throw new RangeError("Invalid survey correction");
  if (!neckFit?.length && !neckFit?.width && !Object.values(config).some(Boolean)) return;
  const {
    calfLength = 0,
    pelvisLift = 0,
    shoulderLevel = 0,
    headDepth = 0,
    headWidth = 0,
    headHeight = 0,
    palmDepth = 0,
    heelWidth = 0,
    innerAnkle = 0,
    outerAnkle = 0,
    forefoot = 0,
    ballDepth = 0,
    shoulderSpan = 0,
    pelvicSpan = 0,
    neckLift = 0,
    sternalDrop = 0,
  } = config;
  const frames = [handFrame(rest, "_l"), handFrame(rest, "_r")];
  const p = rest.positions;
  const joints = rest.joints;
  const anchor = data.neutral;
  const profile = profileField(rest, config);
  function move(
    out: Float32Array,
    i: number,
    ax: number,
    ay: number,
    armJoint = false,
    joint = false,
  ) {
    const x = (out[i] as number) * 1000;
    const y = (out[i + 1] as number) * 1000;
    const z = (out[i + 2] as number) * 1000;
    const sign = ax < 0 ? -1 : 1;
    const lateral = Math.abs(ax);
    const f = frames[sign > 0 ? 0 : 1];
    let dx = 0;
    let dy = 0;
    let dz = 0;
    if (f && y < 153) {
      const d = z - f.ankle[2];
      const u = sign * (x - f.ankle[0]) - 0.151 * d;
      const heel = bell(d, -10, 66) * smooth(99, 20, y);
      dx += ((sign * u * heelWidth) / 66) * heel;
      const ankle = bell(d, 0, 42) * smooth(6, 22, Math.abs(u));
      dy += ankle * (u > 0 ? outerAnkle * bell(y, 61, 36) : innerAnkle * bell(y, 70, 39));
      const ball = smooth(16, 99, d) * smooth(179, 127, d) * smooth(92, 46, y);
      dz += forefoot * ball;
      dx += sign * 0.15 * forefoot * ball;
      dy += (ballDepth * ball * y) / 40;
    }
    // Changing tape 21 alone can inflate the rear deltoid. Spread the
    // added clavicle span through the upper back, translating each arm as a unit.
    const shaft = armJoint
      ? 1
      : smooth(0.162, 0.246, lateral) *
        Math.max(smooth(1.1, 1.25, ay), smooth(0.207, 0.303, lateral));
    const yoke =
      smooth(0.025, 0.179, lateral) * smooth(1.171, 1.401, ay) * smooth(1.515, 1.432, ay);
    const arm = shaft + (1 - shaft) * yoke;
    if (profile) dz += profile(y, z, arm, lateral, ay, joint);
    dx += sign * 0.5 * shoulderSpan * arm;
    let rise = calfLength * smooth(108, 414, y);
    rise += (pelvisLift - calfLength) * smooth(430, 797, y);
    rise += (shoulderLevel - pelvisLift) * smooth(828, 1245, y);
    dy += rise + (shoulderLevel - rise) * arm;
    if (y > 695 && y < 1060 && lateral < 0.28) {
      const iliac = smooth(30, 100, Math.abs(x)) * bell(y, 850, 186);
      dy += pelvicSpan * iliac * (smooth(838, 910, y) - 0.5);
    }
    if (ay > 1.245 && ay < 1.53 && lateral < 0.11) {
      dy -= sternalDrop * bell(y, 1272, 82) * bell(x, 0, 91) * smooth(-9, 24, z);
    }
    if (ay > 1.378 && lateral < (config.neckTransition ? 0.158 : 0.134)) {
      // Keep neck length adjustments off the upper trapezius and clavicle.
      const full = smooth(1.38, 1.482, ay) * smooth(0.134, 0.1, lateral);
      const neck = smooth(1.385, 1.488, ay) * smooth(0.158, 0.034, lateral);
      const head = full + (neck - full) * (config.neckTransition || 0) * smooth(1.542, 1.46, ay);
      dx += ((x * headWidth) / 150) * head;
      dz += (((z - 8) * headDepth) / 180) * head;
      dy += (((y - 1325) * headHeight) / 220 - 0.5 * shoulderLevel + neckLift) * head;
    }
    if (neckFit && ay > 1.37 && lateral < 0.16) {
      // Translate the jaw and skull rigidly, easing into the neck without
      // dragging the shoulder line down. Use the same field for bind joints.
      const az = joint ? z * 0.001 : (anchor[i + 2] as number);
      const front = smooth(-0.052, 0.06, az);
      const seat =
        smooth(1.427 - 0.042 * front, 1.568 - 0.078 * front, ay) * smooth(0.143, 0.102, lateral);
      dy += (neckFit.length ?? 0) * seat;
      if (neckFit.width) {
        const w =
          smooth(1.405 - 0.032 * front, 1.484 - 0.034 * front, ay) *
          smooth(1.544, 1.468, ay) *
          smooth(0.117, 0.054, lateral) *
          smooth(0.06, 0.02, az);
        dx += x * 0.01 * neckFit.width * w;
        dz += (z - 4) * 0.005 * neckFit.width * w;
      }
    }
    if (f && lateral > 0.329 && palmDepth) {
      const w =
        (x - f.wrist[0]) * f.along[0] +
        (y - f.wrist[1]) * f.along[1] +
        (z - f.wrist[2]) * f.along[2];
      const d =
        (x - f.palm[0]) * f.normal[0] +
        (y - f.palm[1]) * f.normal[1] +
        (z - f.palm[2]) * f.normal[2];
      const t = (palmDepth / 29) * smooth(7, 55, w) * smooth(137, 79, w) * d;
      dx += t * f.normal[0];
      dy += t * f.normal[1];
      dz += t * f.normal[2];
    }
    (out[i] as number) += dx * 0.001;
    (out[i + 1] as number) += dy * 0.001;
    (out[i + 2] as number) += dz * 0.001;
  }
  for (let i = 0; i < p.length; i += 3) move(p, i, anchor[i] as number, anchor[i + 1] as number);
  shapeNeck(anchor, p, config);
  const anchorScale = 1.72 / Math.max(0.001, extent(rest.positions)[1]);
  for (let i = 1; i < (rest.jointNames?.length ?? 0); i++) {
    const name = rest.jointNames?.[i] ?? "";
    const arm = /^(upperarm|lowerarm|wrist|hand|middle|index|ring|pinky|thumb|elbow)_/.test(name);
    move(
      joints,
      i * 3,
      (rest.joints[i * 3] as number) * anchorScale,
      (rest.joints[i * 3 + 1] as number) * anchorScale,
      arm,
      true,
    );
  }
}
