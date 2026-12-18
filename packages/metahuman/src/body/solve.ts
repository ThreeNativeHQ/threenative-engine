export type BodyMeasurementEvaluator = (channels: Float64Array) => ArrayLike<number>;

export interface IBodyMeasurementTarget {
  readonly index: number;
  readonly value: number;
}

export interface IBodyFitOptions {
  readonly tolerance?: number;
  readonly iterations?: number;
  readonly delta?: number;
  readonly damping?: number;
}

export interface IBodyFit {
  readonly channels: Float64Array;
  readonly measurements: Float64Array;
  readonly maxError: number;
  readonly converged: boolean;
}

function settings(options: IBodyFitOptions = {}) {
  const { tolerance = 0.00025, iterations = 12, delta = 0.0005, damping = 1e-8 } = options;
  if (
    ![tolerance, delta, damping].every((value) => Number.isFinite(value) && value > 0) ||
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 100
  ) {
    throw new RangeError("Invalid body fit options");
  }
  return { tolerance, iterations, delta, damping };
}

function evaluateAt(evaluate: BodyMeasurementEvaluator, channels: Float64Array) {
  const measurements = Float64Array.from(evaluate(channels));
  if (!measurements.length || !measurements.every(Number.isFinite))
    throw new RangeError("Non-finite or missing body measurements");
  return measurements;
}

function result(
  channels: Float64Array,
  measurements: Float64Array,
  targets: readonly IBodyMeasurementTarget[],
  tolerance: number,
): IBodyFit {
  let maxError = 0;
  for (const target of targets)
    maxError = Math.max(maxError, Math.abs(target.value - (measurements[target.index] as number)));
  return { channels, measurements, maxError, converged: maxError <= tolerance };
}

function validateTargets(targets: readonly IBodyMeasurementTarget[], count: number) {
  if (
    targets.length > 30 ||
    new Set(targets.map((t) => t.index)).size !== targets.length ||
    targets.some(
      (t) =>
        !Number.isInteger(t.index) || t.index < 0 || t.index >= count || !Number.isFinite(t.value),
    )
  ) {
    throw new RangeError("Expected at most 30 distinct, finite body measurement targets");
  }
}

function jacobian(
  evaluate: BodyMeasurementEvaluator,
  channels: Float64Array,
  measurements: Float64Array,
  targets: readonly IBodyMeasurementTarget[],
  delta: number,
) {
  const rows = targets.map(() => new Float64Array(channels.length));
  const trial = channels.slice();
  for (let column = 0; column < channels.length; column++) {
    const step = delta * Math.max(1, Math.abs(channels[column] as number));
    (trial[column] as number) += step;
    const values = evaluateAt(evaluate, trial);
    trial[column] = channels[column] as number;
    if (values.length !== measurements.length)
      throw new RangeError("Body measurement count changed during fit");
    targets.forEach(({ index }, row) => {
      (rows[row] as Float64Array<ArrayBuffer>)[column] =
        ((values[index] as number) - (measurements[index] as number)) / step;
    });
  }
  return rows;
}

function dot(a: Float64Array, b: Float64Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] as number) * (b[i] as number);
  return sum;
}

// Factor JJᵀ + λI in measurement space, then multiply its solution by Jᵀ.
function woodbury(rows: Float64Array[], residual: Float64Array, columns: number, damping: number) {
  const n = rows.length;
  const lower = new Float64Array(n * n);
  const weights = residual.slice();
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let entry =
        dot(rows[i] as Float64Array<ArrayBufferLike>, rows[j] as Float64Array<ArrayBufferLike>) +
        (i === j ? damping : 0);
      for (let k = 0; k < j; k++)
        entry -= (lower[i * n + k] as number) * (lower[j * n + k] as number);
      if (i === j && !(entry > 0 && Number.isFinite(entry)))
        throw new RangeError("Body measurement Gram matrix is not positive definite");
      lower[i * n + j] = i === j ? Math.sqrt(entry) : entry / (lower[j * n + j] as number);
    }
    for (let j = 0; j < i; j++)
      (weights[i] as number) -= (lower[i * n + j] as number) * (weights[j] as number);
    (weights[i] as number) /= lower[i * n + i] as number;
  }
  for (let i = n - 1; i >= 0; i--) {
    for (let j = i + 1; j < n; j++)
      (weights[i] as number) -= (lower[j * n + i] as number) * (weights[j] as number);
    (weights[i] as number) /= lower[i * n + i] as number;
  }
  const update = new Float64Array(columns);
  for (let i = 0; i < n; i++) {
    for (let column = 0; column < columns; column++)
      (update[column] as number) +=
        ((rows[i] as Float64Array<ArrayBufferLike>)[column] as number) * (weights[i] as number);
  }
  return update;
}

