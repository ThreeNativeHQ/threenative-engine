/**
 * Invert a monotone dimension over a bounded control using secant steps and bisection.
 * @requires npm i @threenative/metahuman
 * @situation Fit a finger or toe dimension to a measurement in millimetres.
 * @override tolerance: default 0.012 mm.
 * @example const fit = solveMeasurement({ id: "thumbLength", min: -20, max: 20 }, 40, readLength);
 */
export function solveMeasurement(
  control: { id: string; min: number; max: number },
  goal: number,
  read: (value: number) => number,
  tolerance = 0.012,
) {
  if (
    !Number.isFinite(goal) ||
    goal <= 0 ||
    !Number.isFinite(tolerance) ||
    tolerance <= 0 ||
    !Number.isFinite(control.min) ||
    !Number.isFinite(control.max) ||
    control.min > control.max
  )
    throw new RangeError("Invalid dimension or control range");
  const sample = (value: number) => {
    const mm = read(value);
    if (!Number.isFinite(mm)) throw new RangeError("No complete section at this setting");
    return { value, mm };
  };
  let a = sample(control.min);
  let b = sample(control.max);
  if (a.mm > b.mm) [a, b] = [b, a];
  const min = a.mm;
  const max = b.mm;
  let best = goal - min < max - goal ? a : b;
  for (
    let i = 0;
    i < 10 && Math.abs(best.mm - goal) > tolerance && a.mm < goal && goal < b.mm;
    i++
  ) {
    const fraction = (goal - a.mm) / (b.mm - a.mm);
    const next = sample(
      a.value +
        (b.value - a.value) * (i > 1 && (fraction < 0.05 || fraction > 0.95) ? 0.5 : fraction),
    );
    if (Math.abs(next.mm - goal) < Math.abs(best.mm - goal)) best = next;
    if (next.mm < goal) a = next;
    else b = next;
  }
  return { control: control.id, ...best, min, max, limited: Math.abs(best.mm - goal) > tolerance };
}
