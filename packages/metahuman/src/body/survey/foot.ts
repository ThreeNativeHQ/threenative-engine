import type { IBodyTopology } from "../archive.js";
import type { BodyVector } from "../tables.js";
import { createBodySlicer, dot, pointMm, sub, unit } from "./slices.js";

export interface IBodyFootLandmarks {
  readonly ankle: BodyVector;
  readonly secondToe: BodyVector;
  readonly bigToeJoint: BodyVector;
  readonly littleToeJoint: BodyVector;
}

/**
 * Measure AIST foot length, heel breadth, ball section, slant and toe splay.
 * @situation Measure a welded character foot with labelled toe joint landmarks for footwear fit.
 * @requires npm i @threenative/metahuman
 * @constraint Landmarks are in millimetres, mesh coordinates in metres.
 * @example const foot = measureBodyFoot(topology, positions, footVertices, toeLandmarks);
 */
export function measureBodyFoot(
  topology: IBodyTopology,
  positions: Float32Array,
  vertices: ReadonlySet<number>,
  { ankle, secondToe, bigToeJoint, littleToeJoint }: IBodyFootLandmarks,
): Readonly<Record<number, number>> {
  if (
    positions.length !== topology.vertexCount * 3 ||
    ![ankle, secondToe, bigToeJoint, littleToeJoint].every((p) => p.every(Number.isFinite))
  ) {
    throw new RangeError("Invalid foot frame");
  }
  const horizontal = (p: BodyVector): BodyVector => [p[0], 0, p[2]];
  const aim = unit(horizontal(sub(secondToe, ankle)));
  const across = unit([aim[2], 0, -aim[0]]);
  let heel: BodyVector | undefined;
  let tip: BodyVector | undefined;
  let back = Number.POSITIVE_INFINITY;
  let front = Number.NEGATIVE_INFINITY;
  const points = Array.from(vertices, (id) => {
    if (!Number.isInteger(id) || id < 0 || id >= topology.vertexCount)
      throw new RangeError("Invalid foot vertex");
    return pointMm(positions, id);
  });
  for (const p of points) {
    const along = dot(p, aim);
    if (p[1] < ankle[1] && along < back) {
      heel = p;
      back = along;
    }
    if (Math.abs(dot(sub(p, secondToe), across)) < 8 && along > front) {
      tip = p;
      front = along;
    }
  }
  if (!heel || !tip) throw new RangeError("Survey foot has no heel or second toe tip");
  const long = unit(horizontal(sub(tip, heel)));
  const wide = unit([long[2], 0, -long[0]]);
  const frame = (originMm: BodyVector, normal: BodyVector) =>
    createBodySlicer(topology, positions, { originMm, normal, across: wide, vertices });
  let length = 0;
  const uv = points.map((p) => {
    const q = sub(p, heel as BodyVector);
    const d = dot(q, long);
    length = Math.max(length, d);
    return [dot(q, wide), d] as const;
  });
  const heelSection = frame(heel, long).cut(0.16 * length);
  const medial = dot(sub(bigToeJoint, heel), long);
  const lateral = dot(sub(littleToeJoint, heel), long);
  let a = medial;
  let b = lateral;
  let x = Number.POSITIVE_INFINITY;
  let y = Number.NEGATIVE_INFINITY;
  for (const [u, v] of uv) {
    if (v < medial && v > medial - 0.125 * length && u < x) {
      x = u;
      a = v;
    }
    if (v < lateral && v > lateral - 0.125 * length && u > y) {
      y = u;
      b = v;
    }
  }
  if (!heelSection || !Number.isFinite(x) || !Number.isFinite(y) || !(y > x))
    throw new RangeError("Incomplete foot sections");
  const width = y - x;
  const slant = a - b;
  const origin = heel.map(
    (h, i) => h + (long[i] as number) * a + (wide[i] as number) * x,
  ) as unknown as BodyVector;
  const normal = long.map(
    (v, i) => v * width + (wide[i] as number) * slant,
  ) as unknown as BodyVector;
  const ball = frame(origin, normal).cut(0);
  let inside = Number.POSITIVE_INFINITY;
  let outside = Number.NEGATIVE_INFINITY;
  for (const [u, v] of uv) {
    if (v - a > 0.089 * length) inside = Math.min(inside, (u - x) / (v - a));
    if (v - b > 0.085 * length && v < 0.88 * length) outside = Math.max(outside, (u - y) / (v - b));
  }
  if (!ball || ![inside, outside].every(Number.isFinite))
    throw new RangeError("Incomplete foot ball or toe span");
  const deg = 180 / Math.PI;
  return {
    77: length,
    84: heelSection.width,
    86: a,
    74: b,
    68: width,
    75: Math.hypot(width, slant),
    76: ball.girth,
    67: deg * Math.atan2(width, Math.abs(slant)),
    96: deg * Math.abs(Math.atan(inside) - Math.atan2(x - heelSection.left, a - 0.16 * length)),
    97: deg * Math.abs(Math.atan(outside) - Math.atan2(y - heelSection.right, b - 0.16 * length)),
  };
}
