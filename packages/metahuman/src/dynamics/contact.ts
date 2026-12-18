import { Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
import { checkVertex } from "./loads.js";
export interface IFingerPad {
  readonly center: Vector3;
  readonly radius?: number;
  readonly vertices: readonly number[];
  readonly finger?: readonly number[];
}
export function handContact(
  positions: Float32Array,
  pads: readonly IFingerPad[],
  softness: number,
  weights: Float32Array,
) {
  const delta = new Vector3();
  const normal = new Vector3();
  for (const { center, radius = 0.0085, vertices, finger = [] } of pads) {
    if (![...center.toArray(), radius].every(Number.isFinite) || radius <= 0)
      throw new RangeError("Invalid finger pad");
    let deepest = 0;
    for (const i of vertices) {
      checkVertex(i, weights.length);
      const k = 3 * i;
      const length = delta.fromArray(positions, k).sub(center).length();
      if (!length || length >= radius) continue;
      const amount = Math.min(0.004, (radius - length) * 0.65 * softness);
      delta.divideScalar(length);
      positions[k] = (positions[k] as number) + amount * delta.x;
      positions[k + 1] = (positions[k + 1] as number) + amount * delta.y;
      positions[k + 2] = (positions[k + 2] as number) + amount * delta.z;
      weights[i] = Math.max(weights[i] as number, amount / 0.004);
      if (amount > deepest) {
        deepest = amount;
        normal.copy(delta);
      }
    }
    if (!deepest) continue;
    for (const i of finger) {
      checkVertex(i, weights.length);
      const k = 3 * i;
      delta.fromArray(positions, k).sub(center);
      const w =
        smooth(0, 1, 1 - delta.length() / (2 * radius)) *
        smooth(0, 1, delta.dot(normal) / radius + 0.45);
      positions[k] = (positions[k] as number) - deepest * 0.54 * w * normal.x;
      positions[k + 1] = (positions[k + 1] as number) - deepest * 0.54 * w * normal.y;
      positions[k + 2] = (positions[k + 2] as number) - deepest * 0.54 * w * normal.z;
      weights[i] = Math.max(weights[i] as number, w);
    }
  }
}
