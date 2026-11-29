// Generated for you. Camera framing is yours to edit.
//
// A high orbit camera that frames the leader and the swarm together. Reference: pikmin
// `camera-zoom-tilt-presets` (src/plugPikiNakata/pcamcameraparameters.cpp:89-119) and
// `camera-swarm-weighted-lookat` (pcamcameraparameters.cpp:100-148): the middle preset sits
// 700 units out at the high 50 degree tilt with a 30 degree field of view; it looks at the leader
// weighted 500 against every follower within 500 units weighted 1, lifted 70 units, and closes
// 15 percent of the gap every 30 Hz update.
import { MathUtils, type PerspectiveCamera, Vector3 } from "three";
import { UNIT } from "../level.js";

const DISTANCE = 700 * UNIT;
const ELEVATION = MathUtils.degToRad(50);
const FOV = 30;
const LIFT = 70 * UNIT;
const LEADER_WEIGHT = 500;
const FOLLOWER_REACH = 500 * UNIT;
/** 15 percent of the gap per 30 Hz update, as a per-second rate. */
const HOMING = -Math.log(1 - 0.15) * 30;
const OFFSET = new Vector3(0, Math.sin(ELEVATION) * DISTANCE, Math.cos(ELEVATION) * DISTANCE);
const _look = new Vector3();
const _goal = new Vector3();
const _aim = new Vector3();

export interface ICameraRig {
  /** Frame the leader and the followers near it. */
  readonly follow: (leader: Vector3, followers: readonly Vector3[], dt: number) => void;
  readonly snap: (leader: Vector3) => void;
}

export function createSquadCamera(camera: PerspectiveCamera): ICameraRig {
  camera.fov = FOV;
  camera.updateProjectionMatrix();
  return {
    follow: (leader, followers, dt) => {
      _goal.copy(leader).multiplyScalar(LEADER_WEIGHT);
      let weight = LEADER_WEIGHT;
      for (const at of followers) {
        if (Math.hypot(at.x - leader.x, at.z - leader.z) > FOLLOWER_REACH) continue;
        _goal.x += at.x;
        _goal.y += at.y;
        _goal.z += at.z;
        weight += 1;
      }
      _goal.divideScalar(weight);
      _goal.y = LIFT;
      const blend = MathUtils.damp(0, 1, HOMING, dt);
      _look.lerp(_goal, blend);
      camera.position.lerp(_aim.copy(_look).add(OFFSET), blend);
      camera.lookAt(_look);
    },
    snap: (leader) => {
      _look.set(leader.x, LIFT, leader.z);
      camera.position.copy(_look).add(OFFSET);
      camera.lookAt(_look);
    },
  };
}
