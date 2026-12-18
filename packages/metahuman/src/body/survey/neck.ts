import { smooth } from "../../dna/mesh.js";

// Profile offsets are in mm. Optional fifth entry sets the minimum. Each row names
// the measurement whose pin disables its automatic adjustment.
export const neckSections = [
  ["throatTop", "Under the jaw", 10, 10],
  ["throatBase", "Lower throat", 12, 9],
  ["neckChest", "Throat to collarbone", 14, 9],
  ["collarChest", "Collarbone to chest", 12, 9],
  ["napeTop", "Skull to nape", 10, 10],
  ["napeMid", "Middle nape", 12, 10],
  ["napeBase", "Nape to shoulders", 14, 9],
  ["neckBack", "Shoulders to upper back", 14, 9],
  ["napeSlope", "Nape slope", 15, 9, 0],
  ["trapezius", "Trapezius height", 22, 23, -6],
  ["shoulderBlade", "Shoulder blade depth", 12, 21],
] as const;

// Smooth, overlapping cubic basis functions in template space. Moving
// one section has a continuous slope through both adjacent sections.
// Keep the deformation on the skin, clear of the jaw, arms and spine.
function band(y: number, center: number, radius: number) {
  const t = Math.abs(y - center) / radius;
  return t >= 2 ? 0 : t < 1 ? 1 - 1.5 * t * t + 0.75 * t * t * t : 0.25 * (2 - t) ** 3;
}
export type BodyNeckControls = Partial<Record<(typeof neckSections)[number][0], number>>;
export function shapeNeck(anchor: Float32Array, p: Float32Array, config: BodyNeckControls) {
  const values = Object.fromEntries(
    neckSections.map(([key, , limit, , min = -limit]) => {
      const value = (config[key] as number) ?? 0;
      if (!Number.isFinite(value) || value < min || value > limit)
        throw new RangeError(`Invalid neck control ${key}`);
      return [key, value];
    }),
  ) as Record<(typeof neckSections)[number][0], number>;
  const {
    throatTop: throat,
    throatBase: lower,
    neckChest: collar,
    collarChest: chest,
    napeTop: upper,
    napeMid: nape,
    napeBase: base,
    neckBack: back,
    napeSlope: slope,
    trapezius: trap,
    shoulderBlade: blade,
  } = values;
  if (!Object.values(values).some(Boolean)) return;
  for (let i = 0; i < p.length; i += 3) {
    const x = Math.abs(anchor[i] as number);
    const y = anchor[i + 1] as number;
    const z = anchor[i + 2] as number;
    if (y < 1.18 || y > 1.57 || x > 0.18) continue;
    // Open the compressed rings above the shoulder blades. The upper
    // nape rises and the upper back descends, leaving the skull fixed.
    const rear = smooth(0.005, -0.065, z) * smooth(0.152, 0.048, x);
    const stretch =
      smooth(1.26, 1.403, y) * smooth(1.549, 1.485, y) * (1.5 * smooth(1.405, 1.49, y) - 1);
    const crest =
      smooth(0.172, 0.056, x) *
      smooth(1.363, 1.461, y) *
      smooth(1.534, 1.465, y) *
      smooth(-0.078, -0.028, z) *
      smooth(0.052, 0.002, z);
    (p[i + 1] as number) += 0.001 * (slope * rear * stretch + trap * crest);
    (p[i + 2] as number) += 0.001 * slope * rear * band(y, 1.419, 0.046) * 0.43;
    if (z > 0) {
      const w =
        smooth(0.002, 0.045, z) *
        smooth(0.132, 0.052, x) *
        smooth(1.495, 1.467, y) *
        smooth(0.11, 0.07, z);
      const d =
        throat * band(y, 1.472, 0.032) +
        lower * band(y, 1.445, 0.027) +
        collar * band(y, 1.42, 0.026) +
        chest * band(y, 1.389, 0.037);
      (p[i + 2] as number) += 0.001 * w * d;
    } else {
      const w = smooth(-0.005, -0.05, z) * smooth(0.172, 0.068, x) * smooth(1.565, 1.52, y);
      // Carry depth farther down the back as the slope opens, so the
      // lower edge of the offset does not leave a second ridge.
      const d =
        upper * band(y, 1.515, 0.035) +
        nape * band(y, 1.481, 0.034) +
        base * band(y, 1.445, 0.039) +
        back * band(y, 1.395, y < 1.395 ? 0.05 + 0.0038 * slope : 0.05);
      // Each shoulder blade has its own projection away from the spine.
      const wing =
        smooth(0.016, 0.091, x) *
        smooth(0.18, 0.112, x) *
        smooth(-0.018, -0.069, z) *
        smooth(1.272, 1.38, y) *
        smooth(1.49, 1.436, y);
      (p[i + 2] as number) -= 0.001 * (w * d + blade * wing);
    }
  }
}
