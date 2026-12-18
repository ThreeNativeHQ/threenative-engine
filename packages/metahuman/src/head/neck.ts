import { HEAD, JOINTS } from "./archive.js";
import { headIndex } from "./indexed.js";

const ramp = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// The face archive also contains the nape. Let the body own neck width
// and posture without removing the jaw underside. The transition is lower
// at the throat and higher at the back of the head. Use template coordinates
// so the weighting stays fixed during posing and on other body sizes.
export function neckBlend(anchor: Float32Array) {
  const weights: [number, number][] = [];
  for (let i = 0; i < HEAD; i++) {
    const j = 3 * i;
    const y = headIndex(anchor, j + 1);
    const z = headIndex(anchor, j + 2);
    const throat = ramp((z - 0.012) / 0.052);
    const start = 1.465 - 0.028 * throat;
    const w = 1 - ramp((y - start) / (0.077 - 0.032 * throat));
    if (w > 0) weights.push([j + 3 * JOINTS, w]);
  }
  return (delta: Float32Array, influence = 1) => {
    if (!Number.isFinite(influence) || influence >= 1) return delta;
    const out = delta.slice();
    for (const [i, w] of weights) {
      const factor = 1 - w * (1 - Math.max(0, influence));
      out[i] = headIndex(out, i) * factor;
      out[i + 1] = headIndex(out, i + 1) * factor;
      out[i + 2] = headIndex(out, i + 2) * factor;
    }
    return out;
  };
}
