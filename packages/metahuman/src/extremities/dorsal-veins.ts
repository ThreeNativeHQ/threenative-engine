import { MathUtils } from "three";
type Point = readonly [number, number];
type VeinKnot = readonly [Point, number, number];
// Reference coordinates (mm) unroll the instep toward the front of the ankle.
// The arch is a collector between marginal veins. Tributaries approach between
// metatarsals. The proximal network reconnects instead of recursively forking.
// https://www.ncbi.nlm.nih.gov/sites/books/NBK542295/
const medial: Point = [116, 96];
const first: Point = [138, 118];
const second: Point = [154, 106];
const third: Point = [172, 105];
const lateral: Point = [183, 84];
const inner: Point = [106, 64];
const outer: Point = [168, 50];
const fork: Point = [136, 82];
const high: Point = [128, 54];
const web1: Point = [143, 137];
const web2: Point = [166, 132];
const web3: Point = [182, 125];
const web4: Point = [193, 109];

// Each knot carries width and superficial visibility. Shared locations keep
// tributaries attached when the arch shifts or the character is mirrored.
// Each vector gives visibility at the original, swept, lateral and double
// arch settings. Blend whole paths, with shared junctions in the same chart.
// Fine paths form a separate layer so they can be suppressed on soft skin.
const route = (visibility: readonly number[], points: readonly VeinKnot[], fine = false) => ({
  visibility,
  points,
  fine,
});
// The swept layout has a single visible stem. Its uneven forks
// emerge gradually between the long extensor tendons. The transverse
// drainage is buried, so no closed ring is visible over the ball.
const split: Point = [152.5, 26];
const twig: Point = [163.5, 63];
const upstream: Point = [146.5, 10];
const lateralFork: Point = [163, 78];
const inlet: Point = [154, 31];
const footVeinPaths = [
  route(
    [0, 0.91, 0, 0],
    [
      [[131.5, -25], 1.66, 0],
      [[141.5, -3], 1.62, 0.04],
      [upstream, 1.67, 0.18],
      [split, 1.52, 0.28],
      [[156.5, 36], 1.39, 0.58],
      [[162.5, 48], 1.63, 0.71],
      [twig, 1.78, 0.81],
      [[163.5, 74], 1.59, 0.88],
      [[169.5, 86], 1.7, 0.67],
      [[172.5, 96], 1.59, 0.32],
      [[177.5, 116], 0.98, 0],
    ],
  ),
  route(
    [0, 1, 0, 0],
    [
      [upstream, 1.52, 0.08],
      [[152.5, 20], 1.43, 0.33],
      [[161.5, 26], 1.29, 0.9],
      [[166.5, 34], 1.16, 0.43],
      [[166.5, 43], 0.72, 0],
    ],
  ),
  route(
    [0, 0.63, 0, 0],
    [
      [split, 1.44, 0.13],
      [[152.5, 37], 1.36, 0.39],
      [[156.5, 43], 1.18, 0.36],
      [[162.5, 49], 0.75, 0],
    ],
    true,
  ),
  route(
    [0, 1, 0, 0],
    [
      [upstream, 1.43, 0.05],
      [[138.5, 30], 1.19, 0.04],
      [[143.5, 40], 1.32, 0.18],
      [[153.5, 46], 1.17, 0.5],
      [[163.5, 51], 0.79, 0],
    ],
    true,
  ),
  route(
    [0, 0.23, 0, 0],
    [
      [twig, 1.5, 0.33],
      [[160.5, 76], 1.51, 0.62],
      [[157.5, 91], 1.18, 0.34],
      [[159.5, 105], 0.77, 0],
    ],
    true,
  ),
  route(
    [0, 0.72, 0, 0],
    [
      [twig, 1.04, 0.09],
      [[170.5, 76], 1.09, 0.15],
      [lateral, 0.7, 0],
    ],
    true,
  ),
  // A second silhouette follows the lateral edge. One longer diagonal
  // tributary crosses the dorsum before fading near the second ray.
  route(
    [0, 0, 1, 0],
    [
      [[141, -23], 1.78, 0],
      [inlet, 1.84, 0.72],
      [outer, 1.78, 0.9],
      [lateralFork, 1.54, 0.76],
      [[174, 100], 1.47, 0.62],
      [web4, 1.16, 0.25],
      [[199, 129], 0.8, 0],
    ],
  ),
  route(
    [0, 0, 1, 0],
    [
      [lateralFork, 1.43, 0.77],
      [[151, 92], 1.46, 0.59],
      [[144, 112], 1.29, 0.51],
      [[148, 140], 0.85, 0],
    ],
  ),
  route(
    [0, 0, 1, 0],
    [
      [inlet, 1.06, 0.51],
      [[145, 61], 1.02, 0.35],
      [[128, 88], 0.75, 0],
    ],
    true,
  ),
  route(
    [0, 0, 1, 0],
    [
      [outer, 1.26, 0.55],
      [[177, 75], 1.11, 0.4],
      [[191, 92], 0.79, 0],
    ],
    true,
  ),
  // Anterior ankle, medial margin, dorsal arch and outer return.
  route(
    [1, 0, 0, 1],
    [
      [[102, -24], 2.45, 0],
      [[104, 21], 2.34, 0.64],
      [inner, 2.18, 0.95],
      [medial, 2.25, 0.79],
      [first, 1.81, 0.74],
      [second, 1.5, 0.31],
      [third, 1.6, 0.58],
      [lateral, 1.77, 0.8],
      [outer, 2.14, 0.78],
      [[158, 6], 2.05, 0.31],
      [[154, -24], 1.89, 0],
    ],
  ),
  // A loose proximal connection and a finer returning loop.
  route(
    [1, 0, 0, 0.81],
    [
      [inner, 1.52, 0.78],
      [high, 1.5, 0.61],
      [fork, 1.67, 0.88],
      [second, 1.41, 0.42],
    ],
  ),
  route(
    [1, 0, 0, 0.2],
    [
      [fork, 1.12, 0.55],
      [[148, 72], 1.04, 0.35],
      [outer, 1.22, 0.42],
    ],
    true,
  ),
  route(
    [1, 0, 0, 0.6],
    [
      [high, 1.29, 0.46],
      [[124, 33], 1.08, 0.5],
      [[111, 3], 0.86, 0],
    ],
    true,
  ),
  // Irregular metatarsal passages and their short digital tributaries.
  route(
    [1, 0, 0, 0.81],
    [
      [first, 1.21, 0.6],
      [web1, 1.13, 0.46],
      [[152, 168], 0.76, 0],
    ],
  ),
  route(
    [1, 0, 0, 0.3],
    [
      [web1, 0.74, 0.34],
      [[135, 158], 0.52, 0],
    ],
    true,
  ),
  route(
    [1, 0, 0, 1],
    [
      [second, 1.09, 0.48],
      [web2, 0.95, 0.55],
      [[172, 160], 0.67, 0],
    ],
  ),
  route(
    [1, 0, 0, 1],
    [
      [web2, 0.68, 0.35],
      [[158, 154], 0.49, 0],
    ],
    true,
  ),
  route(
    [1, 0, 0, 0.71],
    [
      [third, 0.98, 0.44],
      [web3, 0.87, 0.36],
      [[190, 145], 0.53, 0],
    ],
  ),
  route(
    [1, 0, 0, 0.8],
    [
      [lateral, 1.19, 0.61],
      [web4, 1.06, 0.42],
      [[198, 133], 0.67, 0],
    ],
  ),
  route(
    [1, 0, 0, 0.48],
    [
      [web4, 0.75, 0.32],
      [web3, 0.81, 0.3],
    ],
    true,
  ),
  route(
    [1, 0, 0, 0.19],
    [
      [web3, 0.62, 0.23],
      [[176, 147], 0.49, 0],
    ],
    true,
  ),
  route(
    [1, 0, 0, 0.37],
    [
      [inner, 1.17, 0.56],
      [[124, 79], 0.96, 0.41],
      [fork, 1.18, 0.38],
    ],
    true,
  ),
  route(
    [1, 0, 0, 0.61],
    [
      [outer, 1.33, 0.44],
      [[159, 36], 1.14, 0.53],
      [[149, 18], 0.86, 0.38],
      [[137, -12], 0.61, 0],
    ],
    true,
  ),
  route(
    [1, 0, 0, 0.86],
    [
      [medial, 1.56, 0.63],
      [[111, 123], 1.34, 0.46],
      [[122, 161], 0.83, 0],
    ],
  ),
  // A more direct drain on either side of the instep, and an alternate
  // transverse collector proximal to the usual arch. Ends join existing knots.
  route(
    [0, 0, 0, 0.18],
    [
      [high, 1.53, 0.71],
      [[131, 74], 1.77, 0.85],
      [[129, 96], 1.75, 0.79],
      [first, 1.42, 0.64],
    ],
  ),
  route(
    [0, 0, 0, 0.24],
    [
      [outer, 1.65, 0.64],
      [[163, 68], 1.57, 0.83],
      [[166, 85], 1.48, 0.79],
      [third, 1.26, 0.49],
    ],
  ),
  route(
    [0, 0, 0, 1],
    [
      [medial, 1.21, 0.56],
      [fork, 1.32, 0.64],
      [[161, 88], 1.25, 0.77],
      [lateral, 1.42, 0.51],
    ],
  ),
  route(
    [0, 0, 0, 1],
    [
      [first, 0.9, 0.47],
      [[151, 129], 0.85, 0.42],
      [web2, 0.71, 0.35],
    ],
    true,
  ),
];

