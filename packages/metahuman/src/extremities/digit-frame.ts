import { Vector3 } from "three";
import { type Digit, type ExtremitySide, toes } from "./controls.js";

export interface IDigitFrame {
  readonly id: Digit;
  readonly side: ExtremitySide;
  readonly vertices: Uint32Array;
  /** Proximal joint through tip in the same metre space as the input mesh. */
  readonly joints: readonly Vector3[];
  readonly dorsal: Vector3;
}

export function toeIndex(id: Digit) {
  return toes.findIndex((toe) => toe === id);
}

export function digitFrame(digit: IDigitFrame) {
  const origin = digit.joints[0];
  const tip = digit.joints.at(-1);
  if (
    !origin ||
    !tip ||
    digit.joints.length < 3 ||
    digit.joints.length > 4 ||
    ![...digit.joints, digit.dorsal].every((v) => v.toArray().every(Number.isFinite))
  )
    throw new RangeError("Invalid digit joint chain");
  const forward = tip.clone().sub(origin);
  const length = forward.length();
  forward.normalize();
  const across = new Vector3().crossVectors(digit.dorsal, forward).normalize();
  const dorsal = new Vector3().crossVectors(forward, across);
  if (length < 1e-6 || across.lengthSq() < 0.5) throw new RangeError("Degenerate digit frame");
  const stations = digit.joints.map((joint) => joint.clone().sub(origin).dot(forward) / length);
  if (stations.some((station, i) => i > 0 && station <= (stations[i - 1] as number)))
    throw new RangeError("Digit joints must progress along the ray");
  return { origin, forward, across, dorsal, length, stations };
}

/**
 * Read six edge-intersection sections along a digit's medial frame in millimetres.
 * @requires npm i @threenative/metahuman
 * @situation Measure or invert a finger or toe width, depth or section offset.
 * @example const sections = measureDigitSections(positions, triangles, digit);
 */
export function measureDigitSections(
  positions: Float32Array,
  triangles: Uint32Array,
  digit: IDigitFrame,
) {
  const { origin, forward, across, dorsal, length } = digitFrame(digit);
  const selected = new Set(digit.vertices);
  const stations = [0.08, 0.24, 0.42, 0.6, 0.78, 0.94];
  const a = new Vector3();
  const b = new Vector3();
  const point = new Vector3();
  return stations.map((station) => {
    let left = Number.POSITIVE_INFINITY;
    let right = Number.NEGATIVE_INFINITY;
    let bottom = Number.POSITIVE_INFINITY;
    let top = Number.NEGATIVE_INFINITY;
    for (let f = 0; f < triangles.length; f += 3)
      for (let k = 0; k < 3; k++) {
        const i = triangles[f + k] as number;
        const j = triangles[f + ((k + 1) % 3)] as number;
        if (!selected.has(i) || !selected.has(j)) continue;
        a.fromArray(positions, 3 * i).sub(origin);
        b.fromArray(positions, 3 * j).sub(origin);
        const aHeight = a.dot(forward) - length * station;
        const bHeight = b.dot(forward) - length * station;
        if (aHeight >= 0 === bHeight >= 0) continue;
        point.copy(a).lerp(b, aHeight / (aHeight - bHeight));
        const x = point.dot(across) * 1000;
        const y = point.dot(dorsal) * 1000;
        left = Math.min(left, x);
        right = Math.max(right, x);
        bottom = Math.min(bottom, y);
        top = Math.max(top, y);
      }
    return { station, width: right - left, depth: top - bottom, offset: (right + left) / 2 };
  });
}
