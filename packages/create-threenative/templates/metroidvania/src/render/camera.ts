// Generated for you. Camera framing is yours to edit.
//
// A fixed-heading follow camera: south of the player, looking north and down, so the map reads like
// a map and a gate, a gap or a ledge is always in view before the player reaches it.
//
// Reference: legacy-of-kain-soul-reaver `camera-follow`. The camera aims at the chest, 352 units
// above the body origin (src/Game/CAMERA.c:851), from the far slot of the first distance group,
// 3200 units (src/Game/CAMERA.c:740). Each tracked value eases by a fixed fraction of its remaining
// error per 33 ms update: one quarter in the default mode. This kit converts units at 256 per metre
// (the chest focus lands at 1.37 m on a 1.8 m body).
import type { PerspectiveCamera } from "three";
import { Vector3 } from "three";

/** Units of the reference game per metre in this kit. */
export const UNITS_PER_METRE = 256;
/** The aim point above the body's feet. 352 units, src/Game/CAMERA.c:851. */
const FOCUS_HEIGHT = 352 / UNITS_PER_METRE;
/** Lens distance from the aim point. 3200 units, src/Game/CAMERA.c:740. */
const DISTANCE = 3200 / UNITS_PER_METRE;
/** Down-tilt of the lens: steep enough to see a floor's edge, shallow enough to see a wall's face. */
const PITCH = (48 * Math.PI) / 180;
/** One quarter of the remaining error per 33 ms update (default damper mode). */
const EASE_PER_UPDATE = 0.25;
const UPDATE_SECONDS = 1 / 30;
/** The aim never drops below this height: a fall into the pit leaves the map framed. */
const FOCUS_FLOOR = -1;

const _focus = new Vector3();
const _desired = new Vector3();
const OFFSET = new Vector3(0, Math.sin(PITCH) * DISTANCE, Math.cos(PITCH) * DISTANCE);

export interface ICameraRig {
  readonly follow: (feet: Vector3, dt: number) => void;
  readonly snap: (feet: Vector3) => void;
}

export function createFollowCamera(camera: PerspectiveCamera): ICameraRig {
  camera.fov = 50;
  camera.updateProjectionMatrix();
  const focus = new Vector3();
  const aim = (feet: Vector3): Vector3 =>
    _focus.set(feet.x, Math.max(FOCUS_FLOOR, feet.y + FOCUS_HEIGHT), feet.z);
  return {
    follow: (feet, dt) => {
      // The per-update fraction, compounded over however many 33 ms updates this frame covers.
      const t = 1 - (1 - EASE_PER_UPDATE) ** (dt / UPDATE_SECONDS);
      focus.lerp(aim(feet), t);
      camera.position.copy(_desired.copy(focus).add(OFFSET));
      camera.lookAt(focus);
    },
    snap: (feet) => {
      focus.copy(aim(feet));
      camera.position.copy(_desired.copy(focus).add(OFFSET));
      camera.lookAt(focus);
    },
  };
}