// The dorsal chart runs from the wrist (0) to the MCP row (75).
// Across the hand, the index and little knuckles are at −30 and +30.
// The three interdigital tributaries leave the knuckles clear. Their
// relative depth changes along the way to the radial and ulnar collectors.
// Each knot stores its chart position, radius and superficial visibility.
const wrist: Point = [8, 0];
const handFork: Point = [7, 16];
const middle: Point = [0.5, 36];
const radial: Point = [-17, 23];
const handOuter: Point = [15, 33];
const handRoute = (weight: "central" | "lateral", ...points: VeinKnot[]) => ({ weight, points });
const handVeinRoutes = [
  handRoute(
    "central",
    [[4, -46], 1.45, 0],
    [[4, -22], 1.58, 0.81],
    [wrist, 1.45, 0.66],
    [handFork, 1.58, 0.85],
    [middle, 1.21, 0.7],
    [[-1, 51], 1.03, 0.52],
    [[1, 74], 0.65, 0],
  ),
  handRoute(
    "central",
    [handFork, 1.14, 0.31],
    [handOuter, 1.27, 0.62],
    [[19, 47], 0.94, 0.34],
    [[20, 70], 0.64, 0],
  ),
  handRoute(
    "lateral",
    [[-25, -42], 1.45, 0],
    [[-24, -4], 1.34, 0.25],
    [radial, 1.13, 0.32],
    [[-21, 48], 0.95, 0.43],
    [[-19, 75], 0.62, 0],
  ),
  handRoute("lateral", [radial, 0.91, 0.16], [[-9, 32], 1, 0.26], [middle, 0.88, 0.17]),
  handRoute("central", [wrist, 1, 0.21], [[17, -13], 0.98, 0.29], [[19, -38], 0.72, 0]),
  handRoute("lateral", [handOuter, 0.89, 0.18], [[26, 25], 1.18, 0.26], [[30, 8], 0.86, 0]),
];

