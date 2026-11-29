// Generated for you. Camera framing is yours to edit.
//
// A close orbit over the right shoulder that the mouse turns. The centre of the screen is where a
// portal shot goes: glportal `portal-shot-raycast` casts one ray from the camera along the view
// (source/WorldHelper.cpp:19), so the crosshair and the shot always agree. A wall between the
// player and the lens pulls the lens in front of it.
import { MathUtils, type PerspectiveCamera, Vector3 } from "three";

const RIG = { distance: 3.4, height: 1.55, shoulder: 0.55 } as const;
const PITCH_MIN = -0.9;
const PITCH_MAX = 0.75;
const LOOK_SENSITIVITY = 0.0028;
const WALL_MARGIN = 0.3;
/** A lens this close sits in the figure's own head: hide the figure and the view turns first person. */
export const CLOSE_LENS = 0.7;

/** Metres from `from` toward `to` to the first wall, or undefined when the way is clear. */
export type WallProbe = (from: Vector3, to: Vector3) => number | undefined;

const _pivot = new Vector3();
const _desired = new Vector3();
const _forward = new Vector3();

export class ShoulderCamera {
  /** Heading the lens looks along: forward is `(-sin yaw, 0, -cos yaw)`. Player input reads it. */
  yaw = 0;
  pitch = -0.12;
  /** Where the lens sits and what it looks at, as last solved: a portal shot runs from one to the other. */
  readonly eye = new Vector3();
  readonly aim = new Vector3();
  /** Metres from the body centre to the lens, as last solved. Under `CLOSE_LENS` the figure hides. */
  reach: number = RIG.distance;

  constructor(readonly camera: PerspectiveCamera) {
    camera.fov = 65;
    camera.near = 0.05;
    camera.far = 400;
    camera.updateProjectionMatrix();
  }

  /** The unit direction the lens looks along. */
  forward(out: Vector3): Vector3 {
    return out.set(
      -Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      -Math.cos(this.yaw) * Math.cos(this.pitch),
    );
  }

  /** `look` is raw mouse motion this tick. */
  turn(look: { x: number; y: number }): void {
    this.yaw -= look.x * LOOK_SENSITIVITY;
    this.pitch = MathUtils.clamp(this.pitch - look.y * LOOK_SENSITIVITY, PITCH_MIN, PITCH_MAX);
  }

  /** Put the lens behind `subject` (the body centre), over the shoulder, clear of walls. */
  update(subject: Vector3, probe: WallProbe): void {
    _pivot.copy(subject);
    _pivot.y += RIG.height - 0.9;
    _pivot.x += Math.cos(this.yaw) * RIG.shoulder;
    _pivot.z -= Math.sin(this.yaw) * RIG.shoulder;
    this.forward(_forward);
    _desired.copy(_pivot).addScaledVector(_forward, -RIG.distance);
    // Probe from the body, so a wall across the body pulls the lens in as well as one across the head.
    // A wall behind the body pulls the lens in front of it, never through it: close to the wall
    // the margin shrinks to half the gap, so the lens stays on the body's side of the surface.
    const wall = probe(subject, _desired);
    this.reach =
      wall === undefined
        ? _desired.distanceTo(subject)
        : wall > 2 * WALL_MARGIN
          ? wall - WALL_MARGIN
          : wall / 2;
    if (wall !== undefined) _desired.sub(subject).setLength(this.reach).add(subject);
    this.eye.copy(_desired);
    this.aim.copy(_pivot).addScaledVector(_forward, 10);
    this.camera.position.copy(this.eye);
    this.camera.lookAt(this.aim);
  }
}
