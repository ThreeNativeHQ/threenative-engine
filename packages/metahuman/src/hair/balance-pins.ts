import { N, stride } from "./curves.js";
import { smooth } from "./math.js";
import { scalpOrigin } from "./scalp-field.js";
import type { IHairEdit, IStyledGroom } from "./types.js";

// Fitted guide positions use metres in the portrait frame. Follow the part
// supported by the head, stopping at the first exit so a loose curl cannot
// pin itself again. Limit the supported arc on loops and coiled styles.
const reach = 0.14;
const maxArc = 0.25;
export function balancePins(
  { out, holds, zones }: Pick<IStyledGroom, "out" | "holds" | "zones">,
  section = 0,
): IHairEdit | null {
  const hits: [number, number][] = [];
  for (let i = 0; i < holds.length; i += 1) {
    if (section && zones[i] !== section) continue;
    const start = i * stride;
    let arc = 0;
    let previous = 0;
    let last = N - 1;
    for (let j = 0; j < N; j += 1) {
      const k = start + 3 * j;
      const x = (out[k] ?? 0) - scalpOrigin[0];
      const y = (out[k + 1] ?? 0) - scalpOrigin[1];
      const z = (out[k + 2] ?? 0) - scalpOrigin[2];
      if (j)
        arc += Math.hypot(
          (out[k] ?? 0) - (out[k - 3] ?? 0),
          (out[k + 1] ?? 0) - (out[k - 2] ?? 0),
          (out[k + 2] ?? 0) - (out[k - 1] ?? 0),
        );
      const distance = Math.max(Math.abs(y) / reach, Math.hypot(x, z) / reach, arc / maxArc);
      if (distance >= 1) {
        // Interpolate between knots so adjacent guides release together.
        last = j ? j - 1 + (1 - previous) / (distance - previous) : 0;
        break;
      }
      previous = distance;
    }
    if (last <= 1 || arc < 1e-5) continue;
    // Keep at least two mobile knots. Gradually release more of the length
    // for tips that hang below the nape and drape across the shoulders.
    const drop = scalpOrigin[1] - (out[start + stride - 2] ?? 0);
    const target = (Math.min(last, N - 3) / (N - 1)) * (1 - 0.1 * smooth(reach, 2 * reach, drop));
    // style() caps brush strength at 96% hold. Round up to the brush's
    // precision so a supported knot stays pinned after Float32 conversion.
    const weight = Math.ceil((target / 0.96) * 1000) / 1000;
    if (target > (holds[i] ?? 0) && Math.fround(weight * 0.96) > (holds[i] ?? 0))
      hits.push([i, weight]);
  }
  return hits.length ? { op: "Pin", t: 0.5, delta: [0, 0, 0], hits } : null;
}
