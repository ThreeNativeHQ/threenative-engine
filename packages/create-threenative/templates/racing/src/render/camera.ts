import { FollowCamera3D, type SpringArmProbe } from "@threenative/core";
import type { PerspectiveCamera } from "three";

// Chase height and distance. At 5.8 up and 8.5 back the camera looked down on the roof, which is
// the one angle from which every car in the world reads as a rectangle; 3.0 and 6.6 put the eye
// near the rear wing where the wedge, the arches and the flank are all in view.
const EYE_UP = 3;
const EYE_BACK = 6.6;

/** How far ahead of the car the camera looks, in metres, plus its own speed. */
const LEAD_BASE = 1.5;
const LEAD_PER_MPS = 0.42;
/** The look point and the start of the camera arm, above the car's origin. */
const LOOK_UP = 1.15;

/** How fast the chase heading turns toward the travel direction, per second (12% a 60 Hz tick). */
const TURN_RATE = 7.7;
/** How fast the lens closes on its place behind the car, per second. */
const FOLLOW_RATE = 5;

/** A nitro burn widens the lens and pulls the camera back: the oldest speed cue there is. */
export const BASE_FOV = 56;
const BOOST_FOV = 10;
const BOOST_BACK = 0.8;

/** The most the camera will bank, in radians. Past this a corner reads as a barrel roll. */
const MAX_BANK = 0.055;

export function setupCamera(camera: PerspectiveCamera): void {
  camera.fov = BASE_FOV;
  camera.near = 0.1;
  camera.far = 340;
  camera.updateProjectionMatrix();
}

/**
 * The chase camera: it sits behind the car's **velocity**, not behind its nose, and it looks at
 * where the car is going.
 *
 * Both halves matter on a car that slides. Anchored to the nose, a car sideways in a corner puts
 * the camera broadside — the driver sees a wall of tarmac and no horizon. Anchored to the
 * velocity, the camera stays behind the direction of travel and the corner opens up ahead. The
 * heading is eased, as the kart kit's camera does: snapped to the raw velocity, a kerb, a wall or
 * the 0.5 m/s switch back to the nose swung the view 84° in one tick.
 *
 * The arm stops in front of whatever `probe` meets (an embankment, the pit wall), so the car is
 * never behind scenery. Every distance, rate and angle above is this game's; the rig owns only the
 * mechanism. Make one per race, in the scene, so a restart starts clean.
 *
 * The bank comes from the car's **lateral load**, not from which way the circuit points: lateral
 * acceleration is what a driver's inner ear banks on, so the camera is level on the straights.
 */
export function createChaseCamera(probe: SpringArmProbe): FollowCamera3D {
  return new FollowCamera3D({
    offset: { y: EYE_UP, z: EYE_BACK },
    arm: { probe },
    pivotHeight: LOOK_UP,
    leadBase: LEAD_BASE,
    leadPerMps: LEAD_PER_MPS,
    positionLag: FOLLOW_RATE,
    rotationLag: TURN_RATE,
    fov: BASE_FOV,
    boostFov: BOOST_FOV,
    boostBack: BOOST_BACK,
    maxBank: MAX_BANK,
  });
}
