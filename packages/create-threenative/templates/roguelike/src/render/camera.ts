// Generated for you. Camera framing is yours to edit.
//
// A fixed-heading follow camera: south of the player, looking north and down, so a floor reads like
// a map. It eases toward the player's tile; the reference's 45 degree orbit steps, pitch presets and
// depth presets (azure-dreams `orbit-camera-steps`) are not built, so the heading never changes.
import type { PerspectiveCamera } from "three";
import { Vector3 } from "three";

/** The aim point above the body's feet: the chest. */
const FOCUS_HEIGHT = 1.2;
/** Lens distance from the aim point, metres. */
const DISTANCE = 15;
/** Down-tilt of the lens: steep enough to see across a room, shallow enough to see a wall's face. */
const PITCH = (58 * Math.PI) / 180;
/** Fraction of the remaining error eased away per 33 ms. */
const EASE_PER_UPDATE = 0.25;
const UPDATE_SECONDS = 1 / 30;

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
  const aim = (feet: Vector3): Vector3 => _focus.set(feet.x, feet.y + FOCUS_HEIGHT, feet.z);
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
