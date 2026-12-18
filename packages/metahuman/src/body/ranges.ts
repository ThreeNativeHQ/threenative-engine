import type { BodyMeasurementEvaluator } from "./solve.js";

export interface IBodyChannelSweep {
  readonly index: number;
  readonly min: number;
  readonly max: number;
}

export interface IBodyRangeOptions {
  /** Stature and reference stature in the same units. */
  readonly height: number;
  readonly referenceHeight: number;
  readonly unlock?: number;
  /** Indices of dimensionless measurements. */
  readonly semantic?: readonly number[];
}

export interface IBodyMeasurementRange {
  readonly min: number;
  readonly neutral: number;
  readonly max: number;
}

/**
 * Walk the supplied global channel intervals and scale the resulting tape envelope by stature.
 * @situation Calculate empirical character measurement bounds for a range of statures.
 * @requires npm i @threenative/metahuman
 * @override unlock: expand or contract the neutral-relative deviations with a factor from 1 to 5.
 * @example const ranges = bodyMeasurementRanges(evaluate, initial, sweeps, { height: 172, referenceHeight: 170, unlock: 2 });
 */
export function bodyMeasurementRanges(
  evaluate: BodyMeasurementEvaluator,
  initial: ArrayLike<number>,
  sweeps: readonly IBodyChannelSweep[],
  { height, referenceHeight, unlock = 1, semantic = [] }: IBodyRangeOptions,
): IBodyMeasurementRange[] {
  if (
    ![height, referenceHeight, unlock].every(Number.isFinite) ||
    height <= 0 ||
    referenceHeight <= 0 ||
    unlock < 1 ||
    unlock > 5
  ) {
    throw new RangeError("Expected positive body stature and a range unlock between 1 and 5");
  }
  const channels = Float64Array.from(initial);
  if (!channels.every(Number.isFinite)) throw new RangeError("Invalid neutral body channels");
  const neutral = Float64Array.from(evaluate(channels));
  if (
    !neutral.length ||
    !neutral.every(Number.isFinite) ||
    semantic.some((i) => !Number.isInteger(i) || i < 0 || i >= neutral.length)
  ) {
    throw new RangeError("Invalid neutral body measurements");
  }
  const min = neutral.slice();
  const max = neutral.slice();
  for (const sweep of sweeps) {
    const { index, min: lo, max: hi } = sweep;
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= channels.length ||
      !Number.isFinite(lo) ||
      !Number.isFinite(hi) ||
      lo > hi
    ) {
      throw new RangeError("Invalid body channel sweep");
    }
    for (let step = 0; step <= 8; step++) {
      channels[index] = lo + ((hi - lo) * step) / 8;
      const measured = evaluate(channels);
      if (measured.length !== neutral.length)
        throw new RangeError("Body measurement count changed during sweep");
      for (let i = 0; i < neutral.length; i++) {
        if (!Number.isFinite(measured[i] as number))
          throw new RangeError("Non-finite body measurement during sweep");
        min[i] = Math.min(min[i] as number, measured[i] as number);
        max[i] = Math.max(max[i] as number, measured[i] as number);
      }
    }
    channels[index] = initial[index] as number;
  }
  return Array.from(neutral, (value, i) => {
    const scale = semantic.includes(i) ? 1 : height / referenceHeight;
    const lower = (value + unlock * ((min[i] as number) - value)) * scale;
    const center = value * scale;
    const upper = (value + unlock * ((max[i] as number) - value)) * scale;
    if (![lower, center, upper].every(Number.isFinite))
      throw new RangeError("Non-finite body measurement range");
    return { min: lower, neutral: center, max: upper };
  });
}
