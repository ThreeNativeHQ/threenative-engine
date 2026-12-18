import type { IMomentumArchive } from "../src/body/momentum/archive.js";
import { createMomentumBody } from "../src/body/momentum/index.js";

interface IReferenceCase {
  readonly name: string;
  readonly identity: readonly number[];
  readonly parameters: readonly number[];
  readonly expression: readonly number[] | null;
  readonly correctives: boolean;
  readonly positions: readonly number[];
  readonly joints: readonly number[];
  readonly rotations: readonly number[];
  readonly scales: readonly number[];
}

function error(actual: ArrayLike<number>, expected: ArrayLike<number>, stride = 1) {
  if (actual.length !== expected.length) throw new Error("MHR comparison width differs");
  let max = 0;
  let squares = 0;
  for (let i = 0; i < actual.length; i += stride) {
    let sum = 0;
    for (let axis = 0; axis < stride; axis += 1)
      sum += (Number(actual[i + axis]) - Number(expected[i + axis])) ** 2;
    const delta = Math.sqrt(sum);
    if (!Number.isFinite(delta)) throw new Error("MHR comparison saw a non-finite result");
    max = Math.max(max, delta);
    squares += sum;
  }
  return { max, rms: Math.sqrt(squares / (actual.length / stride)) };
}

export function verifyNativeMomentum(
  archive: IMomentumArchive,
  cases: readonly IReferenceCase[],
): string {
  const global = globalThis as typeof globalThis & { __THREENATIVE_NATIVE__?: object };
  const resident = global.__THREENATIVE_NATIVE__;
  if (!resident || cases.length !== 4)
    throw new Error("MHR proof requires a native host and four cases");
  const native = createMomentumBody(archive);
  global.__THREENATIVE_NATIVE__ = undefined;
  let web: ReturnType<typeof createMomentumBody>;
  try {
    web = createMomentumBody(archive);
  } finally {
    global.__THREENATIVE_NATIVE__ = resident;
  }
  let vertexMax = 0;
  let vertexRms = 0;
  let jointMax = 0;
  for (const c of cases) {
    const args = [c.identity, c.parameters, c.expression ?? undefined, c.correctives] as const;
    const actual = native.evaluateRaw(...args);
    const browser = web.evaluateRaw(...args);
    // Reference and runtime output are both in metres. Compare all expanded vertices.
    for (const expected of [c, browser]) {
      const vertices = error(actual.positions, expected.positions, 3);
      vertexMax = Math.max(vertexMax, vertices.max * 1000);
      vertexRms = Math.max(vertexRms, vertices.rms * 1000);
      jointMax = Math.max(jointMax, error(actual.joints, expected.joints, 3).max * 1000);
      if (
        error(actual.rotations, expected.rotations).max > 2e-6 ||
        error(actual.scales, expected.scales).max > 2e-6
      )
        throw new Error(`MHR quaternion or scale parity failed for ${c.name}`);
    }
  }
  for (const pose of native.poses) {
    const sculpt = { height: 182, muscle: 35, frame: -20, headSize: 40 };
    const a = native.evaluate(sculpt, pose);
    const b = web.evaluate(sculpt, pose);
    const vertices = error(a.positions, b.positions, 3);
    vertexMax = Math.max(vertexMax, vertices.max * 1000);
    vertexRms = Math.max(vertexRms, vertices.rms * 1000);
    jointMax = Math.max(jointMax, error(a.joints, b.joints, 3).max * 1000);
    if (
      error(a.rotations, b.rotations).max > 2e-6 ||
      error(a.scales, b.scales).max > 2e-6 ||
      error(a.poseEuler, b.poseEuler).max > 2e-6
    )
      throw new Error(`MHR posed joint parity failed for ${pose}`);
  }
  if (vertexMax > 0.01 || vertexRms > 0.002 || jointMax > 0.001)
    throw new Error(
      `MHR parity failed: max ${vertexMax} mm, RMS ${vertexRms} mm, joints ${jointMax} mm`,
    );

  const malformed = [
    { ...archive, parents: archive.parents.map(() => 255) },
    { ...archive, shapesRanges: archive.shapesRanges.map(() => 1_000_000) },
    { ...archive, nnCol: archive.nnCol.map(() => 65535) },
    { ...archive, jointIds: archive.jointIds.map(() => 255) },
  ];
  for (const input of malformed) {
    try {
      createMomentumBody(input).evaluateRaw();
    } catch (err) {
      if (String(err).includes("TN_NATIVE_MHR_ARGUMENT")) continue;
      throw err;
    }
    throw new Error("Native solver accepted malformed MHR tables");
  }
  return `MHR parity passed (4 reference cases, 7 poses, 4 rejection cases; vertex max ${vertexMax} mm, RMS ${vertexRms} mm, joint max ${jointMax} mm)`;
}
