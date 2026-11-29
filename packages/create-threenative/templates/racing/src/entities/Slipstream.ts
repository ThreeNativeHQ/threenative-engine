import { Vector3 } from "three";

/**
 * The slipstream: a car close behind another, inside its wake, pulls harder and tops out higher.
 *
 * The rule is NASCAR 98's draft (card `nascar-98/draft-boost`). For each pair of cars the follower
 * rotates the gap into its own frame; the leader counts only when it sits **ahead**, inside the
 * draft range, and within twice a body half-length of the follower's centre line
 * (`src/objects.c:8049`). The bonus grows as the gap closes: `(range - gap) / strength`
 * (`src/objects.c:6592`), and only a sixteenth of it feeds the drive force each frame, so the
 * tow is a nudge you earn by staying close, not a rocket. The source's range is
 * `(setup - 0x32) * 0x50` world units (`src/objects.c:6588`); a game has no setup screen, so the
 * range is a number in metres here. The card gives the range, the width and the falloff shape; it
 * gives no gain for this kit's torque curve, so the two gains below are this kit's own tuning.
 */
export const DRAFT = {
  /** The draft reaches this far behind a car, in metres. `rangeOffset 0x32`, `rangeScale 0x50`, `objects.c:6588`. */
  range: 24,
  /** Half the width the follower may be off the leader's line: twice a body half-length (the car is 3 m long), `objects.c:8049`. */
  halfWidth: 3,
  /** No tow while crawling: the wake of a car that is not moving is not a wake. */
  minSpeed: 8,
  /**
   * Kit tuning, not from the card: the engine force gain and the top-speed gain at zero gap.
   * First tried at 0.45 and 0.12; that tow made the `drift-natural` and `nitro` scenarios fail
   * (the car out-ran its own drift and nitro windows), so both were lowered to these values.
   */
  forceGain: 0.2,
  topGain: 0.05,
} as const;

const gap = new Vector3();

/** The tow a follower at `position`, nose along `forward`, gets from the cars at `leaders`: 0 to 1, the strongest one. */
export function draftShare(
  position: Vector3,
  forward: Vector3,
  speed: number,
  leaders: readonly Vector3[],
): number {
  if (speed < DRAFT.minSpeed) return 0;
  const length = Math.hypot(forward.x, forward.z);
  if (length < 1e-6) return 0;
  const fx = forward.x / length;
  const fz = forward.z / length;
  let best = 0;
  for (let index = 0; index < leaders.length; index += 1) {
    const leader = leaders[index];
    if (leader === undefined) continue;
    gap.subVectors(leader, position);
    const along = gap.x * fx + gap.z * fz;
    if (along <= 0 || along >= DRAFT.range) continue;
    // The leader's offset from the follower's centre line.
    const across = Math.abs(gap.x * -fz + gap.z * fx);
    if (across > DRAFT.halfWidth) continue;
    best = Math.max(best, (DRAFT.range - along) / DRAFT.range);
  }
  return best;
}
