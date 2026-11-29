//
// The planet orbit: the camera's up is the hero's up (minus gravity), so running round a planetoid
// never rolls the screen over. It sits behind and above the hero along a slowly turning heading.
//
// Reference: super-mario-galaxy `camera-planet-orbit` (CameraMedianPlanet.cpp:39): the frame is
// built from the player side vector, the negative gravity as up and the facing; distance and
// height are per-area data, so they are this kit's own numbers. The 0.9 to 0.1 blend of the
// inward-sphere camera (CameraInwardSphere.cpp:97) smooths the up vector here.
import { MathUtils, type PerspectiveCamera, Vector3 } from "three";
import { rotateToward } from "../sim/rotation.js";

/** Metres behind and above the hero, and the height on the hero it looks at. */
const BACK = 7.5;
const HEIGHT = 3.6;
const LOOK = 1.2;
/** 0.1 of the gap per 60 Hz update (CameraInwardSphere.cpp:97), as a rate per second. */
const UP_RATE = -Math.log(0.9) * 60;
/** The heading behind the hero turns slower than the hero, so a turn reads as a turn. */
const HEADING_RATE = 2.5;
const FOLLOW_RATE = 8;

const _up = new Vector3(0, 1, 0);
const _heading = new Vector3(0, 0, 1);
const _desired = new Vector3();
const _look = new Vector3();

export interface ICameraRig {
  readonly follow: (at: Vector3, up: Vector3, facing: Vector3, dt: number) => void;
  readonly snap: (at: Vector3, up: Vector3, facing: Vector3) => void;
  /** The ground-plane basis the stick is read in: forward away from the lens, right across. */
  readonly basis: (forward: Vector3, right: Vector3, up: Vector3) => void;
}

export function createPlanetCamera(camera: PerspectiveCamera): ICameraRig {
  camera.fov = 55;
  camera.updateProjectionMatrix();
  const place = (at: Vector3, blend: number): void => {
    _desired.copy(at).addScaledVector(_up, HEIGHT).addScaledVector(_heading, -BACK);
    if (blend >= 1) camera.position.copy(_desired);
    else camera.position.lerp(_desired, blend);
    camera.up.copy(_up);
    camera.lookAt(_look.copy(at).addScaledVector(_up, LOOK));
  };
  return {
    follow: (at, up, facing, dt) => {
      rotateToward(
        _up,
        up,
        MathUtils.damp(0, 1, UP_RATE, dt),
        _desired.crossVectors(_heading, _up),
      );
      _heading.addScaledVector(_up, -_heading.dot(_up));
      if (_heading.lengthSq() < 1e-6) _heading.set(1, 0, 0).cross(_up);
      if (_heading.lengthSq() < 1e-6) _heading.set(0, 0, 1).cross(_up);
      _heading.normalize();
      const flat = _desired.copy(facing).addScaledVector(_up, -facing.dot(_up));
      if (flat.lengthSq() > 1e-6)
        rotateToward(_heading, flat.normalize(), MathUtils.damp(0, 1, HEADING_RATE, dt), _up);
      place(at, MathUtils.damp(0, 1, FOLLOW_RATE, dt));
    },
    snap: (at, up, facing) => {
      _up.copy(up);
      _heading.copy(facing).addScaledVector(up, -facing.dot(up)).normalize();
      place(at, 1);
    },
    basis: (forward, right, up) => {
      camera.getWorldDirection(forward);
      forward.addScaledVector(up, -forward.dot(up));
      if (forward.lengthSq() < 1e-6) forward.copy(_heading);
      forward.normalize();
      right.crossVectors(forward, up).normalize();
    },
  };
}
