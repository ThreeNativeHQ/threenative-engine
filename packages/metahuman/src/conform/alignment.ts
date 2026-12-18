import { Matrix4, Quaternion, Vector3 } from "three";
import type { IConformMesh } from "./surface.js";

export interface IScanAnchor {
  readonly scan: number;
  readonly template: number;
}

// Largest eigenvector of Horn's symmetric quaternion matrix. Jacobi sweeps
// also handle half turns, where power iteration seeded at identity can stall.
function principalQuaternion(matrix: number[]) {
  const basis = Array.from({ length: 16 }, (_, i) => Number(i % 5 === 0));
  for (let sweep = 0; sweep < 16; sweep++) {
    for (let i = 0; i < 3; i++) {
      for (let j = i + 1; j < 4; j++) {
        const x = matrix[5 * i] as number;
        const y = matrix[5 * j] as number;
        const v = matrix[4 * i + j] as number;
        if (Math.abs(v) <= Number.EPSILON * (Math.abs(x) + Math.abs(y))) continue;
        const tau = (y - x) / (2 * v);
        const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(tau, 1));
        const c = 1 / Math.hypot(t, 1);
        const s = c * t;
        for (let k = 0; k < 4; k++) {
          const p = 4 * k + i;
          const q = 4 * k + j;
          if (k !== i && k !== j) {
            const u = matrix[p] as number;
            const w = matrix[q] as number;
            matrix[4 * i + k] = matrix[p] = c * u - s * w;
            matrix[4 * j + k] = matrix[q] = s * u + c * w;
          }
          const u = basis[p] as number;
          const w = basis[q] as number;
          basis[p] = c * u - s * w;
          basis[q] = s * u + c * w;
        }
        matrix[4 * i + j] = matrix[4 * j + i] = 0;
        matrix[5 * i] = x - t * v;
        matrix[5 * j] = y + t * v;
      }
    }
  }
  let best = 0;
  for (let i = 1; i < 4; i++)
    if ((matrix[5 * i] as number) > (matrix[5 * best] as number)) best = i;
  return new Quaternion(
    basis[best],
    basis[4 + best],
    basis[8 + best],
    basis[12 + best],
  ).normalize();
}

export function registerScan(
  scan: IConformMesh,
  template: IConformMesh,
  anchors: readonly IScanAnchor[],
) {
  if (anchors.length < 3)
    throw new Error("Scan registration needs at least three corresponding anchors");
  const from: Vector3[] = [];
  const to: Vector3[] = [];
  const fromCenter = new Vector3();
  const toCenter = new Vector3();
  for (const anchor of anchors) {
    if (
      !Number.isInteger(anchor.scan) ||
      anchor.scan < 0 ||
      anchor.scan * 3 >= scan.positions.length ||
      !Number.isInteger(anchor.template) ||
      anchor.template < 0 ||
      anchor.template * 3 >= template.positions.length
    ) {
      throw new Error("Scan anchor index is out of range");
    }
    const a = new Vector3().fromArray(scan.positions, anchor.scan * 3);
    const b = new Vector3().fromArray(template.positions, anchor.template * 3);
    from.push(a);
    to.push(b);
    fromCenter.add(a);
    toCenter.add(b);
  }
  fromCenter.divideScalar(anchors.length);
  toCenter.divideScalar(anchors.length);
  const covariance = new Float64Array(9);
  let variance = 0;
  const centeredFrom = from.map((p) => p.clone().sub(fromCenter));
  const centeredTo = to.map((p) => p.clone().sub(toCenter));
  for (const points of [centeredFrom, centeredTo]) {
    const axis = points.reduce((best, p) => (p.lengthSq() > best.lengthSq() ? p : best));
    if (!points.some((p) => axis.clone().cross(p).lengthSq() > axis.lengthSq() ** 2 * 1e-12)) {
      throw new Error("Scan anchors must span a plane");
    }
  }
  for (const [i, a] of centeredFrom.entries()) {
    const b = centeredTo[i] as Vector3;
    variance += a.lengthSq();
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const k = 3 * row + col;
        covariance[k] = (covariance[k] as number) + a.getComponent(row) * b.getComponent(col);
      }
    }
  }
  const [xx, xy, xz, yx, yy, yz, zx, zy, zz] = covariance as unknown as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const rotation = principalQuaternion([
    xx - yy - zz,
    xy + yx,
    xz + zx,
    yz - zy,
    xy + yx,
    yy - xx - zz,
    yz + zy,
    zx - xz,
    xz + zx,
    yz + zy,
    zz - xx - yy,
    xy - yx,
    yz - zy,
    zx - xz,
    xy - yx,
    xx + yy + zz,
  ]);
  const scale =
    centeredFrom.reduce(
      (sum, a, i) =>
        sum +
        a
          .clone()
          .applyQuaternion(rotation)
          .dot(centeredTo[i] as Vector3),
      0,
    ) / variance;
  const matrix = new Matrix4().compose(
    toCenter.clone().addScaledVector(fromCenter.applyQuaternion(rotation), -scale),
    rotation,
    new Vector3().setScalar(scale),
  );
  const rms = Math.sqrt(
    from.reduce(
      (sum, p, i) => sum + p.applyMatrix4(matrix).distanceToSquared(to[i] as Vector3),
      0,
    ) / anchors.length,
  );
  if (!(scale > 0) || !(rms <= 0.009)) throw new Error("Scan anchors exceed 9 mm RMS");
  const positions = scan.positions.slice();
  const point = new Vector3();
  for (let i = 0; i < positions.length; i += 3)
    point.fromArray(positions, i).applyMatrix4(matrix).toArray(positions, i);
  return { mesh: { positions, triangles: scan.triangles }, matrix: matrix.toArray(), rms };
}
