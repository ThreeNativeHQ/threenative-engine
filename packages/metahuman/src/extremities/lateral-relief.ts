type Triple = readonly [number, number, number];
type Lobe = readonly [Triple, Triple, Triple, number, number, number];

// The outside of the foot rolls from the shin to the fifth metatarsal.
// A chart projected onto the instep collapses this nearly vertical wall.
// Use overlapping, oblique sections in the mirrored 3D rest frame instead.
// Centre, longitudinal and transverse directions, two radii and height (mm).
const lobes: readonly Lobe[] = [
  [[168, 43, 7], [0.3, -0.67, 0.68], [-0.1, 0.69, 0.72], 15, 32, 2.18],
  [[171, 46, 28], [0.3, -0.67, 0.68], [-0.1, 0.69, 0.72], 7, 15, -2.45],
  [[172, 47, 37], [0.35, -0.61, 0.71], [-0.18, 0.7, 0.69], 5, 10, 0.5],
  [[182, 25, 38], [0.35, -0.42, 0.83], [-0.33, 0.78, 0.54], 8.5, 19, 2.38],
  [[179, 36, 49], [0.35, -0.42, 0.83], [-0.33, 0.78, 0.54], 8, 17, -2.5],
  [[189, 24, 58], [0.42, -0.28, 0.86], [-0.54, 0.69, 0.49], 7, 12, 3.24],
  [[200, 19, 90], [0.4, -0.26, 0.88], [-0.54, 0.71, 0.45], 8, 19, 1.7],
  [[158, 88, 28], [0.1, -0.91, 0.41], [-0.43, 0.34, 0.84], 8.5, 19, -1.6],
  [[158, 77, 37], [0.02, -0.58, 0.81], [-0.47, 0.71, 0.52], 7.5, 17, 1.25],
];

// Precompute the six distinct coefficients of each symmetric quadratic form.
// The short third radius confines a lobe to the near side of the foot.
const depth = 1 / (15 * 15);
const sections = lobes.map(([center, t, u, r, l, height]) => {
  const entry = (i: 0 | 1 | 2, j: 0 | 1 | 2) =>
    t[i] * t[j] * (1 / (l * l) - depth) +
    u[i] * u[j] * (1 / (r * r) - depth) +
    (i === j ? depth : 0);
  const diagonal = [entry(0, 0), entry(1, 1), entry(2, 2)] as const;
  const cross = [entry(0, 1), entry(1, 2), entry(2, 0)] as const;
  // The mesh carries the broad recess. Keep the higher crest mostly in
  // the normal so defining the ankle does not also widen its silhouette.
  const fraction = height < 0 ? 0.4 : 0.12;
  return { center, diagonal, cross, height, fraction };
});

/**
 * Sample oblique lateral foot lobes with an analytic residual height gradient.
 * @requires npm i @threenative/metahuman
 * @situation Add lateral ankle relief without projecting the chart onto the instep.
 * @override gain: scale geometry displacement and residual normal slopes together.
 * @example const { metreOffset, slope } = lateralFootRelief(182, 25, 38);
 */
export function lateralFootRelief(x: number, y: number, z: number, gain = 1) {
  if (![x, y, z, gain].every(Number.isFinite) || gain < 0)
    throw new RangeError("Invalid lateral relief sample");
  const slope: [number, number, number] = [0, 0, 0];
  let metreOffset = 0;
  if (!gain || x < 90 || y > 165 || z > 165) return { metreOffset, slope };
  for (const {
    center: [cx, cy, cz],
    diagonal: [xx, yy, zz],
    cross: [xy, yz, zx],
    height,
    fraction,
  } of sections) {
    const a = x - cx;
    const b = y - cy;
    const c = z - cz;
    const dx = xx * a + xy * b + zx * c;
    const dy = yy * b + xy * a + yz * c;
    const dz = zz * c + yz * b + zx * a;
    const d = a * dx + b * dy + c * dz;
    if (d >= 16) continue;
    const h = gain * height * Math.exp(-d);
    metreOffset += 0.001 * h * fraction;
    const residual = -2 * h * (1 - fraction);
    slope[0] += residual * dx;
    slope[1] += residual * dy;
    slope[2] += residual * dz;
  }
  return { metreOffset, slope };
}
