// Generated for you. This is ordinary Three.js — edit or delete it freely.
//
// One side-on camera that trails the fox and leads the run. It is updated from `afterPhysics` in
// `scenes/Play.ts`, never from the scene's own frame function: `moveAndSlide` only queues motion,
// so a camera written before the physics step frames where the body was, not where it ended up.
import { FollowCamera3D, type SpringArmProbe } from "@threenative/core";
import type { PerspectiveCamera } from "three";

/** Right, up and toward the viewer, in metres, from the fox. The side-on frame never turns. */
const CAMERA_OFFSET = { x: -5.5, y: 5.2, z: 14.5 } as const;
/** Rate per second the camera closes on its place (0.18% of the gap left after one second). */
const FOLLOW_RATE = -Math.log(0.0018);
/** Where the lens looks from the fox: ahead of the run, and up at the next ledge. */
const LOOK_OFFSET = { x: 3.4, y: 2.6 } as const;
/** Seconds of run speed the look point leads by, so the next gap is on screen before the fox. */
const LEAD_PER_MPS = 0.14;

// Godot's SpringArm3D collision: the arm starts at the fox's chest, never at the ground under her,
// and the lens stops `MARGIN` short of what it met, never closer than `MIN_ARM` to her.
const PIVOT_HEIGHT = 1;
const MARGIN = 0.5;
const MIN_ARM = 1.5;

export function setupCamera(camera: PerspectiveCamera): void {
  camera.fov = 52;
  camera.near = 0.1;
  camera.far = 900;
  camera.updateProjectionMatrix();
}

/**
 * The follow camera. A cliff, a tower or an island between the lens and the fox pulls the lens in
 * front of it. Make one per level, in the scene, so a restart starts clean.
 */
export function createFollowCamera(probe: SpringArmProbe): FollowCamera3D {
  return new FollowCamera3D({
    offset: CAMERA_OFFSET,
    arm: { probe, margin: MARGIN, minLength: MIN_ARM },
    pivotHeight: PIVOT_HEIGHT,
    lookOffset: LOOK_OFFSET,
    leadPerMps: LEAD_PER_MPS,
    positionLag: FOLLOW_RATE,
    // A side-scroller's frame faces the same way at any speed: the run never turns it.
    velocityFollowSpeed: Number.POSITIVE_INFINITY,
  });
}
