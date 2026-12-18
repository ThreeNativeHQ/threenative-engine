import { Euler, Quaternion } from "three";
import type { IPosedBehavior } from "../../dna/rbf.js";
import { nativeRigHost, rigNativeView } from "../../native/rig.js";

export interface ICorrectiveDriver {
  readonly joint: number;
  readonly radius: number;
  readonly kernel: "swing" | "z-twist";
  readonly controls: readonly number[];
  readonly targets: readonly Quaternion[];
  readonly cutoff?: number;
  readonly normalize?: boolean;
}

const CONTROL_COUNT = 215;
const f = Math.fround;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

function project(rotation: Quaternion, axis: ICorrectiveDriver["kernel"]): number[] {
  const { x, y, z, w } = rotation;
  if (axis === "z-twist") {
    const a = 2 * Math.atan2(z, w);
    return [f(a - 2 * Math.PI * Math.round(a / (2 * Math.PI)))];
  }
  const length = Math.hypot(x, w);
  if (length < 1e-12) return [f(y), f(z), 0];
  return [f((w * y - x * z) / length), f((w * z + x * y) / length), f(length)];
}

function factor(matrix: Float32Array[]): (values: Float32Array) => void {
  const size = matrix.length;
  const pivots = new Uint16Array(size);
  const scale = matrix.map((row) => 1 / Math.max(...row.map(Math.abs)));
  for (let i = 0; i < size; i++) {
    let pivot = i;
    for (let j = i + 1; j < size; j++) {
      if (
        Math.abs((matrix[j] as Float32Array)[i] as number) * (scale[j] as number) >=
        Math.abs((matrix[pivot] as Float32Array)[i] as number) * (scale[pivot] as number)
      )
        pivot = j;
    }
    pivots[i] = pivot;
    [matrix[i], matrix[pivot]] = [matrix[pivot] as Float32Array, matrix[i] as Float32Array];
    [scale[i], scale[pivot]] = [scale[pivot] as number, scale[i] as number];
    const row = matrix[i] as Float32Array;
    if (!Number.isFinite(row[i]) || Math.abs(row[i] as number) < 1e-12)
      throw new Error("Degenerate pose regression.");
    for (let j = i + 1; j < size; j++) {
      const target = matrix[j] as Float32Array;
      target[i] = f((target[i] as number) / (row[i] as number));
      for (let k = i + 1; k < size; k++)
        target[k] = f((target[k] as number) - (target[i] as number) * (row[k] as number));
    }
  }
  return (out) => {
    for (let i = 0; i < size; i++) {
      const j = pivots[i] as number;
      [out[i], out[j]] = [out[j] as number, out[i] as number];
    }
    for (let i = 0; i < size; i++) {
      for (let k = i + 1; k < size; k++)
        out[k] = f(
          (out[k] as number) - ((matrix[k] as Float32Array)[i] as number) * (out[i] as number),
        );
    }
    for (let i = size - 1; i >= 0; i--) {
      for (let k = i + 1; k < size; k++)
        out[i] = f(
          (out[i] as number) - ((matrix[i] as Float32Array)[k] as number) * (out[k] as number),
        );
      out[i] = f((out[i] as number) / ((matrix[i] as Float32Array)[i] as number));
    }
  };
}

/**
 * Fits Gaussian swing and piecewise-linear Z-twist drivers to 215 corrective control slots.
 * @situation evaluate body correctives from local pose quaternions
 * @requires npm i @threenative/metahuman
 * @example const evaluate = createCorrectives(drivers); const weights = evaluate(jointRotations);
 */
export function createCorrectives(drivers: readonly ICorrectiveDriver[]) {
  const solvers = drivers.map((driver) => {
    const { joint, radius, kernel, controls, targets, cutoff = 0, normalize = false } = driver;
    if (
      !Number.isInteger(joint) ||
      joint < 0 ||
      !(radius > 0 && Number.isFinite(radius)) ||
      controls.length !== targets.length ||
      controls.length === 0 ||
      controls[0] !== 0 ||
      !controls.every((id) => Number.isInteger(id) && id >= 0 && id < CONTROL_COUNT) ||
      !targets.every((q) => Math.abs(q.lengthSq() - 1) < 1e-4) ||
      !(cutoff >= 0 && cutoff <= 1)
    ) {
      throw new Error("Invalid corrective driver.");
    }
    const dots = targets.map((q) => project(q, kernel));
    const evaluate = (a: number[], b: number[]) => {
      if (kernel === "z-twist")
        return Math.max(0, f(1 - Math.abs((a[0] as number) - (b[0] as number)) / radius));
      const dot = f(
        (a[0] as number) * (b[0] as number) +
          (a[1] as number) * (b[1] as number) +
          (a[2] as number) * (b[2] as number),
      );
      const angle = Math.acos(Math.max(-1, Math.min(1, 2 * dot * dot - 1)));
      return f(Math.exp(-(angle * angle) / (radius * radius)));
    };
    const solve = factor(dots.map((a) => Float32Array.from(dots.map((b) => evaluate(a, b)))));
    return (rotations: readonly Quaternion[], output: Float32Array): void => {
      const rotation = rotations[joint];
      if (
        rotation === undefined ||
        Math.abs(rotation.lengthSq() - 1) >= 1e-4 ||
        !Number.isFinite(rotation.lengthSq())
      )
        throw new Error("Invalid corrective pose rotation.");
      const current = project(rotation, kernel);
      const weights = Float32Array.from(dots, (target) => evaluate(current, target));
      solve(weights);
      let total = 0;
      for (let i = 0; i < weights.length; i++) total += weights[i] = clamp(weights[i] as number);
      const scale = total > 0 && (normalize || total > 1) ? 1 / total : 1;
      for (let i = 1; i < controls.length; i++) {
        const weight = (weights[i] as number) * scale;
        const index = controls[i] as number;
        if (weight > cutoff) output[index] = Math.max(output[index] as number, weight);
      }
    };
  });
  return (rotations: readonly Quaternion[]): Float32Array => {
    const output = new Float32Array(CONTROL_COUNT);
    for (const solve of solvers) solve(rotations, output);
    return output;
  };
}

