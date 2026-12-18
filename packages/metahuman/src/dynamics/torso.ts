import { Quaternion, Vector3 } from "three";
import type { IDynamicsFrame } from "./engine.js";
import { type ITissuePatch, SoftTissue3D } from "./soft-tissue.js";

export interface ITorsoTissue {
  readonly breasts?: readonly [ITissuePatch, ITissuePatch];
  readonly glutes?: readonly [ITissuePatch, ITissuePatch];
}

/**
 * Settle breast and glute patches on a fitted body and bind their driver joints.
 * @situation Add tissue relaxation between body shaping and skinning, then drive the same cages from posed frames.
 * @requires npm i @threenative/metahuman
 * @example const torso = shapeTorso(restFrame, body.jointNames, { breasts }); torso.poseTorso(posedFrame, time);
 */
export function shapeTorso(
  rest: IDynamicsFrame,
  jointNames: readonly string[],
  options: ITorsoTissue,
) {
  const positions = rest.positions.slice();
  const drivers: { index: number; root: Vector3; inverse: Quaternion; sim: SoftTissue3D }[] = [];
  for (const [joint, patches] of [
    ["spine_04", options.breasts],
    ["pelvis", options.glutes],
  ] as const) {
    if (!patches) continue;
    const index = jointNames.indexOf(joint);
    if (
      index < 0 ||
      rest.joints.length !== jointNames.length * 3 ||
      rest.rotations.length !== jointNames.length * 4
    ) {
      throw new RangeError(`Missing soft tissue driver ${joint}`);
    }
    const root = new Vector3().fromArray(rest.joints, 3 * index);
    const inverse = new Quaternion().fromArray(rest.rotations, 4 * index);
    if (
      ![...root.toArray(), ...inverse.toArray()].every(Number.isFinite) ||
      inverse.lengthSq() < 1e-12
    ) {
      throw new RangeError(`Invalid soft tissue driver ${joint}`);
    }
    inverse.normalize().invert();
    const sim = new SoftTissue3D(joint, rest.positions, patches);
    sim.settle(positions);
    drivers.push({ index, root, inverse, sim });
  }

  function poseTorso(frame: IDynamicsFrame, time: number, seek = false) {
    if (
      frame.joints.length !== jointNames.length * 3 ||
      frame.rotations.length !== jointNames.length * 4
    ) {
      throw new RangeError("Soft tissue pose rig changed");
    }
    const posed = frame.positions.slice();
    for (const { index, root, inverse, sim } of drivers) {
      const rotation = new Quaternion().fromArray(frame.rotations, 4 * index);
      if (rotation.lengthSq() < 1e-12) throw new RangeError("Invalid soft tissue rotation");
      rotation.normalize().multiply(inverse);
      const translation = new Vector3()
        .fromArray(frame.joints, 3 * index)
        .sub(root.clone().applyQuaternion(rotation));
      sim.apply(posed, rotation, translation, time, seek);
    }
    return { ...frame, positions: posed };
  }

  return { positions, poseTorso, cages: drivers.map(({ sim }) => sim) };
}
