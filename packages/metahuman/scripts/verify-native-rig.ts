import { Bone, Euler, Object3D, Quaternion, Vector3 } from "three";
import type { INativeRigHost } from "../src/native/rig.js";
import { type ICorrectiveDriver, createDnaCorrectives } from "../src/rig/posing/correctives.js";
import {
  type IBodyEffector,
  type IHingeConstraint,
  createFBIK,
} from "../src/rig/posing/retarget-pbik.js";

const scope = globalThis as typeof globalThis & {
  __THREENATIVE_NATIVE__?: { metahuman?: { rig?: INativeRigHost } };
};

function withoutNative<T>(create: () => T): T {
  const runtime = scope.__THREENATIVE_NATIVE__;
  scope.__THREENATIVE_NATIVE__ = undefined;
  try {
    return create();
  } finally {
    scope.__THREENATIVE_NATIVE__ = runtime;
  }
}

const metres = 0.00005;
const radians = (0.05 * Math.PI) / 180;
const maxErrors = (position: number, angle: number) =>
  `${(position * 1000).toExponential(3)} mm / ${((angle * 180) / Math.PI).toExponential(3)} deg`;
const xAxis = new Vector3(1, 0, 0);
const zAxis = new Vector3(0, 0, 1);
const turn = (axis: Vector3, angle: number) => new Quaternion().setFromAxisAngle(axis, angle);

function check(error: number, limit: number, label: string): void {
  if (!(error <= limit)) throw new Error(`${label} error ${error} exceeds ${limit}`);
}

function rejects(action: () => unknown, token: string): void {
  try {
    action();
  } catch (error) {
    if (String(error).includes(token)) return;
    throw error;
  }
  throw new Error(`Expected ${token}`);
}

function verifyCorrectives() {
  const drivers: ICorrectiveDriver[] = [
    {
      joint: 0,
      radius: 1,
      kernel: "swing",
      controls: [0, 1, 214],
      targets: [new Quaternion(), turn(zAxis, 0.1), turn(zAxis, 0.5)],
      normalize: true,
      cutoff: 0.04,
    },
    {
      joint: 1,
      radius: 0.9,
      kernel: "z-twist",
      controls: [0, 1, 2],
      targets: [new Quaternion(), turn(zAxis, 0.45), turn(zAxis, -0.65)],
    },
  ];
  const behavior = {
    drivers: drivers.map(({ joint, controls, targets }) => ({
      driver: joint,
      poses: Uint16Array.from(controls),
      quaternions: Float32Array.from(targets.flatMap((q) => q.toArray())),
    })),
    // Interleave the rotation rows of two controls and repeat a component.
    rows: Uint16Array.of(0, 1, 9, 3, 4, 5, 3, 3, 7, 15, 12),
    columns: Uint16Array.of(1, 214, 2, 214, 1, 214, 1, 214, 1, 2, 2),
    values: Float64Array.of(0.03, -0.02, 0.04, 0.6, -0.3, 0.4, 0.5, 0.2, 0.1, 0.2, -0.5),
  };
  const evaluate = withoutNative(() => createDnaCorrectives(behavior, drivers));
  const native = createDnaCorrectives(behavior, drivers);
  const probes = [
    [new Quaternion(), new Quaternion()],
    [turn(zAxis, 0.1), new Quaternion()],
    [turn(zAxis, 0.5), turn(zAxis, -0.65)],
    [turn(zAxis, 0.36).multiply(turn(xAxis, 0.23)), turn(zAxis, 0.31)],
    [turn(zAxis, 0.58), turn(zAxis, -0.19)],
    [turn(xAxis, 0.21), turn(zAxis, 3.8)],
  ];
  let maxPosition = 0;
  let maxAngle = 0;
  for (const pose of probes) {
    const reference = evaluate(pose, pose.length);
    const actual = native(pose, pose.length);
    if (actual.length !== reference.length)
      throw new Error("Invalid native corrective result length");
    for (let i = 0; i < actual.length; i += 9) {
      const position = new Vector3()
        .fromArray(actual, i)
        .distanceTo(new Vector3().fromArray(reference, i));
      const rotation = (frame: Float64Array) =>
        new Quaternion().setFromEuler(new Euler(frame[i + 3], frame[i + 4], frame[i + 5], "ZYX"));
      const angle = rotation(actual).angleTo(rotation(reference));
      check(position, metres, "corrective translation");
      check(angle, radians, "corrective rotation");
      maxPosition = Math.max(maxPosition, position);
      maxAngle = Math.max(maxAngle, angle);
      check(
        new Vector3()
          .fromArray(actual, i + 6)
          .distanceTo(new Vector3().fromArray(reference, i + 6)),
        1e-6,
        "corrective scale",
      );
    }
  }
  const extraJoint = native([turn(zAxis, 0.1), new Quaternion()], 3);
  if (extraJoint.length !== 27) throw new Error("Native RBF used the driver pose size for output");
  check(Math.abs((extraJoint[0] ?? Number.NaN) - 0.03), 1e-6, "asymmetric swing target");
  rejects(() => native([new Quaternion(0, 0, 0, 0)], 1), "TN_NATIVE_RIG_ARGUMENT");
  const invalid = createDnaCorrectives(
    {
      ...behavior,
      rows: Uint16Array.of(18),
      columns: Uint16Array.of(1),
      values: Float64Array.of(0.1),
    },
    drivers,
  );
  rejects(() => invalid([new Quaternion(), new Quaternion()], 2), "TN_NATIVE_RIG_ARGUMENT");
  return `${probes.length} RBF poses, max ${maxErrors(maxPosition, maxAngle)}`;
}

