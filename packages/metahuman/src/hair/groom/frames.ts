import { Quaternion, Vector3 } from "three";
import { N, stride } from "../curves.js";

export interface ILockFrames {
  centers: Float32Array;
  tangents: Float32Array;
  normals: Float32Array;
  binormals: Float32Array;
  widths: Float32Array;
  depths: Float32Array;
  roll: Float32Array;
}

export function fitLockFrames(
  paths: Float32Array,
  members: readonly number[],
  representative: number,
): ILockFrames {
  const centers = paths.slice(representative * stride, (representative + 1) * stride);
  const tangents = new Float32Array(stride);
  const normals = new Float32Array(stride);
  const binormals = new Float32Array(stride);
  const widths = new Float32Array(N);
  const depths = new Float32Array(N);
  const roll = new Float32Array(N);
  const center = new Vector3();
  const point = new Vector3();
  const tangent = new Vector3(0, -1, 0);
  const prior = new Vector3();
  const normal = new Vector3();
  const binormal = new Vector3();
  const rotation = new Quaternion();
  let cosDouble = 0;
  let sinDouble = 0;
  for (let j = 0; j < N; j++) {
    const k = j * 3;
    prior.copy(tangent);
    point.fromArray(centers, Math.min(k + 3, stride - 3));
    point.sub(center.fromArray(centers, Math.max(0, k - 3)));
    if (point.lengthSq() > 1e-16) tangent.copy(point.normalize());
    if (j === 0) {
      normal.set(Math.abs(tangent.x) < 0.8 ? 1 : 0, Math.abs(tangent.x) < 0.8 ? 0 : 1, 0);
    } else if (prior.dot(tangent) > -0.999999) {
      normal.applyQuaternion(rotation.setFromUnitVectors(prior, tangent));
    }
    normal.addScaledVector(tangent, -normal.dot(tangent)).normalize();
    binormal.crossVectors(tangent, normal);
    tangents.set(tangent.toArray(), k);
    normals.set(normal.toArray(), k);
    binormals.set(binormal.toArray(), k);
    center.fromArray(centers, k);
    let xx = 0;
    let xy = 0;
    let yy = 0;
    for (const member of members) {
      point.fromArray(paths, member * stride + k).sub(center);
      const x = point.dot(normal);
      const y = point.dot(binormal);
      xx += x * x;
      xy += x * y;
      yy += y * y;
    }
    const anisotropy = Math.hypot(xx - yy, 2 * xy);
    if (anisotropy > 1e-12) {
      cosDouble = 0.7 * cosDouble + (0.3 * (xx - yy)) / anisotropy;
      sinDouble = 0.7 * sinDouble + (0.3 * (2 * xy)) / anisotropy;
    }
    const angle = 0.5 * Math.atan2(sinDouble, cosDouble);
    // Double angles keep the fitted axis continuous across its sign ambiguity.
    const last = roll[j - 1] ?? angle;
    roll[j] = angle + Math.round((last - angle) / Math.PI) * Math.PI;
    rotation.setFromAxisAngle(tangent, roll[j] as number);
    const across = normal.clone().applyQuaternion(rotation);
    const through = binormal.clone().applyQuaternion(rotation);
    for (const member of members) {
      point.fromArray(paths, member * stride + k).sub(center);
      widths[j] = Math.max(widths[j] as number, Math.abs(point.dot(across)));
      depths[j] = Math.max(depths[j] as number, Math.abs(point.dot(through)));
    }
  }
  return { centers, tangents, normals, binormals, widths, depths, roll };
}
