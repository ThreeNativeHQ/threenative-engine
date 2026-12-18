import { Vector3 } from "three";
import { smooth } from "../dna/mesh.js";

/**
 * Sample a nail rim's short-range crevice shadow on its own distal pad.
 * @requires npm i @threenative/metahuman
 * @situation Supply a portable nail sidewall contact field for the skin material.
 * @constraint Rim positions and pad positions share the same local chart in metres.
 * @override definition: emphasize the contact along both sidewalls.
 * @example const contact = nailPadContact(localPad, localRim, rimUv, 0.7);
 */
export function nailPadContact(
  pad: Float32Array,
  rim: Float32Array,
  rimUv: Float32Array,
  definition = 0,
) {
  if (
    pad.length % 3 ||
    rim.length % 3 ||
    rimUv.length !== (rim.length / 3) * 2 ||
    !pad.every(Number.isFinite) ||
    !rim.every(Number.isFinite) ||
    !rimUv.every(Number.isFinite) ||
    !Number.isFinite(definition) ||
    definition < 0 ||
    definition > 1
  )
    throw new RangeError("Invalid nail contact chart");
  const sigma = 0.00177 - definition * 0.00055;
  const sigma2 = sigma * sigma;
  const weights = Float32Array.from({ length: rim.length / 3 }, (_, i) => {
    const u = rimUv[2 * i] as number;
    const v = rimUv[2 * i + 1] as number;
    const root = 1 - smooth(0.04, 0.55, v);
    const side = (0.4 + 0.6 * smooth(0.25, 0.83, Math.abs(u))) * (1 - smooth(0.58, 0.96, v));
    return root + definition * (side - root);
  });
  const p = new Vector3();
  const q = new Vector3();
  return Float32Array.from({ length: pad.length / 3 }, (_, i) => {
    p.fromArray(pad, 3 * i);
    let value = 0;
    for (let j = 0; j < weights.length; j++) {
      q.fromArray(rim, 3 * j).sub(p);
      const d2 = q.lengthSq();
      if (d2 > 7 * sigma2) continue;
      const gain = 0.56 + 0.44 * smooth(-0.00038, 0.0007, q.z);
      value = Math.max(value, (weights[j] as number) * gain * Math.exp(-d2 / sigma2));
    }
    return value;
  });
}
