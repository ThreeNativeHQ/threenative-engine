import { CatmullRomCurve3, Vector3 } from "three";
import { lerp, random, smooth } from "./math.js";

// Guide rails in millimeters relative to the head pivot. Each pair of rails
// bounds a ribbon of locks. Separate ribbons can pass on either side of an ear
// or shoulder without interpolating through that anatomy.
const nape = [
  [2, 107, -23],
  [2, 118, -45],
  [2, 100, -75],
  [2, 56, -97],
  [2, -4, -105],
  [2, -84, -101],
  [2, -148, -128],
  [2, -218, -125],
  [2, -274, -138],
  [2, -326, -129],
  [2, -373, -120],
];
const rear = [
  [2, 116, 3],
  [22, 126, -12],
  [66, 106, -46],
  [85, 58, -64],
  [90, -6, -71],
  [89, -78, -79],
  [108, -145, -102],
  [98, -209, -124],
  [88, -267, -110],
  [100, -317, -115],
  [87, -370, -111],
];
const side = [
  [2, 113, 40],
  [22, 126, 42],
  [70, 106, 25],
  [91, 58, 0],
  [100, -3, -18],
  [100, -77, -24],
  [128, -138, -58],
  [116, -192, -87],
  [109, -248, -101],
  [119, -306, -95],
  [108, -349, -110],
];
const tuck = [
  [1, 58, 111],
  [21, 68, 118],
  [49, 48, 103],
  [67, 20, 84],
  [84, 13, 34],
  [84, -40, -34],
  [86, -112, -49],
  [113, -168, -76],
  [125, -218, -92],
  [110, -264, -98],
  [133, -303, -85],
];
const near = [
  [1, 58, 111],
  [20, 67, 118],
  [42, 48, 117],
  [54, 16, 114],
  [69, -20, 104],
  [69, -75, 87],
  [59, -117, 79],
  [81, -172, 88],
  [54, -236, 118],
  [75, -279, 150],
  [56, -315, 165],
];
const far = [
  [2, 112, 29],
  [22, 125, 35],
  [76, 96, 26],
  [97, 48, 17],
  [105, -15, 12],
  [104, -76, 14],
  [120, -133, 32],
  [97, -185, 74],
  [121, -246, 105],
  [101, -304, 133],
  [138, -354, 158],
];
const wisp = [
  [1, 58, 110],
  [14, 62, 115],
  [24, 52, 118],
  [34, 35, 119],
  [47, 16, 113],
  [63, -5, 96],
  [89, -35, 38],
];

export interface ICascadeResult {
  src: Float32Array;
  cut: "cascade";
  wispStart: number;
}

