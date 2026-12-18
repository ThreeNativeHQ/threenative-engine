/**
 * Mirrors matching shoulder displacement coefficients while keeping control activations independent.
 * @situation balance paired corrective responses while keeping unilateral arm poses
 * @requires npm i @threenative/metahuman
 * @example const balanced = balanceShoulders(coefficients, [[leftColumn, rightColumn, -1]]);
 */
export function balanceShoulders(
  values: ArrayLike<number>,
  pairs: readonly (readonly [left: number, right: number, sign: 1 | -1])[],
): Float64Array {
  const result = Float64Array.from(values);
  for (const [left, right, sign] of pairs) {
    const a = result[left];
    const b = result[right];
    if (!Number.isFinite(a) || !Number.isFinite(b) || (sign !== 1 && sign !== -1)) {
      throw new Error("Invalid shoulder corrective correspondence.");
    }
    const mean = ((a as number) + sign * (b as number)) * 0.5;
    result[left] = mean;
    result[right] = mean * sign;
  }
  return result;
}
