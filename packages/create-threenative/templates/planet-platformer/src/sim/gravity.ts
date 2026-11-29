// Gravity toward the nearest body: every planetoid is a point field, and the fields blend.
//
// Reference: super-mario-galaxy `gravity-point-planet`, `gravity-inverse-square-strength` and
// `gravity-priority-blend`. A field pulls toward its centre; its strength is 4,000,000 / d² with d
// the distance from the surface in units, floored at one unit (PlanetGravity.cpp:42, :37); fields
// of one priority add, and the player learns only the normalised direction plus the strongest
// field (PlanetGravityManager.cpp:81). The player then falls at its own fixed acceleration.
import { Vector3 } from "three";
import { type IPlanetoid, UNIT } from "../level.js";

/** 4,000,000 units² (PlanetGravity.cpp:42), in metres². */
const STRENGTH = 4_000_000 * UNIT * UNIT;
/** One unit (PlanetGravity.cpp:37): the pull never blows up on the surface. */
const MIN_DISTANCE = 1 * UNIT;

export interface IGravitySample {
  /** Unit vector toward the ground; zero when no field reaches the point. */
  readonly down: Vector3;
  /** The strongest field, or undefined when adrift. */
  readonly dominant: IPlanetoid | undefined;
}

const _pull = new Vector3();

/**
 * The gravity at a point. `previous` is kept when two fields cancel exactly, so the frame never
 * collapses at the balance point between two planetoids.
 */
export function sampleGravity(
  planetoids: readonly IPlanetoid[],
  centres: readonly Vector3[],
  at: Vector3,
  previous: Vector3,
  out: { down: Vector3; dominant: IPlanetoid | undefined },
): IGravitySample {
  out.down.set(0, 0, 0);
  out.dominant = undefined;
  let strongest = 0;
  for (const [index, planetoid] of planetoids.entries()) {
    const centre = centres[index];
    if (centre === undefined) continue;
    _pull.subVectors(centre, at);
    const distance = _pull.length();
    const surface = distance - planetoid.radius;
    if (surface > planetoid.range) continue;
    if (distance === 0) continue;
    const effective = Math.max(MIN_DISTANCE, surface);
    const strength = STRENGTH / (effective * effective);
    out.down.addScaledVector(_pull.divideScalar(distance), strength);
    if (strength > strongest) {
      strongest = strength;
      out.dominant = planetoid;
    }
  }
  if (out.dominant === undefined) return out;
  if (out.down.lengthSq() < 1e-12) out.down.copy(previous);
  else out.down.normalize();
  return out;
}
