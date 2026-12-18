// Humanoit tailored cross-sections in mm: height, half-width, front, back, side seam depth.
const jacket = [
  [-100, 157, 150, -53, 43],
  [0, 132, 150, -49, 43],
  [34, 130, 151, -56, 39],
  [67, 134, 152, -62, 37],
  [92, 139, 157, -66, 35],
  [124, 145, 169, -72, 31],
  [150, 152, 171, -78, 28],
  [169, 160, 166, -81, 23],
  [192, 171, 157, -85, 17],
  [217, 175, 138, -87, 10],
  [242, 177, 115, -88, 6],
  [265, 184, 98, -86, 4],
  [283, 188, 83, -82, 3],
  [300, 190, 65, -77, 2],
  [319, 190, 56, -68, 2],
  [340, 190, 53, -52, 3],
] as const;

const sweater = [
  [-60, 155, 163, -58, 46],
  [0, 142, 157, -57, 44],
  [47, 143, 159, -64, 42],
  [88, 151, 161, -68, 40],
  [108, 164, 168, -73, 38],
  [138, 168, 177, -79, 32],
  [168, 169, 175, -85, 23],
  [194, 174, 163, -90, 17],
  [221, 177, 146, -93, 12],
  [247, 182, 123, -92, 6],
  [271, 190, 103, -89, 4],
  [298, 201, 78, -84, 2],
  [324, 206, 64, -74, 2],
  [345, 207, 57, -62, 1],
] as const;

export function tailoredSection(kind: "jacket" | "sweater", course: number) {
  const rows: readonly (readonly [number, number, number, number, number])[] =
    kind === "jacket" ? jacket : sweater;
  const first = rows[0] ?? jacket[0];
  const end = rows.at(-1) ?? jacket[15];
  const height = first[0] + (end[0] - first[0]) * course;
  const next = rows.findIndex((row) => row[0] > height);
  const index = next < 0 ? rows.length - 2 : Math.max(0, next - 1);
  const a = rows[index] ?? first;
  const b = rows[index + 1] ?? end;
  const p = rows[index - 1] ?? a;
  const q = rows[index + 2] ?? b;
  const span = b[0] - a[0];
  const t = (height - a[0]) / span;
  const smooth = t * t * (3 - 2 * t);
  function measure(k: 1 | 2 | 3 | 4) {
    const m0 = (b[k] - p[k]) / (b[0] - p[0]);
    const m1 = (q[k] - a[k]) / (q[0] - a[0]);
    return a[k] + (b[k] - a[k]) * smooth + span * t * (1 - t) * (m0 * (1 - t) - m1 * t);
  }
  return { width: measure(1) / end[1], front: measure(2), back: measure(3), seam: measure(4) };
}
