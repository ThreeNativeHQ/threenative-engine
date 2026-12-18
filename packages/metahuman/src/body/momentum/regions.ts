import type { IMomentumArchive } from "./archive.js";

/** Smooth 0..1 blend across [a, b); the one interpolation every soft mask uses. */
export function smooth(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** One per-vertex weight mask over the welded mesh. */
export interface IMomentumRegionMasks {
  readonly shirt: Float32Array;
  readonly shorts: Float32Array;
  readonly torso: Float32Array;
  readonly arms: Float32Array;
  readonly legs: Float32Array;
  readonly head: Float32Array;
  readonly hands: Float32Array;
  readonly feet: Float32Array;
  readonly eyes: Float32Array;
  readonly mouth: Float32Array;
  readonly neck: Float32Array;
  readonly toes: Float32Array;
  readonly fingers: Float32Array;
  readonly knees: Float32Array;
  readonly ankles: Float32Array;
  readonly shoulders: Float32Array;
  readonly elbows: Float32Array;
}

/** The region masks over expanded render vertices, plus the carved toe groove and nail masks. */
export interface IMomentumRegions extends IMomentumRegionMasks {
  readonly toeGrooves: Float32Array;
  readonly toenails: Float32Array;
}

const REGION_NAMES = [
  "shirt",
  "shorts",
  "torso",
  "arms",
  "legs",
  "head",
  "hands",
  "feet",
  "eyes",
  "mouth",
  "neck",
  "toes",
  "fingers",
  "knees",
  "ankles",
  "shoulders",
  "elbows",
] as const;

/**
 * Build the region masks in model space. Hem distances use smooth scalar coordinates so
 * interpolated pixels meet at a clean edge, and every mask follows all poses.
 */
export function makeRegions(data: IMomentumArchive): {
  map: IMomentumRegionMasks;
  regions: IMomentumRegionMasks;
} {
  const { base, weights, jointIds, baseIndex } = data;
  const map = {} as Record<(typeof REGION_NAMES)[number], Float32Array>;
  for (const name of REGION_NAMES) map[name] = new Float32Array(base.length / 3);
  for (let i = 0, j = 0; i < base.length; i += 3, j += 1) {
    const x = Math.abs(base[i] as number);
    const y = base[i + 1] as number;
    const z = base[i + 2] as number;
    let arm = 0;
    let leg = 0;
    let head = 0;
    let hand = 0;
    let fingers = 0;
    let foot = 0;
    for (let h = j * 8; h < j * 8 + 8; h += 1) {
      const k = jointIds[h] as number;
      const w = weights[h] as number;
      if (w === 0) break;
      if (k >= 2 && k <= 33) leg += w;
      if ((k >= 4 && k <= 8) || (k >= 20 && k <= 24)) foot += w;
      if ((k >= 39 && k <= 73) || (k >= 75 && k <= 109)) arm += w;
      if ((k >= 42 && k <= 64) || (k >= 78 && k <= 100)) hand += w;
      if ((k >= 43 && k <= 64) || (k >= 79 && k <= 100)) fingers += w;
      if (k >= 113) head += w;
    }
    map.arms[j] = arm;
    map.legs[j] = leg;
    map.hands[j] = hand;
    map.feet[j] = foot;
    map.head[j] = head;
    map.torso[j] = Math.max(0, 1 - arm - leg - head);
    map.fingers[j] = fingers;
    map.toes[j] = foot * smooth(6, 9, z);
    map.neck[j] = smooth(139, 146, y) * smooth(155, 150, y) * smooth(9, 6, x);
    map.knees[j] = leg * smooth(10, 4, Math.abs(y - 49.7));
    map.elbows[j] = arm * smooth(9, 4, Math.hypot(x - 34.8, y - 123, z + 1.85));
    map.ankles[j] = smooth(2, 5, y) * smooth(16, 10, y);
    map.shoulders[j] = smooth(15, 8, Math.hypot(x - 18, y - 142, z + 3.2));
    // Crew neck sports top. Sleeve boundary crosses the humerus rather than
    // cutting through the arm pit. Shorts extend well below the hip crease.
    const neck = Math.hypot(x / 7.65, (z - 0.65) / 8.9) + (y - 146) * 0.025;
    const sleeve = (x - 17.6) * 0.67 + (142 - y) * 0.74;
    const neckFit = Math.max(smooth(0.78, 1.22, neck), smooth(146, 141, y)) * smooth(151, 147, y);
    const cuff = Math.max(smooth(18.9, 13.5, sleeve), smooth(0.84, 0.38, arm));
    map.shirt[j] = smooth(100.4, 105.4, y) * neckFit * cuff * smooth(37, 31, x);
    map.shorts[j] =
      smooth(61.5, 66.5, y + 0.035 * (x - 10)) * smooth(109, 104, y) * smooth(30, 25, x);
    const ocular = Math.hypot((x - 3.18) / 1.57, (y - 162.31 - 0.048 * (x - 3.18)) / 0.59);
    map.eyes[j] = smooth(1.25, 0.87, ocular) * smooth(9.7, 11.4, z);
    const lipY = 155.59 + 0.038 * x ** 2 + 0.08 * Math.exp(-(((x - 0.66) / 0.45) ** 2));
    const mouth = Math.hypot(x / 2.62, (y - lipY) / (y > lipY ? 0.65 : 0.77));
    map.mouth[j] = smooth(1.13, 0.8, mouth) * smooth(11.4, 13.15, z);
  }
  const regions = {} as Record<(typeof REGION_NAMES)[number], Float32Array>;
  for (const name of REGION_NAMES)
    regions[name] = Float32Array.from(baseIndex, (i) => map[name][i] as number);
  return {
    map: map as IMomentumRegionMasks,
    regions: regions as IMomentumRegionMasks,
  };
}

/** One side's anatomical landmark render-vertex indices. */
export interface IMomentumSideLandmarks {
  readonly eyeInner: number;
  readonly eyeOuter: number;
  readonly eyeUpper: number;
  readonly eyeLower: number;
  readonly brow: number;
  readonly mouth: number;
  readonly shoulder: number;
  readonly elbow: number;
  readonly wrist: number;
  readonly knee: number;
  readonly ankleInner: number;
  readonly ankleOuter: number;
  readonly heel: number;
  readonly toeBig: number;
  readonly toeSecond: number;
  readonly toeThird: number;
  readonly toeFourth: number;
  readonly toeLittle: number;
  readonly arch: number;
  readonly thumb: number;
  readonly index: number;
  readonly middle: number;
  readonly ring: number;
  readonly pinky: number;
}

/** Anatomical landmarks as final render-vertex indices, including UV splits. */
export interface IMomentumLandmarks {
  readonly crown: number;
  readonly chin: number;
  readonly nose: number;
  readonly upperLip: number;
  readonly lowerLip: number;
  readonly sternum: number;
  readonly navel: number;
  readonly left: IMomentumSideLandmarks;
  readonly right: IMomentumSideLandmarks;
}

/** Pick the render vertex closest to each landmark position, measured in centimetres. */
export function makeLandmarks(anchor: Float32Array): IMomentumLandmarks {
  // Landmark indices address final render vertices, including UV splits.
  const choose = (x: number, y: number, z: number): number => {
    let best = Number.POSITIVE_INFINITY;
    let hit = 0;
    for (let i = 0; i < anchor.length; i += 3) {
      const dx = (anchor[i] as number) * 100 - x;
      const dy = (anchor[i + 1] as number) * 100 - y;
      const dz = (anchor[i + 2] as number) * 100 - z;
      const q = dx * dx + dy * dy + dz * dz;
      if (q < best) {
        best = q;
        hit = i / 3;
      }
    }
    return hit;
  };
  const result = {
    crown: choose(0, 173, 2),
    chin: choose(0, 150.45, 12.9),
    nose: choose(0, 159.1, 15.7),
    upperLip: choose(0, 155.9, 14.3),
    lowerLip: choose(0, 155.24, 14.2),
    sternum: choose(0, 132, 13),
    navel: choose(0, 105, 17),
    left: sideLandmarks(choose, 1),
    right: sideLandmarks(choose, -1),
  };
  return result;
}

function sideLandmarks(
  choose: (x: number, y: number, z: number) => number,
  sign: number,
): IMomentumSideLandmarks {
  const point = (x: number, y: number, z: number): number => choose(x * sign, y, z);
  return {
    eyeInner: point(1.84, 162.17, 11.74),
    eyeOuter: point(4.6, 162.25, 11.12),
    eyeUpper: point(3.23, 162.74, 12.12),
    eyeLower: point(3.22, 161.88, 12.02),
    brow: point(3.36, 164.27, 12.8),
    mouth: point(2.45, 155.71, 12.95),
    shoulder: point(20, 146, -3),
    elbow: point(36.5, 120.3, -6),
    wrist: point(54, 110, 10.5),
    knee: point(13.2, 49.7, 2.35),
    ankleInner: point(14.8, 7.7, -6.45),
    ankleOuter: point(21.6, 7.3, -6.53),
    heel: point(18, 1, -11.8),
    toeBig: point(17.69, 1.24, 12.9),
    toeSecond: point(19.73, 1, 12.57),
    toeThird: point(21.14, 0.94, 11.89),
    toeFourth: point(22.64, 0.84, 10.66),
    toeLittle: point(23.95, 0.87, 9.03),
    arch: point(15.39, 2.13, 1.9),
    thumb: point(52.3, 106.6, 25.39),
    index: point(63, 102.98, 24.48),
    middle: point(65, 101.68, 22.82),
    ring: point(64.74, 100.63, 19.67),
    pinky: point(63.24, 100.78, 16.76),
  };
}
