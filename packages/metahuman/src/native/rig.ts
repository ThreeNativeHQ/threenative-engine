import { type Bone, type Object3D, Quaternion } from "three";
import type { IBodyEffector, IHingeConstraint } from "../rig/posing/retarget-pbik.js";

export interface INativeRigHost {
  readonly requiresZeroOffset: boolean;
  correctives(
    rotations: Float64Array,
    drivers: Float64Array,
    controls: Uint16Array,
    targets: Float64Array,
    rows: Uint16Array,
    columns: Uint16Array,
    values: Float64Array,
    jointCount: number,
  ): ArrayBuffer;
  pbik(
    parents: Int16Array,
    joints: Float64Array,
    hingeIds: Uint16Array,
    hinges: Float64Array,
    effectorIds: Uint16Array,
    goals: Float64Array,
    root: number,
    tolerance: number,
  ): ArrayBuffer;
}

export function nativeRigHost(): INativeRigHost | undefined {
  const scope = globalThis as typeof globalThis & {
    readonly __THREENATIVE_NATIVE__?: { readonly metahuman?: { readonly rig?: INativeRigHost } };
    readonly __workerPostMessage?: unknown;
  };
  const runtime = scope.__THREENATIVE_NATIVE__;
  if (runtime === undefined && typeof scope.__workerPostMessage !== "function") return undefined;
  const host = runtime?.metahuman?.rig;
  if (typeof host?.correctives !== "function" || typeof host.pbik !== "function")
    throw new Error("TN_NATIVE_RIG_MISSING: build the runtime with TN_ENABLE_METAHUMAN");
  return host;
}

export function rigNativeView<T extends Float64Array | Uint16Array>(
  host: INativeRigHost,
  view: T,
): T {
  return host.requiresZeroOffset && view.byteOffset !== 0 ? (view.slice() as T) : view;
}

export function solveNativePbik(
  host: INativeRigHost,
  root: Bone,
  constraints: ReadonlyMap<Bone, IHingeConstraint & { readonly bind: Quaternion }>,
  effectors: readonly IBodyEffector[],
  paths: readonly (readonly Bone[])[],
  tolerance: number,
) {
  const ancestors: Object3D[] = [];
  for (let parent = root.parent; parent !== null; parent = parent.parent) ancestors.push(parent);
  const joints = [...ancestors.reverse(), root];
  const rootIndex = ancestors.length;
  const ids = new Map(joints.map((joint, index) => [joint, index]));
  for (const [index, { end }] of effectors.entries()) {
    const path = paths[index] as readonly Bone[];
    for (const joint of [...path].reverse().concat(end)) {
      if (ids.has(joint)) continue;
      ids.set(joint, joints.length);
      joints.push(joint);
    }
  }
  if (joints.length > 32768)
    throw new Error("PBIK hierarchy exceeds the native joint index range.");

  const parents = Int16Array.from(joints, (joint) =>
    joint.parent === null ? -1 : (ids.get(joint.parent) ?? -1),
  );
  const pose = Float64Array.from(
    joints.flatMap((joint) => {
      if (joint.scale.x !== 1 || joint.scale.y !== 1 || joint.scale.z !== 1)
        throw new Error("PBIK requires a unit-scale hierarchy.");
      return [
        ...joint.position.toArray(),
        ...joint.quaternion.toArray(),
        Number(/clavicle/iu.test(joint.name)),
      ];
    }),
  );
  const hingeIds: number[] = [];
  const hinges: number[] = [];
  for (const [bone, { axis, min, max, bind }] of constraints) {
    const id = ids.get(bone);
    if (id === undefined || id < rootIndex) continue;
    hingeIds.push(id);
    hinges.push(...axis.toArray(), min, max, ...bind.toArray());
  }
  const tips = Uint16Array.from(effectors, ({ end }) => ids.get(end) as number);
  const goals = Float64Array.from(
    effectors.flatMap(({ position, rotation }) => [
      ...position.toArray(),
      Number(rotation !== undefined),
      ...(rotation?.toArray() ?? [0, 0, 0, 1]),
    ]),
  );
  const result = new Float64Array(
    host.pbik(
      parents,
      pose,
      Uint16Array.from(hingeIds),
      Float64Array.from(hinges),
      tips,
      goals,
      rootIndex,
      tolerance,
    ),
  );
  const [iterations, maxError] = result;
  if (
    result.length !== 2 + joints.length * 4 ||
    iterations === undefined ||
    maxError === undefined ||
    !Number.isInteger(iterations) ||
    iterations < 0 ||
    iterations > 20 ||
    !Number.isFinite(maxError) ||
    maxError < 0
  )
    throw new Error("Invalid native PBIK result.");
  const rotation = new Quaternion();
  for (let i = rootIndex; i < joints.length; i++) {
    const joint = joints[i] as Object3D;
    rotation.fromArray(result, 2 + i * 4);
    if (!joint.quaternion.equals(rotation)) joint.quaternion.copy(rotation);
  }
  root.updateWorldMatrix(true, true);
  return { iterations, maxError, converged: maxError <= tolerance };
}