/**
 * Adapts decoded DNA behavior to its caller-supplied driver parameters and evaluates sparse joint deltas.
 * @situation apply DNA pose-corrective translation, rotation and scale rows to a posed body
 * @requires npm i @threenative/metahuman
 * @example const evaluate = createDnaCorrectives(behavior, profiles); const delta = evaluate(rotations, jointCount);
 */
export function createDnaCorrectives(
  behavior: IPosedBehavior,
  profiles: readonly Pick<ICorrectiveDriver, "radius" | "kernel" | "normalize" | "cutoff">[],
) {
  if (
    profiles.length !== behavior.drivers.length ||
    behavior.rows.length !== behavior.columns.length ||
    behavior.rows.length !== behavior.values.length
  ) {
    throw new Error("Invalid DNA corrective behavior.");
  }
  const drivers = behavior.drivers.map(({ driver, poses, quaternions }, i) => ({
    ...(profiles[i] as Pick<ICorrectiveDriver, "kernel" | "radius" | "normalize" | "cutoff">),
    joint: driver,
    controls: Array.from(poses),
    targets: Array.from(poses, (_, j) => new Quaternion().fromArray(quaternions, j * 4)),
  }));
  const host = nativeRigHost();
  if (host !== undefined) {
    const driverTable = Float64Array.from(
      drivers.flatMap(({ joint, radius, kernel, controls, cutoff, normalize }) => [
        joint,
        radius,
        Number(kernel === "z-twist"),
        controls.length,
        cutoff ?? 0,
        Number(normalize ?? false),
      ]),
    );
    const controls = Uint16Array.from(drivers.flatMap((driver) => driver.controls));
    const targets = Float64Array.from(
      drivers.flatMap((driver) => driver.targets.flatMap((q) => q.toArray())),
    );
    return (rotations: readonly Quaternion[], jointCount: number): Float64Array =>
      new Float64Array(
        host.correctives(
          Float64Array.from(rotations.flatMap((q) => q.toArray())),
          driverTable,
          controls,
          targets,
          rigNativeView(host, behavior.rows),
          rigNativeView(host, behavior.columns),
          rigNativeView(host, behavior.values),
          jointCount,
        ),
      );
  }
  const evaluate = createCorrectives(drivers);
  return (rotations: readonly Quaternion[], jointCount: number): Float64Array => {
    const weights = evaluate(rotations);
    const deltas = new Float64Array(9 * jointCount);
    const byRotation = new Map<number, Map<number, Euler>>();
    for (let i = 0; i < behavior.rows.length; i++) {
      const row = behavior.rows[i] as number;
      const control = behavior.columns[i] as number;
      if (
        row >= deltas.length ||
        control >= CONTROL_COUNT ||
        !Number.isFinite(behavior.values[i])
      ) {
        throw new Error("Invalid DNA corrective coefficient.");
      }
      const axis = row % 9;
      if (axis < 3 || axis >= 6) {
        (deltas[row] as number) += (weights[control] as number) * (behavior.values[i] as number);
        continue;
      }
      const joint = Math.floor(row / 9);
      let controls = byRotation.get(joint);
      if (controls === undefined) {
        controls = new Map();
        byRotation.set(joint, controls);
      }
      let euler = controls.get(control);
      if (euler === undefined) {
        euler = new Euler(0, 0, 0, "ZYX");
        controls.set(control, euler);
      }
      euler[axis === 3 ? "x" : axis === 4 ? "y" : "z"] = behavior.values[i] as number;
    }
    const temp = new Quaternion();
    for (const [joint, controls] of byRotation) {
      const rotation = new Quaternion();
      for (const [control, euler] of controls) {
        rotation.multiply(
          temp.setFromEuler(euler).slerp(new Quaternion(), 1 - (weights[control] as number)),
        );
      }
      const result = new Euler().setFromQuaternion(rotation, "ZYX");
      deltas.set([result.x, result.y, result.z], 9 * joint + 3);
    }
    return deltas;
  };
}
