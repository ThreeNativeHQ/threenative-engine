/**
 * Knife-pleated skirt geometry over the pencil-of-planes guide (PRD-1014).
 *
 * Ported from Humanoit `src/skirt/index.js` (MIT), geometry only: the unfolded single-pleat table,
 * the waist-to-hem row profile and the per-vertex wrap over `makeFit`. Materials, colours and the
 * twill weave textures stay in generated game source (Charter §5b); this module owns no look.
 */
import type { ISkirtBasis, ISkirtBody, ISkirtBoneIndices, ISkirtFrame } from "./skirt-fit.js";
import { TAU, basis, makeFit, smooth } from "./skirt-fit.js";

// A single knife pleat unrolled. The horizontal coordinate passes the next
// pleat, curls around the pressed edge, then folds back under the face.
const fold: readonly (readonly [number, number, number])[] = [
  [0, 0.052, 0.39],
  [0.028, 0.022, 0.36],
  [0.108, 0.055, 0.41],
  [0.19, 0.119, 0.45],
  [0.248, 0.191, 0.52],
  [0.291, 0.292, 0.71],
  [0.383, 0.407, 0.89],
  [0.547, 0.544, 0.976],
  [0.737, 0.677, 1],
  [0.918, 0.784, 1.031],
  [1.078, 0.878, 1.038],
  [1.176, 0.949, 1.034],
  [1.206, 0.965, 1.061],
  [1.228, 0.957, 1.106],
  [1.243, 0.91, 1.036],
  [1.244, 0.846, 0.82],
  [1.227, 0.742, 0.62],
  [1.159, 0.51, 0.53],
  [1.058, 0.269, 0.43],
  [1.009, 0.144, 0.401],
];
const PLEATS = 18;
const width = PLEATS * fold.length + 1;
const { sin, cos, min, max } = Math;

interface ISkirtRow {
  readonly s?: number;
  readonly h: number;
  readonly value: number;
  readonly stripe: number;
  readonly panel?: number;
}

// Rows in metres from the waist, then fractional body panels, then metres
// from the hem. Close pairs at each edge roll the narrow contrasting bands.
function rowProfile(): ISkirtRow[] {
  const rows: ISkirtRow[] = [];
  const mm = (s: number, h = 0, value = 1, stripe = 0): void => {
    rows.push({ s: s * 0.001, h: h * 0.001, value, stripe });
  };
  mm(0, 0.1, 0.68);
  mm(0.8, 1.4, 0.97);
  mm(2.4, 1.7, 1.13);
  mm(3.1, 1.37, 0.87);
  mm(4.7, 1.22, 0.9);
  mm(5.3, 1.03, 0.74);
  mm(6.2, 1.31, 1.19);
  mm(9, 1.52, 1.01);
  mm(23, 1.66, 0.94);
  mm(35, 1.56, 0.91);
  mm(38, 1.19, 0.8);
  mm(38.6, 1.44, 1.16);
  mm(39.4, 1.15, 0.83);
  mm(42, 1.47, 1.01);
  mm(43.5, 0.74, 0.86);
  mm(44.1, 0.05, 0.62);
  rows.push({ s: 0.045, h: 0, value: 0.84, stripe: 0 });
  for (let i = 1; i <= 23; i += 1) rows.push({ panel: i / 24, h: 0, value: 1, stripe: 0 });
  mm(-40);
  mm(-35);
  mm(-33.8, 0.05, 0.74);
  mm(-33.2, 0.12, 0.9);
  mm(-32.74, 0.23, 0.96, 1);
  mm(-31.9, 0.31, 1.06, 1);
  mm(-25, 0.31, 0.994, 1);
  mm(-24.43, 0.13, 0.91, 1);
  mm(-24, 0.03, 0.77);
  mm(-22.2, 0, 0.907);
  mm(-19.2, 0, 0.92);
  mm(-18.3, 0.02, 0.8);
  mm(-17.89, 0.18, 0.93, 1);
  mm(-17.25, 0.31, 1.042, 1);
  mm(-10.23, 0.26, 1, 1);
  mm(-9.72, 0.12, 0.85, 1);
  mm(-9.28, 0, 0.77);
  mm(-7.4, 0.12, 0.85);
  mm(-5.7, 0.22, 0.97);
  mm(-5.1, 0.11, 0.67);
  mm(-4.5, 0.38, 1.27);
  mm(-2, 0.63, 0.97);
  mm(-0.8, 0.51, 0.85);
  mm(-0.01, 0.03, 0.44);
  return rows;
}
const profileRows = rowProfile();
const count = width * profileRows.length;