export function cascade(count: number, samples: number): ICascadeResult {
  const rng = random(529812);
  const src = new Float32Array(count * samples * 3);
  const { sin, cos } = Math;
  const bands: [number, number[][], number[][], number][] = [
    [-1, nape, rear, 82],
    [1, nape, rear, 82],
    [-1, rear, side, 57],
    [1, rear, side, 59],
    [1, side, tuck, 80],
    [-1, far, near, 114],
    [1, wisp, wisp, 6],
  ];
  let id = 0;
  let wispStart = count;
  for (const [sign, a, b, weight] of bands) {
    const thin = a === wisp;
    const front = a === far;
    if (thin) wispStart = id;
    const end = thin ? count : id + Math.round((count * weight) / 480);
    const size = end - id;
    for (let m = 0; id < end; m += 1, id += 1) {
      const u = (m + rng()) / size;
      const layer = rng();
      const depth = layer - 0.47;
      const phase = (front ? 14 : 12) * u + sign * 1.7;
      const curl = sin(phase) * 0.7 + depth * 0.6;
      const arc = a.map(([x0 = 0, y0 = 0, z0 = 0], j) => {
        const [x1 = 0, y1 = 0, z1 = 0] = b[j] ?? [0, 0, 0];
        const t = j / (a.length - 1);
        const root = smooth(0, 0.22, t);
        const wave = smooth(0.32, 0.8, t);
        const tip = smooth(0.72, 1, t);
        const r = depth * root;
        const x = lerp(x0, x1, u);
        const y = lerp(y0, y1, u);
        const z = lerp(z0, z1, u);
        const spread = thin ? 0.12 : 1;
        const sway = sin(phase + 18 * t);
        const across =
          sign *
            (x +
              spread * (r * (14 + wave * 9) + wave * 12 * sway + tip * curl * 11) +
              (thin ? (2 + u * u * 16) * root : 0)) -
          4 * (1 - root);
        const height =
          y + (1 - wave) * r * 6 + tip * (thin ? u * 17 : 24 * curl + 9 * sin(phase * 2.3));
        const split = front ? 1 : b === tuck ? 1 - 2 * smooth(0, 0.55, t) : -1;
        const length =
          z + spread * (split * r * (10 + wave * 22) + wave * 15 * cos(phase + 14 * t));
        return new Vector3(across * 0.001, 1.61 + height * 0.001, length * 0.001);
      });
      const curve = new CatmullRomCurve3(arc);
      for (let j = 0; j < samples; j += 1) {
        const t = j / (samples - 1);
        // Space extra samples along the flowing ends. Stagger their heights
        // so neighboring bends don't all form a shared polygon edge.
        const f = thin
          ? t
          : t + 0.039 * Math.sin(t * Math.PI) + 0.02 * depth * Math.sin(t * Math.PI * 2);
        const p = curve.getPoint(f);
        // Ease out of the part, and round the outer shell across the temples.
        if (!thin) {
          const crown = smooth(0.07, 0.1, p.y - 1.61);
          p.y += 0.011 * (1 - Math.exp(-58 * f)) * smooth(0.185, 0.051, f) * crown;
          p.x -= sign * 0.005 * smooth(0.16, 0, f) * smooth(0, 0.05, f) * crown;
          const wave = smooth(0.32, 0.66, f);
          if (front) {
            const lock = Math.round(4 * u);
            const sway = sin(f * 25 + lock * 0.72 + depth * 0.26);
            p.x += wave * (0.012 * sway + 0.012 * (u * 4 - lock));
            // Pinch the ends into separate locks with staggered lengths.
            const endSmooth = smooth(0.69, 0.99, f);
            const x = [-0.138, -0.128, -0.114, -0.094, -0.061][lock] ?? -0.061;
            p.x = lerp(p.x, x + depth * 0.012 + 0.012 * (u * 4 - lock), endSmooth);
            if (lock < 3) p.x += 0.011 * sin((f - 0.78) * 14) * smooth(0.68, 0.93, f);
            p.y += endSmooth * ([0.008, -0.015, 0.009, 0.041, 0.006][lock] ?? 0);
            p.z += wave * (0.008 * cos(f * 25 + lock * 0.72));
            if (lock === 4) p.x += 0.022 * sin(f * 24 - 0.5) * smooth(0.55, 0.89, f);
          } else {
            p.z += 0.008 * wave * cos(f * 28 + phase * 0.3);
          }
          p.z +=
            0.013 *
            sin(u * Math.PI) *
            smooth(0.37, 0.12, f) *
            smooth(0, 0.13, f) *
            (front || b === tuck ? 1 : 0);
          if (b === tuck) {
            p.x += 0.01 * smooth(0.23, 0.34, f) * smooth(0.51, 0.39, f) * u;
            p.z -= 0.012 * smooth(0.24, 0.34, f) * smooth(0.53, 0.44, f) * u;
          }
        }
        p.toArray(src, (id * samples + j) * 3);
      }
      // Soften kinks without moving the attachment or tip.
      const row = src.subarray(id * samples * 3, (id + 1) * samples * 3);
      const points = row.slice();
      for (let i = 3; i < row.length - 3; i += 1)
        row[i] = (points[i] ?? 0) * 0.64 + ((points[i - 3] ?? 0) + (points[i + 3] ?? 0)) * 0.18;
      if (!thin) {
        // Soften the ridge in the part and round its silhouette in profile.
        const crown = smooth(0.065, 0.113, (row[1] ?? 0) - 1.61);
        const mid = -0.004 + sign * (0.0022 * layer - 0.0006);
        row[3] = lerp(row[3] ?? 0, mid, crown);
        row[4] = (row[4] ?? 0) + (0.001 + 0.0014 * layer) * crown;
        row[7] = (row[7] ?? 0) + 0.001 * crown;
      }
    }
  }
  return { src, cut: "cascade", wispStart };
}
