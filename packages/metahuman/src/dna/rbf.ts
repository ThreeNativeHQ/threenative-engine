/**
 * DNA 2.5 RBF layers: the 72 bundled solver layout, rigid posed-target re-basing and the sparse
 * behavior regression table.
 */
import { Reader, equalBytes, requireDNA } from "./format.js";
import { visitGroups } from "./rig.js";

export const RBF_SOLVER_COUNT = 72;
const RBF_TARGET_FLOATS = 1144;

export interface IRbfSolverLayout {
  readonly driver: number;
  readonly poses: Uint16Array;
  readonly quaternions: Float32Array;
  readonly quaternionOffset: number;
  readonly sampleCount: number;
}

function skipSection(r: Reader): void {
  r.take(r.u32() * 2);
}

/** Parse and validate the 72-solver `rbfb` layout (big-endian DNA units). */
export function parseRbfSolvers(payload: Uint8Array): IRbfSolverLayout[] {
  const r = new Reader(payload);
  skipSection(r);
  const lists = r.u32();
  requireDNA(lists <= 1024, "Invalid RBF layer header.");
  for (let i = 0; i < lists; i += 1) skipSection(r);
  r.expect(RBF_SOLVER_COUNT, "RBF solver");
  const solvers: IRbfSolverLayout[] = [];
  let floats = 0;
  for (let i = 0; i < RBF_SOLVER_COUNT; i += 1) {
    const size = r.u32();
    const end = r.p + size;
    r.take(r.u32());
    r.expect(4, "driver channel");
    const driver = r.u16();
    r.take(6);
    const samples = r.u32();
    requireDNA(samples > 0 && samples <= 1144, "Unexpected RBF solver size.");
    const poses = new Uint16Array(samples);
    for (let pose = 0; pose < samples; pose += 1) poses[pose] = r.u16();
    r.expect(samples * 4, "quaternion component");
    const quaternionOffset = r.p;
    const quaternions = new Float32Array(samples * 4);
    for (let k = 0; k < quaternions.length; k += 1) quaternions[k] = r.float(2);
    r.take(20);
    requireDNA(r.p === end, "Unexpected RBF solver size.");
    floats += 4 * samples;
    solvers.push({ driver, poses, quaternions, quaternionOffset, sampleCount: samples });
  }
  r.expect(215, "pose");
  requireDNA(floats === RBF_TARGET_FLOATS, "Unexpected RBF target count.");
  return solvers;
}

function quaternionAt(view: DataView, offset: number): [number, number, number, number] {
  return [
    view.getFloat32(offset),
    view.getFloat32(offset + 4),
    view.getFloat32(offset + 8),
    view.getFloat32(offset + 12),
  ];
}

function multiply(
  [x, y, z, w]: readonly [number, number, number, number],
  [a, b, c, d]: readonly [number, number, number, number],
): [number, number, number, number] {
  return [
    w * a + x * d + y * c - z * b,
    w * b - x * c + y * d + z * a,
    w * c + x * b - y * a + z * d,
    w * d - x * a - y * b - z * c,
  ];
}

function close(a: readonly number[], b: readonly number[]): boolean {
  return a.every((value, index) => Math.abs(value - (b[index] ?? Number.NaN)) < 2e-6);
}

/**
 * Accept a single rigid change of basis per driver across the 72 neutral RBF targets, including
 * repeated drivers.
 */
export function compatiblePosedRBF(candidate: Uint8Array, template: Uint8Array): boolean {
  if (candidate.length !== template.length) return false;
  const layouts = parseRbfSolvers(template);
  const data = new DataView(candidate.buffer, candidate.byteOffset, candidate.byteLength);
  const base = new DataView(template.buffer, template.byteOffset, template.byteLength);
  const drivers = new Map<number, [number, number, number, number]>();
  let last = 0;
  for (const layout of layouts) {
    const offset = layout.quaternionOffset;
    if (!equalBytes(candidate.subarray(last, offset), template.subarray(last, offset)))
      return false;
    const change = quaternionAt(data, offset);
    if (
      !close(quaternionAt(base, offset), [0, 0, 0, 1]) ||
      !(Math.abs(Math.hypot(...change) - 1) < 2e-6)
    ) {
      return false;
    }
    const existing = drivers.get(layout.driver);
    if (existing !== undefined && !close(change, existing)) return false;
    drivers.set(layout.driver, change);
    last = offset + 16 * layout.sampleCount;
    for (let i = offset + 16; i < last; i += 16) {
      if (!close(quaternionAt(data, i), multiply(change, quaternionAt(base, i)))) return false;
    }
  }
  return equalBytes(candidate.subarray(last), template.subarray(last));
}

/** Write posed target quaternions into an existing `rbfb` payload after rigid-basis validation. */
export function writePosedTargets(bytes: Uint8Array, targets: Float32Array): void {
  const template = bytes.slice();
  const candidate = template.slice();
  const layouts = parseRbfSolvers(template);
  const destination = new DataView(candidate.buffer, candidate.byteOffset, candidate.byteLength);
  let index = 0;
  for (const layout of layouts) {
    for (let i = 0; i < layout.sampleCount * 4; i += 1) {
      requireDNA(index < targets.length, "Invalid transformed RBF samples.");
      destination.setFloat32(layout.quaternionOffset + 4 * i, targets[index] as number);
      index += 1;
    }
  }
  requireDNA(
    index === targets.length && compatiblePosedRBF(candidate, template),
    "Invalid transformed RBF samples.",
  );
  bytes.set(candidate);
}

export interface IPosedRbfDriver {
  readonly driver: number;
  readonly poses: Uint16Array;
  readonly quaternions: Float32Array;
}

export interface IPosedBehavior {
  readonly drivers: IPosedRbfDriver[];
  readonly rows: Uint16Array;
  readonly columns: Uint16Array;
  readonly values: Float64Array;
}

export interface IPosedBehaviorLayers {
  readonly bhvr: Uint8Array;
  readonly rbfb: Uint8Array;
}

/**
 * Read a validated rigid re-basing of the 72 RBF solvers plus the sparse body behavior rows in
 * DNA-unit-scaled metres and radians.
 */
export function readPosedBehavior(
  layers: IPosedBehaviorLayers,
  table: { readonly rbfb: Uint8Array },
): IPosedBehavior {
  const candidate = parseRbfSolvers(layers.rbfb);
  const reference = parseRbfSolvers(table.rbfb);
  requireDNA(candidate.length === reference.length, "Unsupported RBF solver count.");
  const drivers: IPosedRbfDriver[] = candidate.map((solver, index) => {
    const expected = reference[index] as IRbfSolverLayout;
    requireDNA(
      solver.driver === expected.driver && solver.poses.length === expected.poses.length,
      "Unsupported RBF driver order.",
    );
    for (let pose = 0; pose < solver.poses.length; pose += 1) {
      requireDNA(solver.poses[pose] === expected.poses[pose], "Unsupported RBF pose order.");
    }
    return { driver: solver.driver, poses: solver.poses, quaternions: solver.quaternions };
  });
  const rows: number[] = [];
  const columns: number[] = [];
  const values: number[] = [];
  visitGroups(layers.bhvr, (row, col, _offset, value) => {
    rows.push(row);
    columns.push(col);
    values.push(value * (row % 9 < 3 ? 0.01 : row % 9 < 6 ? Math.PI / 180 : 1));
  });
  return {
    drivers,
    rows: Uint16Array.from(rows),
    columns: Uint16Array.from(columns),
    values: Float64Array.from(values),
  };
}
