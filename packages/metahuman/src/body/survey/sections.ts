import { extent, smooth } from "../../dna/mesh.js";
import type { BodyVector } from "../tables.js";

export interface IBodySectionShape {
  readonly units: number;
  /** Distance down from crown, lateral gain %, depth gain %, anterior offset. */
  readonly rows: readonly (readonly [number, number, number, number])[];
  readonly armOffset?: number;
  readonly width?: number;
  readonly depth?: number;
  /** Left and right hip, knee and ankle coordinates are supplied in metres. */
  readonly legAxes?: readonly [
    readonly [BodyVector, BodyVector, BodyVector],
    readonly [BodyVector, BodyVector, BodyVector],
  ];
}

/**
 * Build the 2,001-station Catmull-Rom bind-space profile.
 * @situation Author independent lateral and sagittal gains at measured heights along a body.
 * @requires npm i @threenative/metahuman
 * @example const profile = bodySectionField({ units: 1720, rows: [[0, 0, 0, 0], [1720, 0, 0, 0]] });
 */
export function bodySectionField({
  units,
  rows,
  armOffset = 0,
  width = 1,
  depth = 1,
}: IBodySectionShape): Float32Array {
  if (
    !Number.isFinite(units) ||
    units <= 0 ||
    rows.length < 2 ||
    rows.some(
      (r, i) =>
        r.length !== 4 ||
        !r.every(Number.isFinite) ||
        r[0] < 0 ||
        r[0] > units ||
        (i > 0 && r[0] <= (rows[i - 1]?.[0] as number)) ||
        Math.abs(r[1]) > 50 ||
        Math.abs(r[2]) > 50 ||
        Math.abs(r[3]) > units * 0.08,
    ) ||
    !Number.isFinite(armOffset) ||
    Math.abs(armOffset) > units * 0.08 ||
    ![width, depth].every((v) => Number.isFinite(v) && v >= 0 && v <= 2)
  )
    throw new RangeError("Invalid body section measurements");
  const last = rows.length - 1;
  const table = new Float32Array(2001 * 3);
  for (let k = 0, i = 0; k <= 2000; k++) {
    const level = (units * k) / 2000;
    while (i < last - 1 && (rows[i + 1]?.[0] as number) < level) i++;
    const a = rows[Math.max(i - 1, 0)] as readonly number[];
    const b = rows[i] as readonly number[];
    const c = rows[i + 1] as readonly number[];
    const d = rows[Math.min(i + 2, last)] as readonly number[];
    const span = (c[0] as number) - (b[0] as number);
    const t = Math.max(0, Math.min(1, (level - (b[0] as number)) / span));
    for (let j = 1; j <= 3; j++) {
      const v = b[j] as number;
      const w = c[j] as number;
      const m = (span * (w - (a[j] as number))) / ((c[0] as number) - (a[0] as number));
      const n = (span * ((d[j] as number) - v)) / ((d[0] as number) - (b[0] as number));
      table[3 * k + j - 1] =
        (v + (w - v) * t * t * (3 - 2 * t) + t * (1 - t) * (m * (1 - t) - n * t)) /
        (j === 3 ? units : 100);
    }
  }
  return table;
}

export function applyBodySections(
  neutral: Float32Array,
  positions: Float32Array,
  joints: Float32Array,
  shape: IBodySectionShape,
  jointNames: readonly string[],
) {
  const chart = bodySectionField(shape);
  const [floor, crown] = extent(positions);
  const height = crown - floor;
  if (!(height > 0)) throw new RangeError("Body sections need positive stature");
  const { width = 1, depth = 1, armOffset = 0, legAxes } = shape;
  if (
    legAxes?.some(
      (leg) =>
        leg.some((joint) => !joint.every(Number.isFinite)) ||
        !(leg[0][1] > leg[1][1] && leg[1][1] > leg[2][1]),
    )
  ) {
    throw new RangeError("Invalid body section leg axes");
  }
  const warp = (array: Float32Array, i: number, arm: number) => {
    const x = array[i] as number;
    const y = array[i + 1] as number;
    const z = array[i + 2] as number;
    const level = (crown - y) / height;
    const row = Math.max(0, Math.min(2000, level * 2000));
    const lo = Math.min(1999, Math.floor(row));
    const k = lo * 3;
    const t = row - lo;
    const sample = (j: number) =>
      (chart[k + j] as number) + t * ((chart[k + j + 3] as number) - (chart[k + j] as number));
    let cx = 0;
    let cz = 0;
    if (legAxes) {
      const [hip, knee, ankle] = legAxes[x < 0 ? 1 : 0];
      const [a, b] = y > knee[1] ? [hip, knee] : [knee, ankle];
      const f = Math.min(1, Math.max(0, (y - b[1]) / (a[1] - b[1])));
      const leg = smooth(0.505, 0.546, level) * smooth(0, 0.026, Math.abs(x) / height);
      cx = (b[0] + (a[0] - b[0]) * f) * leg;
      cz = (b[2] + (a[2] - b[2]) * f) * leg;
    }
    array[i] = x + width * (1 - arm) * (x - cx) * sample(0);
    array[i + 2] =
      z +
      depth *
        ((1 - arm) * ((z - cz) * sample(1) + height * sample(2)) +
          (arm * height * armOffset) / shape.units);
  };
  for (let i = 0; i < positions.length; i += 3) {
    const arm =
      smooth(0.146, 0.227, Math.abs(neutral[i] as number)) *
      smooth(0.68, 0.83, neutral[i + 1] as number);
    warp(positions, i, arm);
  }
  for (let i = 3; i < joints.length; i += 3)
    warp(
      joints,
      i,
      Number(/upperarm|lowerarm|wrist|hand|thumb|elbow/i.test(jointNames[i / 3] ?? "")),
    );
}
