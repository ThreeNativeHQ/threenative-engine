import { headIndex } from "../indexed.js";

export type LipPoint = readonly [x: number, y: number];
export const lipCurves = ["upper", "innerUpper", "innerLower", "lower"] as const;
export type LipCurve = (typeof lipCurves)[number];
export type LipLines = Readonly<Record<LipCurve, readonly LipPoint[]>>;

export function curveAt(line: readonly LipPoint[], x: number) {
  for (let i = 1; i < line.length; i++) {
    const [a, b] = headIndex(line, i - 1);
    const [c, d] = headIndex(line, i);
    if (x <= c && c > a) return b + (d - b) * Math.max(0, (x - a) / (c - a));
  }
  return headIndex(line, line.length - 1)[1];
}

export function ordered(line: readonly LipPoint[]) {
  return (
    line.length >= 3 &&
    line.every(
      ([x, y], i) =>
        Number.isFinite(x) && Number.isFinite(y) && (!i || x > headIndex(line, i - 1)[0]),
    )
  );
}

export function cornerFrame(line: readonly LipPoint[]) {
  const [x, y] = headIndex(line, 0);
  const [right, bottom] = headIndex(line, line.length - 1);
  const dx = right - x;
  const dy = bottom - y;
  const width = Math.hypot(dx, dy);
  if (!(width > 0 && Number.isFinite(width))) throw new Error("Invalid lip corners.");
  return {
    width,
    local: ([u, v]: LipPoint): LipPoint => [
      ((u - x) * dx + (v - y) * dy) / width ** 2,
      ((v - y) * dx - (u - x) * dy) / width ** 2,
    ],
    pixel: ([u, v]: LipPoint): LipPoint => [x + u * dx - v * dy, y + u * dy + v * dx],
  };
}

export function validateLines(lines: LipLines) {
  const top = lines.upper;
  if (!lipCurves.every((key) => ordered(lines[key]))) throw new Error("Invalid lip curve order.");
  const [left, right] = [headIndex(top, 0), headIndex(top, top.length - 1)];
  for (const key of lipCurves) {
    const line = lines[key];
    for (const [actual, expected] of [
      [headIndex(line, 0), left],
      [headIndex(line, line.length - 1), right],
    ] as const) {
      if (actual[0] !== expected[0] || actual[1] !== expected[1])
        throw new Error("Lip curves must share both corners.");
    }
    for (const [x] of line) {
      const y = lipCurves.map((name) => curveAt(lines[name], x));
      if (y.some((v, i) => i > 0 && v < headIndex(y, i - 1) - 1e-7))
        throw new Error("Lip curves intersect.");
    }
  }
}