/** Skinned cloth geometry for the pleated dance skirt, filled by `update`. */
export interface ISkirtGeometry {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uv: Float32Array;
  readonly skinIndices: Uint16Array;
  readonly skinWeights: Float32Array;
  readonly indices: Uint16Array;
  update(m: ISkirtFrame, length?: number): void;
}

export interface ISkirtBodyInput extends ISkirtBody {
  readonly jointNames: readonly string[];
}

function areaNormals(positions: Float32Array, indices: Uint16Array, normals: Float32Array): void {
  normals.fill(0);
  for (let i = 0; i < indices.length; i += 3) {
    const a = (indices[i] as number) * 3;
    const b = (indices[i + 1] as number) * 3;
    const c = (indices[i + 2] as number) * 3;
    const abx = (positions[b] as number) - (positions[a] as number);
    const aby = (positions[b + 1] as number) - (positions[a + 1] as number);
    const abz = (positions[b + 2] as number) - (positions[a + 2] as number);
    const acx = (positions[c] as number) - (positions[a] as number);
    const acy = (positions[c + 1] as number) - (positions[a + 1] as number);
    const acz = (positions[c + 2] as number) - (positions[a + 2] as number);
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const k of [a, b, c]) {
      normals[k] = (normals[k] as number) + nx;
      normals[k + 1] = (normals[k + 1] as number) + ny;
      normals[k + 2] = (normals[k + 2] as number) + nz;
    }
  }
  for (let k = 0; k < normals.length; k += 3) {
    const length = Math.hypot(
      normals[k] as number,
      normals[k + 1] as number,
      normals[k + 2] as number,
    );
    if (length < 1e-12) continue;
    normals[k] = (normals[k] as number) / length;
    normals[k + 1] = (normals[k + 1] as number) / length;
    normals[k + 2] = (normals[k + 2] as number) / length;
  }
}

