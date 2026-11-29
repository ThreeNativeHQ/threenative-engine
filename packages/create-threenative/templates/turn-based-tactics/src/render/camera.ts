// Generated for you. Camera framing is yours to edit.
//
// A fixed tactical view: high and nearly straight down (so a wall never hides a unit), north at the top, the whole field in frame, so a cell is
// a square you can count and every unit stays on screen during both teams' turns.
import type { PerspectiveCamera } from "three";

export function createTacticalCamera(camera: PerspectiveCamera): void {
  camera.fov = 50;
  camera.updateProjectionMatrix();
  camera.position.set(0, 20, 4);
  camera.lookAt(0, 0, 0.6);
}