function verifyPbik(rig: INativeRigHost) {
  const parents = Int16Array.of(-1, 0, 1, 2, 3, 1, 5, 6, 0, 8, 9, 4);
  const bones: Bone[] = [];
  const bone = (name: string, x: number, y: number, z: number) => {
    const joint = new Bone();
    joint.name = name;
    joint.position.set(x, y, z);
    const parent = parents[bones.length];
    if (parent === undefined) throw new Error("Missing synthetic PBIK parent");
    bones[parent]?.add(joint);
    bones.push(joint);
    return joint;
  };
  const pelvis = bone("pelvis", 0, 1.0, 0);
  const parent = new Object3D();
  parent.position.set(0.02, 0.01, -0.01);
  parent.quaternion.copy(turn(zAxis, 0.06));
  parent.add(pelvis);
  bone("clavicle_center", 0, 0.45, 0);
  bone("upper_left", -0.19, 0, 0);
  const elbow = bone("elbow_left", -0.29, 0, 0);
  const hand = bone("hand_left", -0.24, 0, 0);
  bone("upper_right", 0.19, 0, 0);
  bone("elbow_right", 0.29, 0, 0);
  const otherHand = bone("hand_right", 0.24, 0, 0);
  bone("upper_leg", 0.13, 0, 0);
  const knee = bone("knee", 0, -0.45, 0);
  const foot = bone("foot", 0, -0.44, 0);
  const fingertip = bone("finger_left", -0.11, 0.03, 0);
  pelvis.quaternion.fromArray(Float32Array.from(turn(xAxis, 0.08).toArray()));
  elbow.quaternion.fromArray(Float32Array.from(turn(xAxis, 0.12).toArray()));
  knee.quaternion.copy(turn(zAxis, 0.05));
  const binds = bones.map((joint) => ({ joint, rotation: joint.quaternion.clone() }));
  const constraints: IHingeConstraint[] = [
    { bone: elbow, axis: new Vector3(0, 0, 2), min: -1.3, max: 0 },
    { bone: knee, axis: xAxis, min: 0, max: 1.6 },
  ];
  const solve = withoutNative(() => createFBIK(pelvis, constraints));
  const native = createFBIK(pelvis, constraints);
  const hinges = Float64Array.from(
    constraints.flatMap(({ bone, axis, min, max }) => [
      ...axis.toArray(),
      min,
      max,
      ...bone.quaternion.toArray(),
    ]),
  );
  const hingeIds = Uint16Array.from(constraints.map(({ bone }) => bones.indexOf(bone)));
  const wristGoal = new Quaternion().fromArray(Float32Array.from(turn(zAxis, -0.3).toArray()));
  const cases: IBodyEffector[][] = [
    [{ end: hand, position: hand.getWorldPosition(new Vector3()) }],
    [{ end: hand, position: new Vector3(-0.55, 1.7, 0.03), rotation: wristGoal }],
    [
      { end: hand, position: new Vector3(-0.55, 1.7, 0.03), rotation: wristGoal },
      { end: otherHand, position: new Vector3(0.58, 1.53, 0.16) },
      { end: foot, position: new Vector3(0.16, 0.21, 0.1), rotation: new Quaternion() },
    ],
    [{ end: otherHand, position: new Vector3(1.4, 1.52, 0.11) }],
    [
      { end: otherHand, position: new Vector3(0.51, 1.48, 0.09) },
      { end: hand, position: new Vector3(-0.58, 1.48, 0.1) },
      { end: elbow, position: new Vector3(-0.44, 1.6, 0.06) },
    ],
    [{ end: fingertip, position: new Vector3(-0.63, 1.65, 0.09) }],
  ];
  const tolerance = 0.00002;
  let maxPosition = 0;
  let maxAngle = 0;
  for (const [caseIndex, effectors] of cases.entries()) {
    for (const { joint, rotation } of binds) joint.quaternion.copy(rotation);
    if (caseIndex === 4) elbow.quaternion.multiply(turn(zAxis, -0.1));
    const local = Float64Array.from(
      bones.flatMap((joint) => [
        ...joint.position.toArray(),
        ...joint.quaternion.toArray(),
        Number(/clavicle/iu.test(joint.name)),
      ]),
    );
    const tips = Uint16Array.from(effectors.map(({ end }) => bones.indexOf(end)));
    const goals = Float64Array.from(
      effectors.flatMap(({ position, rotation }) => [
        ...position.toArray(),
        Number(rotation !== undefined),
        ...(rotation ?? new Quaternion()).toArray(),
      ]),
    );
    const pose = bones.map((joint) => ({ joint, rotation: joint.quaternion.clone() }));
    const actual = native(effectors, tolerance);
    const nativeTransforms = bones.map((joint) => {
      check(Math.abs(joint.quaternion.lengthSq() - 1), 1e-6, "PBIK local quaternion norm");
      return {
        joint,
        worldPosition: joint.getWorldPosition(new Vector3()),
        worldRotation: joint.getWorldQuaternion(new Quaternion()),
      };
    });
    for (const { joint, rotation } of pose) joint.quaternion.copy(rotation);
    const reference = solve(effectors, tolerance);
    if (actual.iterations !== reference.iterations || actual.converged !== reference.converged)
      throw new Error(`PBIK iteration mismatch for case ${caseIndex}`);
    check(Math.abs(actual.maxError - reference.maxError), metres, "PBIK residual");
    for (const { joint, worldPosition, worldRotation } of nativeTransforms) {
      const position = joint.getWorldPosition(new Vector3()).distanceTo(worldPosition);
      const angle = joint.getWorldQuaternion(new Quaternion()).angleTo(worldRotation);
      check(position, metres, "PBIK world translation");
      check(angle, radians, "PBIK world rotation");
      maxPosition = Math.max(maxPosition, position);
      maxAngle = Math.max(maxAngle, angle);
    }
    if (caseIndex === 0) {
      rejects(
        () => rig.pbik(parents, local, hingeIds, hinges, tips, goals, 8, tolerance),
        "TN_NATIVE_RIG_ARGUMENT",
      );
      const invalid = parents.slice();
      invalid[3] = 3;
      rejects(
        () => rig.pbik(invalid, local, hingeIds, hinges, tips, goals, 0, tolerance),
        "TN_NATIVE_RIG_ARGUMENT",
      );
    }
  }
  return `${cases.length} PBIK poses, max ${maxErrors(maxPosition, maxAngle)}`;
}

export function verifyNativeRig(): string {
  const metahuman = scope.__THREENATIVE_NATIVE__?.metahuman;
  const rig = metahuman?.rig;
  if (metahuman === undefined || rig === undefined) throw new Error("TN_NATIVE_RIG_MISSING");
  let correctives = 0;
  let pbik = 0;
  metahuman.rig = {
    requiresZeroOffset: rig.requiresZeroOffset,
    correctives(...args) {
      correctives++;
      return rig.correctives(...args);
    },
    pbik(...args) {
      pbik++;
      return rig.pbik(...args);
    },
  };
  try {
    const result = `RBF/PBIK parity passed (${verifyCorrectives()}; ${verifyPbik(rig)})`;
    if (correctives !== 9 || pbik !== 6)
      throw new Error(`Unexpected native dispatch counts: ${correctives} RBF and ${pbik} PBIK`);
    return result;
  } finally {
    metahuman.rig = rig;
  }
}