function veinSpan(route: readonly VeinKnot[], i: number) {
  const [[x, y], r, a] = route[i] as VeinKnot;
  const [[u, v], s, b] = route[i + 1] as VeinKnot;
  const dx = u - x;
  const dy = v - y;
  const len = Math.hypot(dx, dy);
  function slope(k: number) {
    const [[x0, y0]] = route[Math.max(0, k - 1)] as VeinKnot;
    const [[x1, y1]] = route[Math.min(route.length - 1, k + 1)] as VeinKnot;
    const tx = x1 - x0;
    const ty = y1 - y0;
    return Math.max(-1.45, Math.min(1.45, (dx * ty - dy * tx) / Math.max(1, dx * tx + dy * ty)));
  }
  // Derivatives share the same arc-length parameter on either side of
  // a knot. A turning point has zero derivative to avoid overshoot.
  function derivative(k: number, attr: 1 | 2, tangent: number) {
    if (k === 0 || k === route.length - 1) return 0;
    const before = route[k - 1] as VeinKnot;
    const at = route[k] as VeinKnot;
    const after = route[k + 1] as VeinKnot;
    const gradient = (p: VeinKnot, q: VeinKnot) =>
      (q[attr] - p[attr]) / Math.hypot(q[0][0] - p[0][0], q[0][1] - p[0][1]);
    const a = gradient(before, at);
    const b = gradient(at, after);
    if (a * b <= 0) return 0;
    const bound = (3 * Math.min(Math.abs(a), Math.abs(b))) / Math.hypot(1, 1.45);
    const rate = Math.sign(a) * Math.min(bound, Math.abs((2 * a * b) / (a + b)));
    return rate * len * Math.hypot(1, tangent);
  }
  const start = slope(i);
  const end = slope(i + 1);
  return [
    [x, y, dx / len, dy / len],
    [len, start, end],
    [r, s, a, b],
    [
      derivative(i, 1, start),
      derivative(i + 1, 1, end),
      derivative(i, 2, start),
      derivative(i + 1, 2, end),
    ],
  ];
}

/**
 * Build authored dorsal vein segments with cubic Hermite tangents and radii.
 * @requires npm i @threenative/metahuman
 * @situation Bind the 29 foot or six hand routes to an editable skin material.
 * @example const handRoutes = buildDorsalVeins("hand");
 */
