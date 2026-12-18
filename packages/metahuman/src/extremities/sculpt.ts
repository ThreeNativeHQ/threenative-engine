import { Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
import { type ExtremitySide, type IExtremityControls, controlsFor } from "./controls.js";

export interface IExtremitySculptChart {
  readonly area: "hand" | "foot";
  readonly side: ExtremitySide;
  readonly vertices: Uint32Array;
  /** Wrist or ankle position and the central MCP or ball position in metres. */
  readonly origin: Vector3;
  readonly end: Vector3;
  /** Positive toward the palm for hands and upward for feet. */
  readonly normal: Vector3;
  readonly floor?: number;
}

const bell = (x: number, center: number, radius: number) =>
  Math.exp(-(((x - center) / radius) ** 2));
const band = (t: number, a: number, b: number, c: number, d: number) =>
  smooth(a, b, t) * smooth(d, c, t);

function hand(t: number, u: number, v: number, length: number, c: (id: string) => number) {
  const wrist = bell(t, -0.04, 0.41) * smooth(-1.12, -0.5, t);
  const palm = smooth(-0.27, 0.69, t);
  const depth = band(t, -0.19, 0.42, 0.79, 1.3);
  const thenar = bell(t, 0.48, 0.39) * bell(u, 0.022, 0.022) * smooth(-0.006, 0.012, v);
  const outer = bell(t, 0.56, 0.42) * bell(u, -0.025, 0.023) * smooth(-0.006, 0.012, v);
  const rim =
    0.001 * c("hypothenarWidth") * band(t, 0.12, 0.54, 0.54, 0.73) * smooth(0.014, 0.035, -u);
  const web = bell(t, 0.77, 0.27) * bell(u, 0.031, 0.009) * bell(v, 0, 0.012);
  const knuckle = bell(t, 1, 0.18) * smooth(0.006, -0.006, v);
  return [
    c("palmLength") * 0.01 * length * smooth(0.02, 1, t),
    u * 0.01 * (c("wristWidth") * wrist + c("palmWidth") * palm) - rim,
    v * 0.01 * (c("wristDepth") * wrist + c("palmDepth") * depth) +
      (c("thenar") * thenar +
        c("hypothenar") * outer -
        c("thumbWebDepth") * web -
        c("knuckleHeight") * knuckle) *
        0.001 +
      0.7 * rim * smooth(-0.009, 0.0045, v),
  ] as const;
}

function foot(
  t: number,
  u: number,
  height: number,
  ankleHeight: number,
  length: number,
  c: (id: string) => number,
) {
  const h = height / ankleHeight;
  const ankle = bell(h, 1.12, 0.55) * smooth(2.45, 1.72, h);
  const bone = bell(h, 1.02, 0.22) * bell(t, -0.013, 0.23) * smooth(0.011, 0.026, Math.abs(u));
  const sole = smooth(1.11, 0.39, h);
  const heel = smooth(0.38, -0.04, t) * sole;
  const mid = bell(t, 0.48, 0.3) * sole;
  const ball = smooth(0.44, 0.92, t) * sole;
  const tip = smooth(0.89, 1.56, t);
  const joint =
    bell(h, 1.18, 0.48) *
    bell(t, 0.055, 0.36) *
    band(h, 0.12, 0.62, 1.62, 2.25) *
    smooth(0.78, 0.46, t);
  const medial = smooth(0.035, -0.035, u);
  const archShift =
    bell(t, 0.24 + 0.19 * medial, 0.25) * smooth(1.1, 0.56, h) * band(t, -0.19, 0.03, 0.61, 0.92);
  const depth = (t - 1) * length + 0.34 * Math.max(0, u - 0.012);
  const web = band(depth, -0.021, 0.007, 0.012, 0.034) * band(u, -0.036, -0.018, 0.035, 0.049);
  const side = band(h, 0.025, 0.21, 0.34, 0.69);
  const inner = band(t, 0.35, 0.85, 0.91, 1.15) * smooth(-0.01, -0.039, u);
  const outer = band(t, 0.29, 0.72, 0.81, 1.01) * smooth(0.016, 0.049, u);
  const roof = band(t, 0.13, 0.48, 0.56, 0.99) * smooth(0.32, 0.68, h + 0.45 * t - 0.16);
  const arch = bell(t, 0.48, 0.31) * smooth(0.021, -0.021, u) * smooth(0.88, 0.1, h);
  return [
    t * length * c("ankleDepth") * 0.01 * ankle -
      0.001 * c("heelDepth") * smooth(-0.13, -0.41, t) * sole +
      c("toeWebDepth") * 0.001 * web * smooth(0.58, 0.31, h),
    u *
      0.01 *
      (c("ankleWidth") * ankle +
        c("heelWidth") * heel +
        c("archWidth") * mid +
        c("forefootWidth") * ball -
        c("forefootTaper") * tip) +
      0.001 *
        (c("ankleBone") * bone * Math.sign(u) +
          c("ankleOffset") * joint +
          c("archBend") * archShift +
          side * (c("outerBall") * outer - c("innerBall") * inner)),
    0.001 * (c("archHeight") * arch + c("instepFullness") * roof * bell(u, 0, 0.036)) +
      height * 0.01 * c("ballDepth") * bell(t, 0.946, 0.295) * sole,
  ] as const;
}

/**
 * Sculpt wrist, palm, ankle and sole contours on a welded body bind frame.
 * @requires npm i @threenative/metahuman
 * @situation Supply a regional extremity sculpt to the body pipeline's cleanBind stage.
 * @constraint Charts use authored weld IDs and body-space landmarks in metres.
 * @example const result = sculptExtremityRegions(bind.positions, charts, { archHeight: 3 });
 */
export function sculptExtremityRegions(
  positions: Float32Array,
  charts: readonly IExtremitySculptChart[],
  settings: IExtremityControls,
) {
  if (positions.length % 3 || !positions.every(Number.isFinite))
    throw new RangeError("Invalid bind mesh");
  const result = positions.slice();
  const p = new Vector3();
  for (const chart of charts) {
    const { origin, end, area, side, floor = 0 } = chart;
    const values = controlsFor(settings, side, "shape");
    if (!values) continue;
    const c = (name: string) => values[name] ?? 0;
    const axis = end.clone().sub(origin);
    if (area === "foot") axis.y = 0;
    const length = axis.length();
    axis.normalize();
    const across = chart.normal.clone().cross(axis).normalize();
    const up = axis.clone().cross(across);
    const ankleHeight = origin.y - floor;
    if (
      ![...origin.toArray(), ...axis.toArray(), ...up.toArray(), floor].every(Number.isFinite) ||
      length < 1e-6 ||
      up.lengthSq() < 0.5 ||
      (area === "foot" && ankleHeight < 1e-6) ||
      chart.vertices.some((i) => i >= positions.length / 3)
    )
      throw new RangeError("Invalid palm or sole chart");
    if (side === "right") across.negate();
    for (const i of chart.vertices) {
      p.fromArray(positions, 3 * i).sub(origin);
      const t = p.dot(axis) / length;
      const u = p.dot(across);
      const v = p.dot(up);
      const [a, b, cHeight] =
        area === "hand"
          ? hand(t, u, v, length, c)
          : foot(t, u, v + ankleHeight, ankleHeight, length, c);
      p.add(origin)
        .addScaledVector(axis, a)
        .addScaledVector(across, b)
        .addScaledVector(up, cHeight);
      p.toArray(result, 3 * i);
    }
  }
  return result;
}