/**
 * Fit up to 30 pinned tape targets with a damped, measurement-space Woodbury solve.
 * @situation Match a game's character to physical measurement targets using an MHR or BYO body evaluator.
 * @requires npm i @threenative/metahuman
 * @override options.tolerance: change the default 0.25 mm target tolerance for physical tapes.
 * @constraint The evaluator must be deterministic and return measurements in consistent units. The result reports unreachable pins.
 * @example const fit = fitBodyMeasurements(evaluateChannels, initial, [{ index: 0, value: 1.72 }]);
 */
export function fitBodyMeasurements(
  evaluate: BodyMeasurementEvaluator,
  initial: ArrayLike<number>,
  targets: readonly IBodyMeasurementTarget[],
  options?: IBodyFitOptions,
): IBodyFit {
  const { tolerance, iterations, delta, damping } = settings(options);
  const channels = Float64Array.from(initial);
  if (!channels.length || !channels.every(Number.isFinite))
    throw new RangeError("Invalid initial body channels");
  const measurements = evaluateAt(evaluate, channels);
  validateTargets(targets, measurements.length);
  let best = result(channels, measurements, targets, tolerance);
  for (let i = 0; i < iterations && !best.converged; i++) {
    const rows = jacobian(evaluate, best.channels, best.measurements, targets, delta);
    const residual = Float64Array.from(
      targets,
      (t) => t.value - (best.measurements[t.index] as number),
    );
    const update = woodbury(rows, residual, channels.length, damping);
    const previous = best;
    for (let scale = 1; scale >= 1 / 32; scale /= 2) {
      const next = best.channels.map((v, j) => v + scale * (update[j] as number));
      const candidate = result(next, evaluateAt(evaluate, next), targets, tolerance);
      if (candidate.maxError < best.maxError) {
        best = candidate;
        break;
      }
    }
    if (previous === best) break;
  }
  return best;
}

/**
 * Fit fat in five passes, projecting changes away from the pinned tape gradients.
 * @situation Adjust a character fat target while preserving already fitted tape pins.
 * @requires npm i @threenative/metahuman
 * @override options.tolerance: set the maximum permitted change in a pinned tape.
 * @example const fit = adjustBodyFat(evaluate, initial, pins, { index: 27, value: 0.2 });
 */
export function adjustBodyFat(
  evaluate: BodyMeasurementEvaluator,
  initial: ArrayLike<number>,
  pins: readonly IBodyMeasurementTarget[],
  fat: IBodyMeasurementTarget,
  options?: IBodyFitOptions,
): IBodyFit {
  const { tolerance, delta, damping } = settings(options);
  const constraints = [...pins, fat];
  let pinned = fitBodyMeasurements(evaluate, initial, pins, options);
  validateTargets(constraints, pinned.measurements.length);
  let best = result(pinned.channels, pinned.measurements, constraints, tolerance);
  if (!pinned.converged) return best;
  for (let pass = 0; pass < 5 && !best.converged; pass++) {
    const rows = jacobian(evaluate, best.channels, best.measurements, constraints, delta);
    const gradient = rows.pop() as Float64Array;
    const parallel = woodbury(
      rows,
      Float64Array.from(rows, (row) => dot(row, gradient)),
      gradient.length,
      damping,
    );
    const tangent = gradient.map((value, i) => value - (parallel[i] as number));
    const slope = dot(gradient, tangent);
    if (!(slope > damping)) break;
    const change = (fat.value - (best.measurements[fat.index] as number)) / slope;
    const previous = best;
    for (let scale = 1; scale >= 1 / 16; scale /= 2) {
      const trial = best.channels.map(
        (value, i) => value + scale * change * (tangent[i] as number),
      );
      pinned = fitBodyMeasurements(evaluate, trial, pins, options);
      const candidate = result(pinned.channels, pinned.measurements, constraints, tolerance);
      if (pinned.converged && candidate.maxError < best.maxError) {
        best = candidate;
        break;
      }
    }
    if (previous === best) break;
  }
  return best;
}
