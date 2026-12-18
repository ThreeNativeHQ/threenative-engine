import { BufferAttribute } from "three";
import { headIndex } from "../indexed.js";
import { smooth } from "./surface.js";
/**
 * Encode rest-space vermilion band distance, height within the lip, and exterior visibility.
 * @requires npm i @threenative/metahuman
 * @situation preserve the lip chart as smile and pucker change the posed mesh
 * @example head.setAttribute("lipBand", lipField(restPositions, upper, lower, seam));
 */
export function lipField(
  positions: Float32Array,
  upper: (xMm: number) => number,
  lower: (xMm: number) => number,
  seam: (xMm: number) => number,
  centre: readonly [number, number, number] = [0, 1.53645, 0.114],
): BufferAttribute {
  if (positions.length % 3 || !positions.every(Number.isFinite) || !centre.every(Number.isFinite))
    throw new RangeError("Invalid rest-space lip mesh");
  const result = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = Math.abs(headIndex(positions, i) - centre[0]) * 1000;
    const y = (headIndex(positions, i + 1) - centre[1]) * 1000;
    const z = (headIndex(positions, i + 2) - centre[2]) * 1000;
    result[i] = -24;
    if (x >= 36 || Math.abs(y) > 25 || z < -26) continue;
    const top = upper(x);
    const bottom = lower(x);
    const middle = seam(x);
    if (![top, bottom, middle].every(Number.isFinite) || top < middle || middle < bottom)
      throw new RangeError("Invalid vermilion outline");
    const rise = y - middle;
    const span = rise > 0 ? top - middle : middle - bottom;
    result[i] = Math.min(top - y, y - bottom, 25.5 - x);
    result[i + 1] = Math.max(-2, Math.min(2, rise / Math.max(1.3, span)));
    result[i + 2] = smooth(-1 - 0.023 * x * x, 9 - 0.023 * x * x, z);
  }
  return new BufferAttribute(result, 3);
}
