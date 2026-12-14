/** The longest simulation step the karts take; a longer frame is split, not shortened. */
export const MAX_STEP = 1 / 30;

/**
 * How many equal steps a frame of `frameDt` seconds runs as. The steps sum to the whole frame, so
 * the race keeps real time below 30 FPS instead of slowing down with the frame rate.
 */
export function frameSteps(frameDt: number): number {
  return Math.max(1, Math.ceil(frameDt / MAX_STEP - 1e-9));
}