export function buildDorsalVeins(area: "hand" | "foot") {
  const paths = area === "hand" ? handVeinRoutes : footVeinPaths;
  return paths.map(({ points, ...style }) => ({
    ...style,
    spans: points.slice(1).map((_, index) => veinSpan(points, index)),
  }));
}

type VeinRoutes = ReturnType<typeof buildDorsalVeins>;
type Four = readonly [number, number, number, number];
type VeinSpan = readonly [Four, readonly [number, number, number], Four, Four];
const h00 = (t: number) => (1 + 2 * t) * (1 - t) ** 2;
const h10 = (t: number) => t * (1 - t) ** 2;
const h01 = (t: number) => t * t * (3 - 2 * t);
const h11 = (t: number) => t * t * (t - 1);
const d00 = (t: number) => 6 * t * t - 6 * t;
const d10 = (t: number) => 3 * t * t - 4 * t + 1;
const d11 = (t: number) => 3 * t * t - 2 * t;

/**
 * Sample the dorsal vein height, absorption and analytic chart gradient at one chart point.
 * @requires npm i @threenative/metahuman
 * @situation Bake vein relief and pigment from `buildDorsalVeins` routes onto skin vertices.
 * @constraint Chart units are millimetres; the gradient is the exact chain-rule derivative of height.
 * @override layout: foot visibility layout from 0 to 3 (original, swept, lateral, double arch).
 * @example const { height, absorb, gradient } = sampleDorsalVeins(buildDorsalVeins("hand"), 4, -22);
 */
export function sampleDorsalVeins(routes: VeinRoutes, x: number, y: number, layout = 0) {
  if (![x, y, layout].every(Number.isFinite) || layout < 0 || layout > 3)
    throw new RangeError("Invalid dorsal vein sample");
  let h4 = 0;
  let a4 = 0;
  let gx = 0;
  let gy = 0;
  for (const route of routes) {
    const gain = "visibility" in route ? (route.visibility[Math.round(layout)] ?? 0) : 1;
    if (!gain) continue;
    for (const [
      [ox, oy, dx, dy],
      [len, start, end],
      [r, s, va, vb],
      [dr0, dr1, dv0, dv1],
    ] of route.spans as unknown as readonly VeinSpan[]) {
      const px = x - ox;
      const py = y - oy;
      const along = px * dx + py * dy;
      const across = py * dx - px * dy;
      if (along < -6 || along > len + 6 || Math.abs(across) > 12) continue;
      const t = MathUtils.clamp(along / len, 0, 1);
      const inside = along >= 0 && along <= len;
      const over = inside ? 0 : along < 0 ? along : along - len;
      const offset = len * (start * h10(t) + end * h11(t));
      const delta = across - offset;
      const radius = h00(t) * r + h10(t) * dr0 + h01(t) * s + h11(t) * dr1;
      const seen = gain * (h00(t) * va + h10(t) * dv0 + h01(t) * vb + h11(t) * dv1);
      if (radius <= 0.05 || seen <= 0) continue;
      const q = (delta * delta + over * over) / (radius * radius);
      if (q > 16) continue;
      const bell = Math.exp(-q);
      const height = seen * radius * bell;
      // Derivatives along the chord: offset, radius and visibility vary with t = along / len.
      const dOffset = inside ? start * d10(t) + end * d11(t) : 0;
      const dRadius = inside ? (d00(t) * (r - s) + d10(t) * dr0 + d11(t) * dr1) / len : 0;
      const dSeen = inside ? (gain * (d00(t) * (va - vb) + d10(t) * dv0 + d11(t) * dv1)) / len : 0;
      const dq = (2 * (-delta * dOffset + over)) / (radius * radius) - (2 * q * dRadius) / radius;
      const dAlong = bell * (dSeen * radius + seen * dRadius - seen * radius * dq);
      const dAcross = height * ((-2 * delta) / (radius * radius));
      const h3 = height ** 3;
      h4 += h3 * height;
      a4 += (seen * bell) ** 4;
      gx += h3 * (dAlong * dx - dAcross * dy);
      gy += h3 * (dAlong * dy + dAcross * dx);
    }
  }
  if (h4 <= 0) return { height: 0, absorb: 0, gradient: [0, 0] as [number, number] };
  // L4 soft maximum: junctions merge smoothly without summing two crests.
  const height = h4 ** 0.25;
  const scale = 1 / height ** 3;
  return { height, absorb: a4 ** 0.25, gradient: [gx * scale, gy * scale] as [number, number] };
}
