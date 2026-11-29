// A shot has no hit-chance roll. Each bullet is a traced ray whose angle is jittered by a Gaussian
// spread, and whatever the ray meets first takes the damage, so cover works by geometry.
// Reference: `shot-spread`, `armour-protection`, `friendly-cover`.
import { createRandom } from "@threenative/core";
import { cellX, cellZ } from "../level.js";
import {
  BODY_RADIUS,
  CROUCH_SPREAD_FACTOR,
  DAMAGE_MEAN,
  DAMAGE_MIN,
  DAMAGE_SPREAD,
  FRIENDLY_SKIP,
  MOCK_SHOTS,
  ORIGIN_HEIGHT,
  RANGE,
  SPREAD_DEGREES,
  SPREAD_MULTIPLIER,
} from "./rules.js";
import { FEET, bodyRays, headOffset, rayBoxes, topOf } from "./vision.js";
import type { IBody } from "./vision.js";

/** A thing a bullet can strike: a living unit's body. */
export interface ITarget extends IBody {
  readonly id: string;
  readonly alive: boolean;
}

export type Random = () => number;

/** Two uniform draws make one Gaussian (Box-Muller). */
export function gaussian(random: Random): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

/**
 * The engine's seeded generator, with the seed scrambled so two neighbouring cells do not draw
 * nearly the same sequence. The hit-chance preview of one pair of cells is the same every time.
 */
export function seeded(seed: number): Random {
  return createRandom(Math.imul(seed, 2654435761) >>> 0);
}

export interface IBullet {
  /** The unit the bullet struck first, if any. */
  readonly hit: ITarget | undefined;
  /** What stopped it when it struck no unit. */
  readonly blocked: "wall" | "cover" | "floor" | "range";
  readonly to: readonly [number, number, number];
  readonly from: readonly [number, number, number];
}

/** Where a shooter's eye is, in world metres. */
export function eyeOf(shooter: IBody): readonly [number, number, number] {
  return [cellX(shooter.col), ORIGIN_HEIGHT + headOffset(shooter.stance), cellZ(shooter.row)];
}

/** Distance along the ray to the side of a unit's body cylinder, or Infinity. */
function rayBody(
  ray: readonly [number, number, number, number, number, number],
  unit: ITarget,
): number {
  const [ox, oy, oz, dx, dy, dz] = ray;
  const cx = cellX(unit.col);
  const cz = cellZ(unit.row);
  const a = dx * dx + dz * dz;
  if (a < 1e-12) return Number.POSITIVE_INFINITY;
  const b = 2 * ((ox - cx) * dx + (oz - cz) * dz);
  const c = (ox - cx) ** 2 + (oz - cz) ** 2 - BODY_RADIUS ** 2;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Number.POSITIVE_INFINITY;
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  const y = oy + dy * t;
  return t >= 0 && y >= FEET && y <= topOf(unit.stance) ? t : Number.POSITIVE_INFINITY;
}

/**
 * Trace one bullet from the shooter's eye toward an aim point, its angles jittered by the spread.
 * A crouched shooter tightens the spread. A crouched team mate within `FRIENDLY_SKIP` of the muzzle
 * does not stop the bullet, so a crouched front line cannot block the line behind it.
 */
export function traceBullet(
  units: readonly ITarget[],
  shooter: ITarget,
  aim: readonly [number, number, number],
  random: Random,
): IBullet {
  const from = eyeOf(shooter);
  const dx = aim[0] - from[0];
  const dy = aim[1] - from[1];
  const dz = aim[2] - from[2];
  const spread =
    (SPREAD_DEGREES *
      SPREAD_MULTIPLIER *
      (shooter.stance === "crouch" ? CROUCH_SPREAD_FACTOR : 1) *
      Math.PI) /
    180;
  const yaw = Math.atan2(dx, dz) + gaussian(random) * spread;
  const pitch = Math.asin(dy / Math.hypot(dx, dy, dz)) + gaussian(random) * spread;
  const ray = [
    from[0],
    from[1],
    from[2],
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch),
    Math.cos(yaw) * Math.cos(pitch),
  ] as const;
  const world = rayBoxes(...ray, RANGE);
  let reach = Math.min(RANGE, world.t);
  let blocked: IBullet["blocked"] = world.kind ?? "range";
  if (ray[4] < 0) {
    const floor = -ray[1] / ray[4];
    if (floor < reach) {
      reach = floor;
      blocked = "floor";
    }
  }
  let hit: ITarget | undefined;
  for (const unit of units) {
    if (!unit.alive || unit.id === shooter.id) continue;
    const t = rayBody(ray, unit);
    if (t >= reach) continue;
    if (unit.team === shooter.team && unit.stance === "crouch" && t < FRIENDLY_SKIP) continue;
    reach = t;
    hit = unit;
  }
  return {
    blocked,
    from,
    hit,
    to: [from[0] + ray[3] * reach, from[1] + ray[4] * reach, from[2] + ray[5] * reach],
  };
}

/**
 * The point a shot aims at: the middle of the body when the shooter sees it, otherwise the head,
 * otherwise the feet. A target half behind low cover is shot at where it shows, so cover cuts the
 * chance by the bullets that fall short of the wall, not to nothing.
 */
export function aimPoint(shooter: IBody, target: IBody): readonly [number, number, number] {
  const rays = bodyRays(shooter, target);
  const pick = [rays[1], rays[0], rays[2]].find((ray) => ray?.clear === true) ?? rays[1];
  return pick?.point ?? [cellX(target.col), ORIGIN_HEIGHT, cellZ(target.row)];
}

/** Damage of one bullet: the mean plus a spread times a random value in [-1, 1], never below the floor. */
export function rollDamage(random: Random): number {
  return Math.max(DAMAGE_MIN, Math.round(DAMAGE_MEAN + DAMAGE_SPREAD * (random() * 2 - 1)));
}

/**
 * The fraction of ten mock bullets that strike the target, the way the reference AI estimates a
 * shot. Seeded by the two cells and stances, so the preview does not flicker and a test can read it.
 */
export function hitChance(units: readonly ITarget[], shooter: ITarget, target: ITarget): number {
  const seed =
    (shooter.col + 31 * shooter.row + 997 * target.col + 7919 * target.row) * 4 +
    (shooter.stance === "crouch" ? 1 : 0) +
    (target.stance === "crouch" ? 2 : 0);
  const random = seeded(seed + 1);
  let hits = 0;
  for (let shot = 0; shot < MOCK_SHOTS; shot += 1)
    if (traceBullet(units, shooter, aimPoint(shooter, target), random).hit?.id === target.id)
      hits += 1;
  return hits / MOCK_SHOTS;
}
