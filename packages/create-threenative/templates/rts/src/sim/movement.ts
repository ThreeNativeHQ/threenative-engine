/** Ground navigation, separate flight layer and safe production exits. */

import type { Game } from "./game.js";
import { HALF, onLooseGround, terrainHeight, waterBlocked } from "./terrain.js";
import {
  type EntityType,
  type IEntity,
  type IObstacle,
  type IPoint,
  type IResourceNode,
  TYPES,
  clamp,
  dist,
} from "./types.js";

const LOOSE_TERRAIN_PERCENT: Partial<Record<EntityType, number>> = {
  worker: 65,
  ranger: 85,
  tank: 70,
  // Warzone 2100 terrain-speed-cap: data/base/stats/terraintable.json:9.
  hover: 150,
  flak: 70,
  medic: 85,
};

function tracked(entity: IEntity): boolean {
  return entity.type === "tank" || entity.type === "flak";
}

export function baseMoveSpeed(game: Game, entity: IEntity): number {
  const speed = TYPES[entity.type].speed ?? 0;
  return tracked(entity) && (game.players[entity.team]?.research.tier ?? 0) >= 1
    ? speed * 1.2
    : speed;
}

/** The kit treats the last third of HP as heavily damaged. */
export function heavilyDamaged(entity: IEntity): boolean {
  return entity.hp <= entity.maxHp / 3;
}

function groundSpeed(
  game: Game,
  entity: IEntity,
  speed: number,
  dx: number,
  dz: number,
  distance: number,
): number {
  const traction = onLooseGround(entity.x, entity.z)
    ? (LOOSE_TERRAIN_PERCENT[entity.type] ?? 100)
    : 100;
  const limit = entity.type === "hover" ? 10 : speed;
  // Warzone 2100 terrain-speed-cap: src/droid.cpp:1826 and src/droid.cpp:1829.
  const terrainSpeed = Math.min(limit, (speed * traction) / 100);
  const ahead = Math.min(1, distance);
  const rise =
    terrainHeight(entity.x + (dx / distance) * ahead, entity.z + (dz / distance) * ahead) -
    terrainHeight(entity.x, entity.z);
  // Warzone 2100 slope-speed-penalty: 60-degree cutoff, src/move.cpp:1690 and src/move.cpp:1695.
  const pitchFraction = Math.atan2(Math.abs(rise), ahead) / (Math.PI / 3);
  const suspension = tracked(entity) && (game.players[entity.team]?.research.tier ?? 0) >= 2;
  const slopeSpeed = terrainSpeed * Math.max(0, 1 - pitchFraction * (suspension ? 0.5 : 1));
  // Warzone 2100 slope-speed-penalty: one-third loss at heavy damage, src/move.cpp:1723.
  const damagedSpeed = heavilyDamaged(entity) ? slopeSpeed * (2 / 3) : slopeSpeed;
  // Warzone 2100's cliff guard is 10 world units/s (src/move.cpp:1725), tuned here to 0.1 m/s.
  return Math.max(Math.min(0.1, terrainSpeed), damagedSpeed);
}

/**
 * A unit's own waypoint store, born empty and grown by `travelEntity` to the longest route that
 * unit has actually walked. It used to be born at a measured 96 points per unit — the longest route
 * over three seeded matches is 78 cells — which meant 96 point objects for every entity in the game
 * whether it ever walked 2 cells or 78. Growth is what makes it honest: a unit that never routes
 * pays nothing, one that routes 5 cells pays 5, and a map that wants a longer detour grows the
 * store instead of minting a point on the step that walked it. The store is kept after the path
 * drops its points, so this runs at most once per record-high route length per unit.
 */
export function newPathPool(): IPoint[] {
  return [];
}

export function clearMovement(entity: IEntity): void {
  // Length, not a fresh array: every order change and every retarget empties a path, and the
  // array the entity already owns holds the points this one is dropping.
  entity.path.length = 0;
  entity.pathClock = 0;
  entity.pathGoal = null;
  entity.pathEnd = null;
  entity.pathAdjusted = false;
}

