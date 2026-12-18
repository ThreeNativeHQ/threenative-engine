// Small numerical helpers shared by the hair authoring modules. They mirror
// Humanoit's portrait math so the ported solvers keep the same seeds,
// smoothing and hairline numerically.

export const PI = Math.PI;
export const TAU = 2 * PI;

export function sat(x: number): number {
  return Math.min(1, Math.max(0, x));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smooth(a: number, b: number, x: number): number {
  const t = sat((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function bell(x: number): number {
  return Math.exp(-x * x);
}

/** Deterministic LCG used by the procedural cuts and follower jitter. */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

// Front widow's peak, temples, short sideburn, ear clearance and nape.
// Angle around the vertical axis paired with elevation above the ears.
const knots: readonly (readonly [number, number])[] = [
  [0, 0.485],
  [10, 0.512],
  [18, 0.508],
  [25, 0.487],
  [33, 0.445],
  [41, 0.343],
  [47, 0.298],
  [52, 0.258],
  [56, 0.194],
  [61, 0.165],
  [65, 0.104],
  [68, 0.044],
  [70, -0.041],
  [72, -0.156],
  [73, -0.18],
  [74, -0.168],
  [75, -0.125],
  [77, 0.017],
  [81, 0.063],
  [89, 0.087],
  [96, 0.098],
  [101, 0.072],
  [104, 0.03],
  [107, -0.163],
  [111, -0.362],
  [118, -0.531],
  [124, -0.618],
  [135, -0.735],
  [148, -0.818],
  [163, -0.883],
  [180, -0.891],
];

/** Portrait hairline elevation for an azimuth in radians. */
export function hairline(a: number, crop: boolean): number {
  const u = (Math.abs(a) * 180) / PI;
  let i = 0;
  while (i < knots.length - 2 && (knots[i + 1]?.[0] ?? 180) < u) i += 1;
  const k0 = knots[i] ?? [0, 0.485];
  const k1 = knots[i + 1] ?? k0;
  const t = sat((u - k0[0]) / (k1[0] - k0[0]));
  const base = lerp(k0[1], k1[1], t * 0.73 + 0.27 * t * t * (3 - 2 * t));
  const asym =
    0.009 * Math.sin(7 * a) +
    0.004 * Math.sin(17 * a + 0.26) +
    0.006 * Math.sin(12 * a) +
    0.003 * Math.sin(37 * a) +
    0.004 * Math.sin(53 * a + 0.69) +
    0.002 * Math.sin(76 * a);
  return (
    base +
    asym +
    0.037 * bell(u / 29) +
    (crop
      ? 0.085 * bell((u - 31) / 13.2) +
        0.023 * bell(u / 18) -
        0.068 * bell((u - 73) / 2.48) +
        0.047 * smooth(110, 160, u)
      : 0)
  );
}

export interface IMeshExtent {
  readonly lo: readonly [number, number, number];
  readonly hi: readonly [number, number, number];
  readonly span: readonly [number, number, number];
}

export function extent(points: ArrayLike<number>): IMeshExtent {
  const lo: [number, number, number] = [
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
    Number.POSITIVE_INFINITY,
  ];
  const hi: [number, number, number] = [
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ];
  for (let i = 0; i < points.length; i += 1) {
    const k = i % 3;
    const value = points[i] as number;
    if (!Number.isFinite(value)) throw new Error("The mesh contains invalid coordinates.");
    if (value < (lo[k] as number)) lo[k] = value;
    if (value > (hi[k] as number)) hi[k] = value;
  }
  return { lo, hi, span: [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]] };
}

export function inferUp(
  { lo, hi, span }: IMeshExtent,
  part: "combined" | "body" | "hair" | "head" = "hair",
): "y" | "z" | null {
  const [width, y, z] = span;
  if (part === "combined" || part === "body") return z > 1.5 * y ? "z" : "y";
  const atHead = (axis: 1 | 2, other: 1 | 2): boolean =>
    (lo[axis] as number) > 1.5 * width &&
    (hi[axis] as number) >
      3 * Math.max(Math.abs(lo[other] as number), Math.abs(hi[other] as number));
  if (atHead(2, 1)) return "z";
  if (atHead(1, 2)) return "y";
  if (part === "hair") {
    if (z > 1.18 * Math.max(width, y)) return "z";
    if (y > 1.18 * Math.max(width, z)) return "y";
    return null;
  }
  return z > 1.3 * y ? "z" : "y";
}
