import { Matrix4, Vector3 } from "three";
import { HEAD, type IFaceArchive, JOINTS } from "./archive.js";
import type { IHeadSculptFrame } from "./index.js";
import { headIndex } from "./indexed.js";
import { type HeadFrameIds, weldFrame } from "./weld.js";

const ramp = (value: number) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};

type VertexPair = readonly [face: number, body: number];
export interface IHeadCouplingTopology {
  readonly jointNames: readonly string[];
  /** Left cheek, right cheek, brow and nose on the two registered meshes. */
  readonly landmarks: readonly [VertexPair, VertexPair, VertexPair, VertexPair];
  /** Authoritative body-side coordinates for the complete head boundary. */
  readonly seam: readonly VertexPair[];
  /** Extra correspondences in an overlapping collar, when the body mesh has one. */
  readonly collar?: readonly VertexPair[];
  /** Names in FACE joint order when the archive predates the names table. */
  readonly faceJointNames?: readonly string[];
}
export interface IHeadCouplingBody {
  readonly positions: Float32Array;
  readonly joints: Float32Array;
}

/**
 * Couple a FACE sculpt to a registered body with 27 common joints and a body-owned neck seam.
 * @requires npm i @threenative/metahuman
 * @situation seat a sculpted head and attached parts on a Momentum or DNA body in metres
 * @example const joined = createHeadCoupling(archive, registration).evaluate(bodyFrame, headFrame);
 */
export function createHeadCoupling(data: IFaceArchive, topology: IHeadCouplingTopology) {
  const names = topology.faceJointNames ?? data.jointNames;
  const bodyNames = new Map(topology.jointNames.map((name, i) => [name, i]));
  const jointCount = bodyNames.size;
  if (
    !names ||
    names.length !== JOINTS ||
    new Set(names).size !== JOINTS ||
    jointCount !== topology.jointNames.length ||
    !topology.seam.length
  )
    throw new Error("Invalid head coupling registration");
  const root = new Int32Array(JOINTS).fill(-1);
  const shared: [number, number][] = [];
  for (const [i, name] of names.entries()) {
    const target = bodyNames.get(name);
    if (target !== undefined) {
      shared.push([i, target]);
      root[i] = i;
    } else {
      const parent = headIndex(data.parents, i);
      if (!(parent >= 0 && parent < i)) throw new Error("Unmatched FACE joint ancestry");
      root[i] = headIndex(root, parent);
    }
  }
  if (shared.length !== 27) throw new Error("Head coupling requires 27 shared joints");
  const seam = new Map(topology.seam);
  const collar = new Map(topology.collar);
  const [a, b, c, d] = topology.landmarks;
  const faceIds: HeadFrameIds = [a[0], b[0], c[0], d[0]];
  const bodyIds: HeadFrameIds = [a[1], b[1], c[1], d[1]];
  const pairs = [...topology.landmarks, ...seam, ...collar];
  if (
    pairs.some(
      ([i, j]) =>
        !Number.isSafeInteger(i) || i < 0 || i >= HEAD || !Number.isSafeInteger(j) || j < 0,
    ) ||
    seam.size !== topology.seam.length ||
    collar.size !== (topology.collar?.length ?? 0)
  )
    throw new Error("Invalid head coupling vertex map");
  const bind = new Matrix4().fromArray([...data.fit, 0, 0, 0, 1]).transpose();
  const feather = new Float32Array(HEAD);
  for (let i = 0; i < HEAD; i++) {
    const X = Math.abs(headIndex(data.anchor, i * 3)) * 100;
    const Y = headIndex(data.anchor, i * 3 + 1) * 100;
    const Z = headIndex(data.anchor, i * 3 + 2) * 100;
    const neck = ramp(
      (Y - (128 + 0.2 * X - 0.1 * Z)) / Math.max(2, 23.5 - 2.85 * Z - 0.3 * X + 0.17 * Z * Z),
    );
    const skull = ramp((Y - 141.5 + 0.33 * Z - 0.2 * X) / Math.max(2, 2.2 - 0.8 * Z));
    feather[i] = neck + (1 - neck) * skull;
  }

  function evaluate(body: IHeadCouplingBody, head: IHeadSculptFrame, previous?: IHeadSculptFrame) {
    if (
      body.positions.length % 3 ||
      body.joints.length !== 3 * jointCount ||
      pairs.some(([, id]) => id * 3 >= body.positions.length) ||
      head.positions.length < 3 * HEAD ||
      head.positions.length % 3 ||
      !body.joints.every(Number.isFinite) ||
      !body.positions.every(Number.isFinite) ||
      !head.positions.every(Number.isFinite)
    )
      throw new Error("Invalid head coupling frame");
    const transform = weldFrame(data.anchor, faceIds, body.positions, bodyIds, previous?.open);
    const positions = head.positions.slice();
    const joints = head.jointDeltas.slice();
    const offsets = new Float64Array(3 * JOINTS);
    const p = new Vector3();
    const target = new Vector3();
    for (const [face, id] of shared) {
      p.fromArray(data.bindOrigin, face * 3)
        .applyMatrix4(bind)
        .multiplyScalar(0.01)
        .applyMatrix4(transform);
      target
        .fromArray(body.joints, id * 3)
        .sub(p)
        .toArray(offsets, face * 3);
    }
    for (let i = 0; i < positions.length / 3; i++) {
      const j = i * 3;
      const seamId = seam.get(i);
      if (seamId !== undefined) {
        positions.set(body.positions.subarray(seamId * 3, seamId * 3 + 3), j);
        continue;
      }
      p.fromArray(head.positions, j).applyMatrix4(transform);
      const collarId = collar.get(i);
      if (collarId !== undefined) {
        p.lerp(target.fromArray(body.positions, collarId * 3), 1 - headIndex(feather, i));
      } else if (i < HEAD && headIndex(feather, i) < 1) {
        for (let k = headIndex(data.skinOffsets, i); k < headIndex(data.skinOffsets, i + 1); k++) {
          const joint = headIndex(root, headIndex(data.skinIds, k));
          const weight = headIndex(data.skinWeights, k) * (1 - headIndex(feather, i));
          p.addScaledVector(target.fromArray(offsets, joint * 3), weight);
        }
      }
      p.toArray(positions, j);
    }
    for (let i = 0; i < JOINTS; i++) {
      const j = i * 3;
      p.fromArray(data.bindOrigin, j)
        .add(target.fromArray(joints, j))
        .applyMatrix4(bind)
        .multiplyScalar(0.01)
        .applyMatrix4(transform);
      p.add(target.fromArray(offsets, headIndex(root, i) * 3)).toArray(joints, j);
    }
    for (const [face, id] of shared) joints.set(body.joints.subarray(id * 3, id * 3 + 3), face * 3);
    if (!positions.every(Number.isFinite) || !joints.every(Number.isFinite))
      throw new Error("Invalid coupled head output");
    return {
      positions,
      joints,
      transform,
      bodyScale: Math.hypot(...transform.elements.slice(0, 3)),
      sharedJoints: shared.length,
    };
  }
  return { evaluate };
}
