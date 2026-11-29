import type { InputMap } from "@threenative/core";
import { SIDESTEP_ANGLE } from "../sim/constants.js";
import type { IFighter, Pad } from "../sim/types.js";

/**
 * The keyboard (or the pad) as one frame of fighter intent, read relative to the opponent and
 * the screen (card `sidestep-and-run-steering`): the stick toward the opponent walks in, away
 * guards, and the two sidestep keys step into and out of the screen whichever way the axis turns.
 * `forward` is the camera's view direction on the floor plane.
 */
export function readPad(
  input: InputMap,
  self: IFighter,
  foe: IFighter,
  forward: { x: number; z: number },
): Pad {
  const move = input.vector("move");
  const held = (name: string): boolean => input.pressed(name) || input.justPressed(name);
  const right = { x: -forward.z, z: forward.x };
  const toward = Math.sign((foe.x - self.x) * right.x + (foe.z - self.z) * right.z) || 1;
  // Side +1 heads a quarter turn left of the line to the opponent; which way is into the screen?
  const line = Math.atan2(foe.z - self.z, foe.x - self.x) + SIDESTEP_ANGLE;
  const inward = Math.sign(Math.cos(line) * forward.x + Math.sin(line) * forward.z) || 1;
  return {
    crouch: move.y < -0.5,
    high: held("high"),
    launcher: held("launcher"),
    low: held("low"),
    mid: held("mid"),
    sidestep: held("sidestepIn") ? inward : held("sidestepOut") ? -inward : 0,
    toward: move.x * toward,
  };
}
