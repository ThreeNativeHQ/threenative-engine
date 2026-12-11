// Painted hull letters as straight strokes on a unit-high grid: x0, y0, x1, y1.
type Stroke = readonly [number, number, number, number];
const segments: Record<string, Stroke> = {
  a: [0, 1, 0.5, 1],
  b: [0.5, 1, 0.5, 0.5],
  c: [0.5, 0.5, 0.5, 0],
  d: [0, 0, 0.5, 0],
  e: [0, 0.5, 0, 0],
  f: [0, 1, 0, 0.5],
  g: [0, 0.5, 0.5, 0.5],
};
const digits = [
  "abcdef",
  "bc",
  "abdeg",
  "abcdg",
  "bcfg",
  "acdfg",
  "acdefg",
  "abc",
  "abcdefg",
  "abcdfg",
];
export const cargoShipGlyphs: Record<string, readonly Stroke[]> = {
  A: [
    [0, 0, 0.35, 1],
    [0.35, 1, 0.7, 0],
    [0.15, 0.36, 0.55, 0.36],
  ],
  E: [
    [0, 0, 0, 1],
    [0, 1, 0.58, 1],
    [0, 0.5, 0.5, 0.5],
    [0, 0, 0.58, 0],
  ],
  I: [[0, 0, 0, 1]],
  K: [
    [0, 0, 0, 1],
    [0, 0.42, 0.62, 1],
    [0.22, 0.62, 0.66, 0],
  ],
  L: [
    [0, 1, 0, 0],
    [0, 0, 0.56, 0],
  ],
  M: [
    [0, 0, 0, 1],
    [0, 1, 0.4, 0.36],
    [0.4, 0.36, 0.8, 1],
    [0.8, 1, 0.8, 0],
  ],
  N: [
    [0, 0, 0, 1],
    [0, 1, 0.66, 0],
    [0.66, 0, 0.66, 1],
  ],
  T: [
    [0, 1, 0.7, 1],
    [0.35, 1, 0.35, 0],
  ],
  V: [
    [0, 1, 0.35, 0],
    [0.35, 0, 0.7, 1],
  ],
  ...Object.fromEntries(
    digits.map((on, n) => [String(n), [...on].map((id) => segments[id] as Stroke)]),
  ),
};
