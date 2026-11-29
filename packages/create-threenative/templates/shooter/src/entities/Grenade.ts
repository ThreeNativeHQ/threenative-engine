// A hand grenade: a gravity arc, bounces that lose speed, a fixed fuse and a splash that falls off
// linearly with distance and needs a clear line to its target. Every number is Quake III Arena's,
// converted at 32 units to the metre (id-Software/Quake-III-Arena@dbe4ddb), and the card ids are
// `grenade-bounce-fuse-and-arc` and `splash-damage-falloff-and-line-check` of the reverse-engineer MCP.
import { Mesh, MeshStandardMaterial, SphereGeometry, Vector3 } from "three";
import type { TownCollider } from "../render/town.js";

const UNITS_PER_METRE = 32;
export const GRENADE = {
  /** Throw speed, 700 units/s (code/game/g_missile.c:588). */
  speed: 700 / UNITS_PER_METRE,
  /** Seconds to detonation, 2500 ms (g_missile.c:569). */
  fuse: 2.5,
  /** Gravity of the arc, 800 units/s^2, fixed whatever the world's gravity (bg_public.h:30). */
  gravity: 800 / UNITS_PER_METRE,
  /** Added to the aim's vertical component before it is renormalised (g_weapon.c:379). */
  lift: 0.2,
  /** Speed kept by a bounce (g_missile.c:45). */
  bounceKeep: 0.65,
  /** Below this speed on a floor the grenade stops, 40 units/s (g_missile.c:47). */
  stopSpeed: 40 / UNITS_PER_METRE,
  /** A surface whose normal points up more than this counts as floor (g_missile.c:47). */
  floorNormal: 0.2,
  /** Splash damage at the blast point, 100 (g_missile.c:578). */
  damage: 100,
  /** Splash radius, 150 units (g_missile.c:579). */
  radius: 150 / UNITS_PER_METRE,
  /** The soldier's own hand grenades per round: two, like the Q3 pickup box. */
  carried: 2,
  size: 0.08,
} as const;

/**
 * Splash from the surface of the target, not its centre: linear from full damage at the blast to
 * zero at the radius, whole numbers (g_combat.c:1133), and nothing without a clear line
 * (g_combat.c:1078).
 */
export function splashDamage(distanceToSurface: number, clearLine: boolean): number {
  if (!clearLine || distanceToSurface >= GRENADE.radius) return 0;
  return Math.floor(GRENADE.damage * (1 - Math.max(0, distanceToSurface) / GRENADE.radius));
}

const material = new MeshStandardMaterial({ color: 0x2a6cf0, roughness: 0.5 });
const geometry = new SphereGeometry(GRENADE.size, 12, 8);
const normal = new Vector3();

export class Grenade {
  readonly mesh = new Mesh(geometry, material);
  readonly velocity = new Vector3();
  age = 0;
  bounces = 0;
  resting = false;
  /** Seconds the fuse has left; a station can shorten it. */
  fuse: number = GRENADE.fuse;

  constructor(from: Vector3, direction: Vector3) {
    this.mesh.name = "grenade";
    this.mesh.position.copy(from);
    this.velocity.copy(direction);
    this.velocity.y += GRENADE.lift;
    this.velocity.normalize().multiplyScalar(GRENADE.speed);
  }

  /** Advance one step; true once the fuse is spent. */
  step(dt: number, colliders: readonly TownCollider[]): boolean {
    this.age += dt;
    if (this.resting) return this.age >= this.fuse;
    const at = this.mesh.position;
    this.velocity.y -= GRENADE.gravity * dt;
    at.addScaledVector(this.velocity, dt);
    const r = GRENADE.size;
    if (at.y < r) {
      at.y = r;
      this.#bounce(normal.set(0, 1, 0));
    }
    for (const box of colliders) {
      if (
        at.x < box.min[0] - r ||
        at.x > box.max[0] + r ||
        at.y < box.min[1] - r ||
        at.y > box.max[1] + r ||
        at.z < box.min[2] - r ||
        at.z > box.max[2] + r
      )
        continue;
      // Push out along the axis of least penetration and bounce off that face.
      const pen = [
        at.x - (box.min[0] - r),
        box.max[0] + r - at.x,
        at.y - (box.min[1] - r),
        box.max[1] + r - at.y,
        at.z - (box.min[2] - r),
        box.max[2] + r - at.z,
      ];
      const side = pen.indexOf(Math.min(...pen));
      normal.set(0, 0, 0);
      const sign = side % 2 === 0 ? -1 : 1;
      if (side < 2) {
        normal.x = sign;
        at.x = sign < 0 ? box.min[0] - r : box.max[0] + r;
      } else if (side < 4) {
        normal.y = sign;
        at.y = sign < 0 ? box.min[1] - r : box.max[1] + r;
      } else {
        normal.z = sign;
        at.z = sign < 0 ? box.min[2] - r : box.max[2] + r;
      }
      this.#bounce(normal);
    }
    return this.age >= this.fuse;
  }

  /** Reflect about the surface and keep 65% of the speed; a slow grenade on a floor stops. */
  #bounce(surface: Vector3): void {
    const into = this.velocity.dot(surface);
    if (into >= 0) return;
    this.velocity.addScaledVector(surface, -2 * into).multiplyScalar(GRENADE.bounceKeep);
    this.bounces += 1;
    if (surface.y > GRENADE.floorNormal && this.velocity.length() < GRENADE.stopSpeed) {
      this.velocity.set(0, 0, 0);
      this.resting = true;
    }
  }
}
