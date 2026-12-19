// Snapshot interpolation (PRD-081): remote entities render 100 ms behind the
// newest snapshot, between the two snapshots around that tick.

import { TICK_MS } from "./clock.js";
import type { Transform, Vec3 } from "./types.js";

/** How far behind the newest snapshot the client renders (PRD-081). */
export const INTERPOLATION_DELAY_MS = 100;
/** Longest extrapolation on snapshot loss; the position then holds. */
export const MAX_EXTRAPOLATION_MS = 250;

/** One entity position at a server tick, in metres and radians. */
export interface Sample {
  readonly tick: number;
  readonly pos: Vec3;
  readonly yaw: number;
}

function lerp(a: number, b: number, fraction: number): number {
  return a + (b - a) * fraction;
}

/** Interpolates angles over the shortest arc. */
function lerpAngle(a: number, b: number, fraction: number): number {
  const turn = Math.PI * 2;
  let delta = (b - a) % turn;
  if (delta > Math.PI) delta -= turn;
  if (delta < -Math.PI) delta += turn;
  return a + delta * fraction;
}

/**
 * The transform at fractional server tick `tick`: linear between the two
 * surrounding samples, at most 250 ms of constant-velocity extrapolation from
 * the newest two on loss, then held. `tickMs` is the server tick length
 * (`ServerClock.tickMs`); it defaults to the 20 Hz full host.
 *
 * @situation smooth remote entity movement between full-host snapshots
 * @requires npm i @threenative/backend
 * @example const transform = interpolate(samples, renderTick);
 */
export function interpolate(
  samples: readonly Sample[],
  tick: number,
  tickMs: number = TICK_MS,
): Transform | null {
  const first = samples[0];
  if (first === undefined) return null;
  const newest = samples[samples.length - 1] ?? first;
  if (tick <= first.tick) {
    return { pos: { ...first.pos }, yaw: first.yaw };
  }
  if (tick >= newest.tick) {
    const previous = samples[samples.length - 2];
    if (previous === undefined || newest.tick <= previous.tick) {
      return { pos: { ...newest.pos }, yaw: newest.yaw };
    }
    const ahead = Math.min(tick - newest.tick, MAX_EXTRAPOLATION_MS / tickMs);
    const fraction = ahead / (newest.tick - previous.tick);
    return {
      pos: {
        x: newest.pos.x + (newest.pos.x - previous.pos.x) * fraction,
        y: newest.pos.y + (newest.pos.y - previous.pos.y) * fraction,
        z: newest.pos.z + (newest.pos.z - previous.pos.z) * fraction,
      },
      yaw: newest.yaw,
    };
  }
  let lower = samples.length - 2;
  while (lower > 0 && (samples[lower]?.tick ?? 0) > tick) lower -= 1;
  const from = samples[lower];
  const to = samples[lower + 1];
  if (from === undefined || to === undefined || to.tick <= from.tick) {
    return { pos: { ...newest.pos }, yaw: newest.yaw };
  }
  const fraction = (tick - from.tick) / (to.tick - from.tick);
  return {
    pos: {
      x: lerp(from.pos.x, to.pos.x, fraction),
      y: lerp(from.pos.y, to.pos.y, fraction),
      z: lerp(from.pos.z, to.pos.z, fraction),
    },
    yaw: lerpAngle(from.yaw, to.yaw, fraction),
  };
}