/** Steps toward `(x, z)` on the ground layer. Returns true once the stop radius is reached. */
export function travelEntity(
  game: Game,
  entity: IEntity,
  x: number,
  z: number,
  dt: number,
  stop = 0.5,
  pace = Number.POSITIVE_INFINITY,
): boolean {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(dt) || dt <= 0) return false;
  const toX = x - entity.x;
  const toZ = z - entity.z;
  const distance = Math.sqrt(toX * toX + toZ * toZ);
  if (distance <= stop + 0.2) {
    entity.moving = false;
    return true;
  }
  const speed = baseMoveSpeed(game, entity);
  if (entity.air) {
    const dx = toX;
    const dz = toZ;
    const step = Math.min(Math.min(speed, pace) * dt, Math.max(0, distance - stop));
    entity.x = clamp(entity.x + (dx / distance) * step, -HALF + entity.r + 1, HALF - entity.r - 1);
    entity.z = clamp(entity.z + (dz / distance) * step, -HALF + entity.r + 1, HALF - entity.r - 1);
    entity.angle = Math.atan2(dx, dz);
    entity.moving = step > 0;
    const left = x - entity.x;
    const near = z - entity.z;
    return Math.sqrt(left * left + near * near) <= stop + 0.2;
  }
  // The destination, in the entity's own point rather than a fresh one: this runs for every
  // travelling unit every step, and sixty units a frame is sixty objects a frame for two numbers.
  // It never outlives the call — `pathGoalPoint` and `pathEndPoint` are separate objects the replan
  // copies it into, so a later call cannot move the goal a path was planned for.
  const dest = entity.goalPoint;
  dest.x = x;
  dest.z = z;
  if (stop > 1) {
    dest.x = x + ((entity.x - x) / distance) * stop * 0.98;
    dest.z = z + ((entity.z - z) / distance) * stop * 0.98;
  }
  const changed = !entity.pathGoal || dist(dest, entity.pathGoal) > 2.5;
  const revisionChanged = entity.pathRevision !== game.navRevision;
  if (
    entity.pathAdjusted &&
    entity.pathEnd &&
    !changed &&
    !revisionChanged &&
    dist(entity, entity.pathEnd) < 0.75
  ) {
    entity.moving = false;
    return true;
  }
  if (revisionChanged || changed || (!entity.path.length && entity.pathClock <= 0)) {
    entity.pathRevision = game.navRevision;
    // The goal this path was planned for, kept as the entity's own copy of `dest`. It has to be a
    // separate object: `dest` is rewritten by the very next call, and a goal that moved with it
    // would report every step as a new destination and replan forever. `changed` above compares
    // against this, so dropping the assignment also drops the cache it maintains.
    const goal = entity.pathGoalPoint;
    goal.x = dest.x;
    goal.z = dest.z;
    entity.pathGoal = goal;
    // `findRoute` answers from a shared scratch, so the route is copied here into the array and the
    // points the entity already owns — after this, nothing outside the entity holds it, which is
    // what lets the next replan reuse both.
    const route = game.lineClear(entity, dest, entity.r)
      ? null
      : game.pathfind(entity, dest, entity.r);
    // The waypoints come out of the unit's own `pathPool`, grown here to fit: a route one cell
    // longer than any this unit has walked would otherwise mint a point, and a path is replanned
    // whenever its length changes. Nothing outside the entity holds a pool point, so handing the
    // same one back on the next replan cannot move a path another unit is walking.
    const length = route === null ? 1 : route.length;
    const pool = entity.pathPool;
    // Doubling rather than growing by one: a route that lengthens a cell at a time would otherwise
    // mint a point on the step that walked it, which is ordinary replanning, not an event. The
    // store is kept after the path drops its points, so a unit pays this at most once per doubling
    // of its longest route — a handful of allocations across a whole match, not one per detour.
    if (length > pool.length) {
      const target = Math.max(length, pool.length * 2);
      for (let i = pool.length; i < target; i++) pool.push({ x: 0, z: 0 });
    }
    const waypoints = entity.path;
    waypoints.length = length;
    for (let i = 0; i < length; i++) {
      const source = route === null ? dest : route[i];
      const slot = pool[i];
      if (source === undefined || slot === undefined) continue;
      slot.x = source.x;
      slot.z = source.z;
      waypoints[i] = slot;
    }
    const last = waypoints[length - 1];
    if (last) {
      const end = entity.pathEndPoint;
      end.x = last.x;
      end.z = last.z;
      entity.pathEnd = end;
    } else {
      entity.pathEnd = null;
    }
    entity.pathAdjusted = !!entity.pathEnd && dist(dest, entity.pathEnd) > 0.4;
    entity.pathClock = entity.path.length ? 0.4 : 1.25;
  }
  if (!entity.path.length) {
    entity.moving = false;
    return false;
  }
  while (entity.path.length > 1) {
    const head = entity.path[0];
    if (!head || dist(entity, head) >= 0.3) break;
    entity.path.shift();
  }
  const p = entity.path[0];
  if (!p) return false;
  const dx = p.x - entity.x;
  const dz = p.z - entity.z;
  const dd = Math.sqrt(dx * dx + dz * dz);
  if (dd < 0.3) {
    entity.path.shift();
    return entity.pathAdjusted || distance <= stop + 0.4;
  }
  const move = Math.min(Math.min(groundSpeed(game, entity, speed, dx, dz, dd), pace) * dt, dd);
  const nx = entity.x + (dx / dd) * move;
  const nz = entity.z + (dz / dd) * move;
  if (game.blocked(nx, nz, entity.r) && !game.blocked(entity.x, entity.z, entity.r)) {
    entity.path.length = 0;
    entity.pathClock = 0.35;
    entity.moving = false;
    return false;
  }
  entity.x = nx;
  entity.z = nz;
  entity.angle = Math.atan2(dx, dz);
  entity.moving = true;
  return false;
}

