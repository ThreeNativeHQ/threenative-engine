import type { NormalizedMomentumValues } from "./parameters.js";
import { type IMomentumRegionMasks, smooth } from "./regions.js";

const bell = (x: number, c: number, r: number): number => smooth(r, 0, Math.abs(x - c));

// axisX and axisZ locate the centre of each leg cross section in centimetres.
// Samples start at y = 2 cm and repeat every 3 cm.
// longCalf adjusts the width at each height by a percentage of the local
// radius, raising the calf belly and narrowing the contour above the knee.
const axisX = [
  18, 18, 18, 17.9, 17.7, 17.5, 17.3, 17.1, 16.7, 16.4, 16.2, 16, 15.8, 15.5, 14.9, 14.1, 13.2,
  12.6, 12.2, 11.9, 11.7, 11.5, 11.2, 11, 10.8, 10.6, 10.3, 10.4, 10.5, 10.5, 10.4, 10.1,
];
const axisZ = [
  -5.2, -5.2, -5.2, -6.1, -6.5, -6.8, -6.8, -6.8, -6.9, -6.9, -6.9, -6.9, -6.7, -6.5, -6.1, -5.1,
  -4, -3.2, -2.4, -1.7, -1.1, -0.8, -0.1, 0.3, 0.8, 1.3, 1.6, 1.3, 0.7, 0.4, 0.4, 0.6,
];
const longCalf = [
  0, 0, 4.8, 8.4, 9.2, 0.1, -6.2, -7.6, -6.2, -4.1, -1.4, 1, 2.5, 4.5, 6.5, 5.1, -1.1, -7.2, -6.1,
  -2.6, 0.9, 3.1, 4.4, 2.5, 0.1, 0, 0, 0, 0, 0, 0, 0,
];

/** Catmull-Rom sample of a leg centerline ring at height `y` cm. */
function cubic(ring: readonly number[], y: number): number {
  const s = Math.max(1, Math.min((y - 2) / 3, ring.length - 2.001));
  const k = Math.floor(s);
  const t = s - k;
  const a = ring[k - 1] as number;
  const b = ring[k] as number;
  const c = ring[k + 1] as number;
  const d = ring[k + 2] as number;
  return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
}

/**
 * Apply the local anatomical shape edits in bind space, after identity reconstruction and
 * before MHR correctives and skinning: torso, leg centerline sculpting, arms and neck.
 */
export function sculpt(
  v: Float32Array,
  base: Float32Array,
  regions: IMomentumRegionMasks,
  u: NormalizedMomentumValues,
): void {
  const M = u.muscle;
  const F = u.frame;
  const calfFit = smooth(0.05, 0.68, -u.thighLength) * smooth(0.05, 0.79, u.legLength);
  for (let i = 0, j = 0; i < v.length; i += 3, j += 1) {
    const x = Math.abs(base[i] as number);
    const y = base[i + 1] as number;
    const z = base[i + 2] as number;
    const sign = (base[i] as number) < 0 ? -1 : 1;
    const X = (v[i] as number) * sign;
    const Y = v[i + 1] as number;
    const Z = v[i + 2] as number;
    const arm = regions.arms[j] as number;
    const leg = regions.legs[j] as number;
    const torso = 1 - arm;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    if (y > 68 && y < 149 && torso > 0.001) {
      const waist = bell(y, 112, 18.5);
      const rib = bell(y, 129, 17);
      const pelvis = bell(y, 90, 20);
      const bust = bell(y, 128.7, 10.4) * bell(x, 8.2, 9.4) * smooth(6.4, 12.2, z);
      const hip = pelvis * smooth(5, 16.5, x);
      const back = bell(y, 91, 16) * smooth(-2, -10, z);
      const cross = smooth(74, 94, y) * smooth(149, 135, y);
      const chest = 0.166 * u.chest + 0.067 * M;
      const underarm = bell(x, 19.6, 7.8) * bell(y, 130.4, 9.2) * bell(z, -2.2, 13.4);
      const inset = 0.48 * smooth(-0.17, -0.73, u.shoulders) * underarm * Math.max(0, chest);
      dx += torso * (X * (u.waist * 0.235 * waist + (chest - inset) * rib) + hip * 2.89 * u.hips);
      dz +=
        torso *
        ((Z - 1.5) * (0.18 * u.waist * waist + 0.102 * u.chest * rib + 0.187 * u.depth * cross) +
          4.28 * bust * (u.bust - 0.22 * F) -
          3.65 * back * u.seat +
          0.84 * M * rib * smooth(6, 12, z));
      dy += torso * bust * (0.48 * u.bust + 0.44 * M);
    }
    if (y < 94 && leg > 0.001) {
      const thigh = bell(y, 69, 23);
      const knee = bell(y, 49, 12);
      const calf = bell(y, 32.8, 17.7);
      const ankle = bell(y, 11, 13);
      const cx = cubic(axisX, y);
      const cz = cubic(axisZ, y);
      const w =
        (0.24 * u.thighs + 0.111 * M) * thigh +
        0.158 * u.knees * knee +
        (0.264 * u.calves + 0.119 * M) * calf +
        0.161 * u.ankles * ankle * smooth(3, 8, y);
      dx += leg * (X - cx) * (w + 0.01 * calfFit * cubic(longCalf, y));
      dz += leg * (Z - cz) * w;
      if (y < 14) {
        const fx = 18.8 + 0.069 * (z + 5);
        dx += leg * (X - fx) * (0.166 * u.footWidth - 0.031 * u.arch) * smooth(12, 4, y);
        dy += leg * 1.18 * u.arch * bell(z, 1, 7.75) * smooth(22, 15, x) * smooth(8, 1, y);
      }
    }
    if (arm > 0.001 && x > 10) {
      const upper = (X - 17.6) * 0.67 - (Y - 141.94) * 0.741 + (Z + 3.22) * 0.054;
      const lower = (X - 34.8) * 0.712 - (Y - 122.92) * 0.43 + (Z + 1.85) * 0.558;
      const biceps =
        arm *
        (bell(upper, 13.9, 15.2) * (0.261 * u.upperArms + 0.17 * M) +
          (0.077 * M + 0.039 * u.shoulders) * bell(x, 20, 9));
      const forearm =
        arm *
        (bell(lower, 10, 14) * (0.209 * u.forearms + 0.119 * M) +
          0.156 * u.wrists * bell(x, 53, 6));
      dx += biceps * (X - 17.6 - 0.67 * upper) + forearm * (X - 34.8 - 0.712 * lower);
      dy += biceps * (Y - 141.94 + 0.741 * upper) + forearm * (Y - 122.92 + 0.43 * lower);
      dz += biceps * (Z + 3.22 - 0.054 * upper) + forearm * (Z + 1.85 - 0.558 * lower);
    }
    if (y > 138 && x < 12) {
      const neck = (regions.neck[j] as number) * (0.186 * u.neckWidth + 0.051 * M);
      dx += X * neck;
      dz += (Z - 0.68) * neck;
    }
    v[i] = sign * (X + dx);
    v[i + 1] = Y + dy;
    v[i + 2] = Z + dz;
  }
}
