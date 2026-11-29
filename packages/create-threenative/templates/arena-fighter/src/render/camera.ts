// The side-on duel camera. It looks at the fighters' midpoint from a quarter turn off the line
// between them, so they stay left and right on screen however the axis turns, and pulls back
// with their separation.
//
// Reference: bushido-blade `two-fighter-camera`. Card world units are 0.00045 m (`sim/constants.ts`).
// The card runs at 30 Hz; its per-frame easing shares are converted to 60 Hz.
import { MathUtils, type PerspectiveCamera } from "three";
import { STAND_HEIGHT, UNIT } from "../sim/constants.js";
import type { IFighter } from "../sim/types.js";

const FOV = 45; // camera.h:56
/** Goal distance is separation times the cotangent of 165 angle units, halved (camera.c:317). */
const FRAMING = 1 / Math.tan((165 / 4096) * Math.PI * 2) / 2;
const MIN_DISTANCE = 5000 * UNIT; // camera.c:111
const MAX_DISTANCE = 35000 * UNIT; // camera.c:119
/** Open-space pitch floor, 0x80 of 4096 (camera.c:194). */
const PITCH = (0x80 / 4096) * Math.PI * 2;
const ease = (share30: number): number => 1 - (1 - share30) ** 0.5;
const FOCUS_EASE = ease(1 / 4); // camera.c:132
const DISTANCE_EASE = ease(1 / 12); // camera.c:107
const ANGLE_EASE = ease(1 / 8); // camera.c:174
/** The focus sits at hip height above the midpoint. Tuned for this kit. */
const FOCUS_HEIGHT = STAND_HEIGHT * 0.52;

export interface IFightCamera {
  /** Frames both fighters. `snap` jumps there at once. */
  readonly follow: (p1: IFighter, cpu: IFighter, dt: number, snap?: boolean) => void;
  /** The view direction on the floor plane, for reading the pad relative to the screen. */
  readonly forward: { x: number; z: number };
  readonly state: { distance: number; yaw: number };
}

export function createFightCamera(camera: PerspectiveCamera): IFightCamera {
  camera.fov = FOV;
  camera.updateProjectionMatrix();
  const focus = { x: 0, y: FOCUS_HEIGHT, z: 0 };
  const state = { distance: MIN_DISTANCE, yaw: 0 };
  const forward = { x: 0, z: -1 };
  return {
    follow: (p1, cpu, dt, snap = false) => {
      const frames = dt * 60;
      const k = (share: number): number => (snap ? 1 : 1 - (1 - share) ** frames);
      focus.x += ((p1.x + cpu.x) / 2 - focus.x) * k(FOCUS_EASE);
      focus.y += ((p1.y + cpu.y) / 2 + FOCUS_HEIGHT - focus.y) * k(FOCUS_EASE);
      focus.z += ((p1.z + cpu.z) / 2 - focus.z) * k(FOCUS_EASE);
      const separation = Math.hypot(cpu.x - p1.x, cpu.y - p1.y, cpu.z - p1.z);
      const goal = MathUtils.clamp(
        separation * FRAMING + Math.abs(cpu.y - p1.y),
        MIN_DISTANCE,
        MAX_DISTANCE,
      );
      state.distance += (goal - state.distance) * k(DISTANCE_EASE);
      // A quarter turn off the line from the player to the CPU, on the side that keeps the player left.
      const line = Math.atan2(cpu.z - p1.z, cpu.x - p1.x);
      const wanted = line + Math.PI / 2;
      const delta = Math.atan2(Math.sin(wanted - state.yaw), Math.cos(wanted - state.yaw));
      state.yaw += delta * k(ANGLE_EASE);
      // The eye sits along the yaw direction from the focus, so the camera looks back down it.
      const flat = state.distance * Math.cos(PITCH);
      const ex = focus.x + Math.cos(state.yaw) * flat;
      const ez = focus.z + Math.sin(state.yaw) * flat;
      camera.position.set(ex, focus.y + state.distance * Math.sin(PITCH), ez);
      camera.lookAt(focus.x, focus.y, focus.z);
      forward.x = -Math.cos(state.yaw);
      forward.z = -Math.sin(state.yaw);
    },
    forward,
    state,
  };
}