/** The first free spot around a producer that a freshly trained unit can stand on. */
export function spawnExit(
  game: Game,
  building: IEntity,
  type: EntityType = "worker",
): IPoint | null {
  const d = TYPES[type];
  for (let ring = 0; ring < 5; ring++) {
    for (let i = 0; i < 32; i++) {
      const angle = Math.PI * 0.5 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 16);
      const radius = building.r + d.r + 1.25 + ring * 2;
      const p = {
        x: building.x + Math.cos(angle) * radius,
        z: building.z + Math.sin(angle) * radius,
      };
      if (Math.abs(p.x) > HALF - d.r - 1 || Math.abs(p.z) > HALF - d.r - 1) continue;
      if (!d.air && game.blocked(p.x, p.z, d.r)) continue;
      if (
        game.entities.some(
          (u) =>
            !u.building &&
            !u.garrisonId &&
            u.hp > 0 &&
            !!u.air === !!d.air &&
            dist(u, p) < u.r + d.r + 0.12,
        )
      )
        continue;
      return p;
    }
  }
  return null;
}

/** The perimeter candidate `approachInteraction` is testing, reused so the ring costs no objects. */
const _candidate: IPoint = { x: 0, z: 0 };

/** Reused by `separateEntities`, which runs every step: the buffers are the whole reason it is free. */
const _units: IEntity[] = [];
const _solids: (IEntity | IObstacle)[] = [];

