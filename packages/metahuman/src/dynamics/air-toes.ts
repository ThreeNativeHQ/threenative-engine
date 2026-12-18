import type { Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
import { checkVertex } from "./loads.js";
export interface IAirToePose {
  readonly sole: readonly number[];
  readonly offsets: ReadonlyMap<number, Vector3>;
  readonly floor: number;
  readonly pitch?: number;
  readonly moving?: boolean;
  readonly keyed?: boolean;
}
export function airToes(
  positions: Float32Array,
  feet: readonly IAirToePose[],
  weights: Float32Array,
) {
  for (const foot of feet) {
    if (foot.keyed || !foot.sole.length) continue;
    let clearance = Number.POSITIVE_INFINITY;
    for (const i of foot.sole) {
      checkVertex(i, weights.length);
      clearance = Math.min(clearance, (positions[3 * i + 1] as number) - foot.floor);
    }
    if (![foot.floor, foot.pitch ?? 0].every(Number.isFinite))
      throw new RangeError("Invalid foot clearance");
    const amount =
      smooth(0.012, 0.058, clearance) *
      (foot.moving ? 0.28 + 0.72 * smooth(0.025, 0.18, foot.pitch ?? 0) : 1);
    if (!amount) continue;
    for (const [i, offset] of foot.offsets) {
      checkVertex(i, weights.length);
      if (!offset.toArray().every(Number.isFinite))
        throw new RangeError("Invalid airborne toe offset");
      positions[3 * i] = (positions[3 * i] as number) + amount * offset.x;
      positions[3 * i + 1] = (positions[3 * i + 1] as number) + amount * offset.y;
      positions[3 * i + 2] = (positions[3 * i + 2] as number) + amount * offset.z;
      weights[i] = Math.max(weights[i] as number, amount);
    }
  }
}