/** Build the knife-pleated skirt mesh generator over a body and its posed frame. */
export function createSkirt(body: ISkirtBodyInput): ISkirtGeometry {
  const bones: ISkirtBoneIndices = {
    thigh_l: body.jointNames.indexOf("thigh_l"),
    thigh_r: body.jointNames.indexOf("thigh_r"),
    calf_l: body.jointNames.indexOf("calf_l"),
    calf_r: body.jointNames.indexOf("calf_r"),
    foot_l: body.jointNames.indexOf("foot_l"),
    foot_r: body.jointNames.indexOf("foot_r"),
  };
  const pelvis = body.jointNames.indexOf("pelvis");
  const spine = body.jointNames.indexOf("spine_03");
  const fit = makeFit(body, bones);
  const axes: ISkirtBasis = basis();
  const positions = new Float32Array(3 * count);
  const normals = new Float32Array(3 * count);
  const uv = new Float32Array(2 * count);
  const skinIndices = new Uint16Array(4 * count);
  const skinWeights = new Float32Array(4 * count);
  const indices = new Uint16Array((profileRows.length - 1) * (width - 1) * 6);
  let cursor = 0;
  for (let y = 0; y < profileRows.length - 1; y += 1)
    for (let x = 0; x < width - 1; x += 1) {
      const a = y * width + x;
      const b = a + width;
      indices[cursor++] = a;
      indices[cursor++] = b;
      indices[cursor++] = a + 1;
      indices[cursor++] = a + 1;
      indices[cursor++] = b;
      indices[cursor++] = b + 1;
    }
  function update(m: ISkirtFrame, length = 0): void {
    const clamped = max(-1, min(1, length));
    const profile = fit.update(m, clamped);
    const { span, scale } = profile;
    for (let j = 0; j < profileRows.length; j += 1) {
      const row = profileRows[j] as ISkirtRow;
      const t = row.panel
        ? (0.045 * scale + row.panel * (span - 0.085 * scale)) / span
        : (row.s as number) < 0
          ? 1 + ((row.s as number) * scale) / span
          : ((row.s as number) * scale) / span;
      const drop = max(0, (t * span - 0.045 * scale) / (span - 0.045 * scale));
      const ease = smooth(0, 0.28, drop);
      const spread = ease * (0.312 + 0.679 * smooth(0.08, 1, drop));
      const loose = smooth(0.31, 1, drop);
      const under = smooth(0.2, 0.96, t) * 0.858;
      const spineWeight = 0.89 * (1 - smooth(0.021, 0.456, t));
      for (let i = 0; i < width; i += 1) {
        const k = j * width + i;
        const panelId = Math.floor(i / fold.length);
        const f = i % fold.length;
        const [across, depth] = fold[f] as readonly [number, number, number];
        const flat = f / fold.length;
        const phase = panelId + flat + (across - flat) * ease - 0.706;
        const a = (phase * TAU) / PLEATS;
        const drift = sin(3 * a + 0.51) + 0.53 * sin(5 * a - 1.39) + 0.35 * cos(8 * a + 0.74);
        // Each tucked face and its neighbour share the same broad waves.
        // Interleave a little diagonal bias near the lips of the pleats.
        const ripple =
          0.54 * sin(6 * a + 0.91 + 1.6 * t) +
          0.32 * cos(8 * a - 1.33 * t + 0.5) +
          0.22 * sin(11 * a + 2.57 * t);
        const sway =
          0.52 * sin(4 * a - 3.5 * t + 0.75) +
          0.35 * cos(6 * a + 2.04 * t) +
          0.13 * cos(9 * a + 1.3 * t);
        const lift =
          scale *
          ((0.0076 * drift + 0.0041 * cos(2 * a + 0.74) + 0.005 * (depth - 0.51)) * drop * drop +
            (0.006 * ripple +
              0.0042 * sin(3 * a + 1.42 * t) +
              0.007 * (depth - 0.51) * cos(6 * a - 1.1)) *
              loose);
        const level = t + lift / span;
        const twist =
          (0.028 * sin(2 * a + 2.34 * t) - 0.022 * cos(3 * a - 0.6)) * drop +
          (0.052 * sway + 0.023 * sin(3 * a + 1.12 * t)) * loose;
        const angle = a + twist;
        const depthFactor =
          spread *
          (0.901 + 0.112 * sin(5 * a + 0.6) + 0.095 * cos(3 * a - 0.66) + 0.098 * sway * loose);
        const r = fit.radial(level, angle, depth * depthFactor) + scale * row.h;
        const { o, x, z } = profile.frame(level, axes);
        const right = r * sin(angle);
        const front = r * cos(angle);
        positions[3 * k] = o.x + right * x.x + front * z.x;
        positions[3 * k + 1] = o.y + right * x.y + front * z.y;
        positions[3 * k + 2] = o.z + right * x.z + front * z.z;
        uv[2 * k] = (18 * i) / (width - 1);
        uv[2 * k + 1] = (-t * span) / 0.082;
        const left = smooth(-0.45, 0.45, sin(angle));
        skinIndices[k * 4] = pelvis;
        skinIndices[k * 4 + 1] = spine;
        skinIndices[k * 4 + 2] = bones.thigh_l;
        skinIndices[k * 4 + 3] = bones.thigh_r;
        skinWeights[k * 4] = 1 - spineWeight - under;
        skinWeights[k * 4 + 1] = spineWeight;
        skinWeights[k * 4 + 2] = under * left;
        skinWeights[k * 4 + 3] = under * (1 - left);
      }
    }
    areaNormals(positions, indices, normals);
    for (let j = 0; j < profileRows.length; j += 1) {
      const a = j * width;
      const b = a + width - 1;
      const x = (normals[3 * a] as number) + (normals[3 * b] as number);
      const y = (normals[3 * a + 1] as number) + (normals[3 * b + 1] as number);
      const z = (normals[3 * a + 2] as number) + (normals[3 * b + 2] as number);
      const length = Math.hypot(x, y, z) || 1;
      for (const id of [a, b]) {
        normals[3 * id] = x / length;
        normals[3 * id + 1] = y / length;
        normals[3 * id + 2] = z / length;
      }
    }
  }
  return { positions, normals, uv, skinIndices, skinWeights, indices, update };
}
