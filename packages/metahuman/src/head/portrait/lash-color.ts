import { sat } from "./surface.js";

const luma = [0.2126, 0.7152, 0.0722] as const;

/**
 * Evaluate linear RGB eyelash pigment from melanin absorption and a constant-luminance red chroma shift.
 * @requires npm i @threenative/metahuman
 * @situation tint lash geometry and coverage cards from the same physical controls
 * @example const rgb = lashTint(0.65, 0.2);
 */
export function lashTint(melanin: number, redness: number): [number, number, number] {
  if (!Number.isFinite(melanin) || !Number.isFinite(redness))
    throw new RangeError("Invalid lash pigment");
  const concentration = sat(melanin);
  const redFraction = sat(redness);
  const absorb = (nm: number): number => {
    const eumelanin = 8.09e10 * nm ** -3.33;
    const pheomelanin = 6.69e12 * nm ** -4.75;
    return (
      0.04 +
      0.66 *
        Math.exp(
          -concentration *
            0.095 *
            ((1 - redFraction * 0.45) * eumelanin + redFraction * 0.45 * pheomelanin),
        )
    );
  };
  const r = absorb(650);
  const g = absorb(550);
  const b = absorb(450);
  const shift = redFraction * Math.min(0.08 * g, 1 - r);
  return [r + shift, g - (shift * luma[0]) / luma[1], b];
}
