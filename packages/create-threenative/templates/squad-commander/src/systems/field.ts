import { FIELD, ROCKS } from "../level.js";

/**
 * Keep a body of `radius` out of every rock and inside the perimeter, in place. Followers, loads and
 * the predator have no physics body (two dozen kinematic bodies would cost more than the rule),
 * so they slide round the rocks with this push-out; the leader collides through physics.
 */
export function pushOutOfRocks(position: { x: number; z: number }, radius: number): void {
  for (const [x, z, r] of ROCKS) {
    const dx = position.x - x;
    const dz = position.z - z;
    const distance = Math.hypot(dx, dz);
    const reach = r + radius;
    if (distance >= reach) continue;
    // Dead centre has no direction out: push east.
    const nx = distance > 1e-6 ? dx / distance : 1;
    const nz = distance > 1e-6 ? dz / distance : 0;
    position.x = x + nx * reach;
    position.z = z + nz * reach;
  }
  const limit = FIELD.half - radius - 0.2;
  position.x = Math.max(-limit, Math.min(limit, position.x));
  position.z = Math.max(-limit, Math.min(limit, position.z));
}
