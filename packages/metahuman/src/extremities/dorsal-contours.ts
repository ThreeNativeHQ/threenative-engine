type Station = readonly [number, number, number, number, number];
// Cross-sections in the same welded material chart as foot-detail.
// Each station describes longitudinal position, distance from the midline,
// dorsal height, transverse radius and elevation, all in millimetres.
// The distal shoulders follow the individual rays over the toe roots.
const paths: Station[][] = [
  [
    [36, 124, 107, 10, 0],
    [60, 122, 79, 8, 0.68],
    [91, 125, 58, 6.8, 1.61],
    [131, 129, 42, 6.1, 2.1],
    [155, 131, 32, 7.4, 1.68],
    [171, 135, 27, 6, 0.95],
    [185, 137, 24, 6, 0],
  ],
  [
    [43, 140, 92, 9, 0],
    [75, 145, 68, 6, 0.38],
    [102, 149, 53, 5.5, 1.5],
    [135, 154, 36, 5.3, 2.03],
    [149, 156, 31, 5.4, 1.45],
    [162, 160, 26, 5.1, 0.82],
    [176, 163, 23, 4.6, 0],
  ],
  [
    [54, 149, 77, 8, 0],
    [87, 158, 56, 6.2, 0.64],
    [111, 165, 44, 6.2, 1.16],
    [135, 172, 33, 5.5, 1.29],
    [150, 176, 26, 5.6, 0.92],
    [166, 179, 21, 4.8, 0],
  ],
  [
    [57, 155, 72, 8, 0],
    [83, 167, 51, 7, 0.58],
    [105, 178, 37, 6, 0.95],
    [127, 186, 28, 6.4, 0.89],
    [142, 191, 22, 5.4, 0.71],
    [156, 195, 19, 4.7, 0],
  ],
  [
    [44, 153, 78, 9, 0],
    [68, 166, 51, 7, 0.51],
    [85, 176, 39, 6.4, 1.12],
    [102, 184, 33, 6.8, 1.26],
    [110, 194, 26, 6.8, 0.92],
    [122, 200, 21, 5.8, 0.64],
    [137, 204, 18, 5.2, 0.52],
    [151, 205, 15, 5, 0],
  ],
];
// Broader than the digital tendons, crossing the lateral midfoot before
// joining the fifth ray. This affects the mesh, never the vessel field.
const border: Station[] = [
  [11, 165, 54, 12, 0],
  [30, 170, 49, 9, 0.89],
  [54, 173, 46, 9, 1.77],
  [68, 179, 36, 9.8, 2.17],
  [85, 189, 29, 8.8, 2.03],
  [102, 199, 23, 8.6, 1.68],
  [118, 202, 21, 8.1, 1.29],
  [131, 204, 19, 6.7, 0.86],
  [146, 200, 17, 5.2, 0.51],
  [153, 199, 16, 5, 0],
];

const bell = (x: number) => Math.exp(-x * x);
function profile(path: readonly Station[], x: number, y: number, z: number, spread: number) {
  if (z <= (path[0] as Station)[0] || z >= (path[path.length - 1] as Station)[0]) return 0;
  let i = 1;
  while ((path[i] as Station)[0] < z) i++;
  const a = path[i - 1] as Station;
  const b = path[i] as Station;
  const lo = path[i - 2] ?? a;
  const hi = path[i + 1] ?? b;
  const span = b[0] - a[0];
  const t = (z - a[0]) / span;
  const h = t * t * (3 - 2 * t);
  // Continuous tangents keep grazing light smooth across stations.
  function at(j: 1 | 2 | 3 | 4) {
    const u = lo === a ? 0 : ((b[j] - lo[j]) * span) / (b[0] - lo[0]);
    const v = hi === b ? 0 : ((hi[j] - a[j]) * span) / (hi[0] - a[0]);
    return a[j] + h * (b[j] - a[j]) + t * (1 - t) * ((1 - t) * u - t * v);
  }
  const height = at(2);
  const lateral = (x - at(1)) / (at(3) * spread);
  const vertical = (y - height) / Math.min(16, 0.37 * height);
  return at(4) * bell(lateral) * bell(vertical);
}

/**
 * Sample extensor tendon and lateral border displacement in the canonical foot chart.
 * @requires npm i @threenative/metahuman
 * @situation Bake dorsal foot relief from millimetre-space rest coordinates.
 * @override breadth: scale the width of each tendon lobe.
 * @example const height = dorsalFootRelief(150, 53, 102);
 */
export function dorsalFootRelief(x: number, y: number, z: number, breadth = 1) {
  if (![x, y, z, breadth].every(Number.isFinite) || breadth <= 0)
    throw new RangeError("Invalid dorsal chart sample");
  return (
    0.001 *
    (paths.reduce((height, path) => height + profile(path, x, y, z, breadth), 0) +
      profile(border, x, y, z, breadth))
  );
}
