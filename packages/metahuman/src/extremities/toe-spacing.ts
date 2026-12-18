import { MathUtils, Vector3 } from "three";
import { smooth } from "../dna/mesh.js";
import { type IDigitFrame, digitFrame } from "./digit-frame.js";

interface ISpacingRay {
  readonly root: Vector3;
  readonly center: Vector3;
  readonly samples: readonly { id: number; weight: number; point: Vector3 }[];
}

function spacingRay(p: Float32Array, digit: IDigitFrame) {
  const { origin, forward, length } = digitFrame(digit);
  return {
    root: origin,
    center: digit.joints.at(-1) as Vector3,
    samples: Array.from(digit.vertices, (id) => {
      const point = new Vector3().fromArray(p, 3 * id);
      const weight = smooth(-0.2, 0.38, point.clone().sub(origin).dot(forward) / length);
      return { id, weight, point };
    }),
  };
}

function adjacentGap(a: ISpacingRay, b: ISpacingRay, axis: Vector3) {
  const delta = new Vector3();
  let gap = 0.012;
  for (const first of a.samples)
    for (const second of b.samples) {
      delta.subVectors(second.point, first.point);
      const along = delta.dot(axis);
      const lateral = delta.lengthSq() - along * along;
      if (lateral < 0.005 ** 2) gap = Math.min(gap, along + 110 * lateral);
    }
  return gap;
}

// A tucked fifth toe can approach its own proximal web before its neighbor.
function webLimit(ray: ISpacingRay, axis: Vector3, offset: number) {
  const delta = new Vector3();
  let travel = offset;
  for (const tip of ray.samples) {
    if (tip.weight < 0.75) continue;
    for (const base of ray.samples) {
      if (base.weight >= 0.5) continue;
      delta.subVectors(tip.point, base.point);
      const gap = delta.dot(axis);
      if (gap <= 0 || delta.lengthSq() > 0.006 ** 2) continue;
      const radius = Math.sqrt(Math.max(0, delta.lengthSq() - gap * gap));
      if (radius >= 0.0011) continue;
      const safe = Math.max(0, gap - 0.00046) / (tip.weight - base.weight);
      travel = Math.max(travel, offset + smooth(0.0011, 0.00042, radius) * (-safe - offset));
    }
  }
  return travel;
}

export function separateToes(
  p: Float32Array,
  digits: readonly (IDigitFrame | undefined)[],
  gather: number,
  spacing: number,
  pins?: Uint8Array,
) {
  const rays = digits.map((d) => d && spacingRay(p, d));
  const existing = rays.filter((ray) => ray !== undefined);
  const first = existing[0];
  const last = existing.at(-1);
  if (!first || !last || first === last) return;
  const axis = last.root.clone().sub(first.root);
  if (axis.lengthSq() < 1e-12) axis.subVectors(last.center, first.center);
  if (axis.lengthSq() < 1e-12) return;
  axis.normalize();
  const clearance = 0.00046 + spacing;
  const gaps = rays.slice(1).map((b, i) => {
    const a = rays[i];
    return a && b ? adjacentGap(a, b, axis) : Number.POSITIVE_INFINITY;
  });
  const offsets = new Float64Array(rays.length);
  gaps.forEach((gap, i) => {
    if (!Number.isFinite(gap)) return;
    const spend =
      MathUtils.clamp(gap - clearance, 0, 0.005) * smooth(0.014, 0.009, gap) * gather * 0.5;
    offsets[i] = (offsets[i] as number) + spend;
    offsets[i + 1] = (offsets[i + 1] as number) - spend;
  });
  for (let pass = 0; pass < 7; pass++)
    for (let i = 0; i < gaps.length; i++) {
      const a = pass % 2 ? gaps.length - 1 - i : i;
      const b = a + 1;
      const overlap =
        clearance - (gaps[a] as number) + (offsets[a] as number) - (offsets[b] as number);
      if (overlap <= 0) continue;
      offsets[a] = (offsets[a] as number) - 0.5 * overlap;
      offsets[b] = (offsets[b] as number) + 0.5 * overlap;
    }
  rays.forEach((ray, i) => {
    if (!ray) return;
    const offset = MathUtils.clamp(offsets[i] as number, -0.003, 0.003 + 0.002 * gather);
    const safe = i === 4 && offset < 0 ? webLimit(ray, axis, offset) : offset;
    for (const { id, weight, point } of ray.samples)
      if (!pins?.[id]) point.addScaledVector(axis, safe * weight).toArray(p, 3 * id);
  });
}