export function separateEntities(game: Game, dt: number): void {
  _units.length = 0;
  _solids.length = 0;
  const entities = game.entities;
  for (let i = 0; i < entities.length; i++) {
    const entity = entities[i];
    if (entity === undefined || entity.hp <= 0) continue;
    if (entity.building) _solids.push(entity);
    else if (!entity.garrisonId) _units.push(entity);
  }
  for (let i = 0; i < game.obstacles.length; i++) {
    const o = game.obstacles[i];
    if (o !== undefined) _solids.push(o);
  }
  const units = _units;
  const solids = _solids;
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    if (!a) continue;
    // The pre-push position, as two numbers: the water rollback below is the only reader, and a
    // point object per unit per step is sixty objects a frame for a value read once.
    const oldX = a.x;
    const oldZ = a.z;
    for (let j = i + 1; j < units.length; j++) {
      const b = units[j];
      if (!b) continue;
      if (!!a.air !== !!b.air) continue;
      let dx = a.x - b.x;
      let dz = a.z - b.z;
      let d = Math.sqrt(dx * dx + dz * dz);
      const min = (a.r + b.r) * 0.83;
      if (d >= min) continue;
      if (d < 0.0001) {
        const angle = (a.id * 2.399963 + b.id * 0.741) % 6.283185;
        dx = Math.cos(angle) * 0.001;
        dz = Math.sin(angle) * 0.001;
        d = 0.001;
      }
      const push = (min - d) * Math.min(0.5, dt * 5);
      a.x += (dx / d) * push;
      a.z += (dz / d) * push;
      b.x -= (dx / d) * push;
      b.z -= (dz / d) * push;
    }
    if (!a.air) {
      for (let s = 0; s < solids.length; s++) {
        const o = solids[s];
        if (o === undefined) continue;
        let dx = a.x - o.x;
        let dz = a.z - o.z;
        let d = Math.sqrt(dx * dx + dz * dz);
        const min = o.r + a.r + 0.035;
        if (d >= min) continue;
        if (d < 0.0001) {
          const angle = a.id * 2.399963;
          dx = Math.cos(angle) * 0.001;
          dz = Math.sin(angle) * 0.001;
          d = 0.001;
        }
        a.x = o.x + (dx / d) * min;
        a.z = o.z + (dz / d) * min;
      }
      if (
        waterBlocked(a.x, a.z, game.pools, a.r * 0.7) &&
        !waterBlocked(oldX, oldZ, game.pools, a.r * 0.7)
      ) {
        a.x = oldX;
        a.z = oldZ;
      }
    }
    a.x = clamp(a.x, -HALF + a.r + 1, HALF - a.r - 1);
    a.z = clamp(a.z, -HALF + a.r + 1, HALF - a.r - 1);
  }
}

/** Reach a usable side of a resource or drop-off, rather than a blocked radial goal.
 * Cache the chosen perimeter while travelling; impossible sites retry slowly.
 */
export function approachInteraction(
  game: Game,
  unit: IEntity,
  target: IEntity | IResourceNode,
  range: number,
  dt: number,
): boolean {
  if (dist(unit, target) <= range) {
    unit.moving = false;
    return true;
  }
  // The cache key is three numbers compared in place, not a template string: this runs for every
  // harvesting worker, every step, and a key is a fresh string each time.
  let cached = unit.interactionGoal;
  if (
    !cached ||
    cached.targetId !== target.id ||
    cached.range !== range ||
    cached.revision !== game.navRevision ||
    (!cached.point && game.time >= cached.retryAt)
  ) {
    const angle = Math.atan2(unit.z - target.z, unit.x - target.x);
    const radius = range - 0.35;
    // The candidate ring, in place: `Array.from(...).filter()` was 25 objects and an array per
    // worker per step to walk a ring this loop walks anyway. An unreachable site still caches as
    // no point, exactly as the filtered ring did. The point itself is the unit's own, so a
    // retarget rewrites it instead of minting one per worker per retarget.
    const point = unit.interactionPoint;
    let found = false;
    for (let i = 0; i < 24 && !found; i++) {
      const a = angle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 12);
      _candidate.x = target.x + Math.cos(a) * radius;
      _candidate.z = target.z + Math.sin(a) * radius;
      if (game.blocked(_candidate.x, _candidate.z, unit.r)) continue;
      if (game.lineClear(unit, _candidate, unit.r)) {
        point.x = _candidate.x;
        point.z = _candidate.z;
        found = true;
        break;
      }
      const route = game.pathfind(unit, _candidate, unit.r);
      const end = route[route.length - 1];
      let walked = true;
      let previous: IPoint = unit;
      for (const step of route) {
        if (!game.lineClear(previous, step, unit.r)) {
          walked = false;
          break;
        }
        previous = step;
      }
      if (end && dist(end, _candidate) < 0.35 && walked) {
        point.x = _candidate.x;
        point.z = _candidate.z;
        found = true;
        break;
      }
    }
    // The cache record is the unit's own, born with it and rewritten here: a retarget is an event,
    // but the record outlives it, so a fresh one per retarget is garbage the moment the next lands.
    cached = unit.interactionGoal;
    cached.point = found ? point : null;
    cached.range = range;
    cached.retryAt = game.time + 1.5;
    cached.revision = game.navRevision;
    cached.targetId = target.id;
    clearMovement(unit);
  }
  if (!cached.point) {
    unit.moving = false;
    return false;
  }
  game.travel(unit, cached.point.x, cached.point.z, dt, 0.18);
  return dist(unit, target) <= range;
}
