import { CatmullRomCurve3, Vector3 } from "three";

type Point = [number, number, number];

export function welt(
  points: readonly Point[],
  halfWidth: number,
  halfHeight: number,
  closed = false,
) {
  const curve = new CatmullRomCurve3(
    points.map((point) => new Vector3(...point)),
    closed,
  );
  const rows = Math.max(12, points.length * 5);
  const sides = 8;
  const positions: number[] = [];
  const triangles: number[] = [];
  const ref = new Vector3(0, 0, 1);
  const alternate = new Vector3(0, 1, 0);
  const along = new Vector3();
  const across = new Vector3();
  const normal = new Vector3();
  for (let row = 0; row < rows; row++) {
    const t = row / (closed ? rows : rows - 1);
    const center = curve.getPoint(t);
    curve.getTangent(t, along);
    across.crossVectors(along, Math.abs(along.dot(ref)) < 0.92 ? ref : alternate).normalize();
    normal.crossVectors(along, across);
    for (let side = 0; side < sides; side++) {
      const a = (Math.PI * 2 * side) / sides;
      for (let j = 0; j < 3; j++) {
        positions.push(
          center.getComponent(j) +
            Math.cos(a) * halfWidth * across.getComponent(j) +
            Math.sin(a) * halfHeight * normal.getComponent(j),
        );
      }
      if (row + 1 < rows || closed) {
        const nextRow = ((row + 1) % rows) * sides;
        const nextSide = (side + 1) % sides;
        const here = row * sides;
        triangles.push(
          here + side,
          here + nextSide,
          nextRow + side,
          nextRow + side,
          here + nextSide,
          nextRow + nextSide,
        );
      }
    }
  }
  if (!closed) {
    const last = (rows - 1) * sides;
    for (let side = 1; side + 1 < sides; side++) {
      triangles.push(0, side + 1, side, last, last + side, last + side + 1);
    }
  }
  return { positions: Float32Array.from(positions), triangles: Uint32Array.from(triangles) };
}
