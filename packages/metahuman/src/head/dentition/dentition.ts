import { headIndex } from "../indexed.js";
import { validateDentalSettings } from "./dental-identity.js";
import { gingivalContact } from "./gingival-contact.js";
import { occlusal } from "./occlusal.js";
import { fitContacts } from "./occlusion.js";
// Anatomical crowns and a continuous gingival cuff. Lengths in mm. Front is +Z.
import type { IDentalArch, IDentalCrown, IDentalSettings, IDentition } from "./types.js";
const { sin, cos, abs, pow, exp, sqrt, PI } = Math;
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (t: number) => clamp(t) ** 2 * (3 - 2 * clamp(t));
const smooth = (a: number, b: number, t: number) => ease((t - a) / (b - a));
const bell = (x: number) => exp(-x * x);
const spow = (x: number, n: number) => Math.sign(x) * pow(abs(x), n);
type Triple = readonly [number, number, number];
type Mask = readonly [number, number, number, number];
type Curve = readonly (readonly [number, number])[];
type Sample = (
  angle: number,
  ring: number,
  across?: number,
) => readonly [Triple, Triple, number, Mask];
type Options = ReturnType<typeof style>;
interface ISeat {
  upper: boolean;
  dir: number;
  side: number;
  i: number;
  w: number;
  h: number;
  wear: number;
  d: number;
  edge: number;
  neck: number;
  center: number;
  pitch: number;
  seed: number;
  cant: number;
  tilt: number;
  advance: number;
  twist: number;
  point: (s: number, y: number, d: number) => Triple;
}
interface ICrownSeat extends ISeat {
  margin: (s: number) => number;
}
interface IGrid {
  idx: Uint16Array;
  angles: number[];
  tip: [number, number][];
  size: number;
}
interface IDentalPart {
  positions: ArrayLike<number>;
  colors: ArrayLike<number>;
  idx: ArrayLike<number>;
  tissue: ArrayLike<number>;
}
const lerpColor = (a: Triple, b: Triple, k: number): Triple => {
  const t = clamp(k);
  return [
    mix(headIndex(a, 0), headIndex(b, 0), t),
    mix(headIndex(a, 1), headIndex(b, 1), t),
    mix(headIndex(a, 2), headIndex(b, 2), t),
  ];
};
function rgb(hex: number): Triple {
  const linear = (byte: number) => {
    const s = byte / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [linear(hex >> 16), linear((hex >> 8) & 255), linear(hex & 255)];
}
// contact width, exposed height, buccolingual depth, biting plane offset
const maxilla: readonly (readonly [number, number, number, number])[] = [
  [8.42, 9.89, 6.69, 0.13],
  [6.72, 8.99, 6.24, 1.17],
  [7.16, 10.02, 6.89, 0.56],
  [7.03, 7.98, 8.48, 1.15],
  [6.8, 7.83, 8.97, 0.96],
  [10.3, 7.55, 10.75, 0.62],
  [9.86, 7.2, 10.5, 0.43],
];
const mandible: typeof maxilla = [
  [5.37, 8.83, 5.51, 0],
  [5.72, 9.03, 5.94, 0.09],
  [6.89, 9.17, 6.43, -0.19],
  [6.91, 8.21, 7.72, 0.23],
  [7.27, 7.99, 8.4, 0.24],
  [10.8, 7.47, 9.82, 0.39],
  [10.32, 7.12, 9.78, 0.36],
];
function curve(points: Curve, t: number) {
  let i = 1;
  while (i < points.length - 1 && t > headIndex(headIndex(points, i), 0)) i++;
  const [a, va] = headIndex(points, i - 1);
  const [b, vb] = headIndex(points, i);
  const l = headIndex(points, Math.max(0, i - 2));
  const r = headIndex(points, Math.min(points.length - 1, i + 1));
  const f = clamp((t - a) / (b - a));
  const g = 1 - f;
  return (
    mix(va, vb, ease(f)) +
    g *
      f *
      (b - a) *
      ((g * (vb - headIndex(l, 1))) / (b - headIndex(l, 0)) -
        (f * (headIndex(r, 1) - va)) / (headIndex(r, 0) - a))
  );
}
function layoutArch(upper: boolean, opt: Options) {
  const line = upper ? maxilla : mandible;
  const angles: Curve = upper
    ? [
        [0, 0],
        [8, 0.38],
        [16, 0.806],
        [23, 1.13],
        [32, 1.27],
        [45, 1.36],
        [70, 1.55],
      ]
    : [
        [0, 0],
        [7, 0.34],
        [13, 0.63],
        [19, 1.0],
        [27, 1.21],
        [43, 1.38],
        [68, 1.56],
      ];
  const table: Triple[] = [];
  let x = 0;
  let z = upper ? 20.82 : 17.91;
  for (let i = 0; i <= 1600; i++) {
    const a = curve(angles, i / 20);
    table.push([x, z, a]);
    x += cos(a) / 20;
    z -= sin(a) / 20;
  }
  function point(s: number, y: number, d: number): Triple {
    const side = Math.sign(s);
    const u = abs(s) * 20;
    const i = Math.floor(u);
    const r = headIndex(table, i);
    const v = headIndex(table, i + 1);
    const a = mix(headIndex(r, 2), headIndex(v, 2), u - i);
    // Posterior elevation and narrower mandibular arch.
    const back = smooth(17, 51, abs(s));
    const flare = 1.26 * smooth(7, 19, abs(s)) * (1 - smooth(27, 47, abs(s)));
    const x =
      mix(headIndex(r, 0), headIndex(v, 0), u - i) +
      d * sin(a) +
      0.44 * smooth(21, 33, abs(s)) +
      flare;
    return [
      side *
        (x -
          (upper ? -0.17 : 0.74) * back -
          (upper ? 0 : 0.88) * smooth(10, 21, abs(s)) * (1 - smooth(25, 43, abs(s)))),
      y + 0.27 + 6.79 * back,
      mix(headIndex(r, 1), headIndex(v, 1), u - i) +
        d * cos(a) +
        0.29 * (1 - back) +
        (upper ? 0 : 0.19) * bell((abs(s) - 21) * 0.148),
    ];
  }
  const row: ISeat[] = [];
  const seat = [0, 0, 0, 0.04, 0.28, 0.74, 1.09];
  for (const side of [-1, 1]) {
    let start = 0;
    line.forEach(([w, h, d, lift], i) => {
      const dir = upper ? 1 : -1;
      const space =
        (i === 0 ? (upper ? 0.79 : 0.61) : i < 3 ? 0.39 : 0.15) * Math.max(0, opt.spacing);
      const pitch = w + space + (i < 3 ? 0.32 : 0.12) * Math.min(0, opt.spacing);
      const center = side * (start + pitch / 2);
      const seed = 3.6 * i + side * 2.1 + (upper ? 0 : 3);
      const rand = opt.character;
      const anterior = smooth(30, 13, abs(center));
      const incisorDrop = 0.59 * (1 - smooth(5, 17, abs(center))) * (1 - opt.wear);
      const bite = upper
        ? -0.621
        : 1.24 + anterior * 1.7 + 0.32 * (1 - anterior) - headIndex(seat, i) - incisorDrop;
      const base =
        bite +
        dir *
          (lift + (i >= 3 ? 0.05 + 0.16 * rand * sin(seed * 2.2) : 0.23 * rand * sin(seed * 2.2)));
      const wear = opt.wear * (i < 2 ? 1 : i === 2 ? 0.82 : i < 5 ? 0.49 : 0.29);
      const projection =
        opt.size * (i < 3 ? 1 : 0.31) +
        (upper && i === 0 ? opt.front * 1.82 : 0) +
        (i === 2 ? opt.canine * (upper ? 1.73 : 1.27) : 0);
      // Soften only compounded extensions. A single control retains its travel.
      const excess = Math.max(0, projection - (i === 2 ? 1.78 : 1.55));
      const length = projection - excess + 0.59 * Math.tanh(excess / 0.59) - 0.9 * wear;
      const gain = (i < 3 ? 1 : 0.32) * (upper ? 1.15 : 0.65);
      const drift = (k: number) => gain * opt.profile(k + 11 * i + side * 2 + (upper ? 1 : 5));
      const cant =
        (i === 0 && upper ? 0.39 : 0.59) * drift(1) +
        0.053 * sin(seed - 0.8) +
        0.115 * wear * sin(seed);
      const edge = base - dir * length + 0.31 * drift(2) - (upper ? 0.25 : 0.09) * wear;
      // Wear shortens the anatomical crown and blunts its cutting edge.
      const height = Math.max(3.44, h + length + wear * (-3.68 + 0.17 * sin(seed)));
      const neck = edge + dir * (height + rand * 0.242 * sin(seed * 1.33));
      row.push({
        upper,
        dir,
        side,
        i,
        w: pitch - space,
        h: height,
        wear,
        d,
        edge,
        neck,
        center,
        pitch,
        seed,
        cant,
        tilt: rand * 0.22 * sin(seed + 0.3) + 0.35 * drift(3),
        advance:
          rand * 0.31 * cos(seed) +
          0.23 * drift(4) +
          (i === 0 && upper ? 0.65 * opt.front : 0) +
          Math.min(0, opt.spacing) * sin(seed * 1.74) * 0.47,
        twist:
          rand * 0.34 * sin(seed * 1.87) +
          0.42 * drift(5) +
          Math.min(0, opt.spacing) * 0.45 * cos(seed),
        point,
      });
      start += pitch;
    });
  }
  row.sort((a, b) => a.center - b.center);
  const tissue = gumLine(row, upper, opt);
  return { row: row.map((t) => ({ ...t, margin: tissue.margin })), point, tissue };
}
// Fixed sizing keeps morphs and skin weights valid across edits. Build the
// connectivity once per tessellation. Each edit owns its vertex buffers.
const frontSegments = 48;
const backSegments = 52;
const rings = 36;
const gumSegments = 36;
const gumSteps = 448;
const wallCols = 64;
const wallRows = 15;
const edgeStart = 4;
const depthSteps = 8;
const innerCount = (frontSegments / 2 - 1) * (depthSteps - 1);
const ringSize = (n: number, m: number) => n * (m - 1) + 2;
const incisorCount = innerCount + frontSegments * (rings - edgeStart) + 1;
const archVertices =
  6 * incisorCount + 8 * ringSize(backSegments, rings) + ringSize(gumSegments, gumSteps);
const vertices = archVertices * 2 + (wallCols + 1) * (wallRows + 1);
const triangles = (archVertices - 2 * 15) * 4 + wallCols * wallRows * 2;
const patterns = new Map<string, IGrid>();
function grid(n: number, m: number, flip: boolean, blade: boolean) {
  const key = `${n}:${m}:${flip}:${blade}`;
  let pattern = patterns.get(key);
  if (pattern) return pattern;
  const faces: number[] = [];
  const tip: [number, number][] = [];
  const size = blade ? incisorCount : ringSize(n, m);
  const index = (j: number, i: number) => {
    if (j === m) return size - 1;
    if (blade) return innerCount + (j - edgeStart) * n + (i % n);
    return j === 0 ? 0 : 1 + (j - 1) * n + (i % n);
  };
  function quad(a: number, b: number, c: number, d: number) {
    if (a !== c && a !== b) faces.push(...(flip ? [a, c, b] : [a, b, c]));
    if (b !== d && c !== d) faces.push(...(flip ? [b, c, d] : [b, d, c]));
  }
  if (blade) {
    // Incisal edges are long, thin and curved. Sample them in parallel
    // strips across the thickness. A radial fan would cross a wavy edge.
    const half = n / 2;
    const point = (u: number, v: number) => {
      if (!u || u === half || v === depthSteps) return index(edgeStart, u);
      if (!v) return index(edgeStart, n - u);
      const k = (u - 1) * (depthSteps - 1) + v - 1;
      // Keep vertex zero on the central contact, as on a posterior crown.
      const centre = (innerCount - 1) / 2;
      const id = k === centre ? 0 : k === 0 ? centre : k;
      tip[id] = [(u * PI) / half, (2 * v) / depthSteps - 1];
      return id;
    };
    for (let u = 0; u < half; u++)
      for (let v = 0; v < depthSteps; v++) {
        quad(point(u, v), point(u, v + 1), point(u + 1, v), point(u + 1, v + 1));
      }
  }
  for (let j = blade ? edgeStart + 1 : 1; j <= m; j++)
    for (let i = 0; i < n; i++) {
      quad(index(j - 1, i), index(j, i), index(j - 1, i + 1), index(j, i + 1));
    }
  pattern = {
    idx: new Uint16Array(faces),
    angles: Array.from({ length: n }, (_, i) => (i * 2 * PI) / n),
    tip,
    size,
  };
  patterns.set(key, pattern);
  return pattern;
}
function lathe(n: number, m: number, flip: boolean, sample: Sample, blade = false) {
  const { idx, angles, tip, size } = grid(n, m, flip, blade);
  const positions = new Float64Array(size * 3);
  const colors = new Float32Array(size * 3);
  const tissue = new Float32Array(size * 4);
  let k = 0;
  function append([p, c, ao, mask]: ReturnType<Sample>) {
    const a = k * 3;
    const b = k * 4;
    positions[a] = headIndex(p, 0);
    positions[a + 1] = headIndex(p, 1);
    positions[a + 2] = headIndex(p, 2);
    colors[a] = headIndex(c, 0) * ao;
    colors[a + 1] = headIndex(c, 1) * ao;
    colors[a + 2] = headIndex(c, 2) * ao;
    tissue[b] = headIndex(mask, 0);
    tissue[b + 1] = headIndex(mask, 1);
    tissue[b + 2] = headIndex(mask, 2);
    tissue[b + 3] = headIndex(mask, 3);
    k++;
  }
  for (const [angle, side] of tip) append(sample(angle, edgeStart, side));
  for (let j = blade ? edgeStart : 0; j <= m; j++) {
    const count = j === 0 || j === m ? 1 : n;
    for (let i = 0; i < count; i++) append(sample(headIndex(angles, i), j));
  }
  return { positions, colors, idx, tissue };
}
// The raised flanks of a cusp must converge into the body more slowly on
// a short crown. Limit the slope of the transition relative to its height.
function shoulder(lift: number, q: number, h: number, span: number) {
  if (lift <= 0) return lift * (1 - smooth(0, span, q));
  const easeOut = Math.max(span, (2.4 * lift) / h);
  return lift * (1 - smooth(0, easeOut, q));
}
function crown(t: ICrownSeat, opt: Options) {
  const { i, side, dir, w, d, h, edge, upper, point, center, advance, twist, tilt, seed, wear } = t;
  const back = i >= 3;
  const molar = i >= 5;
  const fang = i === 2;
  // Lengthen the canine along the ridge. Let the opposing flanks
  // converge toward the cusp, preserving a broad base at its neck.
  const pointiness = fang ? clamp(opt.canine) * (upper ? 1 : 0.46) * (1 - 0.74 * wear) : 0;
  const convex = upper && i < 2 ? Math.max(0, opt.rounding) : 0;
  const body = lerpColor(rgb(0xd7b991), rgb(0xf1e4ca), opt.white);
  const root = lerpColor(rgb(0xa57958), rgb(0xe4bf90), opt.white);
  const rim = lerpColor(rgb(0xb6b3a4), rgb(0xdfd9c8), opt.white);
  const N = back ? backSegments : frontSegments;
  const M = rings;
  const cap = back ? 18 : edgeStart;
  // Profile curves depend on distance from the biting edge only.
  // Evaluate them once per ring, including when several rings cap a cusp.
  const round = clamp(opt.round + 0.09 * sin(seed * 1.67) + 0.12 * Number(i === 1) - 0.11 * wear);
  const profiles: {
    width: number;
    depth: number;
    dz: number;
    rho: number;
    f: number;
    q: number;
    end: number;
    exponent: number;
    enamel: Triple;
  }[] = [];
  for (let j = 0; j <= M; j++) {
    const rho = clamp(j / cap) ** (back ? 0.82 : 1);
    const f = clamp((j - cap) / (M - cap));
    const q = 1.25 * f;
    const end = sqrt(1 - smooth(1.09, 1.25, q));
    const exponent = back
      ? molar
        ? 0.77
        : 0.87
      : mix(0.47, 0.84, round) + 0.13 * smooth(0.53, 0.98, q) + wear * 0.074;
    let width: number;
    let depth: number;
    let dz = 0;
    if (!back) {
      const b = fang ? 0.155 : 0.103;
      const taper = upper ? (i === 0 ? 0.015 : 0.097) : fang ? 0.104 : 0.113;
      width = curve(
        [
          [0, 0.932 - round * 0.145],
          [b, 0.999],
          [0.28, 1.004],
          [0.47, 0.972 - taper * 0.22],
          [0.72, 0.896 - taper * 0.83],
          [1, 0.796 - taper],
          [1.25, 0.633 - taper],
        ],
        q,
      );
      depth = curve(
        [
          [0, (upper ? 0.122 : 0.144) + 0.19 * wear],
          [0.08, 0.286 + 0.135 * wear],
          [0.36, 0.64 + 0.07 * wear],
          [0.72, 0.985],
          [0.87, 1],
          [1.25, 0.76],
        ],
        q,
      );
      dz =
        curve(
          [
            [0, 0.655 - 0.068 * wear],
            [0.18, 0.565],
            [0.46, 0.36],
            [0.8, 0.058],
            [1.25, -0.05],
          ],
          q,
        ) *
        d *
        0.5;
    } else {
      width = curve(
        [
          [0, upper ? 0.863 : 0.904],
          [0.14, 0.985],
          [0.33, 0.989],
          [0.58, 0.927],
          [0.85, 0.826],
          [1.25, 0.666],
        ],
        q,
      );
      depth = curve(
        [
          [0, 0.79],
          [0.19, 0.972],
          [0.42, 0.99],
          [0.68, 0.941],
          [1, 0.818],
          [1.25, 0.65],
        ],
        q,
      );
    }
    const enamel = lerpColor(
      lerpColor(body, rim, (1 - smooth(0.004, 0.12, q)) * (back ? 0.17 : 0.29)),
      root,
      smooth(0.65, 1.1, q) * 0.64,
    );
    profiles.push({ width, depth, dz, rho, f, q, end, exponent, enamel });
  }
  return lathe(
    N,
    M,
    !upper,
    (a, j, across) => {
      const { f, q, end, exponent, enamel } = headIndex(profiles, j);
      let { width, depth, dz, rho } = headIndex(profiles, j);
      // Distribute anterior samples along the cutting edge. Concentrating
      // too many at the corners can leave long slivers across the midline.
      const X = spow(cos(a), back ? exponent : 0.87);
      const Z = back
        ? spow(sin(a), exponent)
        : Math.sign(sin(a)) * Math.max(0, 1 - abs(X) ** (2 / exponent)) ** (exponent * 0.5);
      const xx = X * rho;
      const zz = across == null ? Z * rho : Z * across;
      if (across != null)
        rho = (abs(xx) ** (2 / exponent) + abs(zz) ** (2 / exponent)) ** (exponent * 0.5);
      let dy: number;
      let ao = 1;
      if (!back) {
        // The distal line angle sweeps towards the gum. Adjacent crowns
        // separate above their contact instead of sharing a vertical seam.
        width += 0.006 * side * xx * bell((q - 0.42) * 3);
        if (upper && i === 0)
          width += 0.065 * bell((q - 0.09) * 5.2) + 0.031 * bell((q - 0.44) * 6.7);
        if (upper && i === 1) width += 0.069 * bell((q - 0.22) * 4.6);
        if (!upper) width += 0.083 * bell((q - 0.095) * 7) + 0.039 * bell((q - 0.46) * 4.1);
        width *= 1 - (upper ? 0.232 : 0.09) * wear * (1 - smooth(0.19, 1.05, q));
        width *= 1 - 0.19 * opt.recession * smooth(0.51, 1.14, q);
        if (!upper) width *= 1 - 0.26 * wear * smooth(0.052, 0.76, q);
        if (fang) {
          width *=
            1 - (upper ? 0.086 : 0.102) * bell((q - 0.02) * 6) - 0.017 * bell((q - 0.44) * 4);
          width *= 1 - pointiness * 0.36 * (1 - smooth(0, 0.5, q));
        }
        const flank = xx * side;
        // Slight local asymmetry where repeated wear has flattened the lobes.
        if (upper && i === 0) width -= 0.082 * wear * smooth(0.01, -0.82, flank);
        width *= 1 - 0.008 * convex * bell(q * 5.25);
        const rounding = (upper ? 1 : 0.4) * opt.rounding;
        const corner =
          ((upper ? 0.475 : 0.181) +
            round * (upper ? 0.89 : 0.41) +
            (i === 1 ? 0.068 : 0) +
            (upper ? 0.282 : 0.073) * flank) *
            pow(abs(xx), 4.6 - 0.46 * convex) +
          rounding * (rounding > 0 ? 1.2 : 0.38) * xx * xx;
        const mamelon =
          (0.067 * cos(9 * xx + 0.3 * sin(seed)) + 0.022 * sin(17 * xx + seed)) * (1 - opt.wear);
        const facet = wear * (0.158 * sin(3.1 * xx + seed) + 0.064 * cos(7 * xx + seed * 1.5));
        const tip = fang
          ? (1.08 + pointiness * (upper ? 1.9 : 1.28)) *
              pow(abs(xx + 0.049 * side), 1.91 - 0.92 * pointiness) +
            0.146 * flank
          : corner;
        const full = smooth(3.44, 7.4, h);
        const lift =
          (tip + 0.061 * flank + (mamelon + facet) * bell(q * 6) + xx * 0.082 * sin(seed * 2.31)) *
          (1 - 0.57 * wear) *
          (0.68 + 0.32 * full);
        const lingual = !upper && fang ? 0.48 * smooth(0.73, -0.4, zz) * (1 - 0.65 * wear) : 0;
        dy = shoulder(lift + lingual, q, h, 0.48) + 0.148 * rho ** 5;
        // A shallow lingual fossa and two transition lines on the labial surface.
        dz +=
          smooth(0, -0.7, zz) *
          (0.78 * bell((q - 0.42) * 4) * bell(xx * 1.68) - 0.36 * bell((q - 0.77) * 8));
        dz +=
          smooth(0.15, 0.85, zz) *
          ((fang ? 0.37 : 0.15) * bell(xx * 3.65) -
            0.054 * bell((abs(xx) - 0.39) * 8) +
            0.014 * cos(xx * 15 + q * 1.2)) *
          (1 - smooth(0.7, 1, q));
        dz -= (upper ? 0.58 : 0.466) * xx * xx * (1 - smooth(0.17, 1.05, q));
        dz +=
          smooth(0, 0.8, zz) *
          (0.016 * sin(11 * xx + 0.53 * q + seed) + 0.06 * cos(5 * xx + q + seed)) *
          (1 - smooth(0.52, 1, q));
        if (!upper) {
          dz += 0.145 * smooth(0.08, 0.69, zz) * bell((q - 0.35) * 3.06);
          dz -= (fang ? 0.64 : 0.53) * (1 - q) - 0.06 * smooth(0.25, 0.78, q);
          if (!fang) dy += 0.053 * abs(xx) ** 7 - 0.108 * rho ** 4 + 0.14 * bell((q - 0.075) * 4);
        } else {
          dz += 0.225 * (1 - smooth(0.13, 0.62, q));
          dz += 0.46 * bell((q - 0.25) * 4.9) * smooth(0.4, -0.6, zz);
        }
      } else {
        const x = xx * side;
        const table = 1 - smooth(0, 0.52, q);
        const lobes = molar ? bell((x + 0.085) * 6) : 0;
        const distal = upper && molar ? (i === 6 ? 0.211 : 0.14) : 0.072;
        width *= 1 - distal * smooth(0.1, 0.83, x) * smooth(0.1, -0.76, zz);
        if (!upper && i === 5) width += 0.05 * bell((zz - 0.14) * 2.6) * smooth(0.2, 1, x);
        if (upper && i === 3) width += 0.025 * bell((zz - 0.2) * 3) * smooth(-0.15, -0.83, x);
        depth *= 1 - (molar ? 0.069 : 0.099) * x * x + 0.022 * sin(7 * x + seed) * table;
        const skew = (upper && molar ? 0.24 : 0.17) * x;
        dz = -0.07 + skew - 0.05 * cos(zz * 5) - (upper ? 0.39 : 0.25) * bell((q - 0.29) * 3.42);
        dz += 0.13 * sin(x * 5.8 + seed) * bell(q * 2.67);
        dz += 0.255 * (molar ? -lobes : bell(x * 4.15)) * smooth(0.18, 0.72, zz) * bell(q * 3.51);
        if (upper && molar)
          dz -= 0.16 * bell((x + 0.41) * 5.6) * smooth(-0.2, -0.84, zz) * bell((q - 0.37) * 5.3);
        if (i === 5 && !upper)
          dz -= 0.2 * bell((x - 0.34) * 6.2) * smooth(0.2, 0.9, zz) * bell(q * 3.8);
        if (q < 1.19) {
          const [surface, groove] = occlusal(i, upper, x, zz, wear, rho, seed);
          // Tilt cusps toward the occlusal table and leave space for
          // the opposing cheek cusp at the inside of each marginal ridge.
          const ramp = (upper ? (molar ? 0.58 : 0.44) : 0.375) * smooth(0.156, 0.94, zz);
          const seat =
            (upper
              ? (i === 3 ? 0.72 : 0.31) * smooth(0.52, -0.19, zz)
              : 0.17 * smooth(0.65, 0.13, zz)) *
            (1 - 0.51 * wear);
          const lobule =
            (upper ? (molar ? 0.32 : 0.195) : 0.114) *
            smooth(0.59, 0.95, zz) *
            bell((abs(x) - 0.46) * 3.21);
          // Give the opposing buccal cusp room between the marginal ridges
          // instead of forcing the entire premolar down to clear its tip.
          const basin = upper
            ? (molar ? 0.225 : 0.547) * bell((zz - 0.085) * 2.48) * bell((x + 0.27) * 1.69)
            : (molar ? 0.109 : 0.26) * smooth(0.34, 0.94, zz) * bell((x - 0.419) * 2.9);
          dy = shoulder(surface + seat + basin - ramp - lobule, q, h, 0.51);
          // Occlusal shadows and a warm trace at the base of a fissure.
          const pocket = Math.min(0.63, 0.8 * groove + 0.136 * (1 - rho));
          ao -= pocket * table;
        } else dy = 0;
      }
      const u = xx * width * end * (1 - 0.058 * (1 - zz) * 0.5);
      // Keep the two contact faces just inside their arc-length stations.
      const lean = (upper ? [0.335, 0.91, 1.23] : [0.136, 0.32, 0.46])[i] ?? 0;
      const midline =
        i === 0
          ? side *
            (upper ? 0.255 : 0.15) *
            smooth(-0.05, -0.9, u * side) *
            bell((q - 0.49) * 3.15) *
            (1 - wear)
          : 0;
      const spread =
        i === 0 && upper ? (0.56 + 0.52 * q) * wear * side * (1 - smooth(0.71, 1.26, q)) : 0;
      const offset =
        spread +
        w * (0.532 - 0.045 * Math.min(0, opt.spacing)) * u +
        tilt * (1 - f) -
        midline +
        (!back ? side * lean * smooth(0.22, 0.94, q) : 0);
      const threshold = w * 0.452;
      const delta = Math.max(0, abs(offset) - threshold);
      const limit = w * 0.048 - 0.0025;
      const s =
        center +
        Math.sign(offset) * (Math.min(abs(offset), threshold) + limit * Math.tanh(delta / limit));
      const slope = upper ? (i === 0 ? 0.14 : i === 1 ? 0.24 : 0.37) : 0.23;
      const rootExtension = (2.5 * opt.recession + 1.05 * wear) * smooth(1, 1.21, q);
      const y =
        edge +
        dir * rootExtension +
        t.cant * xx * (1 - smooth(0.13, 1, q)) +
        dir * (h * q + dy * end + (back ? 0 : slope * xx * side * smooth(0.34, 0.97, q)));
      const z = (dz + zz * d * 0.5 * depth * end + advance * (1 - f) + twist * u * (1 - f)) * end;
      const micro = 0.006 * sin(23 * xx + q * 1.3 + seed) * smooth(0.18, 0.72, zz) * end;
      let pos = point(s, y, z + micro);
      if (opt.irregularity && i < 3) {
        // Share Humanoit's continuous, seeded height and depth waves with
        // the native export path. The procedural surface owns its own falloff.
        // Evaluate the seeded wave on the centreline. Using the deformed
        // labial surface feeds each depth offset back into its own phase.
        const x = headIndex(point(s, 0, 2), 0);
        const amount =
          opt.irregularity *
          (0.5 + 0.5 * smooth(3.44, 7, h)) *
          (1 - smooth(0.1, 0.93, q)) *
          smooth(21, 12, abs(x));
        const phase = opt.seed * 2.39996 + (upper ? 0 : 1.71);
        const wave = x * (upper ? 0.49 : 0.64) + phase;
        const rise = amount * (0.57 * sin(wave) + 0.28 * sin(0.83 * x - phase * 0.63));
        const depthChange = amount * (0.63 * cos(wave) + 0.33 * sin(0.97 * x + phase * 0.87));
        pos = point(s, y + rise, z + micro + depthChange);
      }
      const contact = smooth(0.72, 1, abs(xx));
      ao *= 1 - 0.29 * contact - 0.087 * smooth(0.71, 1.04, q) - 0.13 * smooth(0.5, 1, -zz);
      ao *= 1 - 0.296 * smooth(1.62, 5.11, i);
      ao *= (upper ? 0.96 : 0.798) * (0.967 + 0.024 * sin(seed * 3));
      ao *=
        1 -
        0.037 * bell((q - 0.18) * 12) * (0.5 + 0.5 * sin(xx * 10)) -
        0.018 * sin(xx * 13 + seed) * sin(4 * q + xx);
      const gap = dir * (t.margin(s) - y);
      const neckShadow = (1 - smooth(-0.12, 1.07, gap)) * (0.58 + 0.42 * contact);
      ao *= 1 - 0.097 * neckShadow;
      // A signed cap coordinate also gives the occlusal table area in
      // the portable texture atlas instead of collapsing it to a line.
      return [pos, enamel, ao, [0, q - 0.108 * (1 - rho), xx, gap]];
    },
    !back,
  );
}
// A scalloped band around the necks. The arc coordinate is shared by the
// crowns and the tissue, so edited spacing and height move the papillae.
function gumLine(row: ISeat[], upper: boolean, opt: Options) {
  const dir = upper ? 1 : -1;
  const edge = headIndex(row, row.length - 1).center + headIndex(row, row.length - 1).pitch / 2;
  const steps = gumSteps;
  const scale = steps / (2 * (edge + 3));
  const line: {
    s: number;
    rim: number;
    baseline: number;
    radius: number;
    crest: number;
    scallop: number;
    front: number;
  }[] = [];
  let j = 0;
  for (let m = 0; m <= steps; m++) {
    const s = ((m / steps) * 2 - 1) * (edge + 3);
    while (j < row.length - 1 && s > headIndex(row, j).center + headIndex(row, j).pitch / 2) j++;
    const own = headIndex(row, j);
    let neck = 0;
    let radius = 0;
    let sum = 0;
    let height = 0;
    for (let k = Math.max(j - 2, 0); k <= Math.min(j + 2, row.length - 1); k++) {
      const r = headIndex(row, k);
      const weight = bell((s - r.center) / (r.pitch * 0.55));
      neck += weight * r.neck;
      radius += (weight * r.d) / 2;
      height += weight * r.h;
      sum += weight;
    }
    neck /= sum;
    radius /= sum;
    height /= sum;
    const front = smooth(26, 7, abs(s));
    const lateral = own.i === 1;
    const fang = own.i === 2;
    const offset = upper ? (lateral ? 0.095 : fang ? 0.13 : 0.094) : 0.055;
    const side = own.side;
    const u = clamp((abs(s - own.center) * 2) / own.pitch);
    const flank = (((s - own.center) * 2) / own.pitch) * side;
    const x = clamp(abs(flank - offset * front * (1 - u * u)));
    const crest = 1 - cos(u * PI * 0.5) ** 1.63;
    const fan = 1 - cos(x * PI * 0.5) ** (upper ? 0.855 : 1.13);
    const papilla = mix(fan, smooth(0.34, 1, x), upper ? 0.165 : 0.225);
    const scallop =
      mix(2.32, upper ? 3.68 : 3.19, front) *
      papilla *
      Math.min(1, height / 7.8) *
      (1 + 0.23 * opt.wear);
    const dip = 0.067 * sin(s * 0.86) + 0.054 * sin(s * 0.53);
    const shelf = upper ? 0 : 1.66 * (1 - 0.86 * opt.wear) * bell((abs(s) - 24.0) * 0.167);
    const recession = opt.recession * (2.1 - 0.45 * crest - (upper ? 0.99 : 0.22) * bell(s * 0.56));
    const baseline =
      neck +
      dir *
        ((upper ? 0.22 : 0.08) +
          dip +
          recession +
          opt.wear * front * (upper ? 0.52 : 0.48) -
          shelf);
    const rim = baseline - dir * scallop;
    line.push({ s, rim, baseline, radius, crest, scallop, front });
  }
  const margin = (s: number) => {
    const u = (s + edge + 3) * scale;
    const i = Math.floor(u);
    return mix(headIndex(line, i).rim, headIndex(line, i + 1).rim, u - i);
  };
  return { line, edge, margin, steps };
}

// A rolled labial margin and a broader lingual return. Samples are denser
// around the sulcus, where the surface changes direction within a millimetre.
const cuff: Curve = [
  [-0.68, 0],
  [-0.61, 0.38],
  [-0.48, 0.63],
  [-0.29, 0.78],
  [-0.14, 0.858],
  [-0.04, 0.914],
  [0.081, 0.974],
  [0.24, 1.024],
  [0.5, 1.053],
  [0.94, 1.073],
  [1.58, 1.102],
  [2.44, 1.156],
  [3.68, 1.207],
  [4.98, 1.19],
  [6.44, 1.13],
  [7.61, 1.0],
  [8.5, 0.77],
  [9.02, 0.47],
  [9.2, 0],
];
function gingiva(layout: ReturnType<typeof layoutArch>, upper: boolean, opt: Options) {
  const { point, tissue } = layout;
  const dir = upper ? 1 : -1;
  const { steps, edge, line } = tissue;
  const pale = lerpColor(rgb(0xa95157), rgb(0xeb9394), opt.gum);
  const deep = lerpColor(rgb(0x773840), rgb(0xb85b6d), opt.gum);
  return lathe(gumSegments, steps, !upper, (angle, j) => {
    const { s, baseline, radius, crest, scallop, front } = headIndex(line, j);
    const u = (Math.round((18 * angle) / PI) + 9) % 36;
    const taper = sqrt(1 - clamp((abs(s) - edge + 0.9) / 3.9) ** 2);
    const facial = u <= 18;
    let rise: number;
    let z: number;
    if (facial) {
      rise = headIndex(headIndex(cuff, u), 0);
      const root = bell((rise - 2.51) * 0.57);
      const depression = (0.53 * root + 0.31 * bell((rise - 0.3) * 0.65)) * crest;
      z = headIndex(headIndex(cuff, u), 1) * (radius + 0.11 * front + root * 0.296 - depression);
      z -= 0.28 * opt.recession * bell((rise - 0.22) * 0.93) * headIndex(headIndex(cuff, u), 1);
      z +=
        0.019 *
        sin(s * 2.7 + rise * 1.8) *
        cos(s * 3.2 - rise * 1.35) *
        headIndex(headIndex(cuff, u), 1);
    } else {
      rise = 4.26 + 4.94 * sin(angle);
      z = (radius + 0.21) * spow(cos(angle), 0.8);
    }
    const roll = (rise - 4.26) / 4.94;
    const y =
      baseline + dir * (4.26 + taper * (rise - 4.26 - scallop * (1 - smooth(0.18, 6.2, rise))));
    const rim = bell((rise - 0.38) * 1.62);
    const tint = lerpColor(
      pale,
      deep,
      0.22 +
        0.64 * smooth(-0.73, 0.79, roll) +
        0.08 * sin(s * 0.95 + 1.5 * roll) +
        0.055 * sin(s * 1.77 - 3 * roll),
    );
    const stipple = 0.018 * sin(s * 13 + sin(roll * 17)) * sin(s * 6.2 + roll * 54);
    const shade =
      (1 + stipple - 0.111 * crest + 0.012 * smooth(0.48, -0.4, rise) + 0.027 * rim) *
      (1 - 0.2 * smooth(24, 50, abs(s)));
    return [point(s, y, z * taper), tint, shade * (upper ? 0.735 : 0.607), [1, roll, crest, rim]];
  });
}
// Concave posterior wall. The two side returns close the sightline behind
// the molars without bridging the jaw or interfering with the moving tongue.
function pharynx() {
  const positions = [];
  const idx = [];
  const colors = [];
  const tissue = [];
  const n = wallCols;
  const m = wallRows;
  for (let j = 0; j <= m; j++)
    for (let i = 0; i <= n; i++) {
      const u = PI * (i / n - 0.5);
      const t = j / m;
      // The wall follows the upper jaw. Below the molars the mandible
      // slopes in toward the throat. Keep the deep central curtain for an
      // open mouth, but end its side returns above the underside of the jaw.
      const side = sin(u);
      const base = -35 + 19 * side * side;
      const y = mix(base, 21, t);
      const taper = 1 - smooth(-29, -5, y);
      const x = (31.9 - 9 * taper) * side;
      const z = -4.2 - 35.5 * cos(u) + 2.2 * sin(PI * t) - 9 * taper * side * side;
      positions.push(x, y, z);
      const shade = (0.45 + 0.43 * sin(PI * t)) * (0.57 + 0.56 * smooth(17, 34, abs(x)));
      colors.push(0.045 * shade, 0.005 * shade, 0.006 * shade);
      tissue.push(3, 0, 0, 0);
      if (i && j) {
        const k = i + j * (n + 1);
        idx.push(k - n - 2, k - n - 1, k, k - n - 2, k, k - 1);
      }
    }
  return { positions, idx, colors, tissue };
}
// Continuous variations also accept the numbered presets in older projects.
function style(teeth: IDentalSettings) {
  const { variation = 0, variant, roundness = 0, irregularity = 0, seed = 0, wear = 0 } = teeth;
  const sample = (n: number, k: number) => (n === 0 ? 0 : sin(n * 1.43 + k * 2.72));
  const step = variation * 8;
  const lo = Math.floor(step);
  // Give explicit shape sliders priority over the preset variation.
  const { frontPair = 0, canine = 0 } = teeth;
  const value = (k: number) =>
    variant != null
      ? variation * sample(variant, k)
      : mix(sample(lo, k), sample(lo + 1, k), step - lo);
  return {
    front: frontPair + value(1) * 0.25 * (1 - 0.85 * abs(frontPair)),
    spacing: teeth.spacing ?? 0,
    round: clamp(0.32 + roundness * 0.23 + value(2) * 0.18),
    rounding: roundness,
    seed,
    irregularity,
    profile: value,
    character: clamp(0.41 + irregularity * 0.59 + value(3) * 0.21),
    canine: canine + value(4) * 0.25 * (1 - 0.85 * canine),
    size: (teeth.length ?? 0) * 1.14 + value(5) * 0.48,
    recession: teeth.recession ?? 0,
    white: teeth.whiteness ?? 0.46,
    gum: teeth.gumTone ?? 0.4,
    wear,
  };
}

/**
 * Build indexed crowns, gingival cuffs and a concave pharynx in the FACE rest frame, in metres.
 * @requires npm i @threenative/metahuman
 * @situation replace static dentition with editable arches before posing the jaw
 * @example const dentition = buildDentition({ wear: 0.4 });
 */
export function buildDentition(teeth: IDentalSettings = {}): IDentition {
  validateDentalSettings(teeth);
  const length = Math.max(0, teeth.length ?? 0);
  const bite = Math.max(0, teeth.overbite ?? 0);
  const shear = Math.abs((teeth.upperShift ?? 0) - (teeth.lowerShift ?? 0));
  // When a long crown and a deep bite coincide, allow the upper teeth
  // to lean outward. Preserve the user's settings and the posterior roots.
  const worn = teeth.wear ?? 0;
  const demand =
    length * bite +
    0.78 * worn * bite +
    0.32 * Math.max(0, bite + length + 0.82 * (teeth.canine ?? 0) - 1.22);
  const clearance = length * 0.42 + bite * 0.57 + demand * 0.38;
  const jet = teeth.overjet ?? 0;
  const local = style(teeth);
  const parts = [true, false].map((upper) => {
    const path = layoutArch(upper, local);
    const caps = path.row.map((t) => crown(t, local));
    return { upper, caps, gum: gingiva(path, upper, local), barrier: upper ? pharynx() : null };
  });
  const crowns: IDentalCrown[] = [];
  const arches: IDentalArch[] = [];
  const positions = new Float64Array(vertices * 3);
  const colors = new Float32Array(vertices * 3);
  const tissue = new Float32Array(vertices * 4);
  const indices = new Uint32Array(triangles * 3);
  let cursor = 0;
  let face = 0;
  for (const { upper, caps, gum, barrier } of parts) {
    const start = cursor;
    const sign = upper ? 1 : -1;
    const shift = (upper ? teeth.upperShift : teeth.lowerShift) ?? 0;
    const narrow = 1 - 0.09 * (teeth.narrow ?? 0);
    const vertical =
      (upper ? 1.62 : -1.33) *
      (teeth.overbite ?? 0) *
      (1 - 0.225 * length * bite - 0.29 * worn * bite);
    const allowance = demand * 0.58 + (upper ? 0 : 0.31 * shear * (0.35 + length + bite));
    const depth = sign * ((jet < 0 ? 0.58 : 1.56) * jet + clearance);
    const incline =
      1.12 *
      (1 + 0.39 * Math.min(0, jet)) *
      (1 - 0.76 * bite) *
      (1 - 0.29 * length) *
      (1 - 0.49 * worn);
    function append(part: IDentalPart, wall = false) {
      const p = part.positions;
      colors.set(part.colors, cursor * 3);
      tissue.set(part.tissue, cursor * 4);
      const idx = part.idx;
      for (let i = 0; i < idx.length; i++) indices[face++] = cursor + headIndex(idx, i);
      for (let i = 0, k = cursor * 3; i < p.length; i += 3, k += 3) {
        const x = headIndex(p, i);
        const y = headIndex(p, i + 1);
        const z = headIndex(p, i + 2);
        const front = smooth(2, 17, z);
        const flank = smooth(6, 17, abs(x)) * (1 - smooth(20, 27, abs(x)));
        const lateral = upper ? shift * 1.6 : shift * 1.6 - allowance * 0.44 * flank * Math.sign(x);
        positions[k] = (wall ? x : x * narrow + lateral * (0.17 + 0.83 * front)) * 0.001;
        positions[k + 1] = 1.536 + 0.001 * (wall ? y : y - vertical * front * (1 - 0.45 * flank));
        // Bring the lower front teeth and their attached gingiva forward
        // together. Preserve the posterior bite and free up deep bites.
        const profile =
          (upper ? -0.13 : 0.87) * incline * (1 - smooth(5, 15, abs(x))) * smooth(7, 16, z);
        positions[k + 2] =
          0.092 +
          0.001 *
            (wall
              ? z
              : z + profile + depth * smooth(0, 16, z) + sign * allowance * flank * 0.27 * front);
      }
      cursor += p.length / 3;
    }
    for (const tooth of caps) {
      const first = face;
      const lo = cursor;
      append(tooth);
      crowns.push({ start: lo, end: cursor, first, last: face });
    }
    const gums = cursor;
    append(gum);
    const wall = cursor;
    if (barrier) append(barrier, true);
    arches.push({ start, gums, wall, end: cursor });
  }
  if (cursor !== vertices || face !== indices.length) throw Error("Invalid dental tessellation");
  const archPair = [headIndex(arches, 0), headIndex(arches, 1)] as const;
  const relief = fitContacts(positions, indices, crowns, teeth.closedFrame, archPair);
  // Keep the lower gum cuff seated when a long crown requires intrusion.
  const lower = headIndex(arches, 1);
  const centres = crowns.slice(14).map((c) => positions.slice(c.start * 3, c.start * 3 + 3));
  for (let i = lower.gums * 3; i < lower.wall * 3; i += 3) {
    let displacement = 0;
    let total = 0;
    for (let j = 0; j < centres.length; j++) {
      const c = headIndex(centres, j);
      const d =
        (headIndex(positions, i) - headIndex(c, 0)) ** 2 +
        (headIndex(positions, i + 2) - headIndex(c, 2)) ** 2;
      const w = 1 / (0.000013 + d) ** 2;
      displacement += w * headIndex(relief, j);
      total += w;
    }
    positions[i + 1] =
      headIndex(positions, i + 1) - Math.max(0, displacement / total - 0.00015) * 0.86;
  }
  gingivalContact(positions, tissue, arches);
  return {
    positions: new Float32Array(positions),
    colors,
    relief,
    crowns,
    indices,
    tissue,
    arches: archPair,
  };
}
