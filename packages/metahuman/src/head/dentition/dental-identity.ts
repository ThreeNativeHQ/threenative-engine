import { Matrix4 } from "three";
import type { IDentalSettings } from "./types.js";

/**
 * Six procedural smile starting points with stable crown topology.
 * @requires npm i @threenative/metahuman
 * @situation initialize crown identity before applying bite and wear adjustments
 * @example const dentition = buildDentition({ ...dentalPresets.Uneven, wear: 0.25 });
 */
export const dentalPresets = {
  Natural: {},
  "Front pair": { frontPair: 0.72, roundness: 0.48, variation: 0.75 },
  Spaced: { spacing: 0.95, variation: 0.75 },
  Pointed: { canine: 0.78, variation: 0.5 },
  Uneven: { irregularity: 0.68, seed: 7, variation: 0.375 },
  Rounded: { roundness: 0.84, variation: 0.75 },
} as const satisfies Record<string, IDentalSettings>;

export function checkDentalMatrix(matrix: Matrix4) {
  const m = matrix.elements;
  if (
    !m.every(Number.isFinite) ||
    m[3] !== 0 ||
    m[7] !== 0 ||
    m[11] !== 0 ||
    m[15] !== 1 ||
    matrix.determinant() <= 1e-9
  )
    throw new Error("Invalid dental jaw transform");
}

export function validateDentalSettings(settings: IDentalSettings) {
  if (settings.closedFrame !== undefined) {
    if (settings.closedFrame.length !== 16) throw new Error("Invalid dental closed frame");
    checkDentalMatrix(new Matrix4().fromArray(settings.closedFrame));
  }
  for (const field of [
    "length",
    "spacing",
    "upperShift",
    "lowerShift",
    "overbite",
    "overjet",
    "narrow",
    "frontPair",
    "roundness",
  ] as const) {
    const value = settings[field] ?? 0;
    if (!Number.isFinite(value) || Math.abs(value) > 1)
      throw new Error(`Invalid dental setting ${field}`);
  }
  for (const field of [
    "wear",
    "canine",
    "recession",
    "irregularity",
    "variation",
    "whiteness",
    "gumTone",
  ] as const) {
    const value = settings[field] ?? 0;
    if (!Number.isFinite(value) || value < 0 || value > 1)
      throw new Error(`Invalid dental setting ${field}`);
  }
  for (const [field, min, max] of [
    ["variant", 1, 8],
    ["seed", 0, 999],
  ] as const) {
    const value = settings[field] ?? min;
    if (!Number.isInteger(value) || value < min || value > max)
      throw new Error(`Invalid dental setting ${field}`);
  }
}
